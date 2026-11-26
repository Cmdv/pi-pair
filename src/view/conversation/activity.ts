/** Scoped activity adapters: shared main-lane regions and the legacy trailing row; never durable history. */
import { fitTo, safeText, wrap, type Tone } from "../theme/paint.ts";
import { stripTerminalSequences, truncateToWidth } from "@earendil-works/pi-tui";
import { isLabel, stateMark } from "../components/status.ts";
import { pageKey } from "../../app/requests/routing.ts";
import { initialOutlineReady } from "../../core/plans/plan.ts";
import { sameActivityDestination } from "../../app/conversation.ts";
import type { Scope } from "../../app/requests/run.ts";
import { actualShell } from "../shell/presentation.ts";
import { foreignWork, planOf, subjectOf, showsItem, workDetail, type Ctx, type Nav, type Rect, type State } from "../shell/state.ts";
import { ActivityRegion, type ActivityMessage, type ActivityStatus } from "../components/activity.ts";
import type { Sheet } from "../components/sheet.ts";

const wholePlan = (c: Ctx) => c.s.place === "plan" || c.s.place === "task" && subjectOf(c)?.kind === "plan" && !!subjectOf(c)?.planId && !initialOutlineReady(planOf(c));
function visibleKeys(c: Ctx): string[] {
	const { s } = c;
	if (s.place === "task") return subjectOf(c)?.kind === "plan" ? wholePlan(c) ? ["plan"] : [pageKey(s.place, s.task)] : [];
	if (!showsItem(c)) return [];
	if (s.place === "plan") return ["plan"];
	// A Work task shows both conversations; the overview also hosts learning setup.
	return s.place === "work" && !workDetail(c) ? ["route", "work", "learn"] : ["work", "learn"];
}
function destination(c: Ctx): Scope | undefined {
	if (foreignWork(c) || c.s.previewProject || !visibleKeys(c).length) return;
	const item = subjectOf(c); if (!item) return;
	if (item.kind === "plan") return { subject: item.id, planId: item.id, task: wholePlan(c) ? undefined : c.s.task };
	const work = c.shell.work(c.ctx.cwd);
	return { subject: item.id, workId: item.id, planId: item.planId, contextId: work.origin?.contextId, task: work.selection };
}
function visibleRun(c: Ctx) {
	const scope = destination(c); if (!scope) return;
	const run = actualShell(c.shell).runs.serving;
	if (run?.open && !run.controller.signal.aborted && visibleKeys(c).includes(run.home.key) && sameActivityDestination(run.scope, scope)) return run;
}
const fallback = (run: NonNullable<ReturnType<typeof visibleRun>>) => run.codeCheck ? "Checking your saved code…" : run.scope.write ? "Writing the next step…" : "Working…";
export function liveActivity(c: Ctx): string | undefined {
	const run = visibleRun(c); if (!run) return;
	const text = actualShell(c.shell).conversation.activity(run.home, run.scope, c.ctx.cwd)?.text ?? fallback(run);
	// Tool arguments may contain terminal controls or multiline commands; display only one safe line.
	return safeText(text).replace(/\s+/g, " ").trim();
}

function visibleFailure(c: Ctx) {
	const scope = destination(c); return scope && actualShell(c.shell).conversation.failure(visibleKeys(c), scope, c.ctx.cwd);
}
/** Resolve by displayed destination, not by whichever request happens to be serving now. */
export function planActivity(c: Ctx) {
	const scope = destination(c), convo = c.shell.conversation, failure = visibleFailure(c);
	const error = failure && convo.inspectFailure(failure.id, failure.scope, c.ctx.cwd);
	const recorded = scope?.planId ? c.shell.planningRecovery.get(c.ctx.cwd, scope.planId, scope.task) : undefined;
	// Pair the settlement with its own failed call, without acknowledging another request's interruption.
	const notice = !error || recorded?.detail === error.text || recorded?.scope && recorded.scope === failure?.scope ? recorded : undefined;
	const dismiss = () => {
		error?.dismiss();
		if (notice && scope?.planId && c.shell.planningRecovery.get(c.ctx.cwd, scope.planId, scope.task) === notice) c.shell.planningRecovery.dismiss(c.ctx.cwd, scope.planId, scope.task);
	};
	const reason = notice?.reason === "unfinished" ? "incomplete" : notice?.reason;
	const summary = notice && `${notice.kind === "outline" ? "Initial outlining" : `Task ${notice.task} drafting`} ${reason}`;
	const interrupted = !error && reason === "stopped";
	const tasks = notice?.kind === "outline" ? planOf(c).tasks : undefined, drafts = tasks?.filter((task) => task.text.trim()).length ?? 0;
	const saved = tasks && `Saved: ${tasks.length} task${tasks.length === 1 ? "" : "s"}, ${drafts} draft text${drafts === 1 ? "" : "s"}.`;
	return { running: liveActivity(c), steps: scope?.task ? convo.steps(visibleKeys(c), scope, c.ctx.cwd) : [], error: error?.text ?? notice?.detail,
		label: error?.label ?? summary, summary, saved, interrupted, dismiss };
}
/** Open only a still-visible, owned failure. The snapshot remains readable if the model finishes meanwhile. */
export function openActivityError(c: Ctx, nav: Pick<Nav, "modal">): boolean {
	if (!usesActivityRegion(c) || c.s.modal || c.s.error) return false;
	const failure = visibleFailure(c);
	const plan = wholePlan(c) ? planActivity(c) : undefined;
	const detail = plan?.error ? { text: [plan.summary, plan.saved, plan.error].filter(Boolean).join("\n"), label: plan.label!, dismiss: plan.dismiss } : failure && actualShell(c.shell).conversation.inspectFailure(failure.id, failure.scope, c.ctx.cwd);
	if (!detail) return false;
	const prompt = c.s.prompt;
	c.s.prompt = false;
	nav.modal({ kind: "choice", title: failure ? "Tool error" : "Activity details", text: detail.text, reading: true, toolError: detail.label,
		options: [["Dismiss", detail.dismiss], ["Close", () => {}]], close: () => { c.s.prompt = prompt; } });
	return true;
}

/** Live Activity and idle Next guidance: in the main lane, never inside a collapsible pane. */
export function usesActivityRegion(c: Ctx): boolean {
	return !foreignWork(c) && !c.s.previewProject && (c.s.place === "plan" && showsItem(c) || c.s.place === "task"
		|| (c.s.place === "work" || c.s.place === "learn") && showsItem(c));
}
export type ActivityOutline = { key: string; steps: readonly { id: string; title: string; current: boolean; done: boolean; available: boolean }[]; open: (id: string) => unknown };
/** Build's fixed panel: what SCOPE (a task's name, or "Work") is doing, its LABEL (the state table's word) and what to do next. */
export type FixedActivity = { scope: string; label?: string; guidance?: string };
/** Build's Activity is always the last six rows of the centre: top and bottom rules with four rows between them. */
export const BUILD_ACTIVITY_ROWS = 6;
const idleHead = (label: string, scope: string) => label === "Ready for review" ? "Changes ready for your review" : label === "Waiting for you" ? "Waiting for you"
	: label === "Running" ? `${scope}: working` : `${scope}: ${label.toLowerCase()}`;
const regions = new WeakMap<State, { key: string; region: ActivityRegion }>();
/** A captured request keeps its consumed-feed cursor across questions and page detours. */
const feeds = new WeakMap<Scope, ActivityRegion>();
export const activityAnimating = (s: State) => regions.get(s)?.region.animating() ?? false;
export function mountActivity(c: Ctx, sheet: Sheet, nav: Nav, status?: ActivityStatus, outline?: ActivityOutline, fixed?: FixedActivity): void {
	if (!usesActivityRegion(c)) return;
	const key = JSON.stringify([c.ctx.cwd, c.shell.subject, c.s.place, c.s.task, c.shell.selection]);
	const owner = visibleRun(c), saved = regions.get(c.s);
	const region = owner ? feeds.get(owner.scope) ?? new ActivityRegion() : saved?.key === key ? saved.region : new ActivityRegion();
	if (owner) feeds.set(owner.scope, region);
	regions.set(c.s, { key, region });
	const run = c.s.ask ? undefined : owner;
	// Next clears as soon as a prompt is sent, including pending/queued requests, not when its reply arrives.
	const idle = c.ctx.isIdle() && !c.shell.runs.serving?.open && !c.shell.runs.pending.some((pending) => pending.open) && !c.shell.queue.length;
	if (!idle) { status = undefined; outline = undefined; }
	const items: ActivityMessage[] = run ? actualShell(c.shell).conversation.activities(run.home, run.scope, c.ctx.cwd).map(({ id, text, state }) => ({ id, text, state })) : [];
	if (run && !items.length) items.push({ id: `phase:${run.id}`, text: fallback(run) });
	const plan = wholePlan(c) ? planActivity(c) : undefined, label = plan?.label ?? visibleFailure(c)?.text;
	const retry = !!plan?.error && idle && !!subjectOf(c)?.open;
	const used = new Set([...sheet.rects, ...sheet.fixed?.rects ?? []].map((rect) => rect.key));
	const detailsLabel = plan ? "Details" : ["Details", "Activity details", "Failure details", "Unfinished activity"].find((name) => !used.has(name[0].toLowerCase()))!;
	const detailsKey = detailsLabel[0].toLowerCase();
	const warning = label ? plan?.error ? `⚠ ${retry ? "t Try again · " : ""}d Details · ${idle ? "Outline didn't finish" : "Outline hit a problem"}; drafts and answers are kept.` : `⚠ ${detailsKey} ${detailsLabel} · ${label.replace(/…$/, "")} failed` : undefined;
	if (fixed) return fixedActivity(c, sheet, nav, region, run, items, fixed, detailsKey, detailsLabel);
	sheet.activityMinRows = status?.text.trim() ? Math.min(6, 3 + (status.nextSteps?.length ?? 0)) : warning ? 1 : 0;
	sheet.activity = (width, maxRows) => {
		if (outline && c.s.nowSteps?.key !== outline.key) c.s.nowSteps = { key: outline.key, open: false, page: 0 };
		const state = c.s.nowSteps, toggle = () => { if (state) state.open = !state.open; }, id = "now:steps";
		const pageSize = Math.max(1, Math.min(4, maxRows - 7)), pages = outline ? Math.ceil(outline.steps.length / pageSize) : 0;
		if (state) state.page = Math.max(0, Math.min(state.page, pages - 1));
		const start = (state?.page ?? 0) * pageSize;
		const controls = outline && state?.open ? [
			...(pages > 1 ? [{ id: "now:page", text: `Steps ${start + 1}–${Math.min(start + pageSize, outline.steps.length)} / ${outline.steps.length} · next group`, disabled: false, act: () => { state.page = (state.page + 1) % pages; } }] : []),
			...outline.steps.slice(start, start + pageSize).map((step, i) => ({ id: `now-step:${step.id}`, text: `${step.done ? "✓" : step.current ? "▶" : "○"} ${start + i + 1}. ${step.title}`, disabled: !step.available, act: () => outline.open(step.id) })),
		] : [];
		const lines = region.render({ theme: c.t, p: c.p, width, maxRows, active: !!run, items, warning,
			status: status && outline ? { ...status, expanded: state?.open, focused: c.s.sel[c.s.place] === id && !c.s.prompt && !c.s.chatFocus,
				details: controls.map((control) => ({ text: control.text, disabled: control.disabled, focused: c.s.sel[c.s.place] === control.id && !c.s.prompt && !c.s.chatFocus })) } : status });
		sheet.activityRects = [];
		const warningLine = stripTerminalSequences(lines[region.warningRow] ?? ""), retryAt = warningLine.indexOf("t Try again"), detailsAt = warningLine.indexOf(`${detailsKey} ${detailsLabel}`);
		if (warning && region.warningRow >= 0) sheet.activityRects.push({ id: "activity:error", x: Math.max(0, detailsAt), y: region.warningRow, w: detailsAt >= 0 ? detailsLabel.length + 2 : width, h: 1, region: "page", key: detailsKey, label: detailsLabel, act: () => openActivityError(c, nav) });
		if (retry && region.warningRow >= 0 && retryAt >= 0) sheet.activityRects.push({ id: "activity:retry", x: retryAt, y: region.warningRow, w: Math.min(11, width - retryAt), h: 1, region: "page", key: "t", label: "Try again", act: () => nav.retryOutline?.() });
		if (outline && region.layout.status >= 0) sheet.activityRects.push({ id, x: 0, y: region.layout.status, w: width, h: 1, region: "page", act: toggle, expand: toggle, dropdown: true });
		controls.slice(0, region.layout.detailRows).forEach((control, i) => { if (!control.disabled) sheet.activityRects!.push({ id: control.id, x: 0, y: region.layout.details + i, w: width, h: 1, region: "page", act: control.act }); });
		return lines;
	};
}
/** Build's Activity never scrolls away or changes size: the running request's steps while it works, otherwise the goal's or
 * task's state and what to do next. A failure stays until you dismiss it in its details. The whole panel opens the details (d);
 * reading them never sends, retries or accepts anything. */
function fixedActivity(c: Ctx, sheet: Sheet, nav: Nav, region: ActivityRegion, run: ReturnType<typeof visibleRun>, items: ActivityMessage[], fixed: FixedActivity, key: string, name: string) {
	const { p } = c, failure = visibleFailure(c), scope = destination(c);
	const label = fixed.label && isLabel(fixed.label) ? fixed.label : "Not started";
	const details = () => {
		if (failure && openActivityError(c, nav)) return;
		const steps = scope ? actualShell(c.shell).conversation.steps(visibleKeys(c), scope, c.ctx.cwd) : [];
		const glyph = (state?: string) => state === "error" ? "!" : state === "running" ? "⠸" : state === "cancelled" ? "○" : "✓";
		nav.modal({ kind: "choice", title: `Activity · ${fixed.scope}`, reading: true, options: [["Close", () => {}]],
			text: [run ? "Working" : idleHead(label, fixed.scope), "", ...steps.length ? steps.map((step) => `${glyph(step.state)} ${safeText(step.text)}`) : ["No steps in this Pi session yet."]].join("\n") });
	};
	sheet.activityMinRows = 3;
	sheet.activity = (width, maxRows) => {
		const rows = Math.max(0, Math.min(BUILD_ACTIVITY_ROWS, maxRows)); if (!rows) return [];
		const top = p.fg("borderMuted", width > 12 ? `╌╌ Activity ${"╌".repeat(width - 12)}` : "╌".repeat(width)), bottom = p.fg("borderMuted", "╌".repeat(width));
		const text = Math.max(1, width - 2), room = BUILD_ACTIVITY_ROWS - 2;
		let inner: string[];
		if (run) {
			// The running request's own feed, without its rules: this panel draws them.
			// The feed reveals steps one at a time; until its first row opens, the panel says it is working rather than blinking empty.
			inner = region.render({ theme: c.t, p, width, maxRows: BUILD_ACTIVITY_ROWS, active: true, items }).slice(1, -1).filter((row) => stripTerminalSequences(row).trim());
			if (!inner.length) inner = [` ${p.fg("muted", truncateToWidth(fallback(run), text, "…"))}`];
			// A failed step stays in view, and says where its details are, while the request carries on.
			if (failure) inner = [...inner.slice(-(room - 1)), `${p.bold(p.fg("error", "!"))} ${p.fg("error", truncateToWidth(`${safeText(failure.text).replace(/…$/, "")} failed · ${key} ${name}`, text, "…"))}`];
			else if (inner.length < room) inner.push(`  ${p.fg("dim", truncateToWidth("Browsing never stops the model.", text - 1, "…"))}`);
		} else {
			const mark = stateMark(label), glyph = failure ? "!" : mark.glyph, tone: Tone = failure ? "error" : mark.tone;
			// A failure leads, but what to do next stays in view beneath it.
			const head = failure ? `${safeText(failure.text).replace(/…$/, "")} failed · ${key} ${name}` : idleHead(label, fixed.scope);
			const sub = fixed.guidance ?? (failure ? "Details shows what happened. Nothing retries by itself; ask again in the prompt."
				: label === "Not started" ? "Nothing has run yet." : "Progress is saved; the next action is on the bar.");
			inner = wrap(safeText(head).replace(/\s+/g, " "), text).slice(0, failure ? 1 : 2).map((row, i) => `${i ? "  " : `${p.bold(p.fg(tone, glyph))} `}${p.fg(failure ? "error" : "text", row)}`);
			const more = wrap(safeText(sub).replace(/\s+/g, " "), text), fits = room - inner.length;
			if (more.length > fits && fits > 0) more[fits - 1] = truncateToWidth(`${more[fits - 1]} …`, text, "…");
			inner.push(...more.slice(0, Math.max(0, fits)).map((row) => `  ${p.fg("muted", row)}`));
		}
		inner = inner.slice(-room);
		while (inner.length < room) inner.push("");
		const all = [top, ...inner.map((row) => fitTo(truncateToWidth(row, width, "…"), width)), bottom];
		const shown = rows >= BUILD_ACTIVITY_ROWS ? all : rows >= 3 ? [top, ...all.slice(1, rows - 1), bottom] : all.slice(0, rows);
		const rects: Rect[] = [{ id: "activity:details", x: 0, y: 0, w: width, h: shown.length, region: "page", mouseOnly: true, key, label: name, act: details }];
		sheet.activityRects = rects;
		return shown;
	};
}
