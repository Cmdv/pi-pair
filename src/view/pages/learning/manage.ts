/** Task and Lesson management stay separate from implementation and learning progress. */
import { busyMessage } from "../../../core/messages.ts";
import { taskHash } from "../../../core/plans/plan.ts";
import { fingerprint } from "../../../core/storage/model.ts";
import { taskCompleted } from "../../../core/work/status.ts";
import { tryNeedsCompletion } from "../../../core/learning/lesson-gate.ts";
import { journeyFor } from "../../../core/learning/lesson.ts";
import type { TaskHandoff } from "../../../core/learning/handoff.ts";
import { foreignWork, viewSnapshot, type Ctx, type Nav } from "../../shell/state.ts";
import { actualShell } from "../../shell/presentation.ts";
import { nativeLessonOf } from "./overview.ts";
import { readingOf } from "./steps.ts";
import { confirmExercises, implementationReason } from "./handoff.ts";

/** Inspect the requirements even when all changes were made by the learner, outside model intervals. */
export function reviewDeliverable(c: Ctx, nav: Nav) {
	const task = c.shell.selectedTask(c.ctx.cwd);
	if (!task) return;
	nav.modal({ kind: "choice", title: "Review deliverable", reading: true,
		text: [task.name, task.text, task.brief, "Compare the saved deliverable and your check results with these requirements. Recorded changes cover model intervals only. Return to Task chat to discuss the result."].filter(Boolean).join("\n\n"),
		options: [["View recorded changes", () => nav.work("Review changes")], ["Back", () => {}]] });
}
export function manageTask(c: Ctx, nav: Nav) {
	const work = c.shell.work(c.ctx.cwd), origin = work.origin!, task = c.shell.selectedTask(c.ctx.cwd);
	if (!task) return;
	const record = origin.record, context = record.contexts[origin.contextId], plan = record.planId ? viewSnapshot(c)?.plans[record.planId] : undefined;
	const local = context.binding.kind === "work-task" ? record.outline?.find(item => item.id === task.id) : undefined;
	const target: TaskHandoff = { workId: record.id, contextId: origin.contextId, task: task.id, definition: local ? fingerprint(local) : taskHash(task), ...(plan ? { planRevision: plan.revision } : {}) };
	const reason = implementationReason(c, true), shell = actualShell(c.shell), done = taskCompleted(work, task.id);
	const completion = done ? "Reopen task" : "Mark task completed";
	const completionReason = foreignWork(c) ? "Switch to this Work's project first." : !c.ctx.isIdle() || c.s.lessonSubmission || shell.checking || shell.runs.serving?.open || shell.queue.length || shell.runs.pending.some(run => run.open) ? busyMessage() : record.status !== "open" ? "Reopen this Work first." : undefined;
	const legacy = journeyFor(work, task.id), count = work.lessonPath?.lessons.length ?? legacy?.steps.length ?? 0;
	const review = count > 0 && (work.lessonPath ?? legacy)?.position === count;
	const implement = "Model implements task";
	nav.modal({ kind: "choice", title: "Manage task", text: task.name,
		dialog: { kind: "menu", blocks: [{ title: "Task brief", text: task.text || "No description yet." }, { text: `${count} saved ${count === 1 ? "Lesson" : "Lessons"}` }], rows: [
			...(review ? [{ option: 0, group: "Task review", detail: "Compare the deliverable with the task requirements." }] : []),
			{ option: Number(review), group: "Model assistance", detail: reason ?? "Review the approved task requirements before starting." },
			{ option: Number(review) + 1, separate: true, detail: completionReason ?? (done ? "Make this task active again." : "Accept the task deliverable.") },
		] }, disabled: [...(reason ? [implement] : []), ...(completionReason ? [completion] : [])], options: [
			...(review ? [["Review deliverable", () => { nav.close(false); reviewDeliverable(c, nav); }] as [string, () => void]] : []),
			[implement, () => nav.modal({ kind: "choice", title: `${implement}?`, text: "", selected: 0,
				dialog: { kind: "confirm", positive: implement, note: "Work driver stays the same.", blocks: [
					{ title: "Scope", text: `${task.name}\n\n${[task.text, task.brief].filter(Boolean).join("\n\n")}` },
					{ title: "Included work", text: "Implement this task's approved requirements, saved decisions and research in the actual project files, including requirements not yet taught in Lessons." },
					{ title: "Stays with you", text: "Learning checks stay pending. Questions, Next lesson and task acceptance stay separate; future Lessons stay untaught." },
				] }, options: [["Cancel", () => {}], [implement, () => nav.implementTask?.(target)]] })],
			[completion, () => { if (done) nav.close(false); return nav.work(done ? "Reopen task" : "Complete task"); }], ["Close", () => {}],
		] });
}
export function manageLesson(c: Ctx, nav: Nav) {
	const reading = readingOf(c), native = nativeLessonOf(c), { path, lesson } = native;
	if (!reading.lesson) return;
	const count = reading.steps.length, pending = lesson?.steps.filter(step => step.kind === "try" && tryNeedsCompletion(step, reading.work.cards[step.check.card])).length ?? 0;
	const reason = !path || !lesson ? "Model implementation is available for saved coding Exercises only." : native.index !== path.position ? "Past Lessons are read-only." : !pending ? "No pending coding Exercises remain." : implementationReason(c);
	const label = "Model implements steps", remaining = reading.summary?.remaining;
	nav.modal({ kind: "choice", title: "Manage lesson", text: reading.lesson.title,
		dialog: { kind: "menu", blocks: [{ text: `${count} ${count === 1 ? "Step" : "Steps"}${remaining === undefined ? "" : ` · ${remaining} ${remaining === 1 ? "check" : "checks"} left`}` }], rows: [
			{ option: 0, group: "Model assistance", detail: reason ?? `${pending} pending coding ${pending === 1 ? "Exercise" : "Exercises"}. Questions stay yours.` },
		] }, disabled: reason ? [label] : [], options: [[label, () => path && confirmExercises(c, nav, path, "lesson")], ["Close", () => {}]] });
}
