/** Replies stay at their captured home; the reader decides when to return there. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { call, harness, KEY, until } from "./fixtures/shell.ts";
import { learning, prepare } from "./fixtures/learning.ts";

test("π acknowledges its mounted transcript, not a covered view or a layout measurement", async (t) => {
	const h = await harness(t);
	h.key("π"); await h.say("Reply here", [{ type: "text", text: "NATIVE_VISIBLE" }]);
	assert.match(h.text(), /NATIVE_VISIBLE/); h.key("h"); assert.doesNotMatch(h.text(), /New reply —/);
	h.key("π"); h.state.nativeOverlay = true;
	await h.say("Reply while a native dialog covers chat", [{ type: "text", text: "NATIVE_COVERED" }]);
	h.draw(); h.state.nativeOverlay = false;
	// Navigating away first measures the old frame. That measurement isn't a visible visit.
	h.key("h"); assert.match(h.text(), /New reply — π › Pi chat/);
	h.key("\x1bp"); assert.match(h.text(), /NATIVE_COVERED/); h.key("h"); assert.doesNotMatch(h.text(), /New reply —/);
	assert.deepEqual(h.errors, []);
});

test("an off-page π reply connects around Settings and leaves editing keys with the field", async (t) => {
	const h = await harness(t); h.key("π");
	const gate = h.block("release", [{ type: "text", text: "NATIVE_AWAY" }]);
	h.state.script = [gate.step]; const running = h.session.prompt("Reply in Pi"); await gate.entered;
	h.key("h"); gate.release(); await running; await h.turn();
	const [tabs, tools, cue] = h.text().split("\n");
	assert.match(tabs, /π━┓/); assert.match(tools, /settings┃/); assert.match(cue, / New reply — π › Pi chat ┛/);
	h.key("f"); h.key("π"); h.key("p"); h.key("w"); assert.match(h.text(), /πpw/); assert.match(h.text(), /New reply — π/);
	h.state.editorText = "Unsent draft";
	h.mouse({ type: "click", button: "left", x: tabs.indexOf("π"), y: 0 });
	assert.match(h.text(), /NATIVE_AWAY/); assert.doesNotMatch(h.text(), /New reply —/);
	assert.equal(h.state.editorText, "Unsent draft"); assert.deepEqual(h.errors, []);
});

test("a Plan-task reply offers a return link, opens its conversation and leaves the native draft and session owner alone", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] });
	h.click("1  First");
	const gate = h.block("release", [{ type: "text", text: "PLAN_ORIGIN_REPLY" }]);
	h.state.script = [gate.step]; const running = h.session.prompt("Discuss this task"); await gate.entered;
	h.key("h"); h.state.editorText = "Unsent native draft";
	gate.release(); await running; await h.turn();
	assert.doesNotMatch(h.text(), /PLAN_ORIGIN_REPLY/);
	assert.match(h.text(), /New reply — Plan › Flow › Task 1/);
	const contracts = h.state.contracts.length, before = h.snapshot();
	const line = h.text().split("\n")[2];
	h.mouse({ type: "click", button: "left", x: line.indexOf("New reply") + 3, y: 2 });
	assert.match(h.text(), /PLAN_ORIGIN_REPLY/);
	assert.doesNotMatch(h.text(), /New reply —/);
	assert.equal(h.state.editorText, "Unsent native draft");
	assert.equal(h.state.contracts.length, contracts);
	assert.deepEqual(h.snapshot(), before);
	assert.deepEqual(h.errors, []);
});

test("a waiting question stays at its task; r opens it without sending or losing a draft", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] }); h.click("1  First");
	const gate = h.block("release", [call("awaiting", "pair_ask", { questions: [{ label: "Choice", question: "Which source?", options: ["Local", "Shared"] }] })]);
	h.state.script = [gate.step]; const running = h.session.prompt("Clarify the source");
	try {
		await gate.entered; h.key("h"); h.state.editorText = "Unsent draft"; gate.release();
		await until(() => /New question — Plan › Flow › Task 1/.test(h.text()), "waiting question on another page");
		assert.doesNotMatch(h.text(), /Which source\?/); const turns = h.state.contracts.length;
		h.key("r"); await until(() => /0 of 1 answered/.test(h.text()), "question at its own destination");
		assert.match(h.text(), /Which source\?/); assert.equal(h.result("awaiting"), undefined); assert.equal(h.state.contracts.length, turns);
		h.key(KEY.right); h.key(KEY.enter); h.key(KEY.enter); await running; await h.turn();
		assert.ok(!h.result("awaiting").isError); assert.equal(h.state.editorText, "Unsent draft");
		assert.doesNotMatch(h.text(), /New (question|reply) —/); assert.deepEqual(h.errors, []);
	} finally { gate.release(); await h.session.abort(); await running; }
});

test("two unread Plan replies return to their distinct origins, newest first", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] });
	for (const [task, answer] of [["2  Second", "SECOND_TASK_REPLY"], ["1  First", "FIRST_TASK_REPLY"]]) {
		h.click(task);
		const gate = h.block("release", [{ type: "text", text: answer }]);
		h.state.script = [gate.step]; const running = h.session.prompt(`Discuss ${task}`); await gate.entered;
		if (answer === "FIRST_TASK_REPLY") h.key("h"); else h.click("1  First");
		gate.release(); await running; await h.turn();
	}
	assert.match(h.text(), /New reply — Plan › Flow › Task 1/);
	const contracts = h.state.contracts.length, before = h.snapshot();
	h.key("r"); assert.match(h.text(), /FIRST_TASK_REPLY/);
	assert.match(h.text(), /New reply — Plan › Flow › Task 2/);
	h.key("p"); assert.doesNotMatch(h.text(), /SECOND_TASK_REPLY/);
	h.key("r"); assert.match(h.text(), /SECOND_TASK_REPLY/);
	assert.doesNotMatch(h.text(), /New reply —/);
	assert.deepEqual(h.snapshot(), before);
	assert.equal(h.state.contracts.length, contracts);
	assert.deepEqual(h.errors, []);
});

test("narrow Plan chat clears only replies in the snapshot the reader opened", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] }); h.click("1  First");
	const first = h.block("release", [{ type: "text", text: "SNAPSHOT_ONE" }]);
	h.state.script = [first.step]; const running = h.session.prompt("First question"); await first.entered;
	h.key("h"); first.release(); await running; await h.turn();
	assert.match(h.text(48), /New reply — Plan/); h.key("r");
	assert.match(h.text(48), /Plan chat[\s\S]*SNAPSHOT_ONE/); h.key(KEY.esc);
	assert.doesNotMatch(h.text(48), /New reply —/);
	const second = h.block("release", [{ type: "text", text: "SNAPSHOT_TWO" }]);
	h.state.script = [second.step]; const again = h.session.prompt("Second question"); await second.entered;
	h.key("]"); assert.match(h.text(48), /Plan chat[\s\S]*SNAPSHOT_ONE/);
	second.release(); await again; await h.turn(); assert.doesNotMatch(h.text(48), /SNAPSHOT_TWO/);
	h.key(KEY.esc); assert.match(h.text(48), /New reply — Plan/);
	h.key("]"); assert.match(h.text(48), /SNAPSHOT_TWO/); h.key(KEY.esc);
	assert.doesNotMatch(h.text(48), /New reply —/); assert.deepEqual(h.errors, []);
});

test("returning to a Plan-task reply from another Pi-session owner reads the saved thread without adopting the Plan", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] });
	const other = (await h.edit((storage) => storage.createWork({ title: "Other owner", intent: "Keep browsing" }))).value;
	h.click("1  First");
	const gate = h.block("release", [{ type: "text", text: "PASSIVE_PLAN_TASK_REPLY" }]);
	h.state.script = [gate.step]; const running = h.session.prompt("Discuss the Plan task"); await gate.entered;
	h.key("h"); gate.release(); await running; await h.turn();
	await h.command(`/pair:start ${other.id}`);
	assert.doesNotMatch(h.text(), /PASSIVE_PLAN_TASK_REPLY/);
	assert.match(h.text(), /New reply — Plan › Flow › Task 1/);
	h.state.editorText = "An unsent draft for the other Work";
	const before = h.snapshot(), contracts = h.state.contracts.length;
	h.key("r");
	assert.match(h.text(), /PASSIVE_PLAN_TASK_REPLY/);
	assert.doesNotMatch(h.text(), /New reply —/);
	assert.equal(h.state.editorText, "An unsent draft for the other Work");
	assert.deepEqual(h.snapshot(), before);
	assert.equal(h.state.contracts.length, contracts);
	assert.deepEqual(h.errors, []);
});

test("Work reply return is explicit, keeps browsing passive and follows the captured task context", async (t) => {
	const h = await harness(t);
	const gate = h.block("release", [{ type: "text", text: "WORK_ORIGIN_REPLY" }]);
	h.state.script = [gate.step]; const running = h.session.prompt("Discuss the selected task"); await gate.entered;
	h.key("h"); gate.release(); await running; await h.turn();
	assert.doesNotMatch(h.text(), /WORK_ORIGIN_REPLY/); assert.match(h.text(), /New reply — Work ›/);
	const before = h.snapshot(), contracts = h.state.contracts.length;
	h.key("r");
	assert.match(h.text(), /WORK_ORIGIN_REPLY/);
	assert.doesNotMatch(h.text(), /New reply —/);
	assert.deepEqual(h.snapshot(), before);
	assert.equal(h.state.contracts.length, contracts);
	assert.deepEqual(h.errors, []);
});

test("a Work question follows the notice, not the browsed task", async (t) => {
	const h = await harness(t), gate = h.block("release", [call("waiting", "pair_ask", { questions: [{ label: "Choice", question: "Which direction?", options: ["Left", "Right"] }] })]);
	h.state.script = [gate.step]; const running = h.session.prompt("Ask on first");
	try {
		await gate.entered; h.click("2  Second"); gate.release();
		await until(() => /New question — Work › Delivery A › Task 1/.test(h.text()));
		h.key("w"); assert.match(h.nativeDock(), /Second/); assert.equal(h.result("waiting"), undefined);
		h.mouse({ type: "click", button: "left", x: h.text().split("\n")[2].indexOf("New question"), y: 2 });
		assert.match(h.text(), /Which direction\?/); h.key(KEY.right); h.key(KEY.enter); h.key(KEY.enter);
		await running; await h.turn();
		assert.equal(h.work().history!.find(entry => entry.kind === "question")?.task, "1");
		assert.deepEqual(h.errors, []);
	} finally { gate.release(); await h.session.abort(); await running; }
});

test("a genuine external task change blocks sending with recovery instructions", async (t) => {
	const h = await harness(t); h.draw();
	await h.edit(storage => storage.selectTask({ workId: h.workId, revision: h.record().revision }, { planId: h.planId, revision: h.plan().revision }, "2"));
	await h.say("Keep this unsent");
	assert.match(h.text(), /Reopen the Work from Home/); assert.equal(h.state.editorText, "Keep this unsent");
	assert.equal(h.state.contracts.length, 0);
});

test("Work tabs preserve browsing; returning to a different task leaves both conversations usable", async (t) => {
	const h = await harness(t), gate = h.block("release", [{ type: "text", text: "FIRST_ONLY" }]);
	h.state.script = [gate.step]; const running = h.session.prompt("Start first");
	try { await gate.entered; h.click("2  Second"); }
	finally { gate.release(); await running; await h.turn(); }
	assert.match(h.text(90), /New reply — Work › Delivery A › Task 1/);
	assert.doesNotMatch(h.text(90).split("\n")[1], /▎settings/);
	h.key("h"); h.key("w"); assert.match(h.nativeDock(), /Send to Second/);
	h.key("h"); const tabs = h.text().split("\n")[0];
	h.mouse({ type: "click", button: "left", x: tabs.indexOf("work"), y: 0 });
	assert.match(h.nativeDock(), /Send to Second/);
	await h.say("Start second"); assert.equal(h.work().selection, "2");
	h.draw(); h.key("r"); assert.match(h.text(), /FIRST_ONLY/); assert.equal(h.work().selection, "2");
	await h.say("Follow up first");
	assert.equal(h.work().history!.find(entry => entry.text === "Follow up first")?.task, "1");
	h.click("2  Second"); assert.match(h.text(), /▌[^\n]*2 +Second/);
	h.click("1  First"); assert.match(h.text(), /▌[^\n]*1 +First/);
	h.key(KEY.down); assert.match(h.nativeDock(), /Send to Second/);
	await h.say("Follow up second");
	assert.equal(h.work().history!.find(entry => entry.text === "Follow up second")?.task, "2");
	assert.deepEqual(h.errors, []);
});

test("a Step reply is neither displayed nor acknowledged in its sibling's chat; r returns to its captured Step", async (t) => {
	const e = await learning(t); await prepare(e); e.go("Open step"); const h = e.h;
	const gate = h.block("release", [{ type: "text", text: "LEARNING_CARD_REPLY" }]);
	h.state.script = [gate.step]; const running = h.session.prompt("Explain this card"); await gate.entered;
	h.key("]"); h.key(">"); gate.release(); await running; await h.turn(); h.key("]");
	assert.doesNotMatch(h.text(), /LEARNING_CARD_REPLY/); assert.match(h.text(), /Step 2 chat/); assert.match(h.text(90), /New reply — Work › Delivery A › Task 1 › Lesson 1 › Step 1/);
	const before = h.snapshot(), contracts = h.state.contracts.length;
	h.key("r");
	assert.match(h.text(), /Step 1 chat/); assert.match(h.text(), /LEARNING_CARD_REPLY/);
	assert.doesNotMatch(h.text(), /New reply —/);
	assert.deepEqual(h.snapshot(), before);
	assert.equal(h.state.contracts.length, contracts);
	assert.deepEqual(h.errors, []);
});
