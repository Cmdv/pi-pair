/** Handoffs live beside exercises, never on read-only material or on a private answer key. */
import type { Handoff } from "../../../core/learning/handoff.ts";
import { tryNeedsCompletion } from "../../../core/learning/lesson-gate.ts";
import type { LessonPath } from "../../../core/learning/lesson-model.ts";
import { Sheet, chips } from "../../components/sheet.ts";
import { actualShell } from "../../shell/presentation.ts";
import type { Ctx, Nav } from "../../shell/state.ts";

export function handoffButton(c: Ctx, nav: Nav, path: LessonPath, scope: Handoff["scope"], stepId?: string): Sheet | undefined {
	const lesson = path.lessons[path.position], tries = lesson?.steps.filter(step => step.kind === "try" && !step.approved && !step.implemented);
	if (!lesson || !tries?.length) return;
	const step = tries.find(step => step.id === stepId);
	if (scope === "step" && step?.kind !== "try") return;
	const showing = scope === "task" ? path.showTries : scope === "lesson" ? lesson.showTries ?? path.showTries : step?.kind === "try" && step.show;
	const implement = scope === "step" && !showing;
	if (implement && step?.kind === "try" && !tryNeedsCompletion(step, c.shell.work(c.ctx.cwd).cards[step.check.card])) return;
	const label = implement ? "Implement me this step" : `${showing ? "Let me try" : "Show me"} this ${scope}`, sheet = new Sheet(), shell = actualShell(c.shell);
	const enabled = !c.s.lessonSubmission && c.ctx.isIdle() && !shell.checking && !shell.runs.serving?.open && !shell.queue.length && !shell.runs.pending.length && c.shell.lessonOpen(c.ctx.cwd, path.workId, c.shell.selectedTask(c.ctx.cwd)?.id);
	chips(c, sheet, [label], () => nav.handoff?.({ workId: path.workId, contextId: path.contextId, pathId: path.id, revision: path.revision, lesson: lesson.id, scope, ...(stepId ? { step: stepId } : {}), show: !showing, ...(implement ? { implement: true as const } : {}) }),
		{ id: `handoff-${scope}`, keys: { [label]: scope === "task" ? "a" : "e" }, plain: true, disabled: enabled ? [] : [label] });
	return sheet;
}
