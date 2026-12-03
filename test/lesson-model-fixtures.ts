/** Domain-only v2 fixtures; never written into workspace storage. */
import { sha256 } from "../src/core/files/hash.ts";
import type { LessonPath, LessonPathLinks, LessonStep } from "../src/core/learning/lesson.ts";

export const lessonOwner = { workId: "00000000-0000-4000-8000-000000000001", contextId: "00000000-0000-4000-8000-000000000002" };
const pathId = "00000000-0000-4000-8000-000000000003";
export const otherLessonOwner = { workId: "00000000-0000-4000-8000-000000000004", contextId: "00000000-0000-4000-8000-000000000005" };
type QuestionStep = Extract<LessonStep, { kind: "question" }>;
type TryStep = Extract<LessonStep, { kind: "try" }>;
export function questionFixture(id: string): QuestionStep {
	return { id, title: `Predict ${id}`, kind: "question", question: { id: `${id}:check`, text: "Which binding changes?", context: "Assignment replaces one binding.",
		options: [{ id: `${id}:a`, text: "The assigned name", feedback: `CHOSEN_FEEDBACK_${id}` }, { id: `${id}:b`, text: "Every name", feedback: `OTHER_FEEDBACK_${id}` }], correct: `${id}:a` } };
}
export function tryFixture(id: string): TryStep {
	return { id, title: `Apply ${id}`, kind: "try", body: "Change the saved example.", check: { id: `${id}:check`, card: `${id}:guidance`, expect: [`PRIVATE_TRY_KEY_${id}`], start: { "src/example.ts": sha256("before\n"), "src/new.ts": null }, attempts: [] } };
}
export function lessonModelFixture(ended = false): { path: LessonPath; links: LessonPathLinks } {
	const owner = { ...lessonOwner }, firstTry = tryFixture("try-1"), secondTry = tryFixture("try-2"), firstQuestion = questionFixture("question-1"), secondQuestion = questionFixture("question-2");
	const links: LessonPathLinks = { ...owner, evidence: { reason: { ...owner, id: "reason", kind: "reasoning", outcome: "demonstrated" } }, cards: {} };
	// Mutable fixture catalogs, exposed through the production read-only interface.
	const evidence = { ...links.evidence }, cards = { ...links.cards };
	const scope = (step: LessonStep, attempt: string) => ({ ...owner, pathId, lesson: "mixed", step: step.id, check: step.kind === "question" ? step.question.id : (step as TryStep).check.id, attempt });
	for (const step of [firstTry, secondTry]) cards[step.check.card] = { ...owner, id: step.check.card, kind: "guidance", pathId, lesson: "mixed", step: step.id };
	for (const [id, state] of [["failed-1", "failed"], ["passed-1", "passed"]] as const) {
		firstTry.check.attempts.push({ id, guidance: sha256("guidance-1"), snapshot: { "src/example.ts": { text: `${state}\n`, digest: sha256(`${state}\n`) }, "src/deleted.ts": { text: null, digest: null } }, state,
			result: { passed: state === "passed", feedback: state === "passed" ? "Applied." : "Repair one case.", ...(state === "failed" ? { nextSteps: ["Compare the other binding."] } : {}) }, evidence: [`evidence:${id}`] });
		evidence[`evidence:${id}`] = { ...scope(firstTry, id), id: `evidence:${id}`, kind: "code", outcome: state === "passed" ? "demonstrated" : "difficulty" };
	}
	firstQuestion.question.attempt = { id: "answered-1", choice: "question-1:b", correct: false, evidence: ["evidence:answered-1"] };
	evidence["evidence:answered-1"] = { ...scope(firstQuestion, "answered-1"), id: "evidence:answered-1", kind: "question", outcome: "difficulty" };
	secondTry.check.attempts.push({ id: "checking-2", guidance: sha256("guidance-2"), snapshot: { "src/new.ts": { text: "created\n", digest: sha256("created\n") } }, state: "checking", result: { passed: true, feedback: "Provisional only." }, evidence: [] });
	if (ended) {
		secondTry.check.attempts[0].state = "passed"; secondTry.check.attempts[0].evidence = ["evidence:passed-2"];
		evidence["evidence:passed-2"] = { ...scope(secondTry, "checking-2"), id: "evidence:passed-2", kind: "code", outcome: "demonstrated" };
		secondQuestion.question.attempt = { id: "answered-2", choice: "question-2:a", correct: true, evidence: ["evidence:answered-2"] };
		evidence["evidence:answered-2"] = { ...scope(secondQuestion, "answered-2"), id: "evidence:answered-2", kind: "question", outcome: "demonstrated" };
	}
	const path: LessonPath = { ...owner, id: pathId, version: 2, revision: 7, approach: "checked", basis: "Use the saved explanation of rebinding.", evidence: ["reason"], position: ended ? 1 : 0, lessons: [
		{ id: "mixed", title: "Trace and apply", state: "taught", steps: [
			{ id: "read", kind: "read", title: "A fenced example", body: "An example, not an editor location:\n```ts\n// src/example.ts:1\nlet a = 1;\n```" },
			{ id: "code", kind: "code", title: "Find the binding", body: "Look at this declaration.", at: { path: "src/example.ts", start_line: 1, end_line: 3 } },
			firstTry, firstQuestion, secondTry, secondQuestion,
		] },
		...(!ended ? [{ id: "future", title: "Compare another case", state: "untaught" as const, steps: [] }] : []),
	] };
	return { path, links: { ...links, evidence, cards } };
}
export function readingModelFixture(): { path: LessonPath; links: LessonPathLinks } {
	const { path, links } = lessonModelFixture();
	return { path: { ...path, approach: "explain", evidence: [], lessons: [{ id: "reading", title: "Read only", state: "taught", steps: [{ id: "prose", kind: "read", title: "A name", body: "A name binds a value." }] }, path.lessons[1]] }, links };
}
