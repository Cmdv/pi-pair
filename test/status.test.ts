import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyEnd, labelOf, reopened, settle, start, type Progress } from "../src/core/work/status.ts";
import { defaultSettings, effectiveRun } from "../src/core/work/profile.ts";
import { taskLabel } from "../src/app/requests/task-status.ts";
import { Runs } from "../src/app/requests/run.ts";
import { fixture, planToken, task, workToken } from "./workspace-fixtures.ts";

test("a run's end is classified from observed events: a report wins, then Stop, then recorded changes", () => {
	const ends = [
		[{ aborted: false, changes: true, report: "implemented" as const }, "ready"],
		[{ aborted: true, changes: true, report: "implemented" as const }, "ready"], // The explicit report stands.
		[{ aborted: true, changes: true }, "aborted"],
		[{ aborted: false, changes: true, report: "blocked" as const }, "blocked"],
		[{ aborted: false, changes: true }, "checkpoint"], // Changes recorded, no report: an interim pause.
		[{ aborted: false, changes: false }, "idle"],
	] as const;
	for (const [input, expected] of ends) assert.equal(classifyEnd(input), expected, JSON.stringify(input));
});

test("status comes from observed progress, never from model prose", () => {
	const label = (progress: Progress, completed = false, running = false) => labelOf({ progress, completed, running });
	assert.equal(label({}), "Not started");
	assert.equal(labelOf({ progress: {}, completed: false, next: true }), "Next");
	assert.equal(labelOf({ progress: {}, completed: false, next: true, queued: true }), "Queued");
	assert.equal(label(start(), false, true), "Running");
	assert.equal(labelOf({ progress: start(), completed: false, running: true, waiting: true }), "Waiting for you");
	assert.equal(label(settle(start(), "ready")), "Ready for review");
	for (const end of ["aborted", "blocked"] as const) assert.equal(label(settle(start(), end)), "Interrupted", end);
	for (const end of ["checkpoint", "idle"] as const) assert.equal(label(settle(start(), end)), "Waiting for you", end);
	assert.equal(label(settle(start(), "ready"), true), "Done");
	assert.equal(start().outcome, undefined);
	assert.equal(label(reopened()), "Waiting for you");
});

test("a running task and a queued sibling keep their own states, irrespective of selection", async (t) => {
	const { store } = fixture(t); store.acquire();
	const plan = (await store.createPlan({ title: "Queue", goal: "Keep the rows separate", tasks: [task("1"), task("2")] })).value;
	let work = (await store.createWork({ title: "Rows", plan: planToken(plan) })).value;
	const runs = new Runs(), create = (id: string) => runs.create("work", id, { subject: work.id, workId: work.id, task: id, contextId: work.selectedContextId }, defaultSettings());
	const select = async (id: string) => { work = (await store.selectTask(workToken(work), planToken(store.inspect()!.plans[plan.id]), id)).value; };
	await select("1"); const first = create("1"); runs.serve(runs.deliver(first));
	await select("2"); const row = (id: string) => taskLabel(work, { id }, runs);
	assert.equal(row("1"), "Running"); assert.equal(row("2"), "Not started");
	const second = create("2"); assert.equal(row("1"), "Running"); assert.equal(row("2"), "Queued");
	let answer!: () => void, allow!: () => void;
	const answering = first.waitForInput(() => new Promise<void>((resolve) => { answer = resolve; }), () => {});
	const deciding = first.waitForInput(() => new Promise<void>((resolve) => { allow = resolve; }), () => {});
	assert.equal(row("1"), "Waiting for you"); assert.equal(row("2"), "Queued");
	answer(); await answering; assert.equal(row("1"), "Waiting for you");
	allow(); await deciding; assert.equal(row("1"), "Running");
	assert.equal(taskLabel({ ...work, id: "another-work" }, { id: "2" }, runs), "Not started");
	second.close(); assert.equal(row("2"), "Not started"); runs.clear();
});

test("TDD fixes running to each change without replacing the saved run choice", () => {
  const poo = 0
	const defaults = defaultSettings();
	assert.deepEqual(defaults, { driver: "model", learning: "off", help: "hints", pauses: "small", create: "asked", run: "handback" });
	assert.equal(effectiveRun({ ...defaults, run: "handback" }), "handback");
	const tdd = { ...defaults, create: "tdd" as const, run: "handback" as const };
	assert.equal(effectiveRun(tdd), "each");
	assert.equal(effectiveRun({ ...tdd, create: "with" }), "handback"); // The saved choice returns when TDD is deselected.
});
