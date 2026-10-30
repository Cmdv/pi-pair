import assert from "node:assert/strict";
import { test } from "node:test";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { completeTask } from "../src/core/plan.ts";
import * as store from "../src/core/store.ts";
import { harness, KEY } from "./fixtures/shell.ts";

test("plan work opens its task overview after profile save; tasks start once on deliberate entry", async (t) => {
	const h = await harness(t, { place: "plan", style: false, overview: true });
	store.updateEntry(h.cwd, "plan:flow", { kind: "plan" });
	h.state.editorText = "Keep this unsent draft";
	h.click("Start work"); assert.match(h.text(), /Pairing and tests/);
	h.click("You write"); h.click("Save profile");
	assert.equal(store.entryOf(h.cwd, "plan:flow")!.kind, "work");
	assert.match(h.text(), /Work › Flow › Tasks/); assert.match(h.text(), /0% complete/);
	assert.match(h.text(), /1  First/); assert.match(h.text(), /2  Second/);
	assert.doesNotMatch(h.text(), /Confirm profile|Review and confirm|Open notes|Work is set up/);
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.work().progress, {});
	assert.equal(h.state.editorText, "Keep this unsent draft");
	await h.pick("2  Second");
	assert.match(h.text(), /Work › Flow › Task 2/); assert.match(h.text(), /2  Second/);
	assert.equal(h.state.contracts.length, 1); assert.match(h.state.contracts[0], /Guide[\s\S]*Task 2: Second/);
	assert.equal(h.work().progress["2"].started, true); assert.equal(h.work().progress["1"], undefined);
	await h.pick("Choose task"); assert.match(h.text(), /0% complete/);
	await h.pick("2  Second"); assert.equal(h.state.contracts.length, 1, "returning does not restart a task");
	await h.pick("Mark task complete"); assert.match(h.text(), /50% complete/);
	assert.equal(h.state.contracts.length, 1, "completion does not start the next task for the user");
	await h.pick("1  First"); assert.equal(h.state.contracts.length, 2);
	assert.equal(h.work().progress["1"].started, true); assert.equal(h.state.editorText, "Keep this unsent draft");
	assert.deepEqual(h.errors, []);
});

test("Work list, selected-work cards and task detail are separate levels, including closed work", async (t) => {
	const h = await harness(t, { overview: true });
	const plan = h.plan(); store.savePlan(h.cwd, "plan:flow", completeTask(completeTask(plan, "1"), "2"), plan.revision);
	assert.match(h.text(), /100% complete/);
	h.key(KEY.esc); assert.match(h.text(), /Work on a plan/); assert.match(h.text(), /0 open · 1 closed/);
	h.click("Work on a plan"); h.click("Flow", true); h.click("Open work");
	assert.match(h.text(), /100% complete/); assert.match(h.text(), /2 of 2 tasks complete/);
	await h.pick("1  First"); assert.match(h.text(), /Task 1/); assert.match(h.text(), /Reopen task/);
	assert.equal(h.state.contracts.length, 0, "closed/completed tasks are readable without starting requests");
	h.key(KEY.esc); assert.match(h.text(), /100% complete/);
	h.key(KEY.esc); assert.match(h.text(), /0 open · 1 closed/);
	assert.deepEqual(h.errors, []);
});

test("automatic first-entry starts keep captured task ownership and do not duplicate queued starts", async (t) => {
	const h = await harness(t, { overview: true }), block = h.block("release");
	h.state.script = [block.step]; h.click("1  First"); await block.entered;
	try {
		h.click("Choose task"); h.click("2  Second");
		h.click("Choose task"); h.click("2  Second");
		assert.equal(h.work().progress["2"], undefined); assert.equal(h.state.contracts.length, 1);
	} finally { block.release(); await h.turn(); }
	assert.equal(h.state.contracts.length, 2); assert.match(h.state.contracts[0], /Task 1: First/); assert.match(h.state.contracts[1], /Task 2: Second/);
	assert.equal(h.work().progress["1"].started, true); assert.equal(h.work().progress["2"].started, true);
	h.click("Choose task"); await h.pick("1  First"); assert.equal(h.state.contracts.length, 2);
	assert.deepEqual(h.errors, []);
});

test("an automatic task start still requires every task's approval", async (t) => {
	const h = await harness(t, { overview: true, approved: ["1"] });
	await h.pick("1  First"); assert.match(h.text(), /Approve every task/);
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.work().progress, {});
	assert.deepEqual(h.errors, []);
});

test("an automatic task start refuses an unsaved editor plan", async (t) => {
	const h = await harness(t, { overview: true, editor: true }); h.state.dirty = true;
	await h.pick("1  First"); assert.match(h.text(), /unsaved|Save /i);
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.work().progress, {});
	h.key(KEY.esc); h.key(KEY.esc); h.state.dirty = false;
	await h.pick("1  First"); assert.equal(h.state.contracts.length, 1);
	assert.deepEqual(h.errors, []);
});

test("late saved-plan checks cannot start a task after leaving it or restart a task already begun", async (t) => {
	for (const concurrentStart of [false, true]) await t.test(concurrentStart ? "already started" : "left the task", async (t) => {
		const h = await harness(t, { overview: true, editor: true });
		let entered!: () => void, release!: () => void;
		const checking = new Promise<void>((resolve) => { entered = resolve; }), gate = new Promise<void>((resolve) => { release = resolve; });
		h.state.bridgeGate = async (method) => { if (method === "buffer_state") { entered(); await gate; } };
		h.click("1  First"); await checking;
		try {
			if (concurrentStart) store.saveWork(h.cwd, "plan:flow", { ...h.work(), progress: { "1": { started: true } } });
			else h.click("Choose task");
		} finally { release(); await h.turn(); }
		assert.equal(h.state.contracts.length, 0);
		assert.equal(h.work().progress["1"]?.started, concurrentStart ? true : undefined);
		assert.deepEqual(h.errors, []);
	});
});

test("task cards support narrow layouts and keyboard entry; overview prompts do not secretly start a task", async (t) => {
	const h = await harness(t, { overview: true });
	for (const width of [38, 42, 64, 80, 130]) for (const rows of [12, 16, 30]) {
		h.resize(rows); const lines = h.draw(width);
		assert.ok(lines.length <= rows); assert.ok(lines.every((line) => visibleWidth(line) <= width));
		assert.match(lines.map(stripTerminalSequences).at(-1)!, /Back/);
	}
	h.resize(48); h.text();
	await h.say("An overview question"); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.work().progress, {});
	h.key(KEY.focus); h.key("w"); h.key(KEY.enter); await h.turn();
	assert.equal(h.work().progress["1"].started, true); assert.match(h.text(), /Task 1/);
	assert.deepEqual(h.errors, []);
});
