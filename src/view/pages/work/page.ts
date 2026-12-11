/** A task list, task workspace and task-specific side panel. */
import { taskCompleted } from "../../../core/work/status.ts";
import { approved } from "../../../core/plans/plan.ts";
import type { PlanRecord, WorkRecord } from "../../../core/storage/model.ts";
import { historyFor, nextStepsAfter } from "../../../core/work/history.ts";
import { WORK_TASK, contextTask } from "../../../app/workspace/queries.ts";
import { eligibility } from "../../../core/work/lifecycle.ts";
import type { Sheet } from "../../components/sheet.ts";
import { foreignWork, ownsView, showsItem, subjectOf, workDetail, type Ctx, type Nav } from "../../shell/state.ts";
import { actualShell, isPresentation, presentWork, presentedPlan, presentedRecord } from "../../shell/presentation.ts";
import { taskView, type Step } from "../../components/task-layout.ts";
import { taskFooter } from "../learning/page.ts";
import { manageMenu } from "../../components/dialog.ts";
import { conversation } from "../../conversation/conversation.ts";
import { cardsView, selectedPage, workCardsOf } from "./cards.ts";

export const workBusy = ({ ctx, shell }: Ctx) => !ctx.isIdle() || [shell.runs.serving, ...shell.runs.pending].some((run) => run?.open) || shell.queue.length > 0;

export function workActions(c: Ctx, busy = workBusy(c)): string[] {
	const { shell, ctx } = c, entry = subjectOf(c), task = shell.selectedTask(ctx.cwd);
	if (!entry || !ownsView(c) && !isPresentation(shell)) return [];
	const record = presentedRecord(shell, ctx.cwd, entry.id);
	const work = shell.work(ctx.cwd), progress = work.progress[task?.id ?? WORK_TASK], model = shell.settings(ctx.cwd).driver === "model";
	const reports = historyFor(work, "work", task?.id).filter((item) => item.kind === "message" && item.who === "Model" && !item.workCard && item.report);
	// Both drivers review recorded changes in the Interval panel beside the conversation, not through a page-bar action.
	if (busy) return [];
	if (record.status === "finished") return ["Reopen work"];
	if (taskCompleted(record, task?.id)) return ["Reopen task", ...(!openTaskWarning(record, entry.onPlan ? presentedPlan(shell, ctx.cwd, entry.id) : undefined) ? ["Finish Work"] : [])];
	if (entry.onPlan && task && !approved(task)) return ["View task plan"];
	const context = record.contexts[record.selectedContextId], plan = entry.onPlan ? presentedPlan(shell, ctx.cwd, entry.id) : undefined;
	const unavailable = eligibility(record, { ...context, participates: true }, plan, model ? "implement" : "guide");
	// An earlier task handback keeps acceptance available; it never grants model/tool authority.
	const handedBack = progress?.outcome === "ready" || reports.some((item) => item.report!.status !== "blocked");
	const finish = task ? ["Complete task"] : [openTaskWarning(record, plan) ? "Finish Work…" : "Finish Work"];
	if (unavailable) return handedBack && task ? finish : [];
	if (!progress?.started && !handedBack) return task ? ["Start task"] : [];
	if (handedBack) return finish;
	if (model) return [];
	return [...(workCardsOf(c).some((card) => card.kind === "guidance" && !card.done) ? ["Check my changes"] : []), ...finish];
}
/** Status of the displayed Work destination, independent of the chat scroll position. */
export function workStatus(c: Ctx): string | undefined {
	if (!workDetail(c) || !isPresentation(c.shell) && !ownsView(c)) return undefined;
	return c.shell.label(c.ctx.cwd);
}
/** Only Start gets an explicit interrupt choice. Browsing itself cannot change execution. */
export function canStartElsewhere(c: Ctx) {
	const shell = actualShell(c.shell), run = shell.runs.serving, target = c.s.browseTask;
	return !!target && !foreignWork(c) && !!run?.open && shell.subject === target.workId && run.scope.workId === target.workId && target.id !== run.scope.task && !shell.queue.length && !shell.runs.pending.some((item) => item.open);
}
export type TaskState = "done" | "current" | "open" | "locked";
/** Use the same completion state for the overview, Finish button and confirmation. */
function taskProgress(record: WorkRecord) {
	const progress = new Map(Object.values(record.contexts).map((context) => [contextTask(context), context.progress]));
	return {
		done: (task: { id: string }) => taskCompleted(record, task.id),
		begun: (task: { id: string }) => (progress.get(task.id) ?? "idle") !== "idle",
	};
}
export function openTaskWarning(record: WorkRecord, plan?: PlanRecord): string | undefined {
	const { done } = taskProgress(record), names = (plan?.tasks ?? record.outline ?? []).filter((task) => !done(task)).map((task) => task.name);
	return names.length ? `${new Intl.ListFormat("en").format(names)} ${names.length === 1 ? "isn't" : "aren't"} done.` : undefined;
}
/** Learning suggests Plan order; every task remains available for passive browsing. */
export function taskStates(c: Pick<Ctx, "shell" | "ctx">): { task: ReturnType<Ctx["shell"]["load"]>["tasks"][number]; state: TaskState }[] {
	const { shell, ctx } = c, entry = shell.entry(ctx.cwd);
	if (entry?.kind !== "work") return [];
	const plan = shell.load(ctx.cwd);
	const record = presentedRecord(shell, ctx.cwd, entry.id), learning = record.profile.learning.enabled;
	const { done, begun } = taskProgress(record);
	const current = plan.tasks.find((task) => !done(task) && begun(task) && task.id === shell.selection) ?? plan.tasks.find((task) => !done(task) && (!entry.onPlan || approved(task)));
	const at = current ? plan.tasks.indexOf(current) : -1;
	return plan.tasks.map((task, i) => ({ task, state: done(task) ? "done" : task === current ? "current" : learning && at >= 0 && i > at && !begun(task) && task.id !== shell.selection ? "locked" : "open" }));
}
/** The suggested explicit start action, and whether its task has begun. */
export function nextUp(c: Pick<Ctx, "shell" | "ctx">) {
	const { shell, ctx } = c, entry = shell.entry(ctx.cwd), current = taskStates(c).find((item) => item.state === "current")?.task;
	if (!current || entry?.kind !== "work") return undefined;
	const record = presentedRecord(shell, ctx.cwd, entry.id), context = Object.values(record.contexts).find((item) => contextTask(item) === current.id);
	const learning = record.profile.learning.enabled && context?.focus !== "build", begun = !!context && context.progress !== "idle";
	return { task: current, learning, begun, action: begun ? undefined : learning ? "Start learning" : "Start task" };
}
/** A command opens task-list discussion separately from task delivery and Learning. */
export function taskListPage(c: Ctx, nav: Nav): Sheet {
	if (!ownsView(c)) c = presentWork(c);
	const sheet = conversation(c, nav, ["work", "learn"], c.w, null, "Discuss changes to the task list in the prompt.", true,
		{ note: "This is task-list discussion, not task delivery. New Plan tasks still require an explicit addition request; existing Plan changes belong in its Plan discussion." });
	sheet.head = [` ${c.p.bold(c.p.fg("pageHeading", "Task-list changes"))}`];
	sheet.chat = true; sheet.bottom = true;
	return sheet;
}
/** Lifecycle actions live behind one shared menu. */
export function manage(c: Ctx, nav: Nav) {
	const entry = subjectOf(c)!, shell = actualShell(c.shell), busy = workBusy({ ...c, shell });
	const record = presentedRecord(c.shell, c.ctx.cwd, entry.id), plan = entry.planId ? presentedPlan(c.shell, c.ctx.cwd, entry.planId) : undefined;
	nav.modal(manageMenu("Work", entry.title, !foreignWork(c) && shell.subject === entry.id, busy, entry.status === "finished", !!openTaskWarning(record, plan),
		(action) => nav.work(({ Leave: "Leave", Finish: "Finish Work", Reopen: "Reopen work", Delete: "Delete work" })[action])));
}
export function workPage(c: Ctx, nav: Nav): Sheet {
	if (!showsItem(c)) throw new Error("Choose a Work on Home first.");
	if (!ownsView(c)) c = presentWork(c);
	const cards = cardsView(c, nav);
	const step = cards?.step ?? workStep(c, nav), work = c.shell.work(c.ctx.cwd), task = c.shell.selectedTask(c.ctx.cwd), available = workActions(c);
	const report = historyFor(work, "work", task?.id).findLast((entry) => entry.report);
	if (report && report.workCard === cards?.content.card && !workBusy(c) && !taskCompleted(work, task?.id) && subjectOf(c)!.open
		&& !available.some((label) => ["Reopen work", "View task plan"].includes(label)) && nextStepsAfter(work, task?.id, report.id, report.report?.nextSteps)) step.handback = report.id;
	const footer = cards?.footer ?? taskFooter(c, nav, "work");
	if (!cards) {
		const page = selectedPage(c);
		if (page?.cards?.length) {
			const at = footer.labels.indexOf("Manage Work"), act = footer.act;
			footer.labels.splice(at < 0 ? footer.labels.length : at, 0, "See cards");
			footer.keys = { ...footer.keys, "See cards": "o" };
			footer.act = (label) => label === "See cards" ? nav.cards(page.id) : act(label);
		}
	}
	if (!foreignWork(c) && !cards) {
		const act = footer.act;
		footer.labels.unshift("Review working tree");
		footer.keys = { ...footer.keys, "Review working tree": "g" };
		footer.act = (label) => label === "Review working tree" ? nav.reviewWorkingTree?.() : act(label);
	}
	return taskView(c, nav, "work", step, footer, cards?.content);
}
/** Task actions stay on the page bar; brief guidance belongs to the chat, never a Next block. */
function workStep(c: Ctx, nav: Nav): Step {
	const allowed = workActions(c), labels = workActions(c, false), busy = workBusy(c), has = (label: string) => allowed.includes(label);
	const finishReady = has("Reopen task") && has("Finish Work");
	const chatNote = has("Reopen work") ? "Choose Continue Work if you want to make more changes."
		: has("View task plan") ? "Accept its outline and brief before starting. Choose Consult task Plan to review it."
		: finishReady ? "All tasks are done. Choose Finish Work, or Reopen task to make more changes."
		: has("Reopen task") ? "Choose another task, or Reopen task to make more changes."
		: has("Check my changes") ? "Write and save your code, then choose Check my changes. Ask here if you are stuck." : undefined;
	const checkReason = actualShell(c.shell).editor.unavailable("buffer_state");
	return { title: "", lines: [], hideStatus: true, chatNote, labels, reasons: { "Check my changes": checkReason, ...(busy && labels.includes("Start task") ? { "Start task": "Begin task once Pi has finished the current request." } : {}) }, disabled: labels.filter((label) => !allowed.includes(label) || label === "Check my changes" && !!checkReason),
		ready: finishReady ? "Finish Work" : undefined, keys: { "Start task": "b" }, act: (label) => nav.work(label === "Finish Work…" ? "Finish Work" : label) };
}
