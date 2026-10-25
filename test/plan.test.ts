import assert from "node:assert/strict";
import { test } from "node:test";
import {
	addTasks, answerQuestions, approveTask, completeTask, newPlan, reopenTask, setTaskOrder, startable, viewOf, writeTask, type Plan,
} from "../src/core/plan.ts";
import { importLegacy } from "../src/core/legacy.ts";
import { parsePlan } from "../src/tasks.ts";

const outline = () => addTasks(newPlan("Retry"), { goal: "Retry failed requests.", names: ["Backoff", "Jitter"] });
/** A task with a settled decision and a brief: ready to approve. */
function prepared(plan: Plan, id: string): Plan {
	let next = writeTask(plan, id, { sections: { Summary: "Summary.", Questions: "- [ ] Q1: Which delay?\n  - Options: fixed | exponential" } }).plan;
	next = answerQuestions(next, id, { Q1: "exponential" });
	return writeTask(next, id, { sections: { Task: `Brief for task ${id}.` } }).plan;
}
const task = (plan: Plan, id: string) => viewOf(plan).tasks.find((item) => item.id === id)!;
const questions = (plan: Plan, id: string) => parsePlan(plan.content).tasks.find((item) => item.id === id)!.questions;

test("approval is derived: it lasts until the brief or decisions change, and only for that task", () => {
	let plan = approveTask(approveTask(prepared(prepared(outline(), "1"), "2"), "1"), "2");
	assert.deepEqual([task(plan, "1").approved, task(plan, "2").approved], [true, true]);
	plan = writeTask(plan, "1", { sections: { Task: "A different brief." } }).plan;
	assert.deepEqual([task(plan, "1").approved, task(plan, "1").changedSinceApproval, task(plan, "1").stage], [false, true, "prepared"]);
	assert.equal(task(plan, "2").approved, true);
	plan = approveTask(plan, "1");
	assert.equal(task(plan, "1").approved, true);
	// Reordering and a new summary are not part of what was approved.
	plan = writeTask(setTaskOrder(plan, ["2", "1"]), "2", { sections: { Summary: "New summary." } }).plan;
	assert.deepEqual([task(plan, "1").approved, task(plan, "2").approved], [true, true]);
});

test("completion survives a changed brief; reopening undoes completion only and never approves", () => {
	let plan = completeTask(approveTask(prepared(outline(), "1"), "1"), "1");
	plan = writeTask(plan, "1", { sections: { Task: "Amended after completion." } }).plan;
	assert.deepEqual([task(plan, "1").completed, task(plan, "1").approved, task(plan, "1").changedSinceApproval], [true, false, true]);
	plan = reopenTask(plan, "1");
	assert.deepEqual([task(plan, "1").completed, task(plan, "1").approved, startable(task(plan, "1"))], [false, false, false]);
	assert.throws(() => completeTask(plan, "1"), /Settle the brief/);
	assert.equal(startable(task(approveTask(plan, "1"), "1")), true);
});

test("a goal change flags approved tasks and resets nothing", () => {
	const plan = addTasks(approveTask(prepared(outline(), "1"), "1"), { goal: "Retry failed requests, then give up." });
	assert.deepEqual([task(plan, "1").goalChanged, task(plan, "1").approved], [true, true]);
});

test("a task cannot be approved without a brief and settled questions", () => {
	assert.throws(() => approveTask(outline(), "1"), /Generate the brief/);
	const open = writeTask(outline(), "1", { sections: { Questions: "- [ ] Q1: Which delay?" } }).plan;
	assert.throws(() => approveTask(open, "1"), /Generate the brief/);
});

test("a model rewrite cannot replace, drop or renumber a recorded answer", () => {
	const plan = prepared(outline(), "1");
	const rewritten = writeTask(plan, "1", { sections: { Questions: "- [ ] Q1: Something else entirely?\n  - Options: a | b" } });
	assert.deepEqual(rewritten.kept, ["Q1"]);
	assert.deepEqual(questions(rewritten.plan, "1").map((q) => [q.id, q.checked, q.fields.Answer]), [["Q1", true, "exponential"], ["Q2", false, undefined]]);
	// Restating the answered question, or writing none, leaves it alone and adds nothing.
	for (const text of ["- [ ] Q1: Which delay?", "none"]) {
		const same = writeTask(plan, "1", { sections: { Questions: text } }).plan;
		assert.deepEqual(questions(same, "1").map((q) => [q.id, q.fields.Answer]), [["Q1", "exponential"]]);
	}
	// The user's own review is the way to change it, and it needs no model.
	const changed = answerQuestions(plan, "1", { Q1: "fixed" });
	assert.equal(questions(changed, "1")[0].fields.Answer, "fixed");
});

test("a brief can be drafted with its questions still open, but the task is not ready to settle until they are answered", () => {
	const open = writeTask(outline(), "1", { sections: { Summary: "Retry.", Task: "Brief.", Questions: "- [ ] Q1: Which delay?" } }).plan;
	assert.deepEqual([task(open, "1").hasBrief, task(open, "1").openQuestions, task(open, "1").ready], [true, 1, false]);
	assert.throws(() => approveTask(open, "1"), /open questions/);
	assert.equal(task(approveTask(answerQuestions(open, "1", { Q1: "fixed" }), "1"), "1").approved, true);
});

test("content that smuggles structure into a section, and multi-line answers, are neutralised", () => {
	const plan = prepared(outline(), "1");
	assert.throws(() => writeTask(plan, "1", { sections: { Summary: "Fine.\n## 9: Injected task" } }), /structural/);
	assert.throws(() => writeTask(plan, "1", { sections: { Task: "x" }, name: "Bad\n## 9: Injected" }));
	const open = writeTask(plan, "1", { sections: { Questions: "- [ ] Q2: Another?" } }).plan;
	const answered = answerQuestions(open, "1", { Q2: "yes\n- [ ] Q9: injected" });
	assert.deepEqual(questions(answered, "1").map((q) => q.id), ["Q1", "Q2"]);
	assert.equal(questions(answered, "1")[1].fields.Answer, "yes - [ ] Q9: injected");
	assert.throws(() => answerQuestions(open, "1", { Q2: "  " }), /blank/);
	assert.throws(() => answerQuestions(open, "1", { Q7: "x" }), /no question Q7/);
});

test("earlier state files import with approval derived from their stage and whole-plan gates ignored", () => {
	const content = prepared(prepared(outline(), "1"), "2").content;
	const imported = importLegacy({ content, revision: 7, tasks: { 1: "agreed", 2: "done", 9: "agreed" }, orderChosen: true, specAgreed: true, created: "then", done: true,
		profile: { driver: "human", assistance: "examples", checkpoint: "after_slice", learning: "on", testing: "test_first" } });
	assert.equal(imported.plan.revision, 7);
	assert.equal(imported.plan.archived, true);
	assert.deepEqual([task(imported.plan, "1").approved, task(imported.plan, "1").completed, task(imported.plan, "2").approved, task(imported.plan, "2").completed], [true, false, true, true]);
	assert.equal(viewOf(imported.plan).problems.length, 0); // The record for task 9 is dropped, not carried.
	assert.deepEqual(imported.settings, { driver: "user", learning: "on", help: "examples", pauses: "task", create: "tdd", run: "each" });
	assert.throws(() => importLegacy({ content, revision: 0, tasks: { 1: "bogus" } }), /State/);
	assert.throws(() => importLegacy({ tasks: { 1: { agreedHash: "x" } } }), /predates the JSON-authoritative format/);
});
