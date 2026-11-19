/** The overview's Next card: plan-order locking for learning Work and explicit Start actions. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { harness, KEY } from "./fixtures/shell.ts";
import { defaultProfile } from "../src/core/work/profile.ts";
import { planToken } from "./workspace-fixtures.ts";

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

test("without learning nothing waits and Start task sends one work request", async (t) => {
	const h = await harness(t, { overview: true });
	h.click("2  Second"); await h.turn(); assert.doesNotMatch(h.text(), /Skip ahead/); assert.equal(selected(h), "2"); h.click("Choose task");
	await h.pick("Start task");
	assert.equal(h.state.contracts.length, 1); assert.match(h.state.contracts[0], /Start task|Task 1/); assert.equal(selected(h), "1"); assert.deepEqual(h.errors, []);
});

test("a linked Work without goals or intent learns toward the task and plan goal, not its title", async (t) => {
	const h = await harness(t, { overview: true }); await learning(h);
	assert.equal(h.work().lesson?.goal, "First · Do the flow.");
});
