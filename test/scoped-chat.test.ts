/** Real Pi requests and persisted native paths: focus is not a reply destination. */
import assert from "node:assert/strict";
import { test } from "node:test";
import * as workspace from "../src/app/workspace.ts";
import { lessonReadKey } from "../src/core/storage/model.ts";
import { editLessonConversation } from "../src/core/learning/lesson-conversation.ts";
import { sameThread } from "../src/core/learning/subjects.ts";
import { unreadKey } from "../src/app/requests/routing.ts";
import { lessonOverview } from "../src/view/pages/learning/overview.ts";
import { savedLessons } from "./saved-lesson-fixtures.ts";
import { scope } from "./workspace-fixtures.ts";
import { call, KEY, learning, open, until } from "./fixtures/learning.ts";
import { harness } from "./fixtures/shell.ts";

const said = (text: string) => ({ type: "text", text });
async function native(t: Parameters<typeof learning>[0], past = false) {
	const e = await learning(t);
	await e.h.edit(async (store) => {
		const delta = savedLessons(e.record(), past);
		if (past) { delta.lessonPath!.approach = "explain"; delta.lessonPath!.lessons.push({ id: "current", title: "A current reading Lesson", state: "taught", steps: [{ id: "current-read", title: "A current Read", kind: "read", body: "CURRENT_ONLY_BODY" }] }); }
		await store.saveLocal(scope(store, e.id), delta);
	});
	e.h.key("l"); e.h.click("1  Trace and apply");
	const path = () => e.work().lessonPath!;
	const receipt = (step: string) => lessonReadKey({ workId: e.id, contextId: path().contextId, pathId: path().id, lesson: "mixed", step });
	return { ...e, path, receipt };
}

test("native thread/unread identities include every stable coordinate, not labels or focus", async (t) => {
	const e = await native(t), path = e.path(), owner = { workId: e.id, contextId: path.contextId, pathId: path.id }, thread = { ...owner, lesson: "mixed", stepId: "read" };
	for (const different of [{ ...thread, stepId: "code" }, { ...thread, stepId: undefined }, { ...thread, lesson: "another" }, { ...thread, pathId: "another" }, { ...thread, contextId: "another" }, { ...thread, workId: "another" }]) assert.equal(sameThread(thread, different), false);
	assert.equal(sameThread(thread, { ...thread }), true);
	assert.equal(sameThread({ card: "legacy-card", stepId: "legacy-parent" }, { card: "legacy-card" }), true);
	const home = { key: "learn", subject: e.id, contextId: path.contextId, pathId: path.id, lesson: "mixed", stepId: "read" };
	assert.equal(new Set([home, { ...home, stepId: "code" }, { ...home, stepId: undefined }, { ...home, pathId: "other" }, { ...home, contextId: "other" }, { ...home, subject: "other" }].map(unreadKey)).size, 6);
	const links = { ...owner, cards: e.record().cards, evidence: e.record().evidence }, expected = { ...owner, revision: path.revision, lesson: "mixed", step: "read" };
	const next = editLessonConversation(path, expected, { content: [{ kind: "read", title: "More", body: "One new idea." }] }, links);
	assert.equal(next.lessons[0].steps.length, path.lessons[0].steps.length + 1); assert.equal(next.position, path.position); assert.equal(path.lessons[0].steps.length, 6);
	assert.throws(() => editLessonConversation(next, expected, { content: [{ kind: "read", title: "Stale", body: "No rebase." }] }, links), /changed/);
	assert.throws(() => editLessonConversation(path, { ...expected, lesson: "future" }, { content: [{ kind: "read", title: "Future", body: "No future teaching." }] }, links), /available/);
	assert.throws(() => editLessonConversation(path, expected, { step: "code", body: "Not this Step." }, links), /only/);
	assert.throws(() => editLessonConversation(path, { ...expected, step: "question-1" }, { body: "Do not replace checks." }, links), /Checks/);
});

test("Task, Lesson and Step chats latch through chat, composer and action-bar focus", async (t) => {
	const e = await native(t), { h } = e;
	h.key(KEY.left); assert.match(h.text(), /Lesson chat/);
	h.mouse({ type: "click", button: "left", x: 110, y: 15 }); assert.match(h.nativeDock(), /\bLesson 1\b/);
	h.key("i"); assert.match(h.nativeDock(), /\bLesson 1\b/); h.key(KEY.focus);
	h.click("+ Help", true); assert.match(h.text(), /Close/); h.key(KEY.esc);
	assert.match(h.nativeDock(), /\bLesson 1\b/, "the action bar does not pick a Step");
	await h.say("Explain the Lesson as a whole", [said("LESSON_ONLY_REPLY")]);
	let entry = e.record().history.find((entry) => entry.text === "LESSON_ONLY_REPLY")!;
	assert.deepEqual([entry.contextId, entry.pathId, entry.lesson, entry.step], [e.path().contextId, e.path().id, "mixed", undefined]);
	h.click("A fenced example"); assert.match(h.text(), /Step 1 chat/);
	h.mouse({ type: "click", button: "left", x: 110, y: 15 }); h.key("i"); assert.match(h.nativeDock(), /\bStep 1\b/); h.key(KEY.focus);
	await h.say("Explain this Step", [said("STEP_ONLY_REPLY")]);
	entry = e.record().history.find((entry) => entry.text === "STEP_ONLY_REPLY")!;
	assert.deepEqual([entry.lesson, entry.step], ["mixed", "read"]); assert.doesNotMatch(h.text(), /LESSON_ONLY_REPLY/);
	await h.say("Read this saved Step thread", [call("read-own-thread", "pair_read", { what: "step", id: "read" })]);
	const saved = JSON.stringify(h.result("read-own-thread")); assert.match(saved, /STEP_ONLY_REPLY/); assert.doesNotMatch(saved, /LESSON_ONLY_REPLY|PRIVATE_TRY_KEY|Provisional only/);
	assert.doesNotMatch(h.state.contracts.join("\n"), /PRIVATE_TRY_KEY|CHOSEN_FEEDBACK_question-2|OTHER_FEEDBACK_question-2|Provisional only/);
	h.key(KEY.esc); assert.match(h.text(), /Task chat/);
	await h.say("Discuss the Task", [said("TASK_ONLY_REPLY")]);
	entry = e.record().history.find((entry) => entry.text === "TASK_ONLY_REPLY")!;
	assert.deepEqual([entry.contextId, entry.pathId, entry.lesson, entry.step], [e.path().contextId, undefined, undefined, undefined]);
	h.click("1  Trace and apply"); assert.doesNotMatch(h.text(), /TASK_ONLY_REPLY/);
	assert.deepEqual(h.errors, []);
});

test("arriving Steps stay on the captured Lesson, persist new across restart, and clear only on detail", async (t) => {
	const e = await native(t), { h } = e, original = structuredClone(e.path());
	const gate = h.block("release", [call("arrive", "pair_lesson", { action: "teach", content: [{ kind: "read", title: "Arrived Read", body: "ARRIVED_DETAIL_ONLY" }, { kind: "code", title: "Arrived Code", body: "Inspect this binding.", at: { path: "a.txt", start_line: 1, end_line: 1 } }] })]);
	t.after(() => gate.release()); h.state.script = [gate.step, [said("CAPTURED_READ_REPLY")]];
	const running = h.session.prompt("Add one new comparison and source place"); await gate.entered;
	h.key(">"); assert.match(h.text(), /Step 2 chat/); gate.release(); await running; await h.turn();
	assert.equal(h.result("arrive").isError, false, JSON.stringify(h.result("arrive")));
	const path = e.path(), added = path.lessons[0].steps.slice(-2);
	assert.deepEqual(path.lessons[0].steps.slice(0, 6), original.lessons[0].steps); assert.deepEqual(path.lessons.slice(1), original.lessons.slice(1)); assert.equal(path.position, original.position);
	assert.deepEqual(added.map((step) => step.title), ["Arrived Read", "Arrived Code"]);
	assert.doesNotMatch(h.text(), /CAPTURED_READ_REPLY|ARRIVED_DETAIL_ONLY/);
	const reply = e.record().history.find((entry) => entry.text === "CAPTURED_READ_REPLY")!; assert.deepEqual([reply.lesson, reply.step], ["mixed", "read"]);
	assert.equal(workspace.readCards(h.cwd, e.id).has(e.receipt(added[0].id)), false);
	h.key(KEY.left); await h.say("Improve the new Read without opening it", [call("edit-unread", "pair_lesson", { action: "revise", step: added[0].id, body: "REVISED_UNREAD_DETAIL" })]);
	assert.equal(h.result("edit-unread").isError, false, JSON.stringify(h.result("edit-unread")));
	assert.equal(workspace.readCards(h.cwd, e.id).has(e.receipt(added[0].id)), false, "editing and reading its owner's chat do not read the Step");
	const record = structuredClone(e.record()), { cwd, planId } = h; await h.close();
	const reopened = await harness(t, { reopen: { cwd, planId, workId: e.id } }); await open(reopened, e.id); reopened.key("l");
	let view = workspace.loadWork(cwd, e.id), row = lessonOverview(view, e.task, workspace.readCards(cwd, e.id)).rows[0];
	assert.ok(row.fresh >= 2); assert.deepEqual(workspace.workRecord(cwd, e.id), record); assert.equal(reopened.state.contracts.length, 0);
	reopened.click("1  Trace and apply"); assert.doesNotMatch(reopened.text(), /REVISED_UNREAD_DETAIL/);
	assert.equal(workspace.readCards(cwd, e.id).has(e.receipt(added[0].id)), false);
	reopened.click("Arrived Read"); assert.match(reopened.text(), /REVISED_UNREAD_DETAIL/);
	await until(() => workspace.readCards(cwd, e.id).has(e.receipt(added[0].id)), "actual detail read receipt");
	assert.equal(workspace.readCards(cwd, e.id).has(e.receipt(added[1].id)), false);
	reopened.key(KEY.left); await reopened.say("Clarify that same Step", [call("edit-read", "pair_lesson", { action: "revise", step: added[0].id, body: "Clarified, not a new Step." })]);
	assert.equal(reopened.result("edit-read").isError, false); assert.equal(workspace.readCards(cwd, e.id).has(e.receipt(added[0].id)), true);
	view = workspace.loadWork(cwd, e.id); assert.equal(view.lessonPath!.position, original.position); assert.equal(view.lessonPath!.lessons[0].steps.length, 8);
	assert.deepEqual(reopened.errors, []);
});

test("queued replies retain distinct Step subjects and return newest first without focus retargeting", async (t) => {
	const e = await native(t), { h } = e, gate = h.block("release", [said("FIRST_READ_REPLY")]); t.after(() => gate.release());
	h.state.script = [gate.step, [said("SECOND_CODE_REPLY")]];
	const running = h.session.prompt("First Step question"); await gate.entered; h.key(">");
	await h.session.prompt("Second Step question", { streamingBehavior: "steer" }); h.key("h"); gate.release(); await running; await h.turn();
	await until(() => e.record().history.some((entry) => entry.text === "SECOND_CODE_REPLY"), "queued second reply");
	const replies = e.record().history.filter((entry) => /^(FIRST_READ|SECOND_CODE)_REPLY$/.test(entry.text));
	assert.deepEqual(replies.map((entry) => [entry.text, entry.lesson, entry.step]), [["FIRST_READ_REPLY", "mixed", "read"], ["SECOND_CODE_REPLY", "mixed", "code"]]);
	const count = h.state.contracts.length, record = structuredClone(e.record());
	h.key("r"); assert.match(h.text(), /SECOND_CODE_REPLY/); assert.doesNotMatch(h.text(), /FIRST_READ_REPLY/);
	h.key("r"); assert.match(h.text(), /FIRST_READ_REPLY/); assert.doesNotMatch(h.text(), /SECOND_CODE_REPLY/);
	assert.deepEqual(e.record(), record); assert.equal(h.state.contracts.length, count); assert.deepEqual(h.errors, []);
});

test("past Lesson replies append only there; Works with equal local Step ids stay isolated", async (t) => {
	const e = await native(t, true), { h } = e, original = structuredClone(e.path());
	await h.say("Add one example here in the past Lesson", [call("past-append", "pair_lesson", { action: "teach", content: [{ kind: "read", title: "Past follow-up", body: "PAST_NEW_DETAIL" }] })], [said("PAST_OWNER_REPLY")]);
	assert.equal(h.result("past-append").isError, false, JSON.stringify(h.result("past-append")));
	assert.equal(e.path().position, 1); assert.deepEqual(e.path().lessons[1], original.lessons[1]); assert.equal(e.path().lessons[0].steps.length, 7);
	const other = await workspace.createWork(h.cwd, "Same local Step ids", { profile: e.record().profile, intent: "Keep the sibling's teaching separate" }), before = structuredClone(e.record());
	await h.edit((store) => store.saveLocal(scope(store, other.id), savedLessons(store.inspect()!.works[other.id])));
	await open(h, other.id); h.key("l"); assert.doesNotMatch(h.text(), /PAST_OWNER_REPLY|PAST_NEW_DETAIL/);
	await open(h, e.id); h.key("l"); h.click("1  Trace and apply"); assert.match(h.text(), /PAST_OWNER_REPLY/);
	assert.deepEqual(e.record(), before); assert.deepEqual(h.errors, []);
});

test("native sibling task contexts with equal Lesson/Step ids never share conversations or teaching", async (t) => {
	const e = await native(t), { h } = e;
	await h.say("First task Step question", [said("FIRST_TASK_STEP_REPLY")]);
	const firstContext = e.path().contextId, firstPath = structuredClone(e.path());
	await h.edit(async (store) => {
		let work = store.inspect()!.works[e.id], plan = store.inspect()!.plans[work.planId!];
		await store.selectTask({ workId: e.id, revision: work.revision }, { planId: plan.id, revision: plan.revision }, "2");
		await store.saveLocal(scope(store, e.id), savedLessons(store.inspect()!.works[e.id]));
		work = store.inspect()!.works[e.id];
		await store.selectTask({ workId: e.id, revision: work.revision }, { planId: plan.id, revision: plan.revision }, "1");
	});
	h.key(KEY.esc); h.click("2  Second"); h.click("1  Trace and apply");
	assert.doesNotMatch(h.text(), /FIRST_TASK_STEP_REPLY/);
	await h.say("Second task Step question", [call("second-teach", "pair_lesson", { action: "teach", content: [{ kind: "read", title: "Second task only", body: "SECOND_TASK_DETAIL" }] })], [said("SECOND_TASK_STEP_REPLY")]);
	assert.equal(h.result("second-teach").isError, false, JSON.stringify(h.result("second-teach")));
	const second = e.record().history.find((entry) => entry.text === "SECOND_TASK_STEP_REPLY")!;
	assert.notEqual(second.contextId, firstContext); assert.deepEqual([second.lesson, second.step], ["mixed", "read"]);
	assert.deepEqual(e.record().contexts[firstContext].lessonPath, firstPath);
	h.key(KEY.esc); h.click("1  First"); h.click("1  Trace and apply"); assert.match(h.text(), /FIRST_TASK_STEP_REPLY/); assert.doesNotMatch(h.text(), /SECOND_TASK_STEP_REPLY|SECOND_TASK_DETAIL/);
	assert.deepEqual(h.errors, []);
});
