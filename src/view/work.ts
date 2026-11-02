/** Work library → task overview → full-width task conversation. */
import { approved } from "../core/plan.ts";
import { historyFor } from "../core/history.ts";
import { WORK_TASK, workRecord, planRecord } from "../core/runtime-store.ts";
import { eligibility } from "../core/lifecycle.ts";
import { SPIN, wrap, safeText, type Status } from "./paint.ts";
import { Sheet, cards, chips, section } from "./shared.ts";
import { ownsView, showsItem, subjectOf, workDetail, type Ctx, type Nav } from "./state.ts";
import { previewWork, workHeading, workPanels } from "./work-preview.ts";
import { pane } from "./conversation.ts";
import { placeList } from "./library.ts";
import { notesOf } from "./notes.ts";

export const workBusy = ({ ctx, shell }: Ctx) => !ctx.isIdle() || [shell.runs.serving, ...shell.runs.pending].some((run) => run?.open) || shell.queue.length > 0;

export function workActions(c: Ctx): string[] {
	const { shell, ctx } = c, entry = subjectOf(c), task = shell.selectedTask(ctx.cwd);
	if (!entry || !ownsView(c)) return [];
	const changes = shell.ledger.has(shell.taskKey(task?.id)), navigation = entry.onPlan ? ["Choose task", "View plan"] : [];
	if (workBusy(c)) return [...(changes ? ["View changes"] : []), ...navigation];
	if (!entry.open || task?.done) return [...(changes ? ["Review changes"] : []), task?.done ? "Reopen task" : "Reopen work", ...navigation];
	if (task && !approved(task)) return ["View task plan", ...navigation];
	const work = shell.work(ctx.cwd), progress = work.progress[task?.id ?? WORK_TASK], model = shell.settings(ctx.cwd).driver === "model";
	const record = workRecord(ctx.cwd, entry.id), context = record.contexts[record.selectedContextId], plan = entry.onPlan ? planRecord(ctx.cwd, entry.id) : undefined;
	const unavailable = eligibility(record, { ...context, participates: true }, plan, model ? "implement" : "guide");
	// Follow-up turns may be paused without undoing an earlier task handback. This exposes
	// the user's acceptance action only; saved reports never grant model/tool authority.
	const handedBack = progress?.outcome === "ready" || historyFor(work, "work", task?.id).some((item) =>
		item.kind === "message" && item.who === "Model" && !item.note && item.report?.status === "implemented");
	const finish = task ? "Mark task complete" : "Close work";
	if (unavailable) return [...(changes ? ["Review changes"] : []), ...(record.status === "paused" ? ["Resume work"] : record.status === "finished" ? ["Reopen work"] : plan?.closed ? ["Reopen plan"] : []), ...(handedBack && task ? [finish] : []), ...navigation];
	if (!progress?.started && !handedBack) return ["Write first prompt", ...navigation];
	if (handedBack) return [changes ? "Review changes" : "Check progress", "Continue", finish, ...navigation];
	if (model) return ["Continue", ...(changes ? ["View changes"] : []), ...navigation];
	return [notesOf(c).some((note) => note.kind === "guidance" && !note.done) ? "Check my changes" : "Check progress",
		...(changes ? ["View changes"] : []), "Continue", finish, ...navigation];
}
/** The prompt dock owns this status; it must not scroll away with the conversation. */
export function workStatus(c: Ctx): string | undefined {
	const { shell, ctx, s } = c, entry = subjectOf(c);
	if (!entry || !ownsView(c) || !(s.place === "notes" || workDetail(c))) return undefined;
	const task = shell.selectedTask(ctx.cwd);
	const waiting = entry.open && !shell.work(ctx.cwd).progress[task?.id ?? WORK_TASK]?.started && !shell.page(ctx.cwd, "work").some((item) => item.kind === "said" || item.kind === "request");
	return waiting ? "ready" : shell.label(ctx.cwd) ?? "not started";
}
function taskOverview(c: Ctx, nav: Nav): Sheet {
	const { p, w, shell, ctx } = c, entry = subjectOf(c)!, plan = shell.load(ctx.cwd), sheet = new Sheet();
	const done = plan.tasks.filter((task) => task.done).length, total = plan.tasks.length;
	workHeading(c, sheet, nav);
	sheet.add([` ${p.fg("text", `${total ? Math.round(done / total * 100) : 0}% complete`)}  ${p.meter(done, total, 10)}`,
		` ${p.fg("muted", `${done} of ${total} tasks complete`)}`, "",
		...wrap(p.fg("muted", safeText(plan.goal)), w - 2).map((line) => ` ${line}`), "",
		section(c, "Tasks", "Enter opens a task · Start or a prompt begins work")]);
	if (!total) sheet.add([` ${p.fg("dim", "No tasks. Add tasks in Plan first.")}`]);
	cards(c, sheet, plan.tasks.map((task) => {
		const running = [shell.runs.serving, ...shell.runs.pending].some((run) => run?.open && run.scope.subject === entry.id && run.scope.task === task.id && ["work", "guide", "feedback"].includes(run.purpose));
		const queued = shell.queue.items.some((item) => item.task === task.id && ["work", "guide", "feedback"].includes(shell.purposeFor(ctx.cwd, item.home)));
		const status: Status = task.done ? { glyph: "✓", word: "complete", tone: "success" }
			: !approved(task) ? { glyph: "○", word: "needs approval in Plan", tone: "warning" }
			: running ? { glyph: SPIN[c.s.frame % 10], word: "working", tone: "warning" }
			: queued ? { glyph: "⏳", word: "queued", tone: "warning" }
			: { glyph: "○", word: shell.label(ctx.cwd, task) ?? "not started", tone: "muted" };
		return { id: `work-task:${task.id}`, title: `${task.id}  ${task.name}`, status, text: task.text, act: () => nav.workTask(task.id) };
	}), w - 1);
	sheet.fixed = new Sheet(); workPanels(c, sheet.fixed, nav);
	chips(c, sheet.fixed, ["View plan", ...(!workBusy(c) ? [entry.status === "open" ? "Finish work" : entry.status === "paused" ? "Resume work" : "Reopen work", ...(entry.status === "open" ? ["Pause work"] : []), ...(entry.open ? ["Close work", "Detach plan"] : [])] : []), "Delete work", "Back"], (label) => label === "Back" ? nav.back() : nav.work(label), { plain: true, focusable: true, keys: { Back: ctx.isIdle() ? "esc" : "b" } });
	return sheet;
}
export function workPage(c: Ctx, nav: Nav): Sheet {
	if (!showsItem(c)) return placeList(c, nav, "work");
	if (!ownsView(c)) return previewWork(c, nav);
	if (subjectOf(c)?.onPlan && !c.s.workTask) return taskOverview(c, nav);
	const { p, w, shell, ctx } = c, entry = subjectOf(c)!, task = shell.selectedTask(ctx.cwd), sheet = new Sheet(), footer = new Sheet();
	workHeading(c, sheet, nav);
	const waiting = !entry.onPlan && workStatus(c) === "ready";
	if (task) sheet.add([` ${p.fg("text", safeText(`${task.id}  ${task.name}`))}`, ""]);
	if (waiting) sheet.add([` ${p.fg("success", "Work is set up. Your profile is saved.")}`, "", ...wrap(p.fg("text", "Write your first prompt to begin the work conversation. Nothing has been sent to the model yet."), w - 2).map((line) => ` ${line}`), "", ` ${p.fg("accent", "i")} ${p.fg("muted", "opens Pi's prompt · Enter sends to this Work")}`, ""]);
	else { const body = pane(c, nav, "work", w), y = sheet.lines.length; sheet.add(body.lines); sheet.take(body, 0, y, w); }
	const footerCtx = { ...c, w: Math.max(1, w - 2) };
	workPanels(footerCtx, footer, nav);
	chips(footerCtx, footer, [...workActions(c), "Delete work", "Back"], (label) => label === "Back" ? nav.back() : nav.work(label), { reserved: ["n", "a", "l"], plain: true });
	sheet.fixed = footer; sheet.bottom = true; sheet.chat = true;
	return sheet;
}
