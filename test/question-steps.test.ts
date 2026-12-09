/** Native Questions through the real Pi tool, request binding, SQLite and reader. */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { initTheme } from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
import * as workspace from "../src/app/workspace.ts";
import { savedLessons } from "./saved-lesson-fixtures.ts";
import { scope } from "./workspace-fixtures.ts";
import { call, draft, KEY, learning, open, until } from "./fixtures/learning.ts";
import { harness } from "./fixtures/shell.ts";
import type { LessonPath } from "../src/core/learning/lesson-model.ts";
const questions = (path: LessonPath) => path.lessons[0].steps.filter((step) => step.kind === "question");
async function native(t: TestContext, context: boolean | string = true) {
	const e = await learning(t), { h } = e;
	await h.edit(async (store) => {
		const delta = savedLessons(e.record()), path = delta.lessonPath!;
		path.approach = "explain"; path.lessons[0].steps = [{ id: "read", kind: "read", title: "Read before predicting", body: "Reading is not an answer." }];
		delta.history = delta.history!.filter((entry) => !entry.step && !entry.check); delta.cards = []; delta.evidence = delta.evidence!.filter((entry) => entry.kind === "reasoning");
		await store.saveLocal(scope(store, e.id), delta);
	});
	h.key("l"); h.click("1  Trace and apply");
	await h.say("Save two independent predictions in this Lesson", [
		call("first-question", "pair_lesson", { action: "question", title: "First prediction", question: { ...draft, ...(context ? { context: typeof context === "string" ? context : "Names x and y initially point at one value." } : {}) } }),
		call("second-question", "pair_lesson", { action: "question", title: "Second prediction", question: { ...draft, text: "Which name keeps the old value?" } }),
	]);
	for (const id of ["first-question", "second-question"]) { assert.equal(h.result(id).isError, false, JSON.stringify(h.result(id))); assert.doesNotMatch(JSON.stringify(h.result(id).content), /KEY_|"correct"|"feedback"/); }
	const path = () => e.work().lessonPath!;
	assert.equal(questions(path()).length, 2); return { ...e, path };
}
const answer = async (e: Awaited<ReturnType<typeof native>>, index: number, correct: boolean, key = KEY.enter) => {
	const saved = questions(e.path())[index], q = saved.question;
	e.h.click(saved.title); e.h.key(KEY.right);
	const choice = q.options.findIndex((option) => (option.id === q.correct) === correct);
	for (let i = 0; i < choice; i++) e.h.key(KEY.down);
	e.h.key(key); await until(() => !!questions(e.path())[index].question.attempt, "native Question answer"); await e.h.turn();
};

test("several native Questions shuffle once, move a cursor without a choice, and submit Enter/Space only once", async (t) => {
	const e = await native(t), { h } = e, before = structuredClone(e.path());
	h.click("First prediction"); assert.match(h.text(), /Names x and y/); assert.doesNotMatch(h.text(), /KEY_|Answer:|Correct\.|Not correct\.|Other…|★/);
	h.key(KEY.right); const cursor = h.draw().map(stripTerminalSequences).find((line) => line.includes("▏") && line.includes("○")); assert.ok(cursor); assert.doesNotMatch(h.text(), /●/);
	for (const key of ["1", "2", "3", "4", "5", KEY.down, KEY.up]) h.key(key);
	assert.deepEqual(e.path(), before, "focus, arrows and digits never submit or shuffle");
	await answer(e, 0, false, " "); assert.match(h.text(), /Not correct\./); assert.match(h.text(), /Answer:/); assert.match(h.text(), /KEY_WRONG|KEY_OTHER/); assert.match(h.text(), /Question ━/, "the saved result keeps focus in the Question pane");
	assert.equal(e.path().position, 0); assert.deepEqual(questions(e.path())[0].question.options, questions(before)[0].question.options);
	assert.equal(questions(e.path())[1].question.attempt, undefined); assert.doesNotMatch(h.text(), /KEY_RIGHT/, "unselected feedback stays private even on a miss");
	await answer(e, 1, true); assert.match(h.text(), /Correct\./); assert.match(h.text(), /KEY_RIGHT/); assert.doesNotMatch(h.text(), /KEY_WRONG|KEY_OTHER|Answer:/);
	const record = structuredClone(e.record()); h.key(KEY.enter); h.key(" "); h.key("1"); h.key(KEY.down); await h.turn(); assert.deepEqual(e.record(), record);
	assert.equal(e.path().position, 0); assert.equal(e.record().status, "open"); assert.deepEqual(e.record().completedTasks ?? [], []);
	assert.deepEqual(e.path().lessons.map((lesson) => lesson.id), before.lessons.map((lesson) => lesson.id));
	const attempts = questions(e.path()).map((step) => step.question.attempt!);
	assert.deepEqual(attempts.map((attempt) => attempt.correct), [false, true]);
	assert.deepEqual(attempts.map((attempt) => e.record().evidence[attempt.evidence[0]].outcome), ["difficulty", "demonstrated"]);
	assert.equal(e.record().history.filter((entry) => entry.kind === "answer").length, 2); assert.deepEqual(h.errors, []);
});

test("mouse submits the exact saved option and no-context stays compact", async (t) => {
	const e = await native(t, false), { h } = e, q = questions(e.path())[0].question;
	h.click("First prediction"); assert.doesNotMatch(h.text(), /Names x and y/);
	const choice = q.options.find((option) => option.id === q.correct)!; h.click(choice.text); h.key(KEY.enter); h.key(" "); await until(() => !!questions(e.path())[0].question.attempt); await h.turn();
	assert.match(h.text(), /Correct\./); assert.equal(questions(e.path())[0].question.attempt!.choice, choice.id);
	const before = structuredClone(e.record()); h.click(choice.text); await h.turn(); assert.deepEqual(e.record(), before);
	assert.deepEqual(h.errors, []);
});

test("Question order and outcomes survive restart; prior Lessons reject UI/model mutation and never finish the Task", async (t) => {
	const e = await native(t), { h } = e; await answer(e, 0, true); await answer(e, 1, false);
	const saved = structuredClone(e.path()), { cwd, planId } = h; await h.close();
	const reopened = await harness(t, { reopen: { cwd, planId, workId: e.id } }); await open(reopened, e.id); reopened.key("l"); reopened.click("1  Trace and apply");
	assert.deepEqual(workspace.loadWork(cwd, e.id).lessonPath, saved); assert.equal(reopened.state.contracts.length, 0);
	reopened.click("First prediction"); assert.match(reopened.text(), /Correct\./);
	reopened.click("Next lesson", true); await until(() => workspace.loadWork(cwd, e.id).lessonPath!.position === 1); await reopened.turn();
	reopened.key(KEY.esc); reopened.click("1  Trace and apply"); reopened.click("First prediction");
	const prior = structuredClone(workspace.workRecord(cwd, e.id));
	reopened.key(KEY.right); reopened.key(KEY.enter); reopened.key(" "); reopened.key("2"); await reopened.turn(); assert.deepEqual(workspace.workRecord(cwd, e.id), prior);
	await reopened.say("Do not replace this past Question", [call("past-question", "pair_lesson", { action: "question", question: draft })]);
	assert.equal(reopened.result("past-question").isError, true); assert.deepEqual(workspace.loadWork(cwd, e.id).lessonPath!.lessons[0], saved.lessons[0]);
	assert.equal(workspace.workRecord(cwd, e.id).status, "open"); assert.deepEqual(workspace.workRecord(cwd, e.id).completedTasks ?? [], []); assert.deepEqual(reopened.errors, []);
});

test("a long context and wrapped choices reveal the saved result without moving to another Step", async (t) => {
	const e = await native(t, Array.from({ length: 28 }, (_, i) => `Context line ${i}: assignment does not mutate the previous value.`).join("\n")), { h } = e;
	h.click("First prediction"); h.resize(30 - h.nativeDock(100).split("\n").length); h.draw(100); h.key(KEY.right); h.draw(100);
	const q = questions(e.path())[0].question, choice = q.options.findIndex((option) => option.id !== q.correct);
	for (let i = 0; i < choice; i++) { h.key(KEY.down); h.draw(100); }
	h.key(KEY.enter); await until(() => !!questions(e.path())[0].question.attempt); await h.turn();
	assert.match(h.text(100), /Not correct\./, "the result, not an off-screen option, owns the post-save scroll target");
	assert.equal(e.path().position, 0); assert.match(h.nativeDock(), /Step 2/);
	h.key("\x1b[5~"); assert.match(h.text(), /↑ more|Context line/);
	assert.deepEqual(h.errors, []);
});

test("public saved reads and model context redact unanswered keys and every unselected feedback", async (t) => {
	const e = await native(t), { h } = e, first = questions(e.path())[0]; h.click(first.title);
	await h.say("Read only this saved Question", [call("private-read", "pair_read", { what: "step", id: first.id })]);
	assert.doesNotMatch(JSON.stringify(h.result("private-read").content), /KEY_|"correct"|"feedback"/);
	assert.doesNotMatch(h.state.contracts.join("\n"), /KEY_RIGHT|KEY_WRONG|KEY_OTHER/);
	await answer(e, 0, false);
	await h.say("Read this final result", [call("result-read", "pair_read", { what: "step", id: first.id })]);
	const result = JSON.stringify(h.result("result-read").content); assert.match(result, /KEY_WRONG|KEY_OTHER/); assert.doesNotMatch(result, /KEY_RIGHT/);
});

test("Question cursor, wrong and correct panes fit 100×30 and 120×40 in both themes, including native prompt", async (t) => {
	const e = await native(t), { h } = e;
	for (const theme of ["dark", "light"] as const) for (const [width, height] of [[100, 30], [120, 40]]) {
		initTheme(theme, false); h.resize(height - h.nativeDock(width).split("\n").length); h.click("First prediction"); h.key(KEY.right);
		const lines = h.draw(width), text = h.text(width), plain = lines.map(stripTerminalSequences).join("\n");
		assert.equal(h.theme.appearance, theme); assert.ok(text.split("\n").length <= height); assert.ok(text.split("\n").every((line) => visibleWidth(line) <= width));
		assert.match(plain, /Question/); assert.match(plain, /Next lesson/); assert.doesNotMatch(plain, /KEY_|Other…|★|Submit answer/);
		assert.ok(lines.some((line) => /\x1b\[[^m]*3m/.test(line)), "context is italic");
		assert.ok(lines.some((line) => stripTerminalSequences(line).includes("○") && /\x1b\[48;/.test(line)), "alternating chips remain filled");
	}
	h.resize(40); await answer(e, 0, false); await answer(e, 1, true);
	for (const theme of ["dark", "light"] as const) for (const [width, height] of [[100, 30], [120, 40]]) for (const [index, status] of [[0, "Not correct."], [1, "Correct."]] as const) {
		initTheme(theme, false); h.resize(height - h.nativeDock(width).split("\n").length); h.click(questions(e.path())[index].title); h.key("\x1b[6~");
		const text = h.text(width); assert.match(text, new RegExp(status)); assert.ok(text.split("\n").length <= height && text.split("\n").every((line) => visibleWidth(line) <= width));
		assert.match(text, /Next lesson/); assert.doesNotMatch(text, /╌╌ Activity/, "an idle question has no live activity panel");
	}
	assert.deepEqual(h.errors, []);
});
