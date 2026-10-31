/** The approved-plan append exception is narrow, atomic and available from Work and Plan. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { approved, completeTask, workable } from "../src/core/plan.ts";
import * as store from "../src/core/store.ts";
import { call, harness, textOf } from "./fixtures/shell.ts";

const added = { name: "Third", text: "Add the requested outcome, preserving the current flow.", brief: "Done when: the new outcome works.\nStart from: a.txt and the existing flow.\nChecks: test the outcome.", research: "Reuse the current flow; a.txt already exists." };
const subject = "plan:flow";

for (const driver of ["model", "user"]) test(`Work can append approved tasks without editing completed tasks or switching selection (${driver} driving)`, async (t) => {
	const h = await harness(t, { selection: "2" }); h.setSettings({ driver });
	store.savePlan(h.cwd, subject, completeTask(h.plan(), "1"), h.plan().revision);
	const before = h.plan(), selection = h.work().selection;
	await h.say("Add a new task for the new outcome", [call("append", "pair_add_tasks", { tasks: [added] })]);
	assert.equal(h.result("append").isError, false);
	assert.deepEqual(h.plan().tasks.slice(0, 2), before.tasks);
	assert.equal(h.plan().goal, before.goal); assert.ok(workable(h.plan()));
	assert.ok(approved(h.plan().tasks[2])); assert.equal(h.plan().tasks[2].research, added.research);
	assert.equal(h.plan().tasks[2].done, undefined); assert.deepEqual(h.plan().tasks[2].questions, []);
	assert.equal(h.work().selection, selection); assert.equal(h.work().progress["3"], undefined);
	assert.ok(h.state.tools.at(-1)!.includes("pair_add_tasks")); assert.ok(!h.state.tools.at(-1)!.includes("pair_plan_write"));
	assert.match(h.state.contracts.at(-1)!, /append-only exception/);
	assert.match(readFileSync(store.planMarkdown(h.cwd, subject), "utf8"), /3\. Third \(approved\)/);
	await h.say("Try to rewrite the completed task", [call("rewrite", "pair_plan_write", { kind: "task", id: "1", text: "Changed" })]);
	assert.equal(h.result("rewrite").isError, true); assert.deepEqual(h.plan().tasks.slice(0, 2), before.tasks);
	assert.deepEqual(h.errors, []);
});

for (const closed of [false, true]) test(`Plan's Add task appends without another approval cycle or starting work (closed=${closed})`, async (t) => {
	const h = await harness(t);
	let plan = completeTask(h.plan(), "1"); if (closed) plan = completeTask(plan, "2");
	store.savePlan(h.cwd, subject, plan, plan.revision);
	const before = h.plan(), work = h.work();
	h.click("View plan"); assert.match(h.text(), /Read only/); h.click("Add task");
	h.state.script = [[call("ui-append", "pair_add_tasks", { tasks: [added] })]];
	await h.session.prompt("Add the requested new outcome"); await h.turn();
	assert.equal(h.result("ui-append").isError, false);
	assert.deepEqual(h.plan().tasks.slice(0, 2), before.tasks); assert.ok(approved(h.plan().tasks[2])); assert.ok(workable(h.plan()));
	assert.equal(h.plan().closed, undefined); assert.equal(store.entryOf(h.cwd, subject)!.open, true);
	assert.deepEqual(h.work().progress, work.progress); assert.equal(h.work().selection, work.selection);
	assert.match(h.state.contracts.at(-1)!, /Append only the requested tasks/);
	assert.doesNotMatch(h.state.contracts.at(-1)!, /Save reusable findings separately with research in pair_plan_write/);
	assert.ok(h.state.tools.at(-1)!.includes("pair_add_tasks")); assert.ok(!h.state.tools.at(-1)!.includes("pair_plan_write"));
	h.click("1  First"); assert.match(h.text(), /Read only · completed task/); assert.doesNotMatch(h.text(), /Approve|Answer|Ask/);
	h.click("Next task"); h.click("Next task"); assert.match(h.text(), /Third/); assert.doesNotMatch(h.text(), /Approve|Answer|Ask/);
	assert.deepEqual(h.errors, []);
});

test("completed tasks are protected even in the draft-plan UI and model writer", async (t) => {
	const h = await harness(t, { place: "plan" });
	store.savePlan(h.cwd, subject, completeTask(h.plan(), "1"), h.plan().revision);
	const before = h.plan(); h.click("1  First");
	assert.match(h.text(), /Read only · completed task/); assert.doesNotMatch(h.text(), /Approve|Answer|Ask/);
	await h.say("Rewrite this task", [call("done", "pair_plan_write", { kind: "task", id: "1", text: "Changed" })]);
	assert.equal(h.result("done").isError, true); assert.match(textOf(h.result("done")), /completed and cannot be changed/);
	assert.deepEqual(h.plan(), before); assert.deepEqual(h.errors, []);
});

test("stale appends cannot overwrite a changed plan", async (t) => {
	const h = await harness(t), before = h.plan();
	h.state.gate = async (name) => {
		if (name === "pair_add_tasks") { const plan = h.plan(); store.savePlan(h.cwd, subject, { ...plan, goal: "The user changed this" }, plan.revision); }
	};
	await h.say("Add a task", [call("stale", "pair_add_tasks", { tasks: [added] })]);
	assert.equal(h.result("stale").isError, true); assert.match(textOf(h.result("stale")), /changed since this request began/);
	assert.deepEqual(h.plan().tasks, before.tasks); assert.equal(h.plan().goal, "The user changed this"); assert.deepEqual(h.errors, []);
});

test("unsaved plan buffers and malformed appends save nothing", async (t) => {
	const h = await harness(t, { editor: true }), before = h.plan();
	h.state.dirty = true;
	await h.say("Add a task", [call("dirty", "pair_add_tasks", { tasks: [added] })]);
	assert.equal(h.result("dirty").isError, true); assert.match(textOf(h.result("dirty")), /unsaved/i); assert.deepEqual(h.plan(), before);
	h.state.dirty = false;
	for (const [i, params] of [{ tasks: [{ ...added, id: "1" }] }, { tasks: [added], goal: "Replace goal" }, { tasks: [{ ...added, brief: " " }] }, { tasks: [added, { ...added, text: " " }] }].entries()) {
		await h.say("Add a task", [call(`invalid-${i}`, "pair_add_tasks", params)]);
		assert.equal(h.result(`invalid-${i}`).isError, true); assert.deepEqual(h.plan(), before);
	}
	assert.deepEqual(h.errors, []);
});

test("an append aborted during the saved-buffer check cannot commit later", async (t) => {
	const h = await harness(t, { editor: true }), before = h.plan();
	let enter!: () => void, release!: () => void;
	const entered = new Promise<void>((resolve) => { enter = resolve; }), waiting = new Promise<void>((resolve) => { release = resolve; });
	h.state.bridgeGate = async (method) => { if (method === "buffer_state") { enter(); await waiting; } };
	h.state.script = [[call("aborted", "pair_add_tasks", { tasks: [added] })]];
	const running = h.session.prompt("Add a task");
	try { await entered; const stopping = h.session.abort(); release(); await stopping; } finally { release(); }
	await running; await h.turn(); assert.deepEqual(h.plan(), before); assert.deepEqual(h.errors, []);
});

test("normal drafting uses its existing approval flow, not the Work append exception", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] }), before = h.plan();
	await h.say("Add an approved task directly", [call("not-work", "pair_add_tasks", { tasks: [added] })]);
	assert.equal(h.result("not-work").isError, true); assert.deepEqual(h.plan(), before);
	h.click("Add task"); h.state.script = [[call("draft", "pair_plan_write", { kind: "tasks", names: ["Third"] })]];
	await h.session.prompt("Add a third draft"); await h.turn();
	assert.equal(h.result("draft").isError, false); assert.equal(approved(h.plan().tasks[2]), false);
	assert.deepEqual(h.plan().tasks.slice(0, 2), before.tasks); assert.deepEqual(h.errors, []);
});
