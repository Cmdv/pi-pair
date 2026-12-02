/** Scoped activity adapters: shared main-lane regions and the legacy trailing row; never durable history. */
import { safeText } from "../theme/paint.ts";
import { stripTerminalSequences, truncateToWidth } from "@earendil-works/pi-tui";
import { pageKey } from "../../app/requests/routing.ts";
import { initialOutlineReady } from "../../core/plans/plan.ts";
import { sameActivityDestination } from "../../app/conversation.ts";
import type { Scope } from "../../app/requests/run.ts";
import { actualShell } from "../shell/presentation.ts";
import { foreignWork, planOf, subjectOf, showsItem, workDetail, type Ctx, type Nav, type State } from "../shell/state.ts";
import { ActivityRegion, errorAction, mountLiveActivityStrip, warningLine, type ActivityMessage } from "../components/activity.ts";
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
	const scope = destination(c); if (!scope) return undefined;
	const run = actualShell(c.shell).runs.serving;
	return run?.open && !run.controller.signal.aborted && visibleKeys(c).includes(run.home.key) && sameActivityDestination(run.scope, scope) ? run : undefined;
}
const fallback = (run: NonNullable<ReturnType<typeof visibleRun>>) => run.codeCheck ? "Checking your saved code…" : run.scope.write ? "Writing the next step…" : "Working…";
export function liveActivity(c: Ctx): string | undefined {
	const run = visibleRun(c); if (!run) return;
	const text = actualShell(c.shell).conversation.activity(run.home, run.scope, c.ctx.cwd)?.text ?? fallback(run);
	// Tool arguments may contain terminal controls or multiline commands; display only one safe line.
	return safeText(text).replace(/\s+/g, " ").trim();
}

function visibleFailure(c: Ctx) {
	const scope = destination(c), failure = scope && actualShell(c.shell).conversation.failure(visibleKeys(c), scope, c.ctx.cwd);
	// Keep the failed call in history, but don't present it as a current interruption after a successful outline retry.
	return failure?.scope?.step === "outline" && scope?.planId && subjectOf(c)?.kind === "plan" && planOf(c).initialOutline === "ready" ? undefined : failure;
}
/** Resolve by displayed destination, not by whichever request happens to be serving now. */
export function planActivity(c: Ctx) {
	const scope = destination(c), convo = c.shell.conversation, failure = visibleFailure(c);
	const error = failure && convo.inspectFailure(failure.id, failure.scope, c.ctx.cwd);
	const savedNotice = scope?.planId ? c.shell.planningRecovery.get(c.ctx.cwd, scope.planId, scope.task) : undefined;
	// Older versions persisted a failed outline even after the final ready write. Task failures are independent.
	const recorded = savedNotice?.kind === "outline" && planOf(c).initialOutline === "ready" ? undefined : savedNotice;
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
export function openActivityError(c: Ctx, nav: Pick<Nav, "modal">, request?: Scope): boolean {
	if (!usesActivityRegion(c) || c.s.modal || c.s.error) return false;
	const failure = visibleFailure(c);
	if (request && failure?.scope !== request) return false;
	const plan = wholePlan(c) ? planActivity(c) : undefined;
	const detail = plan?.error ? { text: [plan.summary, plan.saved, plan.error].filter(Boolean).join("\n"), label: plan.label!, dismiss: plan.dismiss } : failure && actualShell(c.shell).conversation.inspectFailure(failure.id, failure.scope, c.ctx.cwd);
	if (!detail) return false;
	const prompt = c.s.prompt;
	c.s.prompt = false;
	nav.modal({ kind: "choice", helpTopic: c.s.place === "work" || c.s.place === "learn" ? "dialog:work-error" : undefined, title: failure ? "Tool error" : "Activity details", text: detail.text, reading: true, toolError: detail.label,
		options: [["Dismiss", detail.dismiss], ["Close", () => {}]], close: () => { c.s.prompt = prompt; } });
	return true;
}

/** Request progress and scoped failure details share the main lane, never a collapsible pane. */
export function usesActivityRegion(c: Ctx): boolean {
	return !foreignWork(c) && !c.s.previewProject && (c.s.place === "plan" && showsItem(c) || c.s.place === "task"
		|| (c.s.place === "work" || c.s.place === "learn") && showsItem(c));
}
const regions = new WeakMap<State, { key: string; region: ActivityRegion }>();
/** A captured request keeps its consumed-feed cursor across questions and page detours. */
const feeds = new WeakMap<Scope, ActivityRegion>();
export const activityAnimating = (s: State) => regions.get(s)?.region.animating() ?? false;
/** Stop repainting an unmounted feed without discarding a running request's position. */
export function unmountActivity(s: State): void { regions.delete(s); }
export function mountActivity(c: Ctx, sheet: Sheet, nav: Nav, build?: { scope: string }): void {
	if (!usesActivityRegion(c)) return unmountActivity(c.s);
	const key = JSON.stringify([c.ctx.cwd, c.shell.subject, c.s.place, c.s.task, c.shell.selection]);
	const owner = visibleRun(c), run = c.s.ask ? undefined : owner, failure = visibleFailure(c);
	if (!run) {
		// Stopping progress never acknowledges a failure. Plan recovery already has inline page controls.
		unmountActivity(c.s);
		if (!failure || wholePlan(c)) return;
		sheet.activityMinRows = 1;
		sheet.activity = (width, maxRows) => {
			const action = errorAction(sheet);
			sheet.activityRects = maxRows > 0 ? [{ ...action, x: 0, y: 0, w: width, h: 1, region: "page", act: () => openActivityError(c, nav, failure.scope) }] : [];
			return maxRows > 0 ? [warningLine(c.p, width, `${failure.text.replace(/…$/, "")} failed`, action.key)] : [];
		};
		return;
	}
	const region = feeds.get(run.scope) ?? new ActivityRegion();
	feeds.set(run.scope, region); regions.set(c.s, { key, region });
	const items: ActivityMessage[] = actualShell(c.shell).conversation.activities(run.home, run.scope, c.ctx.cwd).map(({ id, text, state }) => ({ id, text, state }));
	if (!items.length) items.push({ id: `phase:${run.id}`, text: fallback(run) });
	if (build) return buildActivity(c, sheet, nav, region, run, items, build.scope);
	const plan = wholePlan(c) ? planActivity(c) : undefined;
	const warning = plan?.error ? "Outline hit a problem; drafts and answers are kept." : failure ? `${failure.text.replace(/…$/, "")} failed` : undefined;
	sheet.activityMinRows = warning ? 1 : 0;
	sheet.activity = (width, maxRows) => {
		const action = errorAction(sheet);
		const lines = region.render({ theme: c.t, p: c.p, width, maxRows, active: true, items, warning, warningKey: action.key });
		sheet.activityRects = region.warningRow >= 0 ? [{ ...action, x: 0, y: region.warningRow, w: width, h: 1, region: "page", act: () => openActivityError(c, nav) }] : [];
		return lines;
	};
}
/** Build Details belongs to this run. A later request in the same task doesn't inherit its failure cue. */
function buildActivity(c: Ctx, sheet: Sheet, nav: Nav, region: ActivityRegion, run: NonNullable<ReturnType<typeof visibleRun>>, items: ActivityMessage[], scope: string) {
	const { p } = c, latest = visibleFailure(c), failure = latest?.scope === run.scope ? latest : undefined;
	const used = new Set([...sheet.rects, ...sheet.fixed?.rects ?? []].map((rect) => rect.key));
	const name = ["Details", "Activity details", "Failure details", "Unfinished activity"].find((name) => !used.has(name[0].toLowerCase()))!;
	const details = () => {
		if (visibleRun(c) !== run) return;
		if (failure && openActivityError(c, nav, run.scope)) return;
		const steps = actualShell(c.shell).conversation.steps(visibleKeys(c), run.scope, c.ctx.cwd, "request");
		const glyph = (state?: string) => state === "error" ? "!" : state === "running" ? "⠸" : state === "cancelled" ? "○" : "✓";
		nav.modal({ kind: "choice", helpTopic: "dialog:work-activity", title: `Request details · ${scope}`, reading: true, options: [["Close", () => {}]],
			text: ["Snapshot · captured while Pi was working.", "", ...steps.length ? steps.map((step) => `${glyph(step.state)} ${safeText(step.text)}`) : ["No steps in this request yet."]].join("\n") });
	};
	mountLiveActivityStrip(sheet, p, { label: name, act: details }, failure && `${failure.text.replace(/…$/, "")} failed`, (width, room) => {
		const inner = region.render({ theme: c.t, p, width, maxRows: room + 2, active: true, items }).slice(1, -1).filter((row) => stripTerminalSequences(row).trim());
		if (!inner.length) inner.push(` ${p.fg("muted", truncateToWidth(fallback(run), Math.max(1, width - 2), "…"))}`);
		return inner;
	});
}
