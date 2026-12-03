import assert from "node:assert/strict";
import { test } from "node:test";
import { checkLessonPath, checkLessonReadReceipt, currentLesson, decodeLearningPath, expectLessonRevision, findLessonStep, lessonTaught, previewRange, viewLessonPath, type LessonPath, type LessonPathLinks, type LessonStep } from "../src/core/learning/lesson.ts";
import { lessonModelFixture, otherLessonOwner, readingModelFixture } from "./lesson-model-fixtures.ts";

type TryStep = Extract<LessonStep, { kind: "try" }>;
type QuestionStep = Extract<LessonStep, { kind: "question" }>;
const tries = (path: LessonPath) => path.lessons[0].steps.filter((step): step is TryStep => step.kind === "try");
const questions = (path: LessonPath) => path.lessons[0].steps.filter((step): step is QuestionStep => step.kind === "question");
function rejects(change: (path: LessonPath, links: LessonPathLinks) => void, message?: RegExp) {
	const { path, links } = lessonModelFixture(); change(path, links);
	if (message) assert.throws(() => checkLessonPath(path, links), message);
	else assert.throws(() => checkLessonPath(path, links));
}
function freeze<T>(value: T): T {
	if (value && typeof value === "object") { for (const item of Object.values(value)) freeze(item); Object.freeze(value); }
	return value;
}

test("v2 round-trips all four step kinds and repeated independent checks in lesson order", () => {
	const { path, links } = lessonModelFixture(), serialized = JSON.stringify(path);
	const decoded = decodeLearningPath(JSON.parse(serialized), links);
	assert.deepEqual(decoded, path); assert.equal(JSON.stringify(decoded), serialized);
	assert.deepEqual(path.lessons[0].steps.map((step) => step.kind), ["read", "code", "try", "question", "try", "question"]);
	assert.deepEqual(tries(path).map((step) => step.check.attempts.map((attempt) => attempt.state)), [["failed", "passed"], ["checking"]]);
	assert.deepEqual(questions(path).map((step) => step.question.attempt?.correct), [false, undefined]);
	assert.equal(tries(path)[0].check.expect[0], "PRIVATE_TRY_KEY_try-1");
	assert.equal(questions(path)[0].question.context, "Assignment replaces one binding.");
	assert.throws(() => decodeLearningPath({ ...path, version: 3 }, links), /version 2/);
});

test("an empty future lesson is untaught, not a taught reading-only lesson", () => {
	const { path, links } = readingModelFixture(); checkLessonPath(path, links);
	assert.equal(lessonTaught(path.lessons[0]), true); assert.equal(lessonTaught(path.lessons[1]), false);
	const emptyTaught = structuredClone(path); emptyTaught.lessons[0].steps = [];
	assert.throws(() => checkLessonPath(emptyTaught, links), /data/);
	const fakeFuture = structuredClone(path); fakeFuture.lessons[1].steps = path.lessons[0].steps;
	assert.throws(() => checkLessonPath(fakeFuture, links), /data/);
	assert.throws(() => checkLessonPath({ ...path, position: 2 }, links), /teaching/);
});

test("an ended path is bounded navigation, independent of read receipts, outcomes and task completion", () => {
	const { path, links } = lessonModelFixture(true);
	assert.equal(checkLessonPath(path, links), path); assert.equal(path.position, path.lessons.length); assert.equal(currentLesson(path), undefined); assert.equal(lessonTaught(currentLesson(path)), false);
	assert.equal(questions(path)[0].question.attempt!.correct, false, "a wrong submission is still a completed Question");
	assert.throws(() => checkLessonPath({ ...path, position: path.lessons.length + 1 }, links), /position/);
	assert.throws(() => checkLessonPath({ ...path, completed: true }, links), /data/);
	rejects((path) => { path.position = 1; }, /progress/);
});

test("stable identities cannot collide across lessons, kinds, checks, options or attempts", () => {
	for (const change of [
		(path: LessonPath) => { path.lessons[1].id = path.lessons[0].id; },
		(path: LessonPath) => { path.lessons[0].steps[1].id = path.lessons[0].steps[0].id; },
		(path: LessonPath) => { questions(path)[0].question.id = tries(path)[0].check.id; },
		(path: LessonPath) => { questions(path)[1].question.options[0].id = questions(path)[0].question.options[0].id; },
		(path: LessonPath) => { questions(path)[0].question.attempt!.id = tries(path)[0].check.attempts[0].id; },
		(path: LessonPath) => { tries(path)[0].check.attempts[1].id = tries(path)[0].check.attempts[0].id; },
	]) rejects(change, /identity|attempt/);
	rejects((path) => { tries(path)[1].check.card = tries(path)[0].check.card; }, /guidance/);
});

test("only Code with a valid project source range creates an editor preview", () => {
	const { path, links } = lessonModelFixture(); checkLessonPath(path, links);
	const [read, code, attempt, question] = path.lessons[0].steps;
	assert.equal(previewRange(read), undefined); assert.equal(previewRange(attempt), undefined); assert.equal(previewRange(question), undefined);
	assert.deepEqual(previewRange(code), { path: "src/example.ts", start_line: 1, end_line: 3 });
	for (const patch of [{ start_line: 0 }, { start_line: 4 }, { end_line: 1.5 }, { path: "../secret" }, { path: "/absolute.ts" }, { path: "src\\example.ts" }]) {
		rejects((path) => { const code = path.lessons[0].steps[1]; if (code.kind === "code") Object.assign(code.at, patch); });
	}
	assert.throws(() => checkLessonPath({ ...path, lessons: [{ ...path.lessons[0], steps: [{ ...read, at: previewRange(code) }] }] }, links), /data/);
});

test("checks retain the saved-reasoning prerequisite and the originating practice approach", () => {
	rejects((path) => { path.evidence = []; }, /saved reasoning/);
	rejects((path) => { path.approach = "explain"; path.evidence = []; }, /saved reasoning/);
	const { path, links } = readingModelFixture();
	assert.throws(() => checkLessonPath({ ...path, approach: "checked" }, links), /Checked practice/);
	const preparing = { ...path, approach: "checked" as const, evidence: ["reason"] };
	assert.doesNotThrow(() => checkLessonPath(preparing, links), "checked teaching may be prepared incrementally");
	assert.throws(() => checkLessonPath({ ...preparing, position: 1 }, links), /check in each/);
	rejects((path, links) => { Object.assign(links.evidence.reason, { kind: "delivery" }); }, /local saved user reasoning/);
});

test("source checks keep snapshots, private keys, provisional results and settled evidence consistent", () => {
	for (const change of [
		(step: TryStep) => { step.check.expect = [" "]; },
		(step: TryStep) => { step.check.start = { "../secret": null }; },
		(step: TryStep) => { step.check.attempts[0].snapshot["src/example.ts"].text = "newer unassessed bytes"; },
		(step: TryStep) => { step.check.attempts[0].snapshot["src/deleted.ts"].digest = "0".repeat(64); },
		(step: TryStep) => { step.check.attempts[0].snapshot = {}; },
		(step: TryStep) => { step.check.attempts[0].result = undefined; },
		(step: TryStep) => { step.check.attempts[0].result!.passed = true; },
		(step: TryStep) => { step.check.attempts[0].state = "checking"; },
		(step: TryStep) => { step.check.attempts[0].evidence = []; },
		(step: TryStep) => { step.check.attempts[1].result!.nextSteps = ["A passing check cannot require repairs."]; },
	]) rejects((path) => change(tries(path)[0]), /source check/);
	rejects((path) => { tries(path)[1].check.attempts[0].evidence = ["evidence:passed-1"]; }, /source check/);
	const { path, links } = lessonModelFixture(); tries(path)[1].check.attempts[0].state = "cancelled";
	assert.equal(checkLessonPath(path, links), path, "cancellation may retain a provisional verdict, never settled evidence");
});

test("a Question saves only its single genuine choice and matching outcome", () => {
	rejects((path) => { questions(path)[0].question.attempt!.correct = true; }, /question attempt/);
	rejects((path) => { questions(path)[0].question.attempt!.choice = "not-an-option"; }, /question attempt/);
	rejects((path) => { questions(path)[0].question.correct = "not-an-option"; }, /private key/);
	rejects((path) => { questions(path)[0].question.context = " "; }, /question/);
	rejects((path) => { questions(path)[0].question.options[1].text = questions(path)[0].question.options[0].text; }, /question/);
	rejects((path) => { questions(path)[0].question.attempt!.evidence = []; }, /data/);
});

test("path, guidance and evidence resolve only within the owning Work/context and exact check subject", () => {
	rejects((_path, links) => { links.workId = otherLessonOwner.workId; }, /owner/);
	for (const owner of [{ workId: otherLessonOwner.workId }, { contextId: otherLessonOwner.contextId }]) {
		rejects((_path, links) => { Object.assign(links.evidence.reason, owner); }, /reasoning/);
		rejects((_path, links) => { Object.assign(links.evidence["evidence:passed-1"], owner); }, /evidence/);
		rejects((_path, links) => { Object.assign(links.cards["try-1:guidance"], owner); }, /guidance/);
	}
	for (const patch of [{ pathId: "another-path" }, { lesson: "future" }, { step: "try-2" }, { check: "try-2:check" }, { attempt: "checking-2" }, { outcome: "difficulty" }, { id: "another-evidence" }]) {
		rejects((_path, links) => { Object.assign(links.evidence["evidence:passed-1"], patch); }, /evidence/);
	}
	for (const patch of [{ pathId: "another-path" }, { lesson: "future" }, { step: "try-2" }, { kind: "explain" }, { id: "another-card" }]) {
		rejects((_path, links) => { Object.assign(links.cards["try-1:guidance"], patch); }, /guidance/);
	}
	rejects((path) => { path.evidence = ["missing"]; }, /reasoning/);
	rejects((path) => { tries(path)[0].check.card = "missing"; }, /guidance/);
});

test("revision guards bind Work, context, path identity and revision, not list position", () => {
	const { path } = lessonModelFixture(), token = { workId: path.workId, contextId: path.contextId, pathId: path.id, revision: path.revision };
	expectLessonRevision(path, token);
	for (const patch of [{ workId: otherLessonOwner.workId }, { contextId: otherLessonOwner.contextId }, { pathId: otherLessonOwner.contextId }, { revision: path.revision - 1 }]) {
		assert.throws(() => expectLessonRevision(path, { ...token, ...patch }), /path changed/);
	}
});

test("the reader projection hides private keys and source captures, and cannot mutate saved checks", () => {
	const { path } = lessonModelFixture(), before = structuredClone(path), view = viewLessonPath(path), json = JSON.stringify(view);
	for (const secret of ["PRIVATE_TRY_KEY", "CHOSEN_FEEDBACK_question-1", "CHOSEN_FEEDBACK_question-2", "OTHER_FEEDBACK_question-2", "snapshot", "guidance-1", "Provisional only."]) assert.equal(json.includes(secret), false, secret);
	const second = view.lessons[0].steps.find((step) => step.id === "question-2")!;
	assert.equal("correct" in (second as { question: object }).question, false);
	assert.equal(json.includes("OTHER_FEEDBACK_question-1"), true, "only the submitted choice's feedback is visible");
	assert.equal(json.includes('"correct":"question-1:a"'), true, "a wrong submitted answer may reveal the right choice");
	view.evidence.push("not-saved"); view.lessons[0].steps.reverse();
	const check = view.lessons[0].steps.find((step) => step.id === "try-1")!;
	if (check.kind === "try") { check.check.attempts[0].evidence.push("not-saved"); check.check.attempts[0].result!.feedback = "not-saved"; }
	assert.deepEqual(path, before);
});

test("inspection and external read receipts never change position, attempts, task progress or completion", () => {
	const { path, links } = lessonModelFixture(), work = freeze({ progress: { task: "active" }, completedTasks: [], path }), before = JSON.stringify(work);
	freeze(links);
	const receipt = { workId: path.workId, contextId: path.contextId, pathId: path.id, lesson: "mixed", step: "read" };
	for (let i = 0; i < 3; i++) {
		assert.equal(checkLessonPath(path, links), path); viewLessonPath(path); currentLesson(path); findLessonStep(path, "code"); previewRange(path.lessons[0].steps[1]);
		assert.equal(checkLessonReadReceipt(path, receipt), receipt);
	}
	for (const patch of [{ workId: otherLessonOwner.workId }, { contextId: otherLessonOwner.contextId }, { pathId: otherLessonOwner.contextId }, { lesson: "future" }, { step: "missing" }, { passed: true }]) {
		assert.throws(() => checkLessonReadReceipt(path, { ...receipt, ...patch }), /receipt/);
	}
	assert.equal(JSON.stringify(work), before);
});
