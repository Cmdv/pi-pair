import assert from "node:assert/strict";
import { test } from "node:test";
import { addTasks, appendTasks, answerQuestions, approved, approveTask, checkPlan, findTask, markdown, modelText, newPlan, openQuestions, recordAnswers, stateOf, submitAnswers, taskHash, taskText, workable, writeTask } from "../src/core/plans/plan.ts";

const outline = () => addTasks(newPlan("Flow", "Do the flow"), ["First", "Second"]);
const drafted = () => writeTask(outline(), "1", { text: "One outcome.\n\nOne constraint.", questions: [{ q: "Which way?", options: ["a", "b"] }, { q: "Which size?", options: ["small", "large"] }] });
const ready = () => approveTask(writeTask(answerQuestions(drafted(), "1", { Q1: "a", Q2: "small" }), "1", { brief: "Done when: it flows.\nStart from: flow.ts.\nChecks: npm test." }), "1");

test("a task write touches only that task; paragraphs a rewrite changed are marked and another task's approval is untouched", () => {
	// Older accepted titles are stored verbatim; only new and renamed titles are length-limited.
	const base = ready(); base.tasks[0].name = "Retain an existing approval";
	const plan = checkPlan(approveTask(base, "1")), first = findTask(plan, "1")!;
	assert.throws(() => addTasks(plan, [first.name]), /at most 14 characters/);
	assert.throws(() => writeTask(plan, "2", { name: first.name }), /at most 14 characters/);
	assert.equal(approved(writeTask(plan, "1", { name: first.name }).tasks[0]), true);
	const changed = writeTask(plan, "2", { text: "Second task.\n\nA real constraint." });
	assert.deepEqual(findTask(changed, "1"), first);
	assert.equal(approved(first), true);
	assert.equal(findTask(changed, "2")!.fresh, undefined, "a first draft is all new, so nothing is marked");
	const revised = writeTask(changed, "2", { text: "Second task.\n\nA different constraint." });
	assert.deepEqual(findTask(revised, "2")!.fresh, [1]);
	const extended = writeTask(revised, "2", { text: "Second task.\n\nA different constraint.\n\nOne more line." });
	assert.deepEqual(findTask(extended, "2")!.fresh, [2], "only the text new since the last change is marked");
	const again = writeTask(changed, "2", { text: "Second task.\n\nA real constraint.\n\nMore." }, "");
	assert.equal(findTask(again, "2")!.fresh, undefined, "writes within the request that drafted the text are still a first draft");
	const agreed = approveTask(writeTask(extended, "2", { brief: "Do it." }), "2");
	assert.equal(findTask(agreed, "2")!.fresh, undefined, "approval clears the marks");
});

test("revising one accepted task keeps recorded answers, sibling acceptance and the prior approval hash until review", () => {
	const accepted = approveTask(writeTask(ready(), "2", { text: "A separate outcome.", brief: "Check the other task." }), "2");
	const first = findTask(accepted, "1")!, sibling = findTask(accepted, "2")!;
	const revised = writeTask(accepted, "1", { text: "A revised shared outcome." });
	assert.deepEqual(findTask(revised, "1")!.questions, first.questions);
	assert.equal(findTask(revised, "1")!.approved, first.approved, "do not erase the earlier acceptance record");
	assert.equal(approved(findTask(revised, "1")!), false);
	assert.deepEqual(findTask(revised, "2"), sibling); assert.equal(approved(sibling), true);
	assert.equal(workable(revised), false, "a new Work needs the revised task accepted");
	const reviewed = approveTask(revised, "1");
	assert.equal(approved(findTask(reviewed, "1")!), true); assert.deepEqual(findTask(reviewed, "2"), sibling);
	assert.equal(workable(reviewed), true); assert.equal(reviewed.closed, undefined);
});

test("a model rewrite refreshes open questions but cannot replace, drop or renumber recorded answers", () => {
	let plan = answerQuestions(drafted(), "1", { Q1: "the user's answer" });
	plan = writeTask(plan, "1", { text: "Refined.", questions: [{ q: "Which way?", options: ["different"] }, { q: "Which size?", options: ["tiny"] }, { q: "A new decision?" }] });
	assert.deepEqual(findTask(plan, "1")!.questions, [
		{ id: "Q1", q: "Which way?", options: ["a", "b"], answer: "the user's answer" },
		{ id: "Q2", q: "Which size?", options: ["tiny"] }, { id: "Q3", q: "A new decision?", options: [] },
	]);
	plan = writeTask(plan, "1", { questions: [] });
	assert.equal(findTask(plan, "1")!.questions.length, 1);
	assert.equal(findTask(plan, "1")!.questions[0].answer, "the user's answer");
	assert.throws(() => answerQuestions(plan, "1", { Q9: "x" }), /no question/);
	assert.throws(() => answerQuestions(plan, "1", { Q1: " " }), /blank/);
});

test("approval covers definitions and decisions; Plan task states are drafting, ready and accepted", () => {
	const plan = ready();
	assert.equal(approved(findTask(plan, "1")!), true);
	assert.equal(workable(plan), false);
	assert.throws(() => approveTask(drafted(), "1"), /open questions/);
	assert.throws(() => approveTask(answerQuestions(drafted(), "1", { Q1: "a", Q2: "b" }), "1"), /no implementation brief/);
	assert.throws(() => approveTask(writeTask(outline(), "1", { brief: "A brief without an outline." }), "1"), /no outline/);
	for (const changed of [writeTask(plan, "1", { text: "Changed" }), writeTask(plan, "1", { brief: "Changed" }), answerQuestions(plan, "1", { Q1: "b" })]) assert.equal(approved(findTask(changed, "1")!), false);
	assert.equal(stateOf(outline().tasks[0]), "drafting"); assert.equal(stateOf(drafted().tasks[0]), "ready"); assert.equal(stateOf(plan.tasks[0]), "accepted");
	assert.throws(() => checkPlan({ ...plan, tasks: plan.tasks.map((task) => ({ ...task, done: true })) }), /done|unexpected/);
	assert.equal(approved(findTask(writeTask(plan, "1", { text: "Revised without a completion lock" }), "1")!), false);
	const second = approveTask(writeTask(plan, "2", { text: "Second", brief: "Its brief" }), "2");
	assert.equal(approved(findTask(second, "1")!), true, "accepting the sibling leaves the first task accepted");
	assert.equal(second.closed, undefined); assert.equal(workable(second), true);
});

test("answer picks persist submission baselines, preserve siblings and need explicit re-acceptance", () => {
	const plan = ready(), before = structuredClone(plan), first = plan.tasks[0];
	assert.deepEqual(recordAnswers(plan, "1", { Q1: "a" }), plan, "an unchanged choice is not a new edit");
	let changed = recordAnswers(plan, "1", { Q1: "b", Q2: "large" });
	assert.deepEqual(changed.tasks[0].pendingAnswers, { Q1: "a", Q2: "small" });
	assert.equal(changed.tasks[0].approved, undefined); assert.equal(approved(changed.tasks[0]), false);
	assert.throws(() => approveTask(changed, "1"), /not submitted/);
	assert.equal(taskHash(changed.tasks[0]), taskHash({ ...changed.tasks[0], pendingAnswers: undefined }), "submission is not task content");
	assert.deepEqual(writeTask(changed, "1", { text: "Refined" }).tasks[0].pendingAnswers, changed.tasks[0].pendingAnswers);
	changed = submitAnswers(changed, "1", { Q1: "b" });
	assert.deepEqual(changed.tasks[0].pendingAnswers, { Q2: "small" }, "only the captured batch is acknowledged");
	changed = submitAnswers(changed, "1", { Q2: "large" });
	assert.equal(changed.tasks[0].pendingAnswers, undefined); assert.equal(approved(changed.tasks[0]), false);
	assert.equal(approved(approveTask(changed, "1").tasks[0]), true);
	const reverted = recordAnswers(recordAnswers(plan, "1", { Q1: "b" }), "1", { Q1: "a" });
	assert.equal(reverted.tasks[0].pendingAnswers, undefined, "changing back needs no redundant submission");
	assert.equal(approved(reverted.tasks[0]), false, "but an answer edit never silently restores Accept");
	const newer = recordAnswers(recordAnswers(plan, "1", { Q1: "b" }), "1", { Q1: "newer" });
	assert.deepEqual(submitAnswers(newer, "1", { Q1: "b" }).tasks[0].pendingAnswers, { Q1: "b" }, "a later pick stays pending against what was actually submitted");
	const firstPick = recordAnswers(drafted(), "1", { Q1: "b" }); assert.deepEqual(firstPick.tasks[0].pendingAnswers, { Q1: null });
	assert.throws(() => submitAnswers(firstPick, "1", { Q9: "x" }), /no saved answer/);
	for (const pendingAnswers of [{ Q9: null }, { Q1: "b" }, { Q2: null }]) assert.throws(() => checkPlan({ ...firstPick, tasks: [{ ...firstPick.tasks[0], pendingAnswers }] }), /submission state/);
	assert.deepEqual(plan, before); assert.deepEqual(changed.tasks[1], plan.tasks[1]); assert.equal(approved(first), true);
});

test("appending draft tasks preserves existing approvals and answers and is atomic", () => {
	const plan = approveTask(writeTask(ready(), "2", { text: "Second", brief: "Second brief" }), "2"), before = structuredClone(plan);
	const input = { name: "Third", text: "Third outcome.", brief: "Done when: third works. Start from: flow.ts. Checks: npm test.", research: "Reuse the existing flow." };
	const next = appendTasks(plan, [input, { ...input, name: "Fourth" }]);
	assert.deepEqual(next.tasks.slice(0, 2), before.tasks); assert.deepEqual(plan, before);
	assert.deepEqual(next.tasks.map((task) => task.id), ["1", "2", "3", "4"]);
	assert.equal(workable(next), false); assert.ok(next.tasks.slice(0, 2).every(approved)); assert.ok(next.tasks.slice(2).every((task) => !approved(task)));
	assert.equal(next.tasks[2].research, input.research); assert.deepEqual(next.tasks[2].questions, []);
	const clarified = appendTasks(plan, [{ name: "Question first", questions: [{ q: "Which direction?", options: ["Left", "Right"] }] }]);
	assert.equal(clarified.tasks.at(-1)!.text, ""); assert.equal(openQuestions(clarified.tasks.at(-1)!).length, 1);
	assert.throws(() => approveTask(clarified, clarified.tasks.at(-1)!.id), /open questions/);
	const id = clarified.tasks.at(-1)!.id;
	const answered = answerQuestions(clarified, id, { Q1: "Left" });
	const drafted = writeTask(answered, id, { text: "Go left.", brief: "Done when: left works. Start from: flow. Checks: test." });
	assert.equal(approved(approveTask(drafted, id).tasks.at(-1)!), true); assert.deepEqual(drafted.tasks.slice(0, 2), plan.tasks);
	const closed = { ...plan, closed: true as const }, reopened = appendTasks(closed, [input]);
	assert.equal(reopened.closed, undefined); assert.deepEqual(reopened.tasks.slice(0, 2), closed.tasks);
	for (const tasks of [[], [{ ...input, name: " " }]]) assert.throws(() => appendTasks(plan, tasks), /at least one|needs a name/);
	assert.deepEqual(plan, before);
	const sparse = { ...plan, tasks: plan.tasks.map((task, i) => ({ ...task, id: i ? "9" : "1" })) };
	assert.equal(appendTasks(sparse, [input]).tasks.at(-1)!.id, "10");
});

test("a pure position change preserves approval hashes and saved order, never introducing completion", () => {
	let plan = approveTask(writeTask(ready(), "2", { text: "The second result.", brief: "Check the second result." }), "2");
	const original = structuredClone(plan.tasks), hashes = original.map(taskHash);
	plan = { ...plan, tasks: [plan.tasks[1], plan.tasks[0]] };
	assert.deepEqual(plan.tasks.map((task) => task.id), ["2", "1"]);
	assert.deepEqual(plan.tasks.map((task) => taskHash(task)), [hashes[1], hashes[0]]);
	assert.deepEqual(plan.tasks, [original[1], original[0]]);
	assert.equal(workable(plan), true); assert.deepEqual(plan.tasks.map(stateOf), ["accepted", "accepted"]);
});

test("malformed saved plans are rejected instead of conferring task authority", () => {
	assert.throws(() => checkPlan({ ...ready(), unexpected: true }), /unexpected/);
	assert.throws(() => checkPlan({ ...ready(), tasks: [...ready().tasks, ready().tasks[0]] }), /same id/);
	assert.throws(() => writeTask(outline(), "missing", { text: "x" }), /no task/);
	assert.equal(openQuestions(findTask(drafted(), "1")!).length, 2);
});

test("task text and generated Markdown name research and implementation brief separately", () => {
	for (const research of ["", "Saved findings."]) for (const brief of ["", "Do the implementation."]) {
		const plan = writeTask(outline(), "1", { text: "Task outcome.", research, brief }), before = structuredClone(plan);
		const task = findTask(plan, "1")!, text = taskText(task), md = markdown(plan), details = modelText(task);
		for (const output of [text, md, details]) {
			assert.doesNotMatch(output, /For the model/i);
			assert.equal(output.includes(research || "Research:"), !!research);
			assert.equal(output.includes(brief || "Implementation brief:"), !!brief);
		}
		assert.equal(/^Research:$/m.test(text), !!research); assert.equal(/^### Research$/m.test(md), !!research);
		assert.equal(/^Implementation brief:$/m.test(text), !!brief); assert.equal(/^### Implementation brief$/m.test(md), !!brief);
		assert.deepEqual(plan, before, "labels do not change saved task content or approval");
	}
});

test("task research survives rewrites and persistence, reaches implementation context, and is covered by approval", () => {
	const notes = "src/flow.ts owns the flow. The adapter already handles retries. npm test passed while investigating.";
	let plan = writeTask(ready(), "1", { research: notes });
	assert.equal(approved(findTask(plan, "1")!), false);
	plan = approveTask(plan, "1");
	plan = writeTask(plan, "1", { text: findTask(plan, "1")!.text });
	plan = checkPlan(JSON.parse(JSON.stringify(plan)));
	const task = findTask(plan, "1")!;
	assert.equal(task.research, notes); assert.equal(approved(task), true);
	assert.ok(modelText(task).includes(notes)); assert.ok(taskText(task).includes(notes)); assert.ok(markdown(plan).includes(notes));
	assert.equal(approved(findTask(writeTask(plan, "1", { research: "New findings" }), "1")!), false);
	assert.equal(approved(findTask(writeTask(plan, "1", { research: notes }), "1")!), true, "unchanged content does not need another Accept");
	assert.equal(approved(findTask(writeTask(plan, "1", { research: "" }), "1")!), false);
	assert.equal(approved(findTask(ready(), "1")!), true, "tasks without research keep their approval");
});
