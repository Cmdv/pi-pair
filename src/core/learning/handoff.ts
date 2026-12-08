/** A learner can watch a coding exercise without submitting work or changing the path position. */
import { expectLessonRevision, type LessonPath, type LessonRevision } from "./lesson-model.ts";

export type Handoff = LessonRevision & { lesson: string; scope: "task" | "lesson" | "step"; step?: string; show: boolean; /** Explicit source request for captured Exercises, never an example preference. */ implement?: true; exercises?: { step: string; check: string; guidance: string }[] };
/** A task brief frozen when the user opens its confirmation; not execution authority. */
export type TaskHandoff = { workId: string; contextId: string; task: string; definition: string; planRevision?: number };
/** Materialize the choice on existing Tries, so later task defaults can never rewrite visited Lessons. */
export function handoff(path: LessonPath, target: Handoff) {
	expectLessonRevision(path, target);
	if (target.implement) throw new Error("Implementation needs an explicit source request, not an example preference.");
	const next = structuredClone(path), lesson = next.lessons[next.position];
	if (!lesson || lesson.id !== target.lesson) throw new Error("This Lesson is no longer current.");
	if (next.revision === Number.MAX_SAFE_INTEGER) throw new Error("The lesson revision is exhausted.");
	const tries = lesson.steps.filter(step => step.kind === "try" && !step.approved && !step.implemented && (target.scope !== "step" || step.id === target.step));
	if (!tries.length) throw new Error("There is no coding exercise here to hand over.");
	if (target.scope === "task") { next.showTries = target.show; delete lesson.showTries; }
	if (target.scope === "lesson") lesson.showTries = target.show;
	const missing: string[] = [];
	for (const step of tries) {
		if (step.kind !== "try") continue;
		step.show = target.show;
		if (target.show && !step.example) missing.push(step.id);
	}
	next.revision++;
	return { next, missing };
}
/** Only fill a missing public demonstration. Guidance, checks and the learner's choice stay untouched. */
export function supplyExample(path: LessonPath, target: LessonRevision & { lesson: string; step: string }, body: string): LessonPath {
	expectLessonRevision(path, target);
	const next = structuredClone(path), lesson = next.lessons[next.position], step = lesson?.steps.find(step => step.id === target.step);
	if (lesson?.id !== target.lesson || step?.kind !== "try" || step.approved || step.implemented || !step.show || step.example || !body.trim() || body.length > 16000 || next.revision === Number.MAX_SAFE_INTEGER) throw new Error("This Try is not waiting for a worked example.");
	step.example = body.trim(); next.revision++; return next;
}
