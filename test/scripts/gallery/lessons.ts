/** Saved gallery lessons. Questions and code checks are illustrative histories, not assessments of the current user. */
import { sha256 } from "../../../src/core/files/hash.ts";
import { addCards, continueAnswer, currentStep, journeyFor, planPath, questionStep, readNext, reviseCard, submitAnswer, teachLesson, type StepDraft } from "../../../src/core/learning/lesson.ts";
import { beginCode, finishCode, linkCode, recordCode } from "../../../src/core/learning/code.ts";
import type { Scene } from "./scene.ts";
import type { Sources } from "./source.ts";

export type LessonExample = "walk" | "read to end" | "write" | "checked code" | "needs changes" | "predict" | "retry";
export function lesson(s: Scene, pins: Sources, example: LessonExample) {
	const t = s.task, path = () => journeyFor(s.work, t)!, rev = () => path().revision, step = () => currentStep(path())!;
	const walk = example === "walk" || example === "read to end", write = example === "write" || example === "checked code" || example === "needs changes";
	const evidence = walk ? [] : [s.say({ channel: "learn", who: "You", kind: "message", text: "Example learner: I expect the saved run preference to matter again when I turn TDD off." })];
	const prediction: StepDraft = { title: "Predict the test cadence", expectation: "answer" };
	const steps: StepDraft[] = walk ? [{ title: "Trace the effective setting", expectation: "read" }]
		: write ? [prediction, { title: "Test the return to the saved choice", expectation: "code" }]
		: example === "retry" ? [prediction, { title: "Apply the saved choice", expectation: "answer" }] : [prediction];
	s.work = planPath(s.work, t, 0, walk ? "Read the run policy next to the test that specifies it." : "Compare the example learner’s prediction with the saved policy and its effective value.", evidence, steps);
	s.work = teachLesson(s.work, t, rev(), step().id, { title: "A setting and its effect", body: "Suppose you chose to run tests before handback. Selecting TDD makes Pair run tests after each change instead. It doesn't discard your choice: deselect TDD and the old cadence returns." });
	s.work = teachLesson(s.work, t, rev(), step().id, { title: "Read the policy", cards: [
		{ title: "Two values, not a mutation", body: "The saved run preference records your choice. The effective value determines what to do now.", at: pins.rule.at },
		{ title: "Follow the TDD branch", body: "Trace the two return values of effectiveRun.", at: pins.rule.at },
	] });
	if (walk) {
		const owner = step().lessons!.at(-1)!.id, original = step().cards![1].id;
		s.say({ channel: "learn", kind: "message", who: "You", step: step().id, card: original, text: "Where can I see that my saved preference comes back?" });
		s.work = reviseCard(s.work, t, rev(), original, { body: "TDD takes the ‘each’ branch. Every other style reads settings.run; neither branch assigns to it." });
		s.work = addCards(s.work, t, rev(), owner, [{ title: "The regression test", body: "The last assertion changes only the creation style and expects ‘handback’ again.", at: pins.test.at }], original);
		s.say({ channel: "learn", kind: "message", who: "Model", step: step().id, card: step().cards!.at(-1)!.id, text: "Compare the last two assertions: same saved preference, different effective cadence." });
		s.card("explain", pins.test, "Reference: the policy test covers the default, TDD, and switching back.", step().id);
		if (example === "read to end") s.work = readNext(s.work, t, rev());
		return;
	}
	const question = { text: "The saved cadence is Before handback. While TDD is selected, when should tests run?", correct: 0, options: [
		{ text: "After each change", feedback: "TDD overrides the effective cadence without rewriting the saved choice." },
		{ text: "Before handback", feedback: "That is the saved choice, but the TDD branch takes precedence." },
	] };
	s.work = questionStep(s.work, t, rev(), step().id, question);
	if (example === "predict") return;
	const check = step().check!;
	s.work = submitAnswer(s.work, t, rev(), step().id, check.id, write ? check.correct : check.options.find(o => o.id !== check.correct)!.id);
	// Gallery histories represent the learner choosing Next separately after feedback.
	s.work = continueAnswer(s.work, t, rev(), step().id, check.id);
	if (example === "retry") {
		s.work = teachLesson(s.work, t, rev(), step().id, { title: "Change only the style", cards: [{ title: "Trace the final assertion", body: "The test spreads tdd into a new object, replacing create but leaving run unchanged.", at: pins.test.at }] });
		s.work = questionStep(s.work, t, rev(), step().id, { text: "TDD is now off. Which setting supplies the effective cadence?", correct: 1, options: [
			{ text: "The previous TDD cadence", feedback: "The override is computed, not saved." }, { text: "The saved run choice", feedback: "The non-TDD branch returns settings.run." },
		] });
		return;
	}
	s.work = teachLesson(s.work, t, rev(), step().id, { title: "Exercise: guard the transition", cards: [{ title: "Keep the saved choice fixed", body: "Compare the last two calls to effectiveRun. Which single input changes?", at: pins.test.at }] });
	const passingText = example === "checked code" ? pins.test.source : undefined;
	const id = s.card("guidance", pins.test, passingText ? "Show that deselecting TDD restores the saved handback cadence." : "Add a case comparing ‘asked’ before and after TDD. Keep the saved run choice fixed and vary only create.", step().id);
	s.work = linkCode(s.work, t, rev(), step().id, id, [passingText ? "The test distinguishes TDD from its deselected state." : "The asked cadence returns when TDD is deselected." ]);
	const checks: [string, boolean, string][] = passingText ? [
		[pins.beforeTest, false, "The TDD branch is covered, but the switch back has no assertion."],
		[passingText, true, "The final assertion checks the restored handback cadence."],
	] : example === "needs changes" ? [[pins.test.source, false, "The existing test restores ‘handback’; the exercise asks for a case restoring ‘asked’. Keep the existing case and add the second one."]] : [];
	for (const [source, passed, feedback] of checks) {
		s.work = beginCode(s.work, t, rev(), step().id, { [pins.test.at.path]: { text: source, digest: sha256(source) } });
		const attempt = step().code!.attempts.at(-1)!.id;
		s.work = recordCode(s.work, t, rev(), step().id, attempt, passed, feedback);
		s.work = finishCode(s.work, t, rev(), step().id, attempt, true);
	}
}
