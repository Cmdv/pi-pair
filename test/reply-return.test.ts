/** Replies stay at their captured home; the reader decides when to return there. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { harness } from "./fixtures/shell.ts";
import { learning, prepare } from "./fixtures/learning.ts";

test("a Plan-task reply offers a return link, opens its conversation and leaves the native draft and session owner alone", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] });
	h.click("1  First");
	const gate = h.block("release", [{ type: "text", text: "PLAN_ORIGIN_REPLY" }]);
	h.state.script = [gate.step]; const running = h.session.prompt("Discuss this task"); await gate.entered;
	h.key("h"); h.state.editorText = "Unsent native draft";
	gate.release(); await running; await h.turn();
	assert.doesNotMatch(h.text(), /PLAN_ORIGIN_REPLY/);
	assert.match(h.text(), /Reply in Task 1/);
	const contracts = h.state.contracts.length, before = h.snapshot();
	const line = h.text().split("\n")[1];
	h.mouse({ type: "click", button: "left", x: line.indexOf("↩ Reply") + 3, y: 1 });
	assert.match(h.text(), /PLAN_ORIGIN_REPLY/);
	assert.doesNotMatch(h.text(), /↩ Reply.*Open/);
	assert.equal(h.state.editorText, "Unsent native draft");
	assert.equal(h.state.contracts.length, contracts);
	assert.deepEqual(h.snapshot(), before);
	assert.deepEqual(h.errors, []);
});

test("two unread Plan replies return to their distinct origins, newest first", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] });
	for (const [prompt, answer] of [["Discuss the whole Plan", "PLAN_OVERVIEW_REPLY"], ["Discuss task one", "PLAN_TASK_REPLY"]]) {
		if (answer === "PLAN_TASK_REPLY") { h.key("p"); h.click("1  First"); }
		const gate = h.block("release", [{ type: "text", text: answer }]);
		h.state.script = [gate.step]; const running = h.session.prompt(prompt); await gate.entered;
		if (answer === "PLAN_OVERVIEW_REPLY") h.key("]"); // Keep its conversation folded while opening the task.
		h.key("h"); gate.release(); await running; await h.turn();
	}
	assert.match(h.text(), /Reply in Task 1/);
	const contracts = h.state.contracts.length, before = h.snapshot();
	h.key("u"); assert.match(h.text(), /PLAN_TASK_REPLY/);
	assert.match(h.text(), /Reply in Plan/);
	h.key("u"); assert.match(h.text(), /PLAN_OVERVIEW_REPLY/);
	assert.doesNotMatch(h.text(), /↩ Reply.*Open/);
	assert.deepEqual(h.snapshot(), before);
	assert.equal(h.state.contracts.length, contracts);
	assert.deepEqual(h.errors, []);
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
	assert.match(h.text(), /Reply in Task 1/);
	h.state.editorText = "An unsent draft for the other Work";
	const before = h.snapshot(), contracts = h.state.contracts.length;
	h.key("u");
	assert.match(h.text(), /PASSIVE_PLAN_TASK_REPLY/);
	assert.doesNotMatch(h.text(), /↩ Reply.*Open/);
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
	assert.doesNotMatch(h.text(), /WORK_ORIGIN_REPLY/); assert.match(h.text(), /Reply in Work/);
	const before = h.snapshot(), contracts = h.state.contracts.length;
	h.key("u");
	assert.match(h.text(), /WORK_ORIGIN_REPLY/);
	assert.doesNotMatch(h.text(), /↩ Reply.*Open/);
	assert.deepEqual(h.snapshot(), before);
	assert.equal(h.state.contracts.length, contracts);
	assert.deepEqual(h.errors, []);
});

test("an unread Learning card reply links back to that card rather than whichever card was browsed later", async (t) => {
	const e = await learning(t); await prepare(e); e.go("Open step"); const h = e.h;
	const gate = h.block("release", [{ type: "text", text: "LEARNING_CARD_REPLY" }]);
	h.state.script = [gate.step]; const running = h.session.prompt("Explain this card"); await gate.entered;
	h.key("]"); gate.release(); await running; await h.turn();
	h.key(">"); h.key("]");
	assert.doesNotMatch(h.text(), /LEARNING_CARD_REPLY/);
	assert.match(h.text(), /Reply in Ask about/);
	const before = h.snapshot(), contracts = h.state.contracts.length;
	h.key("u");
	assert.match(h.text(), /LEARNING_CARD_REPLY/);
	assert.doesNotMatch(h.text(), /↩ Reply.*Open/);
	assert.deepEqual(h.snapshot(), before);
	assert.equal(h.state.contracts.length, contracts);
	assert.deepEqual(h.errors, []);
});
