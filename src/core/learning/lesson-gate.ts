/** The only native path transition: one explicit Next on the actual current Lesson. */
import { passedSourceCheck } from "./code.ts";
import { checkLessonPath, exampleShown, currentLesson, expectLessonRevision, type LessonGuidance, type LessonPath, type LessonPathLinks, type LessonRevision, type LessonStep, type PathLesson } from "./lesson-model.ts";
import type { Card } from "../work/cards.ts";

export type LessonGateLinks = LessonPathLinks & { cards: Readonly<Record<string, LessonGuidance & Card>> };
export type NextLesson = LessonRevision & { lesson: string };

export function tryNeedsCompletion(step: Extract<LessonStep, { kind: "try" }>, card?: Card & Partial<LessonGuidance>): boolean {
	if (step.approved || step.implemented || exampleShown(step)) return false;
	if (!card) return true;
	// Canonical ownership coordinates are not part of the saved guidance fingerprint.
	const { workId: _work, contextId: _context, pathId: _path, lesson: _lesson, step: _step, ...guidance } = card;
	return !passedSourceCheck(step.check, guidance);
}

/** Count independent checks, not reading, selection, receipts, or earlier passing retries. */
export function unfinishedLessonChecks(lesson: PathLesson, links: LessonGateLinks): number {
	return lesson.steps.filter((step) => step.kind === "question" ? !step.question.attempt : step.kind === "try" && tryNeedsCompletion(step, links.cards[step.check.card])).length;
}

export function lessonNeedsPreparation(path: LessonPath, lesson: PathLesson): boolean {
	return lesson.state === "untaught" || path.approach === "checked" && !lesson.steps.some((step) => step.kind === "try" || step.kind === "question");
}

/** Links must be resolved/validated by the Work. Neither this result nor reopening grants execution authority. */
export function nextLesson(path: LessonPath, expected: NextLesson, links: LessonGateLinks): LessonPath {
	expectLessonRevision(path, expected);
	checkLessonPath(path, links);
	const lesson = currentLesson(path);
	if (!lesson) throw new Error("The lesson path has ended; there is no next lesson.");
	if (lesson.id !== expected.lesson) throw new Error("Next lesson must name the actual current lesson, not a past or future lesson.");
	if (lesson.state !== "taught") throw new Error("The current lesson has not been taught yet.");
	if (lessonNeedsPreparation(path, lesson)) throw new Error("Prepare a Try or Question before continuing this checked Lesson.");
	const remaining = unfinishedLessonChecks(lesson, links);
	if (remaining) throw new Error(`${remaining} try or question steps still to do.`);
	if (path.revision === Number.MAX_SAFE_INTEGER) throw new Error("The lesson path revision is exhausted.");
	// Outcomes, feedback and lesson order stay intact. No task or Work completion is inferred.
	return { ...structuredClone(path), revision: path.revision + 1, position: path.position + 1 };
}

/** A fresh Next starts at the first step, never at an old browsing bookmark. Untaught/end have no step. */
export function lessonStart(path: LessonPath): { lesson?: string; step?: string } {
	const lesson = currentLesson(path);
	return lesson ? { lesson: lesson.id, ...(lesson.steps[0] ? { step: lesson.steps[0].id } : {}) } : {};
}
