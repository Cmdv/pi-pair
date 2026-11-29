import assert from "node:assert/strict";
import { test } from "node:test";
import { Value } from "typebox/value";
import { continueAnswer, currentStep, feedbackFor, journeyFor, planPath, questionDraftSchema, questionStep, submitAnswer, teachStep, viewJourney, type QuestionDraft } from "../src/core/learning/lesson.ts";
import { defaultSettings } from "../src/core/work/profile.ts";
import { addLessonQuestion, answerLessonQuestion } from "../src/core/learning/lesson-question.ts";
import { checkLessonPath, viewLessonPath, type LessonPath, type LessonPathLinks } from "../src/core/learning/lesson-model.ts";
import { readingModelFixture } from "./lesson-model-fixtures.ts";
import { checkWork, emptyWork, type Work } from "../src/core/work/work.ts";

const draft: QuestionDraft = { text: "After x = y, which binding changes?", correct: 1, options: [
	{ text: "Both values change", feedback: "FEEDBACK_WRONG: assignment changes a binding, not the old value." },
	{ text: "Only x changes", feedback: "FEEDBACK_RIGHT: y's binding and the original value are untouched." },
	{ text: "Only y changes", feedback: "FEEDBACK_OTHER: the left-hand binding is assigned." },
] };
function taught(task?: string, expectation: "answer" | "code" = "answer"): Work {
	const base: Work = { ...emptyWork({ ...defaultSettings(), driver: "user", learning: "deep" }), lesson: { goal: "Understand bindings", depth: "deep" },
		history: [{ id: "reason", time: 1, channel: "learn", task, kind: "message", who: "You", text: "A binding points to a value." }] };
	const planned = planPath(base, task, 0, "Build on the binding distinction", ["reason"], [{ title: "Predict assignment", expectation }, { title: "Apply it", expectation: "code" }]);
	return teachStep(planned, task, 1, currentStep(journeyFor(planned, task))!.id, [{ title: "Lesson", body: "Assignment changes the left-hand binding." }]);
}
function asked(task?: string) { const work = taught(task); return questionStep(work, task, 2, currentStep(journeyFor(work, task))!.id, draft); }
const step = (work: Work, task?: string) => currentStep(journeyFor(work, task))!;
const target = (path: LessonPath) => ({ workId: path.workId, contextId: path.contextId, pathId: path.id, revision: path.revision, lesson: path.lessons[path.position].id });
function answerLinks(path: LessonPath, links: LessonPathLinks): LessonPathLinks {
	const evidence = { ...links.evidence };
	for (const lesson of path.lessons) for (const step of lesson.steps) if (step.kind === "question" && step.question.attempt) {
		const a = step.question.attempt, id = a.evidence[0]; evidence[id] = { id, workId: path.workId, contextId: path.contextId, pathId: path.id, lesson: lesson.id, step: step.id, check: step.question.id, attempt: a.id, kind: "question", outcome: a.correct ? "demonstrated" : "difficulty" };
	}
	return { ...links, evidence };
}

test("native Questions persist optional context, shuffled identities and independent correct/wrong attempts without advancement", () => {
	const fixture = readingModelFixture(), links = fixture.links; let path = { ...fixture.path, evidence: ["reason"] };
	path = addLessonQuestion(path, target(path), { ...draft, context: "CONTEXT_ONLY: x and y initially refer to the same value." }, "First prediction", links);
	path = addLessonQuestion(path, target(path), draft, "Another prediction", links);
	const original = structuredClone(path), questions = path.lessons[0].steps.filter((step) => step.kind === "question");
	assert.equal(questions.length, 2); assert.equal(questions[0].question.context?.startsWith("CONTEXT_ONLY"), true); assert.equal(questions[1].question.context, undefined);
	assert.equal(new Set(questions.flatMap((step) => [step.id, step.question.id, ...step.question.options.map((option) => option.id)])).size, 10);
	assert.deepEqual(checkLessonPath(JSON.parse(JSON.stringify(path)), links), path);
	assert.doesNotMatch(JSON.stringify(viewLessonPath(path)), /FEEDBACK_|"correct"|"feedback"/);
	for (const [index, correct] of [true, false].entries()) {
		const step = questions[index], q = step.question, choice = q.options.find((option) => (option.id === q.correct) === correct)!.id, expected = { ...target(path), step: step.id, question: q.id };
		path = answerLessonQuestion(path, expected, choice, answerLinks(path, links));
		const saved = path.lessons[0].steps.find((item) => item.id === step.id)!;
		assert.ok(saved.kind === "question"); assert.equal(saved.question.attempt!.correct, correct); assert.equal(path.position, 0);
		assert.deepEqual(saved.question.options, q.options); assert.equal(saved.question.attempt!.evidence.length, 1);
		assert.throws(() => answerLessonQuestion(path, { ...expected, revision: path.revision }, choice, answerLinks(path, links)), /single attempt/);
	}
	assert.deepEqual(path.lessons.map((lesson) => lesson.steps.map((step) => step.id)), original.lessons.map((lesson) => lesson.steps.map((step) => step.id)));
	assert.equal(original.lessons[0].steps.filter((step) => step.kind === "question").every((step) => !step.question.attempt), true);
	const projected = JSON.stringify(viewLessonPath(path)); assert.match(projected, /FEEDBACK_RIGHT|FEEDBACK_WRONG|FEEDBACK_OTHER/);
	const ended = { ...path, position: 1 }; checkLessonPath(ended, answerLinks(path, links));
	assert.throws(() => addLessonQuestion(ended, { ...target(ended), lesson: "reading" }, draft, undefined, answerLinks(path, links)), /earlier Lessons/);
	assert.throws(() => answerLessonQuestion(ended, { ...target(ended), lesson: "reading", step: questions[0].id, question: questions[0].question.id }, questions[0].question.correct, answerLinks(path, links)), /earlier Lessons/);
});

test("native authoring/submission reject stale owners, foreign checks, invalid drafts and invented choices", () => {
	const { path: reading, links } = readingModelFixture(), path = addLessonQuestion({ ...reading, evidence: ["reason"] }, target(reading), draft, undefined, links), last = path.lessons[0].steps.at(-1)!;
	assert.ok(last.kind === "question"); const expected = { ...target(path), step: last.id, question: last.question.id };
	for (const patch of [{ revision: path.revision - 1 }, { workId: "other" }, { contextId: "other" }, { pathId: "other" }, { lesson: "future" }, { step: "other" }, { question: "other" }]) assert.throws(() => answerLessonQuestion(path, { ...expected, ...patch }, last.question.correct, links));
	assert.throws(() => answerLessonQuestion(path, expected, "1", links), /saved options/);
	for (const invalid of [{ ...draft, context: " " }, { ...draft, correct: 99 }, { ...draft, recommended: 0 }, { ...draft, options: [draft.options[0], draft.options[0]] }]) assert.throws(() => addLessonQuestion(path, target(path), invalid, undefined, links), /distinct choices/);
	const base = taught(), legacy = questionStep(base, undefined, 2, step(base).id, { ...draft, context: "Legacy context remains saved too." });
	assert.equal(step(legacy).check!.context, "Legacy context remains saved too.");
});

test("a question shuffles stable option identities once and hides every key/feedback until submission", () => {
	const work = asked(), question = step(work).check!, roundTrip = checkWork(JSON.parse(JSON.stringify(work)));
	assert.equal(question.options.find((option) => option.id === question.correct)!.text, draft.options[draft.correct].text);
	assert.equal(new Set(question.options.map((option) => option.id)).size, 3);
	assert.deepEqual(step(roundTrip).check, question);
	const display = JSON.stringify(viewJourney(journeyFor(work))), history = JSON.stringify(work.history);
	assert.doesNotMatch(display, /FEEDBACK_|"correct"|recommended/); assert.doesNotMatch(history, /FEEDBACK_|recommended/);
	assert.equal(feedbackFor(question), ""); assert.equal(work.history!.filter((entry) => entry.kind === "question").length, 1);
	for (const option of question.options) {
		const assessed = submitAnswer(work, undefined, 3, step(work).id, question.id, option.id), result = step(assessed).check!;
		assert.equal(result.attempt!.correct, option.id === question.correct, "correctness follows identity, never shuffled position");
		assert.equal(journeyFor(assessed)!.position, 0); assert.match(feedbackFor(result), /FEEDBACK_/);
		assert.equal(assessed.history!.filter((entry) => entry.kind === "answer").length, 1);
		assert.ok(assessed.history!.filter((entry) => entry.check === question.id).every((entry) => entry.step === step(work).id));
		assert.ok(checkWork(assessed));
	}
});

test("both outcomes require a single submission then separate Continue, with no mastery or plan progress", () => {
	for (const correct of [true, false]) {
		const work = asked(), current = step(work), check = current.check!, choice = check.options.find((option) => (option.id === check.correct) === correct)!;
		assert.throws(() => continueAnswer(work, undefined, 3, current.id, check.id), /Submit once/);
		const assessed = submitAnswer(work, undefined, 3, current.id, check.id, choice.id);
		assert.throws(() => submitAnswer(assessed, undefined, 4, current.id, check.id, choice.id), /single attempt/);
		assert.throws(() => questionStep(assessed, undefined, 4, current.id, draft), /one question/);
		assert.equal(journeyFor(assessed)!.position, 0);
		const continued = continueAnswer(assessed, undefined, 4, current.id, check.id);
		assert.equal(journeyFor(continued)!.position, 1); assert.equal(continued.lesson!.paths!["0"].steps[0].check!.attempt!.correct, correct);
		assert.throws(() => continueAnswer(continued, undefined, 5, current.id, check.id), /Submit once/);
		assert.deepEqual(continued.progress, {}); assert.deepEqual(continued.cards, {}); assert.ok(checkWork(continued));
		assert.equal(continued.history!.filter((entry) => entry.id === `${check.id}:continue`).length, 1);
	}
});

test("stale, cross-step and paused requests cannot submit or continue; adaptation retains the check", () => {
	const work = asked("1"), current = step(work, "1"), check = current.check!;
	assert.throws(() => submitAnswer(work, "2", 0, current.id, check.id, check.correct), /question changed/);
	assert.throws(() => submitAnswer(work, "1", 2, current.id, check.id, check.correct), /step changed/);
	assert.throws(() => submitAnswer(work, "1", 3, "other", check.id, check.correct), /question changed/);
	assert.throws(() => submitAnswer(work, "1", 3, current.id, check.id, "invented"), /saved options/);
	const replanned = planPath(work, "1", 3, "Repair a missing foundation later", ["reason"], [{ title: "New future", expectation: "answer" }]);
	assert.deepEqual(step(replanned, "1"), current);
	const paused = { ...work, settings: { ...work.settings, learning: "off" as const } };
	assert.throws(() => submitAnswer(paused, "1", 3, current.id, check.id, check.correct), /Turn Learning On/);
	assert.ok(checkWork(paused));
	for (const driver of ["user", "model"] as const) for (const learning of ["explain", "lesson"] as const) {
		const enabled = { ...work, settings: { ...work.settings, driver, learning } };
		assert.equal(step(submitAnswer(enabled, "1", 3, current.id, check.id, check.correct), "1").check!.attempt!.correct, true);
	}
});

test("strict schemas reject recommendation cues, invalid keys, fabricated results and history in another task", () => {
	assert.equal(Value.Check(questionDraftSchema, { ...draft, recommended: 1 }), false);
	for (const invalid of [{ ...draft, correct: 4 }, { ...draft, options: [draft.options[0], draft.options[0]] }, { ...draft, text: " " }]) {
		const work = taught(); assert.throws(() => questionStep(work, undefined, 2, step(work).id, invalid), /distinct choices/);
	}
	const work = asked(), path = journeyFor(work)!, current = step(work), check = current.check!;
	for (const patch of [{ correct: "missing" }, { continued: true }, { attempt: { choice: "unknown", correct: false } }, { attempt: { choice: check.correct, correct: false } }]) {
		assert.throws(() => checkWork({ ...work, lesson: { ...work.lesson, paths: { "0": { ...path, steps: [{ ...current, check: { ...check, ...patch } }, path.steps[1]] } } } }));
	}
	assert.throws(() => checkWork({ ...work, history: work.history!.map((entry) => entry.check ? { ...entry, task: "2" } : entry) }), /question evidence|scoped lesson history/);
	const assessed = submitAnswer(work, undefined, 3, current.id, check.id, check.correct);
	for (const altered of [assessed.history!.filter((entry) => !entry.id.endsWith(":feedback")), assessed.history!.map((entry) => entry.kind === "answer" ? { ...entry, text: "An invented selection" } : entry)]) {
		assert.throws(() => checkWork({ ...assessed, history: altered }), /question evidence/);
	}
	const code = taught(undefined, "code");
	assert.throws(() => questionStep(code, undefined, 2, currentStep(journeyFor(code))!.id, draft), /taught answer step/);
});
