import type { ExtensionAPI, ExtensionContext, KeybindingsManager, Theme } from "@earendil-works/pi-coding-agent";
import { Key, matchesKey, type TUI, type Component, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { painter, safeText, fitTo, wrap, spread } from "../view/theme/paint.ts";
import { chipRow, filledChip } from "../view/components/chip.ts";
import { Sheet, diff as renderDiff } from "../view/components/sheet.ts";
import { contentViewport, footerRule, modalBox, scrollViewport } from "../view/components/modal-frame.ts";
import { Scrollbar } from "../view/shell/scrollbar.ts";
import { inputField, textEditor } from "../view/components/text-input.ts";
import type { Analysis, Check } from "./analyze.ts";
import type { Proposal } from "./proposal.ts";
import type { UnifiedPermissionConfig } from "./config/config-loader.ts";
import { surfaceFamilyMembers, surfaceFamilyOf } from "./access-intent/path-surfaces.ts";
import { editorProblem } from "../integrations/editor/messages.ts";

export const ARM_MS = 500;
const previewNote = (request: PermissionRequest) => editorProblem(request.editor, "The diff preview is unavailable.");
const scopeName = (scope: string) => scope === "global" ? "Everywhere" : scope === "project" ? "This project" : scope === "session" ? "Until Pi closes" : scope;
export type PermissionRequest = {
  tool: string; what: string; home: string; task: boolean; why: string; input: Record<string, unknown>;
  checks: Check[]; parts: Analysis["parts"]; proposal?: Proposal; editorPreview?: boolean; editor?: string; trusted: boolean; count: () => number;
  destinations?: { global: string; project: string }; issues?: readonly string[]; options?: UnifiedPermissionConfig;
};
export type PermissionAnswer = { kind: "yes" | "no" | "timeout" } | { kind: "reason"; reason: string } | { kind: "scope"; both?: boolean } | { kind: "always"; scope: "global" | "project"; pattern: string };
type Choice = "yes" | "scope" | "both" | "always" | "no" | "reason";

/** The same content and key model renders in Pi's prompt slot or an overlay; neither replaces Pi's editor. */
export class PermissionPrompt implements Component {
  private readonly request: PermissionRequest;
  private readonly theme: Theme;
  private readonly finish: (answer: PermissionAnswer) => void;
  private readonly now: () => number;
  private readonly redraw: () => void;
  private shown: number;
  private selected = 0;
  private expanded = false;
  private top = 0;
  private end = 0;
  private editing = false;
  private explaining = false;
  private readonly pattern: ReturnType<typeof textEditor>;
  private readonly reason: ReturnType<typeof textEditor>;
  private disposed = false;
  private readonly scrollbar = new Scrollbar();
  private destination: "global" | "project";
  private buttons: { x: number; y: number; w: number; h: number; activate: () => void }[] = [];
  private bodyRows = 0;
  private actionTop = 0;
  private reviewable = false;
  private visibleChoices = new Set<Choice>();
  private confirming?: Choice;
  private readonly activity: () => void;
  focused = true;
  get armed() { return this.now() - this.shown >= ARM_MS; }

  constructor(request: PermissionRequest, tui: TUI, theme: Theme, finish: (answer: PermissionAnswer) => void, now = Date.now, redraw = () => {}, activity = () => {}, keys?: KeybindingsManager, onError?: (message: string) => void) {
    this.request = request; this.theme = theme; this.finish = finish; this.now = now; this.shown = now(); this.redraw = redraw; this.activity = activity;
    this.destination = request.trusted ? "project" : "global";
    this.pattern = textEditor(tui, theme, { keybindings: () => keys, isActive: () => !this.disposed && this.focused && this.editing, onError });
    this.reason = textEditor(tui, theme, { keybindings: () => keys, isActive: () => !this.disposed && this.focused && this.explaining, onError });
    this.pattern.setText(request.checks.find((check) => check.result.state === "ask")?.patterns[0] ?? request.what);
  }
  invalidate() {}
  dispose() { this.disposed = true; this.pattern.dispose(); this.reason.dispose(); this.scrollbar.dispose(); }
  private scroll(by: number) {
    const state = { top: this.top, end: this.end, rows: this.bodyRows };
    scrollViewport(state, by, this.scrollbar); this.top = state.top;
  }
  private choices(): [string, Choice][] {
    if (this.request.proposal) return [["Yes once", "yes"], ["No", "no"], ["No, and say why", "reason"]];
    const scoped = this.request.task ? "Yes for this task" : "Yes until Pi closes", choices: [string, Choice][] = [["Yes once", "yes"], [scoped, "scope"]];
    if (this.request.checks.some((check) => check.result.state === "ask" && surfaceFamilyMembers(surfaceFamilyOf(check.surface)))) choices.push([`${scoped} · read + write`, "both"]);
    return [...choices, ["Always…", "always"], ["No", "no"], ["No, and say why", "reason"]];
  }
  private choose(kind: Choice) {
    if ((!this.reviewable || !this.visibleChoices.has(kind)) && kind !== "no" && kind !== "reason") return;
    if (kind === "always" || kind === "reason") {
      this.editing = kind === "always"; this.explaining = kind === "reason";
      this.pattern.focused = this.editing; this.reason.focused = this.explaining;
      this.buttons = []; this.reviewable = false; this.shown = this.now();
    } else if (kind === "both") this.finish({ kind: "scope", both: true });
    else this.finish({ kind });
  }
  handleInput(data: string) {
    this.activity();
    // Cancelling a reason is navigation, not a refusal or permission decision.
    if (this.explaining && matchesKey(data, Key.escape)) {
      this.explaining = false; this.reason.focused = false; this.buttons = []; this.reviewable = false;
      this.confirming = undefined; this.shown = this.now(); return;
    }
    if (!this.armed) return;
    if (matchesKey(data, Key.escape)) { this.finish({ kind: "no" }); return; }
    if (this.editing || this.explaining) {
      if (this.explaining) {
        if (matchesKey(data, Key.enter)) { if (this.reviewable) this.finish({ kind: "reason", reason: this.reason.getExpandedText() }); }
        else this.reason.handleInput(data);
      } else if (matchesKey(data, Key.tab) || matchesKey(data, Key.shift("tab"))) { if (this.request.trusted) this.destination = this.destination === "global" ? "project" : "global"; }
      else if (matchesKey(data, Key.enter)) { if (this.reviewable && this.pattern.getExpandedText().trim()) this.finish({ kind: "always", scope: this.destination, pattern: this.pattern.getExpandedText() }); }
      else this.pattern.handleInput(data);
      return;
    }
    if (matchesKey(data, Key.enter)) {
      const kind = this.choices()[this.selected][1];
      if (kind !== "always" && kind !== "reason" && this.request.options?.doublePressToConfirm === true && this.confirming !== kind) this.confirming = kind;
      else { this.confirming = undefined; this.choose(kind); }
      return;
    }
    this.confirming = undefined;
    if (matchesKey(data, Key.tab) || matchesKey(data, Key.ctrl("o"))) { this.expanded = !this.expanded; this.top = 0; }
    else if (matchesKey(data, Key.up)) this.selected = (this.selected - 1 + this.choices().length) % this.choices().length;
    else if (matchesKey(data, Key.down)) this.selected = (this.selected + 1) % this.choices().length;
    else if (matchesKey(data, Key.pageUp)) this.scroll(-Math.max(1, this.bodyRows - 1));
    else if (matchesKey(data, Key.pageDown)) this.scroll(Math.max(1, this.bodyRows - 1));
  }
  handleMouse(event: TuiMouseEvent) {
    if (event.type === "click" || event.type === "wheel") this.activity();
    this.confirming = undefined;
    if (!this.armed) return { handled: true };
    if (!this.editing && !this.explaining && event.type === "wheel") this.scroll(event.wheelDelta ?? 0);
    else if (event.type === "click" && event.button === "left") {
      const hit = this.buttons.find((r) => event.y >= r.y && event.y < r.y + r.h && event.x >= r.x && event.x < r.x + r.w);
      hit?.activate();
    }
    return { handled: true };
  }
  renderContent(width: number, height: number): string[] {
    height = Math.max(0, Math.floor(height));
    const field = (text: string) => {
      const safe = safeText(text), max = this.request.options?.promptFieldMaxWidth ?? 400;
      return !this.expanded && safe.length > max ? `${safe.slice(0, max)}…` : safe;
    };
    const p = painter(this.theme, true), req = this.request, split = !this.editing && !this.explaining && width >= 64;
    const actionWidth = split ? Math.max(23, Math.floor((width - 3) / 3)) : width;
    const detailWidth = split ? width - actionWidth - 3 : width, w = Math.max(1, detailWidth - 2);
    const count = req.count(), title = ` ${p.fg("warning", p.bold("Allow?"))} · ${p.bold(p.fg("text", safeText(req.tool)))}`;
    const head = [spread(title, p.fg("muted", `${safeText(req.home)}${count > 1 ? ` · 1 of ${count}` : ""} `), width)];
    if (this.editing || this.explaining) {
      const surface = req.checks.find((check) => check.result.state === "ask")?.surface ?? req.tool;
      const prefix = this.explaining ? [...head, ...wrap(p.fg("muted", "Why not? The model receives your reason"), w)]
        : [...head, ...wrap(p.fg("muted", `Rule for ${safeText(surface)}`), w), ` ${p.fg("accent", `Save in: ${scopeName(this.destination)}`)}`];
      const actions = chipRow(p, [{ label: this.explaining ? "Submit reason" : "Save rule" }, { label: this.explaining ? "Back" : "Cancel" }], width);
      const fieldRows = height - prefix.length - 1 - actions.lines.length;
      this.buttons = []; this.reviewable = width >= 18 && fieldRows >= 3;
      if (!this.reviewable) return [...head, p.fg("dim", "Resize to review")].slice(0, height).map((line) => fitTo(line, width));
      const editor = this.explaining ? this.reason : this.pattern;
      const input = inputField(this.theme, editor, w, this.focused, "", { box: true, maxRows: fieldRows - 2 }).map((line) => ` ${line}`);
      this.buttons = actions.places.map((r, i) => ({ ...r, y: prefix.length + input.length + 1 + r.y, activate: () => this.handleInput(i ? "\x1b" : "\r") }));
      return [...prefix, ...input, footerRule(p, width), ...actions.lines].map((line) => fitTo(line, width));
    }
    const file = req.proposal ? wrap(p.bold(p.fg("text", safeText(req.proposal.path))), w).map((line) => ` ${line}`) : [];
    const body = req.proposal ? renderDiff({ p, w }, safeText(req.proposal.patch), w).map((line) => ` ${line}`)
      : wrap(p.fg("text", field(req.what)), w).map((line) => ` ${line}`);
    for (const resolved of new Set(req.checks.map((check) => check.resolved).filter(Boolean))) body.push(...wrap(p.fg("muted", `File: ${field(resolved!)}`), w).map((line) => ` ${line}`));
    if (req.parts.length > 1) body.push("", ...req.parts.flatMap((part) => wrap(p.fg(part.state === "allow" ? "dim" : part.state === "deny" ? "error" : "warning", `${part.state === "allow" ? "✓" : part.state === "deny" ? "×" : "?"} ${field(part.text)}`), w).map((line) => ` ${line}`)));
    const context: string[] = [];
    if (req.why) context.push(...wrap(p.fg("muted", `“${field(req.why)}”`), w).map((line) => ` ${line}`));
    if (req.proposal && !req.editorPreview) context.push(...wrap(p.fg("muted", previewNote(req)), w).map((line) => ` ${line}`));
    const issues = req.issues ?? [];
    if (issues.length) context.push(...wrap(p.fg("warning", "Permission settings need attention."), w).map((line) => ` ${line}`));
    if (this.expanded) {
      body.push(...issues.flatMap((issue) => wrap(p.fg("warning", safeText(issue)), w)));
      body.push("", ...req.checks.flatMap((check) => wrap(p.fg("dim", `${check.surface} · ${check.result.state} · ${scopeName(check.result.origin)} · ${safeText(check.result.matchedPattern ?? "default")}${check.result.floor ? ` · ${check.result.floor}` : ""}`), w).map((line) => ` ${line}`)), "",
        ...wrap(p.fg("dim", safeText(JSON.stringify(req.input, null, 2))), w).map((line) => ` ${line}`));
    }
    // Reading long details never moves an action. A separate viewport reveals the focused action on small windows.
    const choices = this.choices(), actions: string[] = [], places: { x: number; y: number; w: number; h: number }[] = [];
    for (const [i, [label]] of choices.entries()) {
      const lines = filledChip(p, { label, selected: false, focused: i === this.selected, width: actionWidth }, actionWidth, 3);
      places.push({ x: 0, y: actions.length, w: actionWidth, h: lines.length }); actions.push(...lines);
    }
    const limit = !this.expanded ? req.options?.promptMaxRows ?? Infinity : Infinity;
    const detailHeight = file.length + Math.min(body.length, limit) + (context.length ? context.length + 1 : 0);
    const natural = split ? Math.max(detailHeight, actions.length) : detailHeight + 1 + actions.length;
    const room = Math.max(0, Math.min(natural, height - head.length - 1));
    const actionRows = split ? Math.min(actions.length, room) : Math.min(actions.length, Math.max(0, Math.min(room - 2, Math.ceil(room * .6))));
    const detailRows = split ? room : Math.max(0, room - actionRows - 1);
    // Keep the explanation at bottom-left when it fits. On tiny windows or with
    // unusually long explanations, include it in the reader rather than hiding it.
    const pinned = context.length && file.length + context.length + 1 < detailRows ? ["", ...context] : [];
    const text = pinned.length ? body : [...body, ...(context.length ? ["", ...context] : [])];
    const rows = Math.max(0, Math.min(detailRows - file.length - pinned.length, limit));
    const state = { top: this.top, end: this.end, rows: this.bodyRows };
    const middle = [...file.slice(0, detailRows), ...contentViewport(p, text, detailWidth, rows, state, { bar: this.scrollbar, redraw: this.redraw })];
    while (middle.length < detailRows - pinned.length) middle.push(fitTo("", detailWidth));
    middle.push(...pinned);
    this.top = state.top; this.end = state.end; this.bodyRows = state.rows;
    const actionState = { top: this.actionTop, end: 0, rows: 0 };
    const buttons = contentViewport(p, actions, actionWidth, actionRows, actionState, { focus: places[this.selected], reveal: true });
    this.actionTop = actionState.top;
    const actionPad = split ? room - actionRows : 0;
    this.visibleChoices = new Set(); this.buttons = [];
    const actionX = split ? detailWidth + 3 : 0, actionY = head.length + (split ? actionPad : detailRows + 1);
    for (const [i, place] of places.entries()) if (place.y >= actionState.top && place.y + place.h <= actionState.top + actionRows) {
      this.visibleChoices.add(choices[i][1]);
      this.buttons.push({ ...place, x: actionX, y: actionY + place.y - actionState.top, activate: () => { this.selected = i; this.choose(choices[i][1]); } });
    }
    this.reviewable = height >= 4 && width >= 18 && rows > 0 && this.visibleChoices.has(choices[this.selected][1]);
    const note = !this.reviewable ? "Resize to review" : this.confirming ? "Press Enter again to confirm · any other key cancels confirmation" : "";
    const content = split ? Array.from({ length: room }, (_, i) => fitTo(middle[i] ?? "", detailWidth) + ` ${p.fg("borderMuted", "│")} ` + fitTo(buttons[i - actionPad] ?? "", actionWidth))
      : [...middle, footerRule(p, width), ...buttons];
    return [...head, ...content, p.fg("dim", note)].slice(0, height).map((line) => fitTo(line, width));
  }
  render(width: number): string[] { return this.renderContent(width, 24); }
}

export async function askPermission(pi: ExtensionAPI, ctx: ExtensionContext, request: PermissionRequest, overlay: boolean, signal?: AbortSignal, onRendered?: () => void, maxHeight?: () => number | undefined): Promise<PermissionAnswer> {
  signal?.throwIfAborted();
  if (!ctx.hasUI) return { kind: "no" };
  if (ctx.mode !== "tui") {
    const options = request.proposal ? ["Yes", "No", "No, and say why"] : ["Yes", request.task ? "Yes for this task" : "Yes until Pi closes", "No", "No, and say why"];
    const deadline = new AbortController(); let expired = false;
    const timer = request.options?.promptTimeoutMs === undefined ? undefined : setTimeout(() => { expired = true; deadline.abort(); }, request.options.promptTimeoutMs);
    const inputSignal = AbortSignal.any([deadline.signal, ...(signal ? [signal] : [])]);
    try {
      for (;;) {
        const answer = await ctx.ui.select(`${request.tool} · ${request.what}\n${request.home}${request.proposal && !request.editorPreview ? `\n${previewNote(request)}` : ""}`, options, { signal: inputSignal });
        if (expired) return { kind: "timeout" };
        signal?.throwIfAborted();
        if (answer !== "No, and say why") return { kind: answer === "Yes" ? "yes" : answer === options[1] && !request.proposal ? "scope" : "no" };
        const reason = await ctx.ui.input("Why not? The model receives your reason", "", { signal: inputSignal });
        if (expired) return { kind: "timeout" };
        signal?.throwIfAborted();
        if (reason !== undefined) return { kind: "reason", reason };
      }
    } catch (error) { if (expired) return { kind: "timeout" }; throw error; }
    finally { clearTimeout(timer); }
  }
  return ctx.ui.custom<PermissionAnswer>((tui, theme, keys, done) => {
    let ended = false, rendered = false, deadline: ReturnType<typeof setTimeout> | undefined;
    const activity = () => { clearTimeout(deadline); deadline = undefined; };
    const finish = (answer: PermissionAnswer) => { if (ended) return; ended = true; clearTimeout(arm); activity(); component.dispose(); signal?.removeEventListener("abort", abort); done(answer); };
    const abort = () => finish({ kind: "no" });
    let arm = setTimeout(() => tui.requestRender(), ARM_MS);
    const component = new PermissionPrompt(request, tui, theme, finish, Date.now, () => { if (!ended) tui.requestRender(); }, activity, keys, (message) => ctx.ui.notify(message, "error"));
    if (request.options?.promptTimeoutMs !== undefined) deadline = setTimeout(() => finish({ kind: "timeout" }), request.options.promptTimeoutMs);
    const notice = safeText(`Pi permission: ${request.tool}`).replace(/[\x00-\x1f\x7f]/g, "").slice(0, 140);
    for (const channel of new Set(request.options?.promptNotifications ?? [])) tui.terminal.write(channel === "bell" ? "\x07" : channel === "osc9" ? `\x1b]9;${notice}\x07` : `\x1b]777;notify;Pi permission;${notice}\x07`);
    const redraw = () => { if (!ended && !component.armed) { clearTimeout(arm); arm = setTimeout(() => tui.requestRender(), ARM_MS); } tui.requestRender(); };
    signal?.addEventListener("abort", abort, { once: true }); if (signal?.aborted) abort();
    return { get focused() { return component.focused; }, set focused(value: boolean) { component.focused = value; },
      invalidate: () => component.invalidate(), handleInput(data) { component.handleInput(data); redraw(); }, handleMouse(event) { const result = component.handleMouse({ ...event, x: event.x - (overlay ? 1 : 0), y: event.y - 1 }); redraw(); return result; }, render(width) {
      const border = theme.getThinkingBorderColor(pi.getThinkingLevel())("─".repeat(width));
      const height = Math.max(1, Math.min(Math.floor(tui.terminal.rows * .55), maxHeight?.() ?? Infinity));
      const contentWidth = overlay ? Math.max(1, width - 2) : width;
      const lines = component.renderContent(contentWidth, Math.max(0, height - 2));
      const p = painter(theme, true), body = new Sheet(); body.add(lines);
      const card = modalBox(p, body, width, { title: " Permission " });
      const output = overlay ? [...card.sticky, ...card.lines, ...card.fixed!.lines].slice(0, height).map((line) => p.modal(line, width)) : [border, ...lines, border].slice(0, height);
      if (!rendered) { rendered = true; onRendered?.(); }
      return output;
    } };
  }, overlay ? { overlay: true, overlayOptions: { width: "85%", maxHeight: "90%" } } : undefined);
}
