import assert from "node:assert/strict";
import { test } from "node:test";
import { handBack, notices, taskActions, viewerActions } from "../src/core/menu.ts";
import type { TaskView } from "../src/core/plan.ts";
import type { Progress } from "../src/core/status.ts";

const task = (over: Partial<TaskView> = {}): TaskView => ({ id: "1", name: "First", outlined: true, hasBrief: true, openQuestions: 0, answered: 1, ready: true,
	approved: true, changedSinceApproval: false, goalChanged: false, completed: false, stage: "approved", ...over });
const work = (view: TaskView, state: Progress = {}, changes = false) => taskActions("work", view, { progress: state, changes });
const plan = (view: TaskView) => taskActions("plan", view, { progress: {}, changes: false });

test("Work puts the next step first, offers work only on an approved, unfinished task, and inspection once it is started", () => {
	assert.deepEqual(work(task()), ["start", "prompt", "complete", "plan"]); // Completion needs no report, but checking needs a start.
	assert.deepEqual(work(task(), { started: true, outcome: "paused" }, true), ["continue", "prompt", "view", "check", "complete", "plan"]);
	assert.deepEqual(work(task(), { started: true, outcome: "ready" }, true), ["review", "complete", "continue", "prompt", "check", "plan"]);
	// A brief changed since approval cannot be worked on; it is approved again in Plan. Checking and viewing stay.
	assert.deepEqual(work(task({ approved: false, changedSinceApproval: true }), { started: true }, true), ["plan", "check", "view"]);
	assert.deepEqual(work(task({ completed: true }), { started: true, outcome: "ready" }), ["reopen", "plan"]);
});

test("Plan goes one task at a time, the next step first: answer, prepare, approve; discussing is always explicit", () => {
	assert.deepEqual(plan(task({ outlined: false, hasBrief: false, ready: false, approved: false, answered: 0 })), ["discuss"]); // An empty task is passive.
	assert.deepEqual(plan(task({ hasBrief: false, ready: false, approved: false, openQuestions: 1, answered: 0 })), ["answer", "discuss"]);
	assert.deepEqual(plan(task({ hasBrief: false, ready: false, approved: false })), ["prepare", "discuss", "decisions"]);
	assert.deepEqual(plan(task({ approved: false })), ["approve", "discuss", "decisions"]);
	assert.deepEqual(plan(task()), ["discuss", "decisions"]);
});

test("hand-back: completion only after a finished report on a saved task, never at an interim checkpoint", () => {
	assert.deepEqual(handBack("ready", { task: true }), ["review", "complete", "prompt"]);
	assert.deepEqual(handBack("ready", { task: false }), ["review", "prompt"]);
	assert.deepEqual(handBack("checkpoint", { task: true }), ["view", "continue", "prompt"]);
	for (const end of ["aborted", "blocked", "idle"] as const) assert.deepEqual(handBack(end, { task: true }), [], end);
	assert.deepEqual(viewerActions("review", { task: false }), ["prompt", "close"]);
	assert.deepEqual(viewerActions("view", { task: true }), ["continue", "prompt", "close"]);
});

test("a changed brief or goal is said, and a completed task's changed brief points to Reopen", () => {
	assert.deepEqual(notices(task()), []);
	assert.match(notices(task({ approved: false, changedSinceApproval: true })).join(), /approve the brief again/);
	assert.match(notices(task({ completed: true, changedSinceApproval: true })).join(), /Reopen/);
	assert.match(notices(task({ goalChanged: true })).join(), /goal changed/);
});
