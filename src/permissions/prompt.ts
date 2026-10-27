import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { Input, Key, matchesKey, type Component, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { painter, safeText, fitTo, wrap, spread } from "../view/paint.ts";
import { diff } from "../view/shared.ts";
import { scrolling } from "../view/navigation.ts";
import type { Analysis, Check } from "./analyze.ts";
import type { Proposal } from "./proposal.ts";

export const ARM_MS = 500;
export type PermissionRequest = {
  tool: string; what: string; home: string; task: boolean; why: string; input: Record<string, unknown>;
  checks: Check[]; parts: Analysis["parts"]; proposal?: Proposal; trusted: boolean; count: () => number;
  destinations?: { global: string; project: string }; issues?: readonly string[];
};
export type PermissionAnswer = { kind: "yes" | "scope" | "no" | "reason" } | { kind: "always"; scope: "global" | "project"; pattern: string };

/** The same content and key model renders in Pi's prompt slot or an overlay; neither replaces Pi's editor. */
export class PermissionPrompt implements Component {
  private readonly request: PermissionRequest;
  private readonly theme: Theme;
  private readonly finish: (answer: PermissionAnswer) => void;
  private readonly now: () => number;
  private shown: number;
  private selected = 0;
  private expanded = false;
  private top = 0;
  private end = 0;
  private editing = false;
  private readonly pattern = new Input();
  private destination: "global" | "project";
  private optionY = 0;
  private optionCount = 0;
  private optionStart = 0;
  private bodyRows = 0;
  private reviewable = false;
  focused = true;
  get armed() { return this.now() - this.shown >= ARM_MS; }

  constructor(request: PermissionRequest, theme: Theme, finish: (answer: PermissionAnswer) => void, now = Date.now) {
    this.request = request; this.theme = theme; this.finish = finish; this.now = now; this.shown = now();
    this.destination = request.trusted ? "project" : "global";
    this.pattern.setValue(request.checks.find((check) => check.result.state === "ask")?.patterns[0] ?? request.what);
  }
  invalidate() {}
  private choices(): [string, PermissionAnswer["kind"]][] {
    return this.request.proposal
      ? [["Yes", "yes"], ["No", "no"], ["No, and say why", "reason"]]
      : [["Yes", "yes"], [`Yes for this ${this.request.task ? "task" : "session"}`, "scope"], [`Always · ${this.destination === "project" ? "this directory" : "global"} · ${safeText(this.pattern.getValue())}`, "always"], ["No", "no"], ["No, and say why", "reason"]];
  }
  handleInput(data: string) {
    if (!this.armed) return;
    if (matchesKey(data, Key.escape)) { this.finish({ kind: "no" }); return; }
    if (this.editing) {
      if (matchesKey(data, Key.up) || matchesKey(data, Key.down)) { if (this.request.trusted) this.destination = this.destination === "global" ? "project" : "global"; }
      else if (matchesKey(data, Key.enter)) { if (this.reviewable && this.pattern.getValue().trim()) this.finish({ kind: "always", scope: this.destination, pattern: this.pattern.getValue() }); }
      else this.pattern.handleInput(data);
      return;
    }
    if (matchesKey(data, Key.tab)) { this.expanded = !this.expanded; this.top = 0; }
    else if (matchesKey(data, Key.up)) this.selected = (this.selected - 1 + this.choices().length) % this.choices().length;
    else if (matchesKey(data, Key.down)) this.selected = (this.selected + 1) % this.choices().length;
    else if (matchesKey(data, Key.left)) this.top = Math.max(0, this.top - Math.max(1, this.bodyRows - 1));
    else if (matchesKey(data, Key.right)) this.top = Math.min(this.end, this.top + Math.max(1, this.bodyRows - 1));
    else if (matchesKey(data, Key.enter)) {
      const kind = this.choices()[this.selected][1];
      if (!this.reviewable && kind !== "no" && kind !== "reason") return;
      if (kind === "always") { this.editing = true; this.pattern.focused = true; this.shown = this.now(); }
      else this.finish({ kind });
    }
  }
  handleMouse(event: TuiMouseEvent) {
    if (this.now() - this.shown < ARM_MS || this.editing) return { handled: true };
    if (event.type === "wheel") this.top = Math.max(0, Math.min(this.end, this.top + (event.wheelDelta ?? 0)));
    else if (event.type === "click" && event.button === "left" && event.y >= this.optionY && event.y < this.optionY + this.optionCount) {
      this.selected = this.optionStart + event.y - this.optionY; this.handleInput("\r");
    }
    return { handled: true };
  }
  renderContent(width: number, height: number): string[] {
    const p = painter(this.theme, true), q = painter(this.theme, this.now() - this.shown >= ARM_MS), req = this.request, w = Math.max(1, width - 2);
    const count = req.count(), title = ` ${p.fg("warning", p.bold("⚠ asking"))} · ${p.bold(p.fg("text", safeText(req.tool)))}`;
    const head = [spread(title, p.fg("muted", `${safeText(req.home)}${count > 1 ? ` · 1 of ${count}` : ""} `), width)];
    const body = wrap(p.fg("text", safeText(req.what)), w).map((line) => ` ${line}`);
    for (const resolved of new Set(req.checks.map((check) => check.resolved).filter(Boolean))) body.push(...wrap(p.fg("muted", `Resolved path: ${safeText(resolved!)}`), w).map((line) => ` ${line}`));
    if (req.why) body.push(...wrap(p.fg("muted", `“${safeText(req.why)}”`), w).map((line) => ` ${line}`));
    if (req.parts.length > 1) body.push("", ...req.parts.flatMap((part) => wrap(p.fg(part.state === "allow" ? "dim" : part.state === "deny" ? "error" : "warning", `${part.state === "allow" ? "✓" : part.state === "deny" ? "×" : "?"} ${safeText(part.text)}`), w).map((line) => ` ${line}`)));
    if (req.proposal) body.push("", ...diff({ p, w }, safeText(req.proposal.patch), w).map((line) => ` ${line}`));
    if (req.issues?.length) body.push(...wrap(p.fg("warning", "The permission config needs attention (Tab for details)."), w).map((line) => ` ${line}`));
    if (this.expanded) {
      body.push(...(req.issues ?? []).flatMap((issue) => wrap(p.fg("warning", safeText(issue)), w)));
      body.push("", ...req.checks.flatMap((check) => wrap(p.fg("dim", `${check.surface} · ${check.result.state} · ${check.result.origin} · ${safeText(check.result.matchedPattern ?? "default")}${check.result.floor ? ` · ${check.result.floor}` : ""}`), w).map((line) => ` ${line}`)), "",
        ...wrap(p.fg("dim", safeText(JSON.stringify(req.input, null, 2))), w).map((line) => ` ${line}`));
    }
    if (this.editing) {
      this.reviewable = height >= 7; this.pattern.focused = this.focused;
      const surface = req.checks.find((check) => check.result.state === "ask")?.surface ?? req.tool;
      const lines = [...head, ...wrap(p.fg("muted", `Always saves ${safeText(surface)}; other boundaries still apply.`), w),
        ...wrap(p.fg("dim", safeText(req.destinations?.[this.destination] ?? this.destination)), w),
        ` ${p.fg("accent", `Save in: ${this.destination === "project" ? "this directory" : "global"}`)}`, ...this.pattern.render(w).map((line) => ` ${line}`), "",
        ...wrap(p.fg("dim", this.now() - this.shown < ARM_MS ? "a moment…" : "↑↓ destination · type pattern · Enter save · Esc no"), w)];
      return lines.map((line) => fitTo(line, width));
    }
    const choices = this.choices(), foot = this.now() - this.shown < ARM_MS ? "a moment…" : `↑↓ Enter choose · Tab ${this.expanded ? "less" : "details"} · ←→ scroll · Esc no`;
    const available = Math.min(choices.length, Math.max(1, height - head.length - 3));
    this.optionStart = Math.max(0, Math.min(this.selected - available + 1, choices.length - available));
    const visible = choices.slice(this.optionStart, this.optionStart + available);
    const rows = Math.min(body.length, Math.max(0, height - head.length - visible.length - 2));
    this.reviewable = rows > 0;
    this.end = Math.max(0, body.length - rows); this.top = Math.min(this.top, this.end); this.bodyRows = rows;
    const middle = rows ? scrolling(body, this.top, rows, width, (text) => p.fg("accent", text), (text) => p.fg("dim", text)) : [];
    this.optionY = head.length + middle.length + 1; this.optionCount = visible.length;
    return [...head, ...middle, "", ...visible.map(([label], i) => ` ${q.fg(i + this.optionStart === this.selected ? "accent" : "muted", `${i + this.optionStart === this.selected ? "▸" : " "} ${label}`)}`), p.fg("dim", this.reviewable ? foot : "Resize to review · Esc no")].map((line) => fitTo(line, width));
  }
  render(width: number): string[] { return this.renderContent(width, 24); }
}

export async function askPermission(pi: ExtensionAPI, ctx: ExtensionContext, request: PermissionRequest, overlay: boolean, signal?: AbortSignal): Promise<PermissionAnswer> {
  signal?.throwIfAborted();
  if (!ctx.hasUI) return { kind: "no" };
  if (ctx.mode !== "tui") {
    const options = request.proposal ? ["Yes", "No", "No, and say why"] : ["Yes", `Yes for this ${request.task ? "task" : "session"}`, "No", "No, and say why"];
    const answer = await ctx.ui.select(`${request.tool} · ${request.what}\n${request.home}${request.proposal ? `\n${request.proposal.patch}` : ""}`, options, { signal });
    return { kind: answer === "Yes" ? "yes" : answer === options[1] && !request.proposal ? "scope" : answer === "No, and say why" ? "reason" : "no" };
  }
  return ctx.ui.custom<PermissionAnswer>((tui, theme, _keys, done) => {
    let ended = false;
    const finish = (answer: PermissionAnswer) => { if (ended) return; ended = true; clearTimeout(arm); signal?.removeEventListener("abort", abort); done(answer); };
    const abort = () => finish({ kind: "no" });
    let arm = setTimeout(() => tui.requestRender(), ARM_MS);
    const component = new PermissionPrompt(request, theme, finish);
    const redraw = () => { if (!ended && !component.armed) { clearTimeout(arm); arm = setTimeout(() => tui.requestRender(), ARM_MS); } tui.requestRender(); };
    signal?.addEventListener("abort", abort, { once: true }); if (signal?.aborted) abort();
    return { get focused() { return component.focused; }, set focused(value: boolean) { component.focused = value; },
      invalidate: () => component.invalidate(), handleInput(data) { component.handleInput(data); redraw(); }, handleMouse(event) { const result = component.handleMouse({ ...event, y: event.y - 1 }); redraw(); return result; }, render(width) {
      const border = theme.getThinkingBorderColor(pi.getThinkingLevel())("─".repeat(width));
      const lines = component.renderContent(overlay ? Math.max(1, width - 2) : width, Math.max(5, Math.floor(tui.terminal.rows * .8)) - 2);
      return overlay ? painter(theme, true).box(lines, width, lines.length + 2, { tone: "accent" }) : [border, ...lines, border];
    } };
  }, overlay ? { overlay: true, overlayOptions: { width: "85%", maxHeight: "90%" } } : undefined);
}
