/** Native Question authoring and one explicit user submission; neither advances a Lesson. */
import { randomUUID } from "node:crypto";
import { makeQuestion, type QuestionDraft } from "./lesson.ts";
import { checkLessonPath, expectLessonRevision, type LessonPath, type LessonPathLinks, type LessonRevision } from "./lesson-model.ts";
export type QuestionLesson = LessonRevision & { lesson: string };
export type QuestionTarget = QuestionLesson & { step: string; question: string };
function current(path: LessonPath, expected: QuestionLesson, links: LessonPathLinks) {
	expectLessonRevision(path, expected); checkLessonPath(path, links);
	if (path.lessons[path.position]?.id !== expected.lesson) throw new Error("Only the current Lesson accepts new Questions or answers; earlier Lessons are read-only.");
	if (path.revision >= Number.MAX_SAFE_INTEGER) throw new Error("The lesson revision is exhausted.");
}
export function addLessonQuestion(path: LessonPath, expected: QuestionLesson, draft: QuestionDraft, title: string | undefined, links: LessonPathLinks): LessonPath {
	current(path, expected, links);
	const question = makeQuestion(draft), next = structuredClone(path), lesson = next.lessons[next.position];
	lesson.steps.push({ id: randomUUID(), kind: "question", title: title?.trim() || question.text.slice(0, 120), question });
	lesson.state = "taught"; next.revision++;
	return checkLessonPath(next, links);
}
export function answerLessonQuestion(path: LessonPath, expected: QuestionTarget, choice: string, links: LessonPathLinks): LessonPath {
	current(path, expected, links);
	const next = structuredClone(path), step = next.lessons[next.position].steps.find((step) => step.id === expected.step);
	if (step?.kind !== "question" || step.question.id !== expected.question || step.question.attempt) throw new Error("This Question changed or its single attempt was already submitted.");
	if (!step.question.options.some((option) => option.id === choice)) throw new Error("Choose one of this Question's saved options.");
	const attempt = { id: randomUUID(), choice, correct: choice === step.question.correct, evidence: [randomUUID()] };
	step.question.attempt = attempt; next.revision++;
	// The adapter must save the real answer/feedback history and its canonical evidence atomically.
	// This temporary link validates the pure result; it is never a substitute for storage history validation.
	const evidence = { id: attempt.evidence[0], workId: path.workId, contextId: path.contextId, pathId: path.id, lesson: expected.lesson, step: step.id, check: step.question.id, attempt: attempt.id, kind: "question" as const, outcome: attempt.correct ? "demonstrated" as const : "difficulty" as const };
	return checkLessonPath(next, { ...links, evidence: { ...links.evidence, [evidence.id]: evidence } });
}
