import assert from "node:assert/strict";
import { test } from "node:test";
import { approved } from "../src/core/plans/plan.ts";
import { planToken, requestDraft } from "./fixtures/append.ts";
import { call, harness, KEY, textOf, until } from "./fixtures/shell.ts";

const ids = (h: Awaited<ReturnType<typeof harness>>) => h.plan().tasks.map((task) => task.id);

test("Plan owner moves a shared task directly without a model turn or Work context changes", async (t) => {
	const h = await harness(t, { place: "plan" });
	await h.edit(async (storage) => {
		for (const title of ["Active", "Finished"]) {
			const linked = (await storage.createWork({ title, plan: planToken(storage.inspect()!.plans[h.planId]) })).value;
			if (title === "Finished") await storage.updateWork({ workId: linked.id, revision: linked.revision }, { status: "finished" });
		}
	});
	const before = h.snapshot(), calls = h.state.contracts.length;
	assert.doesNotMatch(h.text(), /Utilities/);
	h.key("c"); assert.match(h.text(), /Change task order/);
	const lines = h.text().split("\n"), y = lines.findIndex(line => line.includes("1. First")), x = lines[y].indexOf("1. First");
	h.mouse({ type: "wheel", x, y, wheelDelta: 1 }); assert.match(h.text(), /Position 2 of 2/);
	h.mouse({ type: "wheel", x, y, wheelDelta: -1 }); assert.match(h.text(), /Position 1 of 2/);
	h.key(KEY.down); h.key(KEY.right); h.key(KEY.enter); // Select Second and move it up.
	assert.match(h.text(), /1\. Second/); assert.deepEqual(ids(h), ["1", "2"], "moves only change the preview");
	const narrow = h.text(52); assert.match(narrow, /1\. Second/); assert.match(narrow, /Move down/);
	assert.match(narrow, /Save order.*Cancel/, "the preview and actions survive a resize to the stacked layout");
	h.key(KEY.esc); assert.deepEqual(ids(h), ["1", "2"], "Escape discards the preview");
	h.click("1  First"); h.key("r"); assert.doesNotMatch(h.text(), /Change task order/);
	h.key("c"); h.click("2. Second"); assert.match(h.text(), /Position 2 of 2/);
	h.click("Move up"); assert.match(h.text(), /Position 1 of 2/);
	h.click("Save order", true); await until(() => ids(h)[0] === "2", "shared reorder saved");
	assert.deepEqual(ids(h), ["2", "1"]);
	for (const task of h.plan().tasks) { assert.deepEqual(task, before.plans[h.planId].tasks.find((old) => old.id === task.id)); assert.equal(approved(task), true); }
	assert.deepEqual(h.snapshot().works, before.works); assert.equal(h.state.contracts.length, calls);
	assert.equal(h.plan().revision, before.plans[h.planId].revision + 1); assert.deepEqual(h.errors, []);
});

test("used Plan model reorder needs an explicit Plan-level request, never task discussion", async (t) => {
	const h = await harness(t, { place: "plan" });
	await h.edit(async (storage) => { await storage.createWork({ title: "Shared", plan: planToken(storage.inspect()!.plans[h.planId]) }); });
	const before = h.snapshot();
	await h.say("Discuss whether the second task should come first", [call("not-explicit", "pair_plan_reorder", { order: ["2", "1"] })], []);
	assert.equal(h.result("not-explicit")?.isError, true); assert.deepEqual(h.plan().tasks, before.plans[h.planId].tasks); assert.deepEqual(h.snapshot().works, before.works);
	h.click("1  First");
	await h.say("Reorder tasks now", [call("task-request", "pair_plan_reorder", { order: ["2", "1"] })], []);
	assert.equal(h.result("task-request")?.isError, true); assert.deepEqual(h.plan().tasks, before.plans[h.planId].tasks); assert.deepEqual(h.snapshot().works, before.works);
	h.key("m"); h.click("Reorder with Pair"); h.click("Describe order…"); h.state.script = [[call("plan-move", "pair_plan_reorder", { order: ["2", "1"] })], []];
	h.key("Reorder tasks so the second precedes the first"); h.key(KEY.enter); await h.turn();
	assert.equal(h.result("plan-move")?.isError, false, textOf(h.result("plan-move") ?? { content: "No result" })); assert.deepEqual(ids(h), ["2", "1"]);
	assert.deepEqual(h.snapshot().works, before.works);
	for (const task of h.plan().tasks) assert.deepEqual(task, before.plans[h.planId].tasks.find((old) => old.id === task.id));
	assert.deepEqual(h.errors, []);
});

test("the explicit Plan-level Reorder with Pair action can send a free-form reorder request", async (t) => {
	const h = await harness(t, { place: "plan" });
	await h.edit(async (storage) => { await storage.createWork({ title: "Linked", plan: planToken(storage.inspect()!.plans[h.planId]) }); });
	const before = h.snapshot();
	h.key("m"); h.click("Reorder with Pair"); h.click("Describe order…");
	h.state.script = [[call("ui-move", "pair_plan_reorder", { order: ["2", "1"] })], []];
	h.key("The second belongs first"); h.key(KEY.enter); await h.turn();
	assert.equal(h.result("ui-move")?.isError, false, textOf(h.result("ui-move") ?? { content: "No result" }));
	assert.deepEqual(ids(h), ["2", "1"]); assert.deepEqual(h.snapshot().works, before.works);
	assert.deepEqual(h.errors, []);
});

test("Plan placement control inserts a draft before a chosen task without renumbering Works", async (t) => {
	const h = await harness(t, { place: "plan" });
	await h.edit(async (storage) => { await storage.createWork({ title: "Linked", plan: planToken(storage.inspect()!.plans[h.planId]) }); });
	const before = h.snapshot();
	h.key("m"); h.click("Place new task"); h.click("Choose position…"); h.click("Before 2 · Second");
	h.state.script = [[call("placed", "pair_add_tasks", { tasks: [{ name: "Middle", questions: [{ q: "Which path?", options: ["A", "B"] }] }], before: "2" })], []];
	requestDraft(h, "Middle", "Add a middle draft");
	await until(() => h.text().includes("? questions"), "shared placement disclosure"); h.key("?");
	assert.match(h.text(), /before task 2/); h.key(KEY.right); h.key(KEY.down); h.key(KEY.enter); h.key(KEY.enter); await h.turn();
	assert.equal(h.result("placed")?.isError, false, h.text()); assert.deepEqual(ids(h), ["1", "3", "2"]);
	assert.equal(approved(h.plan().tasks[1]), false); assert.deepEqual(h.snapshot().works, before.works);
	for (const task of before.plans[h.planId].tasks) assert.deepEqual(h.plan().tasks.find((item) => item.id === task.id), task);
	assert.deepEqual(h.errors, []);
});

test("Work follows moved order, warns before deliberate skip-ahead, and never completes earlier task", async (t) => {
	const h = await harness(t, { overview: true });
	const before = h.snapshot(), prior = h.plan();
	await h.edit((storage) => storage.reorderPlan(planToken(storage.inspect()!.plans[h.planId]), ["2", "1"]));
	assert.deepEqual(ids(h), ["2", "1"]); assert.deepEqual(h.snapshot().works, before.works);
	const page = h.text(); assert.ok(page.indexOf("2 Second") < page.indexOf("1 First"), page);
	await h.pick("1  First");
	const calls = h.state.contracts.length; await h.pick("Start task", true);
	assert.match(h.text(), /Start task 1 out of order/); assert.match(h.text(), /2 · Second/);
	h.key(KEY.esc); await h.turn(); assert.equal(h.state.contracts.length, calls);
	assert.ok(!h.record().completedTasks?.includes("2"));
	h.state.script = [[]]; await h.pick("Start task", true); await h.pick("Start out of order");
	assert.equal(h.state.contracts.length, calls + 1);
	assert.ok(!h.record().completedTasks?.includes("2"));
	assert.ok(!h.work().progress["2"]?.started);
	assert.equal(h.record().contexts[h.record().selectedContextId].binding.kind, "plan-task");
	assert.deepEqual(h.plan().tasks.find((task) => task.id === "1"), prior.tasks[0]); assert.deepEqual(h.errors, []);
});
