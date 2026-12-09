/** Handoffs live beside exercises, never on read-only material or on a private answer key. */
import type { Handoff } from "../../../core/learning/handoff.ts";
import { tryNeedsCompletion } from "../../../core/learning/lesson-gate.ts";
import type { LessonPath } from "../../../core/learning/lesson-model.ts";
import { fingerprint } from "../../../core/storage/model.ts";
import { eligibility } from "../../../core/work/lifecycle.ts";
import { busyMessage } from "../../../core/messages.ts";
import { Sheet, chips } from "../../components/sheet.ts";
import { actualShell } from "../../shell/presentation.ts";
import { foreignWork, viewSnapshot, type Ctx, type Nav } from "../../shell/state.ts";

export function implementationReason(c: Ctx, task = false): string | undefined {
	if (foreignWork(c)) return "Switch to this Work's project first.";
	const shell = actualShell(c.shell), origin = c.shell.work(c.ctx.cwd).origin;
	if (!origin) return "Open a saved Work first.";
	if (c.s.lessonSubmission || !c.ctx.isIdle() || shell.checking || shell.runs.serving?.open || shell.queue.length || shell.runs.pending.some(run => run.open)) return busyMessage();
	const context = origin.record.contexts[origin.contextId], plan = origin.record.planId ? viewSnapshot(c)?.plans[origin.record.planId] : undefined;
	return eligibility(origin.record, { ...context, participates: true }, plan, task ? "implement-task" : "implement-step");
}
export function confirmExercises(c: Ctx, nav: Nav, path: LessonPath, scope: "step" | "lesson", stepId?: string) {
	const work = c.shell.work(c.ctx.cwd), lesson = path.lessons[path.position];
	const steps = lesson.steps.filter(step => step.kind === "try" && tryNeedsCompletion(step, work.cards[step.check.card]) && (scope !== "step" || step.id === stepId));
	if (!steps.length) return;
	const label = scope === "step" ? "Model implements step" : "Model implements steps", reason = implementationReason(c);
	const target: Handoff = { workId: path.workId, contextId: path.contextId, pathId: path.id, revision: path.revision, lesson: lesson.id, scope, ...(stepId ? { step: stepId } : {}), show: true, implement: true,
		exercises: steps.flatMap(step => step.kind === "try" ? [{ step: step.id, check: step.check.id, guidance: fingerprint(work.origin!.record.cards[step.check.card]) }] : []) };
	nav.modal({ kind: "choice", title: `${label}?`, text: "", selected: 0, disabled: reason ? [label] : [],
		dialog: { kind: "confirm", positive: label, note: "Work driver stays the same.", blocks: [
			{ title: "Scope", text: `Lesson ${path.position + 1} · ${lesson.title}` },
			{ title: "Included work", text: "Write actual project files for these pending coding Exercises only.", items: steps.map(step => step.title) },
			{ title: "Stays with you", text: "Questions, Next lesson and task acceptance stay separate. Implementation is not a practice pass." },
			...(reason ? [{ title: "Unavailable", text: reason }] : []),
		] }, options: [["Cancel", () => {}], [label, () => nav.handoff?.(target)]] });
}
export function handoffButton(c: Ctx, nav: Nav, path: LessonPath, scope: Handoff["scope"], stepId?: string): Sheet | undefined {
	const lesson = path.lessons[path.position], tries = lesson?.steps.filter(step => step.kind === "try" && !step.approved && !step.implemented);
	if (!lesson || !tries?.length) return;
	const step = tries.find(step => step.id === stepId);
	if (scope === "step" && step?.kind !== "try") return;
	const showing = scope === "task" ? path.showTries : scope === "lesson" ? lesson.showTries ?? path.showTries : step?.kind === "try" && step.show;
	const implement = scope === "step" && !showing;
	if (implement && step?.kind === "try" && !tryNeedsCompletion(step, c.shell.work(c.ctx.cwd).cards[step.check.card])) return;
	const label = implement ? "Model implements step" : `${showing ? "Let me try" : "Show me"} this ${scope}`, sheet = new Sheet(), shell = actualShell(c.shell);
	const enabled = !c.s.lessonSubmission && c.ctx.isIdle() && !shell.checking && !shell.runs.serving?.open && !shell.queue.length && !shell.runs.pending.length && c.shell.lessonOpen(c.ctx.cwd, path.workId, c.shell.selectedTask(c.ctx.cwd)?.id) && (!implement || !implementationReason(c));
	chips(c, sheet, [label], () => implement ? confirmExercises(c, nav, path, "step", stepId) : nav.handoff?.({ workId: path.workId, contextId: path.contextId, pathId: path.id, revision: path.revision, lesson: lesson.id, scope, ...(stepId ? { step: stepId } : {}), show: !showing }),
		{ id: `handoff-${scope}`, keys: { [label]: scope === "task" ? "a" : "e" }, plain: true, disabled: enabled ? [] : [label] });
	return sheet;
}
