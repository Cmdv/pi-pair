/** The overview's Next card: plan-order locking for learning Work and explicit Start actions. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { harness, KEY, until } from "./fixtures/shell.ts";
import { defaultProfile } from "../src/core/work/profile.ts";
import { planToken } from "./workspace-fixtures.ts";
import { savePlan } from "./fixtures/records.ts";
import { writeTask } from "../src/core/plans/plan.ts";

const learning = (h: Awaited<ReturnType<typeof harness>>) => h.edit((storage) => storage.updateWork({ workId: h.workId, revision: h.record().revision }, { profile: { ...defaultProfile(), driver: "user", learning: { enabled: true, approach: "checked" } } }));
const selected = (h: Awaited<ReturnType<typeof harness>>) => { const record = h.record(), binding = record.contexts[record.selectedContextId].binding; return binding.kind === "plan-task" ? binding.taskId : undefined; };

test("learning Work follows plan order; Skip ahead opens a later task without sending anything", async (t) => {
	const h = await harness(t, { overview: true }); await learning(h); await h.pick("Skip setup");
	assert.match(h.text(), /Start learning/);
	h.click("2  Second"); assert.match(h.text(), /Skip ahead to this task/); assert.equal(selected(h), "1"); assert.equal(h.state.contracts.length, 0);
	await h.pick("Skip ahead to this task"); assert.equal(selected(h), "2"); assert.equal(h.state.contracts.length, 0);
	assert.ok(Object.values(h.record().contexts).every((context) => context.progress === "idle")); assert.deepEqual(h.errors, []);
});

test("learning preview names earlier tasks by moved Plan position, not numeric ID", async (t) => {
	const h = await harness(t, { overview: true }); await learning(h); await h.pick("Skip setup");
	h.click("2  Second"); await h.pick("Skip ahead to this task"); h.key(KEY.esc);
	await h.edit((storage) => storage.reorderPlan(planToken(storage.inspect()!.plans[h.planId]), ["2", "1"]));
	h.click("1  First"); assert.match(h.text(), /Comes after: 2 · Second/);
	assert.match(h.text(), /Skip ahead to this task/); assert.equal(selected(h), "2"); assert.equal(h.state.contracts.length, 0);
	await h.pick("Skip ahead to this task"); assert.equal(selected(h), "1");
	assert.ok(Object.values(h.record().contexts).every((context) => context.progress === "idle")); assert.deepEqual(h.errors, []);
});

test("Start learning opens the current task and sends exactly one guide request", async (t) => {
	const h = await harness(t, { overview: true }); await learning(h); await h.pick("Skip setup");
	await h.pick("Start learning");
	assert.equal(h.state.contracts.length, 1); assert.match(h.state.contracts[0], /Begin checked learning|teaching request/);
	assert.equal(selected(h), "1"); assert.deepEqual(h.errors, []);
});

test("a Work whose tasks still need Accept is not complete", async (t) => {
	const h = await harness(t, { overview: true });
	await savePlan(h, (plan) => writeTask(writeTask(plan, "1", { text: "Changed first." }), "2", { text: "Changed second." }));
	assert.match(h.text(), /0 of 2 tasks/); assert.match(h.text(180), /Not started · needs Accept in the Plan/);
	assert.doesNotMatch(h.text(), /All tasks are complete|Start task/);
});

test("without learning nothing waits and Start task sends one work request", async (t) => {
	const h = await harness(t, { overview: true });
	h.click("2  Second"); await h.turn(); assert.doesNotMatch(h.text(), /Skip ahead/); assert.equal(selected(h), "2"); h.click("Choose task");
	await h.pick("Start task");
	assert.equal(h.state.contracts.length, 1); assert.match(h.state.contracts[0], /Start task|Task 1/); assert.equal(selected(h), "1"); assert.deepEqual(h.errors, []);
});

test("browsing leaves the active task running; only explicit Stop and start can switch it", async (t) => {
	const h = await harness(t), gate = h.block("abort");
	h.state.script = [gate.step]; const first = h.session.prompt("Work on the first task"); await gate.entered;
	try {
		h.click("Choose task");
		assert.match(h.text(), /1  First[^\n]*Running/); assert.match(h.text(), /2  Second[^\n]*Not started/);
		h.click("2  Second"); assert.equal(selected(h), "1"); assert.equal(h.state.contracts.length, 1);
		h.click("Start task"); assert.match(h.text(), /stops the running request for task 1/);
		h.key(KEY.esc); assert.equal(selected(h), "1"); assert.equal(h.session.isStreaming, true);
		h.click("Start task"); h.click("Stop and start", true); await first;
		await until(() => h.text().includes("Start out of order"), "out-of-order choice after stopping task 1");
		await h.pick("Start out of order"); assert.equal(selected(h), "2"); assert.equal(h.state.contracts.length, 2);
		h.click("Choose task"); assert.match(h.text(), /1  First[^\n]*Interrupted/); assert.deepEqual(h.errors, []);
	} finally { await h.session.abort(); await first; }
});

test("a linked Work without goals or intent learns toward the task and plan goal, not its title", async (t) => {
	const h = await harness(t, { overview: true }); await learning(h);
	assert.equal(h.work().lesson?.goal, "First · Do the flow.");
});
