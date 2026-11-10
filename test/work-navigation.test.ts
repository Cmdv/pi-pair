import assert from "node:assert/strict";
import { test } from "node:test";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { call, harness, KEY } from "./fixtures/shell.ts";
import { freezeAppend } from "../src/core/plans/append.ts";

const report = { status: "implemented", summary: "Delivery is implemented, not accepted.", checks: "Fixture check only", commitMessage: "feat: deliver task one" };

test("linked Work creation retains canonical Plan identity and never starts a request", async (t) => {
	const h = await harness(t, { place: "plan" }), original = h.plan();
	h.state.editorText = "Keep this unsent draft"; h.click("Start work");
	assert.match(h.text(), /New work · Profile/); assert.match(h.text(), /Driving/); assert.match(h.text(), /Learning/); assert.match(h.text(), /Test style/);
	assert.doesNotMatch(h.text(), /Work name|Continue to profile|Back to name|Suggested|Model pauses|Run tests/);
	h.click("You drive"); h.click("On"); h.click("With changes"); await h.pick("Create Work");
	await h.turn();
	const state = h.snapshot(), works = Object.values(state.works);
	assert.equal(works.length, 1); assert.notEqual(works[0].id, h.planId); assert.equal(works[0].planId, h.planId); assert.equal(works[0].title, original.title);
	assert.equal(works[0].profile.driver, "user"); assert.equal(works[0].profile.learning.enabled, true); assert.equal(works[0].profile.create, "with"); assert.deepEqual(works[0].learningGoals, []);
	assert.deepEqual(h.plan().tasks, original.tasks); assert.equal(!!h.plan().closed, false);
	assert.equal(h.state.contracts.length, 0); assert.equal(h.state.editorText, "Keep this unsent draft");
});

test("opening and selecting linked tasks is passive; only a deliberate request participates", async (t) => {
	const h = await harness(t, { overview: true });
	await h.pick("1  First"); assert.equal(h.state.contracts.length, 0); assert.equal(h.record().contexts[h.record().selectedContextId].participates, false);
	await h.pick("Choose task"); await h.pick("2  Second");
	assert.equal(h.state.contracts.length, 0); assert.ok(Object.values(h.work().progress).every((progress) => !progress.started));
	await h.say("Start task two explicitly");
	assert.equal(h.state.contracts.length, 1); assert.match(h.state.contracts[0], /Second/); assert.equal(h.record().contexts[h.record().selectedContextId].participates, true);
	await h.pick("Choose task"); await h.pick("1  First");
	assert.equal(h.state.contracts.length, 1); assert.equal(h.record().contexts[h.record().selectedContextId].participates, false);
	assert.deepEqual(h.errors, []);
});

test("report, canonical acceptance and Work delivery finish are three distinct actions", async (t) => {
	const h = await harness(t); await h.say("Finish implementation", [call("ready", "pair_report", report)]);
	assert.equal(h.result("ready").isError, false); assert.equal(h.plan().tasks[0].done, undefined); assert.equal(!!h.plan().closed, false); assert.equal(h.record().status, "open");
	await h.say("What was the commit message?"); assert.match(h.text(), /Mark task complete/);
	await h.pick("Mark task complete"); assert.equal(h.plan().tasks[0].done, true); assert.equal(h.record().status, "open"); assert.equal(!!h.plan().closed, false);
	assert.equal(h.state.contracts.length, 2); assert.deepEqual(h.errors, []);
});

for (const choice of ["keep", "escape", "close"] as const) test(`Finish work offers separate Plan closure: ${choice}`, async (t) => {
	const h = await harness(t, { overview: true }), sibling = await h.edit(async (storage) => (await storage.createWork({ title: "Open sibling", plan: { planId: h.planId, revision: storage.inspect()!.plans[h.planId].revision } })).value);
	h.click("Manage…"); await h.pick("Finish work");
	const text = h.text().replace(/[│\s]+/g, " "); assert.match(text, /Close Plan separately/); assert.match(text, /Unfinished canonical tasks: 1: First, 2: Second/); assert.match(text, /Open sibling/);
	assert.equal(h.record().status, "finished"); assert.equal(!!h.plan().closed, false);
	if (choice === "keep") h.key(KEY.enter); else if (choice === "escape") h.key(KEY.esc); else await h.pick("Close Plan", true);
	await h.turn(); assert.equal(!!h.plan().closed, choice === "close"); assert.equal(h.record().status, "finished"); assert.deepEqual(h.snapshot().works[sibling.id], sibling);
	assert.equal(h.plan().tasks.some((task) => task.done), false); assert.deepEqual(h.errors, []);
});

test("closing the Plan requires a fresh explicit reopen before linked implementation", async (t) => {
	const h = await harness(t);
	await h.edit((storage) => storage.setPlanClosed({ planId: h.planId, revision: h.plan().revision }, true));
	await h.say("Implement despite the closed Plan", [call("forbidden", "write", { path: "a.txt", content: "forbidden" })]);
	assert.equal(h.read("a.txt"), "before\n"); assert.equal(h.state.contracts.length, 0); assert.match(h.text() + h.notices.join("\n"), /Reopen.*Plan/i);
	h.key(KEY.esc); h.key(KEY.focus); await h.pick("Reopen plan");
	await h.say("Fresh implementation", [call("allowed", "write", { path: "created.txt", content: "created" })]);
	assert.equal(h.result("allowed").isError, false); assert.equal(h.read("created.txt"), "created"); assert.equal(!!h.plan().closed, false);
});

test("task cards remain bounded; keyboard entry never sends a model turn", async (t) => {
	const h = await harness(t, { overview: true });
	await h.edit((storage) => storage.appendPlan(freezeAppend(storage.inspect()!, h.planId, h.plan().revision, {
		tasks: ["Third", "Fourth"].map((name) => ({ name, text: `${name} task.`, brief: "Done when: delivered. Start from: the task. Checks: verify." })),
	})));
	for (const width of [38, 64, 130]) for (const rows of [12, 30]) {
		h.resize(rows); const lines = h.draw(width), text = lines.map(stripTerminalSequences);
		assert.ok(lines.length <= rows); assert.ok(lines.every((line) => visibleWidth(line) <= width)); assert.match(text.at(-1)!, /Back/);
	}
	h.resize(48);
	for (const width of [38, 80, 130]) {
		for (const [dir, ids] of [[KEY.down, ["2", "3", "4"]], [KEY.up, ["3", "2", "1"]]] as const) for (const id of ids) {
			h.draw(width); h.key(dir); h.key(KEY.enter); await h.turn();
			const binding = h.record().contexts[h.record().selectedContextId].binding;
			assert.ok(binding.kind === "plan-task" && binding.taskId === id, `reading order reaches task ${id} at width ${width}`);
			h.key("b"); await h.turn(); // Back retains this card; Choose task deliberately resets to the first.
		}
	}
	h.text(); h.key(KEY.enter); await h.turn(); assert.equal(h.state.contracts.length, 0); assert.ok(Object.values(h.work().progress).every((progress) => !progress.started));
	assert.deepEqual(h.errors, []);
});
