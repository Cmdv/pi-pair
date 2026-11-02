/** Fresh Work footer, independent profile and explicit handback acceptance. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import { call, harness } from "./fixtures/shell.ts";

for (const driver of ["model", "user"] as const) test(`${driver} footer uses the saved Work profile and opening stays passive`, async (t) => {
	const h = await harness(t); await h.setSettings({ driver });
	assert.match(h.text(), /Write first prompt/); assert.equal(h.state.contracts.length, 0);
	assert.ok(Object.values(h.record().contexts).every((context) => !context.participates));
	await h.say("Discuss this task without implementation");
	assert.match(h.state.contracts.at(-1)!, new RegExp(`Driving: ${driver === "model" ? "Model drives" : "You drive"}`));
	assert.match(h.text(), /Continue/);
	assert.equal(/Mark task complete/.test(h.text()), driver === "user");
	for (const width of [38, 42, 64, 80, 130]) for (const rows of [12, 30]) {
		h.resize(rows); assert.ok(h.draw(width).every((line) => visibleWidth(line) <= width));
	}
	assert.deepEqual(h.errors, []);
});

test("linked Plan browsing is passive and ordinary Chat has no shared-append grant", async (t) => {
	const h = await harness(t), before = structuredClone(h.plan()), history = h.work().history;
	h.click("View plan"); assert.match(h.text(), /Read only/); assert.match(h.text(), /Back/);
	assert.match(h.text(), /Add task/); assert.doesNotMatch(h.text(), /Send to Plan/);
	h.click(`1  ${before.tasks[0].name}`); assert.match(h.text(), /Questions & answers/);
	assert.doesNotMatch(h.text(), /Send to Task|Approve task|Answer questions/);
	const delivered = h.state.contracts.length;
	await h.say("A normal Chat question", [{ type: "text", text: "A normal Chat answer" }]);
	assert.equal(h.state.contracts.length, delivered); assert.ok(!h.state.tools.at(-1)!.includes("pair_plan_write"));
	assert.deepEqual(h.plan(), before); assert.deepEqual(h.work().history, history); assert.deepEqual(h.errors, []);
});

test("model handback keeps acceptance available after a blocker but not during execution", async (t) => {
	const h = await harness(t), gate = h.block("release", [call("write", "write", { path: "a.txt", content: "finished change\n" })]);
	h.state.script = [[call("read", "read", { path: "a.txt" })], gate.step, [call("ready", "pair_report", { status: "implemented", summary: "Finished the change.", checks: "No checks needed", commitMessage: "feat: finish the change", changes: [{ path: "a.txt", why: "The requested change" }] })]];
	const running = h.session.prompt("Make a change");
	try { await gate.entered; assert.match(h.text(), /Choose task.*View plan/); assert.doesNotMatch(h.text(), /Mark task complete|Continue/); }
	finally { gate.release(); await running; await h.turn(); }
	assert.match(h.text(), /Review changes.*Continue.*Mark task complete/);
	assert.match(h.text(), /Task implementation: complete[\s\S]*Commit message/);
	await h.say("Continue but hit a blocker", [call("blocked", "pair_report", { status: "blocked", summary: "Need a decision", checks: "Waiting for a decision" })]);
	assert.match(h.text(), /Blocked/); assert.match(h.text(), /Mark task complete/);
	assert.ok(!h.plan().tasks[0].done); assert.equal(h.record().status, "open"); assert.equal(!!h.plan().closed, false); assert.deepEqual(h.errors, []);
});

test("follow-up questions do not accept the task; the user's action does not finish Work or close Plan", async (t) => {
	const h = await harness(t), report = { status: "implemented", summary: "Finished.", checks: "No checks needed", commitMessage: "fix: preserve explicit acceptance", changes: [] };
	await h.say("Finish this task", [call("ready", "pair_report", report)]);
	assert.deepEqual(h.work().history!.find((entry) => entry.report)?.report, report);
	for (const question of ["Is the task complete?", "Give me a commit message"]) {
		await h.say(question, [{ type: "text", text: "Review and accept the implementation." }]);
		assert.equal(h.work().progress["1"].outcome, "paused"); assert.match(h.text(), /Mark task complete/); assert.ok(!h.plan().tasks[0].done);
	}
	await h.pick("Mark task complete"); assert.equal(h.plan().tasks[0].done, true); assert.ok(!h.plan().tasks[1].done);
	assert.equal(h.record().status, "open"); assert.equal(!!h.plan().closed, false); assert.deepEqual(h.errors, []);
});

test("new completed reports require commit text and incomplete reports cannot offer it", async (t) => {
	const h = await harness(t);
	for (const [id, params, error] of [
		["missing", { status: "implemented" }, /requires a nonblank commitMessage/],
		["blank", { status: "implemented", commitMessage: "   " }, /requires a nonblank commitMessage/],
		["blocked-commit", { status: "blocked", commitMessage: "fix: not complete" }, /incomplete report cannot include/],
	] as const) {
		await h.say("Report this request", [call(id, "pair_report", { ...params, summary: "Not saved", checks: "No checks run" })]);
		assert.equal(h.result(id).isError, true); assert.match(JSON.stringify(h.result(id).content), error);
		assert.ok(h.work().history!.every((entry) => !entry.report)); assert.doesNotMatch(h.text(), /Mark task complete/);
	}
	await h.say("Report a block", [call("incomplete", "pair_report", { status: "blocked", summary: "Need a decision", checks: "No checks run" })]);
	assert.match(h.text(), /Task implementation: incomplete/); assert.doesNotMatch(h.text(), /Mark task complete|Commit message/);
	await h.say("Finish after the decision", [call("complete", "pair_report", { status: "implemented", summary: "Finished", checks: "No checks needed", commitMessage: "  fix: finish the task\n\nKeep explicit acceptance.\n" })]);
	assert.equal(h.result("complete").isError, false); assert.equal(h.result("complete").details.report.commitMessage, "fix: finish the task\n\nKeep explicit acceptance.");
	assert.match(h.text(), /Mark task complete/); assert.ok(!h.plan().tasks[0].done); assert.deepEqual(h.errors, []);
});
