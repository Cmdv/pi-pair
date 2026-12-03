import assert from "node:assert/strict";
import { test } from "node:test";
import { appendHistory, dismissThread } from "../src/core/work/history.ts";
import { sha256 } from "../src/core/files/hash.ts";
import { currentStep, journeyFor, planPath, teachStep } from "../src/core/learning/lesson.ts";
import { beginCode, finishCode, linkCode, nextCode, recordCode } from "../src/core/learning/code.ts";
import { addCard, codeChunk, setDone, updateCard } from "../src/core/work/cards.ts";
import { defaultSettings } from "../src/core/work/profile.ts";
import { checkWork, emptyWork, type Work } from "../src/core/work/work.ts";
const snapshot = (text: string) => ({ "a.txt": { digest: sha256(Buffer.from(text)), text } });
function setup() {
	let work: Work = { ...emptyWork({ ...defaultSettings(), driver: "user", learning: "deep" }), lesson: { goal: "Apply the distinction", depth: "deep" } };
	work = appendHistory(work, { id: "reason", time: 1, channel: "learn", kind: "message", who: "You", text: "I can explain the distinction." });
	work = planPath(work, undefined, 0, "Apply the reasoning", ["reason"], [{ title: "Apply it", expectation: "code" }, { title: "Explain it", expectation: "answer" }]);
	const id = currentStep(journeyFor(work))!.id;
	work = teachStep(work, undefined, 1, id, [{ title: "Lesson", body: "Make the code demonstrate the distinction." }]);
	const at = { path: "a.txt", start_line: 1, end_line: 1 }, before = Buffer.from("before\n");
	const added = addCard({}, { id: "guidance", kind: "guidance", ...at, text: "Change this case", files: ["a.txt"], baselines: { "a.txt": sha256(before) }, code: codeChunk(at, before, sha256(before)) });
	work = linkCode({ ...work, cards: added.cards }, undefined, 2, id, "guidance");
	return checkWork(work);
}
const path = (work: Work) => journeyFor(work)!;
const step = (work: Work) => currentStep(path(work))!;
function begin(work = setup()) { return beginCode(work, undefined, path(work).revision, step(work).id, snapshot("after\n")); }
function assess(work: Work, passed: boolean) { return recordCode(work, undefined, path(work).revision, step(work).id, step(work).code!.attempts.at(-1)!.id, passed, passed ? "The distinction is applied." : "Repair the edge case."); }
function finish(work: Work, valid = true) { return finishCode(work, undefined, path(work).revision, step(work).id, step(work).code!.attempts.at(-1)!.id, valid); }
function next(work: Work) { return nextCode(work, undefined, path(work).revision, step(work).id, step(work).code!.attempts.at(-1)!.id); }

test("a provisional code pass cannot advance; settlement records evidence and explicit Next advances exactly once", () => {
	const original = setup(), code = structuredClone(original.cards.guidance.code);
	let work = assess(begin(original), true);
	assert.equal(step(work).code!.attempts[0].state, "checking"); assert.throws(() => next(work), /passed check/);
	work = checkWork(finish(work)); assert.equal(path(work).position, 0); assert.equal(step(work).code!.attempts[0].state, "passed");
	assert.deepEqual(work.cards.guidance.code, code); assert.equal(work.cards.guidance.revisions!.at(-1)!.code.text, "after");
	assert.equal(work.cards.guidance.baselines!["a.txt"], sha256(Buffer.from("before\n")));
	const saved = checkWork(JSON.parse(JSON.stringify(work))), advanced = checkWork(next(saved));
	assert.equal(path(advanced).position, 1); assert.deepEqual(advanced.progress, {});
	assert.throws(() => nextCode(advanced, undefined, path(saved).revision, step(saved).id, step(saved).code!.attempts[0].id), /changed/);
	assert.equal(advanced.history!.filter((entry) => entry.id.endsWith(":next")).length, 1);
});

test("failed, cancelled, missing and interrupted assessments never unlock; retry does not replay a pass", () => {
	for (const work of [finish(assess(begin(), false)), finish(assess(begin(), true), false), finish(begin())]) {
		checkWork(work); assert.notEqual(step(work).code!.attempts[0].state, "passed"); assert.throws(() => next(work), /passed check/);
	}
	const interrupted = begin(), retried = checkWork(begin(interrupted));
	assert.deepEqual(step(retried).code!.attempts.map((attempt) => attempt.state), ["cancelled", "checking"]);
	const paused = assess(begin(), true); paused.settings.learning = "off";
	assert.equal(step(checkWork(finish(paused, false))).code!.attempts[0].state, "cancelled");
});

test("revised, completed, dismissed and incorrectly scoped guidance cannot grant Next", () => {
	const work = finish(assess(begin(), true));
	for (const cards of [updateCard(work.cards, "guidance", { text: "A new requirement" }), setDone(work.cards, "guidance", true)]) assert.throws(() => next({ ...work, cards }), /guidance/);
	const dismissed = checkWork(dismissThread(work, "guidance")); assert.equal(dismissed.history!.filter((entry) => entry.workCard).length, 0);
	assert.throws(() => next(dismissed), /guidance/); assert.equal(path(dismissed).position, 0);
	assert.throws(() => linkCode(setup(), "2", path(work).revision, step(work).id, "guidance"), /changed|own/);
});

test("code evidence validates saved bytes, history and legal state transitions", () => {
	const work = finish(assess(begin(), true));
	const bad = structuredClone(work); step(bad).code!.attempts[0].snapshot["a.txt"].text = "invented";
	assert.throws(() => checkWork(bad), /code evidence/);
	assert.throws(() => checkWork({ ...work, history: work.history!.filter((entry) => !entry.id.endsWith(":result")) }), /Code check evidence/);
	const unfinished = begin(); step(unfinished).code!.attempts[0].state = "passed";
	assert.throws(() => checkWork(unfinished), /Invalid lesson/);
	assert.throws(() => recordCode(work, undefined, path(work).revision, step(work).id, step(work).code!.attempts[0].id, true, "Again"), /ended/);
});
