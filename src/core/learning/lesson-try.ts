/** Independent native Try checks. A provisional answer never settles or advances a Lesson. */
import { randomUUID } from "node:crypto";
import { guidanceVersion } from "./code.ts";
import { tryNeedsCompletion, type LessonGateLinks } from "./lesson-gate.ts";
import { checkLessonPath, expectLessonRevision, type LessonPath, type LessonPathLinks, type LessonRevision, type LessonStep } from "./lesson-model.ts";
import { validSourceSnapshot } from "./source-check.ts";
import { assessedBaseline, retryWithOutput } from "./saved-changes.ts";
import type { Card } from "../work/cards.ts";
import type { Snapshot } from "./precheck.ts";
export type TryTarget = LessonRevision & { lesson: string; step: string; check: string };
function current(path: LessonPath, expected: LessonRevision & { lesson: string }, links: LessonPathLinks) {
	expectLessonRevision(path, expected); checkLessonPath(path, links);
	if (path.lessons[path.position]?.id !== expected.lesson) throw new Error("Only the current Lesson accepts a Try check.");
	if (path.revision >= Number.MAX_SAFE_INTEGER) throw new Error("The lesson revision is exhausted.");
}
export function lessonTry(path: LessonPath, expected: TryTarget, links: LessonPathLinks): Extract<LessonStep, { kind: "try" }> {
	current(path, expected, links);
	const step = path.lessons[path.position].steps.find((step) => step.id === expected.step);
	if (step?.kind !== "try" || step.check.id !== expected.check) throw new Error("This Try changed or belongs to another Step.");
	return step;
}
export function addLessonTry(path: LessonPath, expected: LessonRevision & { lesson: string }, card: Card, expect: string[], baseline: { start: Record<string, string | null>; startTree?: string }, title: string | undefined, links: LessonPathLinks, example?: string): LessonPath {
	current(path, expected, links);
	if (card.done || card.kind !== "guidance" || !card.baselines || !Object.hasOwn(card.baselines, card.path)) throw new Error("A Try needs open saved guidance with a baseline for its one pinned target file.");
	const next = structuredClone(path), lesson = next.lessons[next.position], showing = lesson.showTries ?? path.showTries;
	if (showing && !example?.trim()) throw new Error("Include a worked example for this Try: the learner chose Show me.");
	lesson.steps.push({ id: randomUUID(), kind: "try", title: title?.trim() || `Exercise: ${card.path}`.slice(0, 120), body: card.text, ...(example?.trim() ? { example: example.trim() } : {}), ...(showing ? { show: true } : {}), check: { id: randomUUID(), card: card.id, expect, ...baseline, attempts: [] } });
	lesson.state = "taught"; next.revision++;
	return checkLessonPath(next, links);
}
/** A learner's explicit override ends the requirement, not the assessment or the Lesson. */
export function approveLessonTry(path: LessonPath, expected: TryTarget, links: LessonGateLinks): LessonPath {
	const original = lessonTry(path, expected, links);
	if (!tryNeedsCompletion(original, links.cards[original.check.card])) throw new Error("This Try is already complete.");
	const next = structuredClone(path), step = next.lessons[next.position].steps.find((step) => step.id === expected.step) as typeof original;
	step.approved = true;
	for (const attempt of step.check.attempts) if (attempt.state === "checking") attempt.state = "cancelled";
	next.revision++;
	return checkLessonPath(next, links);
}
/** Publish the whole captured handoff atomically; implementation never creates assessment evidence. */
export function implementLessonTries(path: LessonPath, expected: readonly TryTarget[], links: LessonGateLinks): LessonPath {
	if (!expected.length || new Set(expected.map(target => target.step)).size !== expected.length) throw new Error("Choose distinct coding Exercises to implement.");
	for (const target of expected) {
		const original = lessonTry(path, target, links);
		if (!tryNeedsCompletion(original, links.cards[original.check.card])) throw new Error("This exercise is already complete.");
	}
	const next = structuredClone(path), ids = new Set(expected.map(target => target.step));
	for (const step of next.lessons[next.position].steps) if (step.kind === "try" && ids.has(step.id)) {
		step.implemented = true;
		for (const attempt of step.check.attempts) if (attempt.state === "checking") attempt.state = "cancelled";
	}
	next.revision++;
	return checkLessonPath(next, links);
}
export function implementLessonTry(path: LessonPath, expected: TryTarget, links: LessonGateLinks): LessonPath {
	return implementLessonTries(path, [expected], links);
}
export function beginLessonTry(path: LessonPath, expected: TryTarget, card: Card, snapshot: Snapshot, links: LessonPathLinks, reported?: string): LessonPath {
	const original = lessonTry(path, expected, links);
	if (original.implemented) throw new Error("The model implemented this exercise; no practice check is needed.");
	if (original.approved) throw new Error("This Try was approved without a check.");
	if (original.show) throw new Error("Choose Let me try this step before checking changes.");
	if (original.check.attempts.at(-1)?.state === "passed") throw new Error("This Try already passed.");
	if (original.check.card !== card.id || card.done || card.kind !== "guidance" || !validSourceSnapshot(snapshot)
		|| Object.keys(snapshot).length !== 1 || !Object.hasOwn(snapshot, card.path)) throw new Error("Check only this Try's pinned target file.");
	const source = snapshot[card.path], baseline = assessedBaseline(card, original.check.attempts);
	if (!Object.hasOwn(card.baselines ?? {}, card.path) || source.digest === card.baselines![card.path]) throw new Error("Save a real change to the target file before its first check; output alone cannot pass an Exercise.");
	if (source.digest === baseline[card.path] && !retryWithOutput(card, original.check.attempts, reported, snapshot)) throw new Error("Save a target change or attach new output to retry this failed check.");
	const next = structuredClone(path), step = next.lessons[next.position].steps.find((step) => step.id === expected.step) as typeof original;
	for (const attempt of step.check.attempts) if (attempt.state === "checking") attempt.state = "cancelled";
	step.check.attempts.push({ id: randomUUID(), guidance: guidanceVersion(card), snapshot: structuredClone(snapshot), ...(reported?.trim() ? { reported: reported.trim() } : {}), state: "checking", evidence: [] }); next.revision++;
	return checkLessonPath(next, links);
}
export function assessLessonTry(path: LessonPath, expected: TryTarget, id: string, passed: boolean, feedback: string, nextSteps: string[] | undefined, links: LessonPathLinks): LessonPath {
	const original = lessonTry(path, expected, links), next = structuredClone(path), step = next.lessons[next.position].steps.find((step) => step.id === expected.step) as typeof original, attempt = step.check.attempts.at(-1);
	if (!attempt || attempt.id !== id || attempt.state !== "checking" || attempt.result) throw new Error("This Try attempt ended or already has feedback.");
	attempt.result = { passed, feedback, ...(!passed && nextSteps?.length ? { nextSteps } : {}) }; next.revision++;
	return checkLessonPath(next, links);
}
export function finishLessonTry(path: LessonPath, expected: TryTarget, id: string, valid: boolean, links: LessonPathLinks): LessonPath {
	const original = lessonTry(path, expected, links), next = structuredClone(path), step = next.lessons[next.position].steps.find((step) => step.id === expected.step) as typeof original, attempt = step.check.attempts.at(-1);
	if (!attempt || attempt.id !== id || attempt.state !== "checking") return path;
	attempt.state = valid && attempt.result ? attempt.result.passed ? "passed" : "failed" : "cancelled";
	next.revision++;
	if (attempt.state === "cancelled") return checkLessonPath(next, links);
	const id_ = randomUUID(); attempt.evidence = [id_];
	// The adapter must save canonical result history/evidence atomically, just as for a Question answer.
	const evidence = { id: id_, workId: path.workId, contextId: path.contextId, pathId: path.id, lesson: expected.lesson, step: step.id, check: step.check.id, attempt: attempt.id, kind: "code" as const, outcome: attempt.state === "passed" ? "demonstrated" as const : "difficulty" as const };
	return checkLessonPath(next, { ...links, evidence: { ...links.evidence, [id_]: evidence } });
}
