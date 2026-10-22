import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { apply, loadSpec, orderSpec, save } from "../src/proposals.ts";
import { GENERATED, stateFile, writeState } from "../src/state.ts";
import { parseSpec } from "../src/tasks.ts";
import { seedSpec } from "./fixtures/spec.ts";

const TEXT = "# S\n\n## Goal\nG.\n\n## 1: One\n### Summary\nOne.\n### Task\nA.\n### Proposed solution\nB.\n\n## 2: Two\n### Summary\nTwo.\n### Task\nD.\n### Proposed solution\nE.\n";
function fixture(t: { after: (fn: () => void) => void }) {
	const dir = mkdtempSync(join(tmpdir(), "pi-pair-write-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const file = join(dir, "s.md");
	seedSpec(file, TEXT, { tasks: { 1: "agreed", 2: "done" }, specAgreed: true });
	return file;
}

test("outline-only writes are enforced even when a model tries to skip stages", (t) => {
	const file = fixture(t);
	seedSpec(file, "# S\n\n## Goal\nG.\n\n## 1: One\n### Summary\nOne.\n\n## 2: Two\n### Summary\nTwo.\n", { tasks: { 1: "draft", 2: "draft" } });
	const before = loadSpec(file);
	assert.throws(() => apply(before, { kind: "task", id: "1", sections: { Task: "Too soon." } }), /must choose Prepare task brief/);
	assert.throws(() => apply(before, { kind: "task", id: "2", sections: { Task: "Wrong task." } }, "1"), /Brief preparation can update only task 1/);
	for (const sections of [{ Research: "Unneeded." }, { "Proposed solution": "Duplicated." }, { "Done when": "Duplicated." }, { "Edge cases": "In the brief." }]) {
		assert.throws(() => apply(before, { kind: "task", id: "1", sections }, "1"), /Invalid payload/);
	}
	assert.throws(() => apply(before, { kind: "tasks", order: "1 then 2" }), /Invalid payload/);
	assert.throws(() => apply(before, { kind: "task", id: "1", baseHash: "obsolete", sections: { Summary: "X" } }), /Invalid payload/);
	const added = apply(before, { kind: "tasks", names: ["Three"] });
	assert.deepEqual(added.ids, ["3"]);
	const task = parseSpec(added.text).tasks[2];
	assert.deepEqual(Object.keys(task.sections), ["Summary", "Questions"]);
	assert.equal(added.state.tasks[3], "draft");
	assert.equal(added.state.specAgreed, false);
	assert.equal(added.state.orderChosen, false);
});

test("changed tasks reopen explicitly, while untouched agreements and completion survive", (t) => {
	const before = loadSpec(fixture(t));
	const updated = apply(before, { kind: "task", id: "1", sections: { Summary: "New direction." } });
	assert.deepEqual(updated.state.tasks, { 1: "finalised", 2: "done" }, "edits need agreement, not another compilation");
	assert.equal(updated.state.specAgreed, false);
	assert.equal(updated.state.orderChosen, false);
	assert.equal(updated.state.content, updated.text);
	const noop = apply(before, { kind: "task", id: "1", sections: { Summary: "One." } });
	assert.deepEqual(noop.state.tasks, before.state.tasks);
	const goal = apply(before, { kind: "tasks", goal: "A different goal." });
	assert.deepEqual(goal.state.tasks, { 1: "draft", 2: "draft" });
	assert.equal(apply(before, { kind: "tasks", goal: "G." }).state.specAgreed, true);
});

test("only code-authorised finalisation can produce a finalised task; questions keep it a draft", (t) => {
	const file = fixture(t), before = loadSpec(file);
	const input = { kind: "task", id: "1", sections: { Task: "A measurable outcome, constraints and a check." } };
	const detail = apply(before, input, "1");
	assert.equal(detail.state.tasks[1], "finalised");
	assert.equal(detail.state.tasks[2], "done");
	assert.equal(parseSpec(detail.text).tasks[0].sections["Proposed solution"]?.text, "B.", "previously saved sections are not deleted");
	assert.equal(detail.state.specAgreed, false);
	assert.throws(() => apply(before, { kind: "task", id: "2", sections: { Summary: "Broaden the review." } }, "1"), /Brief preparation can update only task 1/);
	assert.throws(() => apply(before, { kind: "tasks", goal: "A new plan." }, "1"), /Brief preparation can update only task 1/);
	const unresolved = apply(before, { ...input, sections: { ...input.sections, Questions: "Should it retry?" } }, "1");
	assert.equal(unresolved.state.tasks[1], "draft");
	assert.match(unresolved.text, /- \[ \] Q1: Should it retry\?/);
	assert.equal(parseSpec(unresolved.text).tasks[0].sections.Task?.text, "A.", "new questions preserve the old brief rather than publishing speculation");
	assert.match(unresolved.summary, /brief was not changed/);
	assert.throws(() => apply(before, { ...input, sections: { Task: "" } }, "1"), /Brief preparation needs a Task brief or new questions/);
	assert.equal(apply(before, { ...input, sections: { Task: "" } }).state.tasks[1], "draft", "a discussion edit can remove an obsolete brief");
	const patch = apply(before, input);
	assert.equal(patch.state.tasks[1], "finalised", "existing briefs can be patched outside finalisation");
	assert.deepEqual(patch.state.tasks, { 1: "finalised", 2: "done" });
});

test("new questions defer the first brief, then a settled decision needs only one compact compilation", (t) => {
	const file = fixture(t);
	seedSpec(file, "# S\n\n## Goal\nG.\n\n## 1: One\n### Summary\nOne outcome.\n", { tasks: { 1: "draft" } });
	const before = loadSpec(file);
	const deferred = apply(before, { kind: "task", id: "1", sections: { Task: "Speculative implementation.", Questions: "How many?" } }, "1");
	save(file, before, deferred);
	assert.equal(loadSpec(file).parsed.tasks[0].sections.Task, undefined);
	assert.equal(loadSpec(file).state.tasks[1], "draft");
	const asking = loadSpec(file);
	const answered = apply(asking, { kind: "task", id: "1", sections: { Questions: "- [x] Q1: How many?\n  - Answer: Three." } });
	save(file, asking, answered);
	assert.equal(loadSpec(file).state.tasks[1], "draft", "answers do not invent a brief or agree the task");
	const settled = loadSpec(file);
	const compiled = apply(settled, { kind: "task", id: "1", sections: { Task: "Limit to three; verify attempts stop at three." } }, "1");
	assert.equal(compiled.state.tasks[1], "finalised");
	assert.match(compiled.text, /Answer: Three/);
});

test("schema and Markdown validation still reject malformed or injected content", (t) => {
	const before = loadSpec(fixture(t));
	for (const input of [
		{ kind: "task", id: "1", sections: {} }, { kind: "task", id: "1", sections: { Wrong: "X" } },
		{ kind: "tasks", names: ["Bad\n## 8: Name"] }, { kind: "task", id: "1", sections: { Summary: "X" }, stage: "agreed" },
	]) assert.throws(() => apply(before, input), /Invalid payload/);
	assert.throws(() => apply(before, { kind: "task", id: "1", sections: { Summary: "X\n\n## 9: Injected" } }), /structural spec headings/);
	assert.throws(() => apply(before, { kind: "task", id: "1", sections: { Summary: "X\n### Task\nInjected" } }), /structural spec headings|defined twice/);
	assert.throws(() => apply(before, { kind: "tasks", goal: "G\n## 9: Injected" }), /structural spec headings/);
	assert.throws(() => apply(before, { kind: "task", id: "1", sections: { Questions: "- [x] Q1: Unanswered" } }), /without an Answer/);
	assert.throws(() => apply(before, { kind: "task", id: "99", sections: { Summary: "X" } }), /No task 99/);
	assert.throws(() => apply(before, { kind: "tasks" }), /Send a goal/);
	assert.throws(() => apply(before, { kind: "tasks", goal: " " }), /Record the goal/);
});

test("ordering is code-owned, needs all agreements and never changes stable task IDs", (t) => {
	const before = loadSpec(fixture(t));
	const ordered = apply(before, { kind: "order", ids: ["2", "1"] }, undefined, true);
	assert.throws(() => apply(before, { kind: "task", id: "1", sections: { Summary: "Unexpected task rewrite." } }, undefined, true), /Only task order can change/);
	assert.throws(() => apply(before, { kind: "order", ids: ["1", "1"] }), /Invalid payload/);
	assert.deepEqual(parseSpec(ordered.text).tasks.map((task) => [task.id, task.name]), [["2", "Two"], ["1", "One"]]);
	assert.deepEqual(ordered.state.tasks, before.state.tasks);
	assert.equal(ordered.state.orderChosen, true);
	assert.equal(ordered.state.specAgreed, false);
	const after = { ...before, text: ordered.text, parsed: parseSpec(ordered.text), state: ordered.state };
	assert.equal(parseSpec(apply(after, { kind: "task", id: "1", sections: { Summary: "A different outcome." } }).text).order, "");
	for (const ids of [["1"], ["1", "1"], ["1", "9"]]) assert.throws(() => orderSpec(before, ids), /every task exactly once/);
	const draft = { ...before, view: { ...before.view, orderable: false } };
	assert.throws(() => orderSpec(draft, ["1", "2"]), /Approve every task/);
});

test("generated Markdown is not imported; revisions reject delayed writes", (t) => {
	const file = fixture(t), before = loadSpec(file);
	const prepared = apply(before, { kind: "task", id: "1", sections: { Summary: "Saved outcome." } });
	writeFileSync(file, "An unsupported hand edit.");
	assert.equal(loadSpec(file).text, TEXT);
	save(file, before, prepared);
	assert.equal(readFileSync(file, "utf8"), GENERATED + prepared.text);
	assert.equal(loadSpec(file).state.revision, before.state.revision + 1);
	assert.throws(() => save(file, before, prepared), /changed while writing/);
	const current = loadSpec(file);
	writeState(stateFile(file), { ...current.state, specAgreed: false });
	assert.throws(() => save(file, current, apply(current, { kind: "task", id: "1", sections: { Summary: "Late." } })), /changed while writing/);
});

test("data-save failure leaves the view alone; view failure does not lose saved data", (t) => {
	const file = fixture(t), before = loadSpec(file);
	const prepared = apply(before, { kind: "task", id: "1", sections: { Summary: "Keep me." } });
	const view = readFileSync(file, "utf8");
	assert.throws(() => save(file, before, prepared, () => { throw new Error("simulated disk failure"); }), /disk failure/);
	assert.equal(loadSpec(file).text, TEXT);
	assert.equal(readFileSync(file, "utf8"), view);
	rmSync(file); mkdirSync(file);
	assert.throws(() => save(file, before, prepared), /data was saved.*view could not be updated/);
	assert.equal(loadSpec(file).text, prepared.text);
});
