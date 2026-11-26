import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { Key, matchesKey, type Editor, type TUI, type Component, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { painter, safeText, fitTo, wrap, spread } from "../view/theme/paint.ts";
import { chipRow } from "../view/components/chip.ts";
import { Sheet } from "../view/components/sheet.ts";
import { contentViewport, modalBox, modalViewport, scrollViewport, viewportState } from "../view/components/modal-frame.ts";
import { Scrollbar } from "../view/shell/scrollbar.ts";
import { inputField, textEditor } from "../view/components/text-input.ts";
import type { Analysis, Check } from "./analyze.ts";
import type { Proposal } from "./proposal.ts";
import type { UnifiedPermissionConfig } from "./config/config-loader.ts";
import { surfaceFamilyMembers, surfaceFamilyOf } from "./access-intent/path-surfaces.ts";
import { editorName, editorProblem } from "../integrations/editor/messages.ts";

type DialogAction = "approve" | "approveSession" | "approveSessionBoth" | "deny" | "denyWithReason";
const DEFAULT_KEYS: Record<DialogAction, string> = { approve: "y", approveSession: "s", approveSessionBoth: "b", deny: "n", denyWithReason: "r" };
function dialogKeys(config: UnifiedPermissionConfig["permissionDialogKeys"]) {
  const keys = { ...DEFAULT_KEYS }, issues: string[] = [], used = new Set<string>();
  for (const action of Object.keys(keys) as DialogAction[]) {
    const key = config?.[action];
    if (key === undefined) continue;
    if (!/^[!-~]$/.test(key) || key === "k" || used.has(key) || Object.entries(DEFAULT_KEYS).some(([other, value]) => other !== action && value === key)) {
      issues.push(`The ${action === "approve" ? "Yes" : action === "deny" ? "No" : action === "denyWithReason" ? "No, and say why" : "temporary permission"} button has an unusable or conflicting key; using ${DEFAULT_KEYS[action]}.`);
    } else { keys[action] = key; used.add(key); }
  }
  return { keys, issues };
}

export const ARM_MS = 500;
const previewNote = (request: PermissionRequest) => request.editorPreview ? `Review the proposed diff in ${editorName(request.editor)}.` : editorProblem(request.editor, "The diff preview is unavailable.");
const scopeName = (scope: string) => scope === "global" ? "Everywhere" : scope === "project" ? "This project" : scope === "session" ? "Until Pi closes" : scope;
export type PermissionRequest = {
  tool: string; what: string; home: string; task: boolean; why: string; input: Record<string, unknown>;
  checks: Check[]; parts: Analysis["parts"]; proposal?: Proposal; editorPreview?: boolean; editor?: string; trusted: boolean; count: () => number;
  destinations?: { global: string; project: string }; issues?: readonly string[]; options?: UnifiedPermissionConfig;
};
export type PermissionAnswer = { kind: "yes" | "no" | "reason" | "timeout" } | { kind: "scope"; both?: boolean } | { kind: "always"; scope: "global" | "project"; pattern: string };
type Choice = "yes" | "scope" | "both" | "always" | "no" | "reason";
const decisionKey = { yes: "approve", scope: "approveSession", both: "approveSessionBoth", no: "deny", reason: "denyWithReason" } as const;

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
  private help = false;
  private readonly helpView = viewportState();
  private helpClose?: { x: number; y: number; w: number; h: number };
  private readonly pattern: Editor;
  private readonly scrollbar = new Scrollbar();
  private destination: "global" | "project";
  private buttons: { x: number; y: number; w: number; h: number; index: number }[] = [];
  private bodyRows = 0;
  private reviewable = false;
  private confirming?: string;
  private readonly bindings: ReturnType<typeof dialogKeys>;
  private readonly activity: () => void;
  focused = true;
  get armed() { return this.now() - this.shown >= ARM_MS; }

  constructor(request: PermissionRequest, tui: TUI, theme: Theme, finish: (answer: PermissionAnswer) => void, now = Date.now, redraw = () => {}, activity = () => {}) {
    this.request = request; this.theme = theme; this.finish = finish; this.now = now; this.shown = now(); this.redraw = redraw; this.activity = activity;
    this.bindings = dialogKeys(request.options?.permissionDialogKeys);
    this.destination = request.trusted ? "project" : "global";
    this.pattern = textEditor(tui, theme);
    this.pattern.setText(request.checks.find((check) => check.result.state === "ask")?.patterns[0] ?? request.what);
  }
  invalidate() {}
  dispose() { this.scrollbar.dispose(); }
  private scroll(by: number) {
    const state = { top: this.top, end: this.end, rows: this.bodyRows };
    scrollViewport(state, by, this.scrollbar); this.top = state.top;
  }
  private choices(): [string, Choice][] {
    if (this.request.proposal) return [["Yes", "yes"], ["No", "no"], ["No, and say why", "reason"]];
    const scoped = this.request.task ? "Yes for this task" : "Yes until Pi closes", choices: [string, Choice][] = [["Yes", "yes"], [scoped, "scope"]];
    if (this.request.checks.some((check) => check.result.state === "ask" && surfaceFamilyMembers(surfaceFamilyOf(check.surface)))) choices.push([`${scoped} · read + write`, "both"]);
    return [...choices, [`Always · ${scopeName(this.destination)} · ${safeText(this.pattern.getExpandedText())}`, "always"], ["No", "no"], ["No, and say why", "reason"]];
  }
  private shortcut(kind: Choice) { return kind === "always" ? undefined : this.bindings.keys[decisionKey[kind]]; }
  private choose(kind: Choice) {
    if (!this.reviewable && kind !== "no" && kind !== "reason") return;
    if (kind === "always") { this.editing = true; this.pattern.focused = true; this.shown = this.now(); }
    else if (kind === "both") this.finish({ kind: "scope", both: true });
    else this.finish({ kind });
  }
  handleInput(data: string) {
    this.activity();
    if (data === "k" && !this.editing) { this.help = !this.help; return; }
    if (this.help) {
      if (matchesKey(data, Key.escape) || matchesKey(data, Key.enter)) this.help = false;
      else if (matchesKey(data, Key.up) || matchesKey(data, Key.pageUp)) scrollViewport(this.helpView, -Math.max(1, this.helpView.rows - 1), this.scrollbar);
      else if (matchesKey(data, Key.down) || matchesKey(data, Key.pageDown)) scrollViewport(this.helpView, Math.max(1, this.helpView.rows - 1), this.scrollbar);
      return;
    }
    if (!this.armed) return;
    if (matchesKey(data, Key.escape)) { this.finish({ kind: "no" }); return; }
    if (this.editing) {
      if (matchesKey(data, Key.tab) || matchesKey(data, Key.shift("tab"))) { if (this.request.trusted) this.destination = this.destination === "global" ? "project" : "global"; }
      else if (matchesKey(data, Key.enter)) { if (this.reviewable && this.pattern.getExpandedText().trim()) this.finish({ kind: "always", scope: this.destination, pattern: this.pattern.getExpandedText() }); }
      else this.pattern.handleInput(data);
      return;
    }
    const choices = this.choices(), at = choices.findIndex(([, kind]) => this.shortcut(kind) === data);
    if (at >= 0) {
      this.selected = at;
      if (this.request.options?.doublePressToConfirm === true && this.confirming !== data) this.confirming = data;
      else { this.confirming = undefined; this.choose(choices[at][1]); }
      return;
    }
    this.confirming = undefined;
    if (matchesKey(data, Key.tab) || matchesKey(data, Key.ctrl("o"))) { this.expanded = !this.expanded; this.top = 0; }
    else if (matchesKey(data, Key.up) || matchesKey(data, Key.left)) this.selected = (this.selected - 1 + this.choices().length) % this.choices().length;
    else if (matchesKey(data, Key.down) || matchesKey(data, Key.right)) this.selected = (this.selected + 1) % this.choices().length;
    else if (matchesKey(data, Key.pageUp)) this.scroll(-Math.max(1, this.bodyRows - 1));
    else if (matchesKey(data, Key.pageDown)) this.scroll(Math.max(1, this.bodyRows - 1));
    else if (matchesKey(data, Key.enter)) this.choose(this.choices()[this.selected][1]);
  }
  handleMouse(event: TuiMouseEvent) {
    if (event.type === "click" || event.type === "wheel") this.activity();
    this.confirming = undefined;
    if (this.help) {
      if (event.type === "wheel") scrollViewport(this.helpView, event.wheelDelta ?? 0, this.scrollbar);
      else if (event.type === "click" && event.button === "left" && this.helpClose && event.y === this.helpClose.y && event.x >= this.helpClose.x && event.x < this.helpClose.x + this.helpClose.w) this.help = false;
      return { handled: true };
    }
    if (this.now() - this.shown < ARM_MS || this.editing) return { handled: true };
    if (event.type === "wheel") this.scroll(event.wheelDelta ?? 0);
    else if (event.type === "click" && event.button === "left") {
      const hit = this.buttons.find((r) => event.y === r.y && event.x >= r.x && event.x < r.x + r.w);
      if (hit) { this.selected = hit.index; this.handleInput("\r"); }
    }
    return { handled: true };
  }
  renderContent(width: number, height: number): string[] {
    if (this.help) {
      const p = painter(this.theme, true), choices = this.choices().flatMap(([label, kind]) => this.shortcut(kind) ? [[this.shortcut(kind)!, label]] : []);
      const keys = [...choices, ["↑↓ / ←→", "Choose a button"], ["enter", "Select"], ["Tab / Ctrl+O", "Show or hide details"], ["PgUp / PgDn", "Scroll"], ["k / esc", "Back to permission"]];
      const column = Math.min(16, Math.floor(width / 2)), lines = [" Here", ...keys.flatMap(([key, label]) => wrap(p.fg("muted", label), Math.max(1, width - column - 1)).map((line, i) => ` ${i ? " ".repeat(column) : fitTo(p.fg("key", key), column)}${line}`))];
      const close = chipRow(p, [{ label: "Back", focused: true }], width), body = contentViewport(p, lines, width, Math.max(1, height - close.lines.length - 2), this.helpView, { bar: this.scrollbar, redraw: this.redraw });
      this.helpClose = { ...close.places[0], y: body.length + 2 };
      return [p.bold(p.fg("pageHeading", " Keys")), ...body, "", ...close.lines].slice(0, height).map((line) => fitTo(line, width));
    }
    if (!this.expanded) height = Math.min(height, this.request.options?.promptMaxRows ?? 24);
    const field = (text: string) => {
      const safe = safeText(text), max = this.request.options?.promptFieldMaxWidth ?? 400;
      return !this.expanded && safe.length > max ? `${safe.slice(0, max)}…` : safe;
    };
    const p = painter(this.theme, true), req = this.request, w = Math.max(1, width - 2);
    const count = req.count(), title = ` ${p.fg("warning", p.bold("Allow?"))} · ${p.bold(p.fg("text", safeText(req.tool)))}`;
    const head = [spread(title, p.fg("muted", `${safeText(req.home)}${count > 1 ? ` · 1 of ${count}` : ""} · ${p.fg("key", "k")} keys `), width)];
    const body = wrap(p.fg("text", field(req.what)), w).map((line) => ` ${line}`);
    for (const resolved of new Set(req.checks.map((check) => check.resolved).filter(Boolean))) body.push(...wrap(p.fg("muted", `File: ${field(resolved!)}`), w).map((line) => ` ${line}`));
    if (req.why) body.push(...wrap(p.fg("muted", `“${field(req.why)}”`), w).map((line) => ` ${line}`));
    if (req.parts.length > 1) body.push("", ...req.parts.flatMap((part) => wrap(p.fg(part.state === "allow" ? "dim" : part.state === "deny" ? "error" : "warning", `${part.state === "allow" ? "✓" : part.state === "deny" ? "×" : "?"} ${field(part.text)}`), w).map((line) => ` ${line}`)));
    if (req.proposal) body.push("", ...wrap(p.fg("muted", previewNote(req)), w).map((line) => ` ${line}`));
    const issues = [...(req.issues ?? []), ...this.bindings.issues];
    if (issues.length) body.push(...wrap(p.fg("warning", "Permission settings need attention."), w).map((line) => ` ${line}`));
    if (this.expanded) {
      body.push(...issues.flatMap((issue) => wrap(p.fg("warning", safeText(issue)), w)));
      body.push("", ...req.checks.flatMap((check) => wrap(p.fg("dim", `${check.surface} · ${check.result.state} · ${scopeName(check.result.origin)} · ${safeText(check.result.matchedPattern ?? "default")}${check.result.floor ? ` · ${check.result.floor}` : ""}`), w).map((line) => ` ${line}`)), "",
        ...wrap(p.fg("dim", safeText(JSON.stringify(req.input, null, 2))), w).map((line) => ` ${line}`));
    }
    if (this.editing) {
      const surface = req.checks.find((check) => check.result.state === "ask")?.surface ?? req.tool;
      const prefix = [...head, ...wrap(p.fg("muted", `Rule for ${safeText(surface)}`), w),
        ` ${p.fg("accent", `Save in: ${scopeName(this.destination)}`)}`];
      const fieldRows = height - prefix.length - 1;
      this.reviewable = fieldRows >= 3;
      if (!this.reviewable) return [...head, p.fg("dim", "Resize to review")].slice(0, height).map((line) => fitTo(line, width));
      return [...prefix, ...inputField(this.theme, this.pattern, w, this.focused, "", { box: true, maxRows: fieldRows - 2 }).map((line) => ` ${line}`), ""].map((line) => fitTo(line, width));
    }
    const choices = this.choices();
    // Paint controls immediately. Arming guards INPUT only; it must not make the
    // buttons or layout appear in a second render half a second after the request.
    const foot = this.confirming ? `Press ${this.confirming} again to confirm · any other key cancels confirmation` : "";
    const row = chipRow(p, choices.map(([label, kind], i) => ({ label, selected: false, focused: i === this.selected, prefixKey: this.shortcut(kind) ?? "⏎" })), width);
    const available = Math.min(row.lines.length, Math.max(0, height - head.length - 3));
    const first = Math.max(0, Math.min(row.places[this.selected].y - available + 1, row.lines.length - available));
    const rows = Math.min(body.length, Math.max(0, height - head.length - available - 2));
    this.reviewable = rows > 0 && available > 0;
    const state = { top: this.top, end: this.end, rows: this.bodyRows };
    const middle = contentViewport(p, body, width, rows, state, { bar: this.scrollbar, redraw: this.redraw });
    this.top = state.top; this.end = state.end; this.bodyRows = state.rows;
    const y = head.length + middle.length + 1;
    this.buttons = row.places.flatMap((r, index) => r.y >= first && r.y < first + available ? [{ ...r, y: r.y - first + y, index }] : []);
    const buttons = row.lines.slice(first, first + available);
    return [...head, ...middle, "", ...buttons, p.fg("dim", this.reviewable && available ? foot : "Resize to review")].slice(0, height).map((line) => fitTo(line, width));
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
    try {
      const answer = await ctx.ui.select(`${request.tool} · ${request.what}\n${request.home}${request.proposal ? `\n${previewNote(request)}` : ""}`, options, { signal: AbortSignal.any([deadline.signal, ...(signal ? [signal] : [])]) });
      return { kind: expired ? "timeout" : answer === "Yes" ? "yes" : answer === options[1] && !request.proposal ? "scope" : answer === "No, and say why" ? "reason" : "no" };
    } catch (error) { if (expired) return { kind: "timeout" }; throw error; }
    finally { clearTimeout(timer); }
  }
  return ctx.ui.custom<PermissionAnswer>((tui, theme, _keys, done) => {
    let ended = false, rendered = false, deadline: ReturnType<typeof setTimeout> | undefined;
    const activity = () => { clearTimeout(deadline); deadline = undefined; };
    const finish = (answer: PermissionAnswer) => { if (ended) return; ended = true; clearTimeout(arm); activity(); component.dispose(); signal?.removeEventListener("abort", abort); done(answer); };
    const abort = () => finish({ kind: "no" });
    let arm = setTimeout(() => tui.requestRender(), ARM_MS);
    const component = new PermissionPrompt(request, tui, theme, finish, Date.now, () => { if (!ended) tui.requestRender(); }, activity), view = viewportState();
    if (request.options?.promptTimeoutMs !== undefined) deadline = setTimeout(() => finish({ kind: "timeout" }), request.options.promptTimeoutMs);
    const notice = safeText(`Pi permission: ${request.tool}`).replace(/[\x00-\x1f\x7f]/g, "").slice(0, 140);
    for (const channel of new Set(request.options?.promptNotifications ?? [])) tui.terminal.write(channel === "bell" ? "\x07" : channel === "osc9" ? `\x1b]9;${notice}\x07` : `\x1b]777;notify;Pi permission;${notice}\x07`);
    const redraw = () => { if (!ended && !component.armed) { clearTimeout(arm); arm = setTimeout(() => tui.requestRender(), ARM_MS); } tui.requestRender(); };
    signal?.addEventListener("abort", abort, { once: true }); if (signal?.aborted) abort();
    return { get focused() { return component.focused; }, set focused(value: boolean) { component.focused = value; },
      invalidate: () => component.invalidate(), handleInput(data) { component.handleInput(data); redraw(); }, handleMouse(event) { const result = component.handleMouse({ ...event, x: event.x - (overlay ? 1 : 0), y: event.y - 1 }); redraw(); return result; }, render(width) {
      const border = theme.getThinkingBorderColor(pi.getThinkingLevel())("─".repeat(width));
      const height = Math.min(Math.floor(tui.terminal.rows * .8), overlay ? maxHeight?.() ?? Infinity : Infinity);
      const lines = component.renderContent(overlay ? Math.max(1, width - 2) : width, Math.max(1, height - 2));
      const p = painter(theme, true);
      const body = new Sheet(); body.add(lines);
      const output = overlay ? modalViewport(p, modalBox(p, body, width, { title: " Permission " }), width, height, view).lines : [border, ...lines, border];
      if (!rendered) { rendered = true; onRendered?.(); }
      return output;
    } };
  }, overlay ? { overlay: true, overlayOptions: { width: "85%", maxHeight: "90%" } } : undefined);
}
