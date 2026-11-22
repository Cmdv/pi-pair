/** Scoped activity adapters: shared main-lane regions and the legacy trailing row; never durable history. */
import { safeText } from "../theme/paint.ts";
import { pageKey } from "../../app/requests/routing.ts";
import { ownsView, showsItem, workDetail, type Ctx, type Nav, type State } from "../shell/state.ts";
import { ActivityRegion, type ActivityMessage, type ActivityStatus } from "../components/activity.ts";
import type { Sheet } from "../components/sheet.ts";

function visibleKeys(c: Ctx): string[] {
	const { s } = c;
	// A Work task's page shows its Work and Learning conversations together, in either mode.
	return s.place === "learn" || s.place === "work" && workDetail(c) ? ["work", "learn"]
		: s.place === "work" && showsItem(c) ? ["route"] : (s.place === "plan" && showsItem(c) || s.place === "task") ? [pageKey(s.place, s.task)] : [];
}
function visibleRun(c: Ctx) {
	const { shell, ctx } = c, run = shell.runs.serving;
	if (!run?.open || !visibleKeys(c).includes(run.home.key) || run.scope.subject !== shell.subject) return;
	if ((run.home.key === "work" || run.home.key === "learn") && run.scope.task !== shell.selectedTask(ctx.cwd)?.id) return;
	return run;
}
const fallback = (run: NonNullable<ReturnType<typeof visibleRun>>) => run.codeCheck ? "Checking your saved code…" : run.scope.write ? "Writing the next step…" : "Working…";
export function liveActivity(c: Ctx): string | undefined {
	const run = visibleRun(c); if (!run) return;
	const text = c.shell.conversation.activity(run.home, run.scope, c.ctx.cwd)?.text ?? fallback(run);
	// Tool arguments may contain terminal controls or multiline commands; display only one safe line.
	return safeText(text).replace(/\s+/g, " ").trim();
}

function visibleFailure(c: Ctx) {
	const scope = visibleRun(c)?.scope ?? c.shell.scopeFor(c.ctx.cwd, { key: pageKey(c.s.place, c.s.task), place: c.s.place, label: "Activity" }, "progress");
	return c.shell.conversation.failure(visibleKeys(c), scope, c.ctx.cwd);
}
/** Plan tasks show one scrollable summary instead of reserving a padded Activity region. Keep its detail and error scope identical. */
export function planTaskActivity(c: Ctx) {
	if (!ownsView(c)) return { text: undefined, items: [], failure: undefined };
	const run = visibleRun(c);
	return { text: liveActivity(c), items: run ? c.shell.conversation.activities(run.home, run.scope, c.ctx.cwd) : [], failure: visibleFailure(c)?.text };
}
/** Open only a still-visible, owned failure. The snapshot remains readable if the model finishes meanwhile. */
export function openActivityError(c: Ctx, nav: Pick<Nav, "modal">): boolean {
	if (!usesActivityRegion(c) || c.s.modal || c.s.error) return false;
	const failure = visibleFailure(c);
	if (!failure) return false;
	const detail = c.shell.conversation.inspectFailure(failure.id, failure.scope, c.ctx.cwd);
	if (!detail) return false;
	const prompt = c.s.prompt;
	c.s.prompt = false;
	nav.modal({ kind: "choice", title: "Tool error", text: detail.text, reading: true, toolError: detail.label,
		options: [["Close", () => {}]], close: () => { detail.resume(); c.s.prompt = prompt; } });
	return true;
}

/** Live Activity and idle Next guidance: in the main lane, never inside a collapsible pane. */
export function usesActivityRegion(c: Ctx): boolean {
	return ownsView(c) && (c.s.place === "plan" && showsItem(c) || c.s.place === "task"
		|| (c.s.place === "work" || c.s.place === "learn") && showsItem(c));
}
export type ActivityOutline = { key: string; steps: readonly { id: string; title: string; current: boolean; done: boolean; available: boolean }[]; open: (id: string) => unknown };
const regions = new WeakMap<State, { key: string; region: ActivityRegion }>();
export const activityAnimating = (s: State) => regions.get(s)?.region.animating() ?? false;
export function mountActivity(c: Ctx, sheet: Sheet, nav: Nav, status?: ActivityStatus, outline?: ActivityOutline): void {
	if (!usesActivityRegion(c)) return;
	const key = JSON.stringify([c.ctx.cwd, c.shell.subject, c.s.place, c.s.task, c.shell.selection]);
	let saved = regions.get(c.s);
	if (saved?.key !== key) { saved = { key, region: new ActivityRegion() }; regions.set(c.s, saved); }
	const region = saved.region, run = c.s.ask ? undefined : visibleRun(c);
	// Next clears as soon as a prompt is sent, including pending/queued requests, not when its reply arrives.
	const paused = c.ctx.isIdle() && !c.shell.runs.serving?.open && !c.shell.runs.pending.some((pending) => pending.open) && !c.shell.queue.length;
	if (!paused) { status = undefined; outline = undefined; }
	const items: ActivityMessage[] = run ? c.shell.conversation.activities(run.home, run.scope, c.ctx.cwd).map(({ id, text, state }) => ({ id, text, state })) : [];
	if (run && !items.length) items.push({ id: `phase:${run.id}`, text: fallback(run) });
	const failure = visibleFailure(c);
	const warning = failure ? `⚠ d Details · ${failure.text.replace(/…$/, "")} failed` : undefined;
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
		const lines = region.render({ theme: c.t, p: c.p, width, maxRows, active: !!run, items, warning, warningTime: failure?.time,
			status: status && outline ? { ...status, expanded: state?.open, focused: c.s.sel[c.s.place] === id && !c.s.prompt && !c.s.chatFocus,
				details: controls.map((control) => ({ text: control.text, disabled: control.disabled, focused: c.s.sel[c.s.place] === control.id && !c.s.prompt && !c.s.chatFocus })) } : status });
		sheet.activityRects = [];
		if (failure && region.warningRow >= 0) sheet.activityRects.push({ id: "activity:error", x: 0, y: region.warningRow, w: width, h: 1, region: "page", key: "d", act: () => openActivityError(c, nav) });
		if (outline && region.layout.status >= 0) sheet.activityRects.push({ id, x: 0, y: region.layout.status, w: width, h: 1, region: "page", act: toggle, expand: toggle, dropdown: true });
		controls.slice(0, region.layout.detailRows).forEach((control, i) => { if (!control.disabled) sheet.activityRects!.push({ id: control.id, x: 0, y: region.layout.details + i, w: width, h: 1, region: "page", act: control.act }); });
		return lines;
	};
}
