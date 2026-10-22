import assert from "node:assert/strict";
import { test } from "node:test";
import { allowsWrite, contractFor, READ_SPEC, specContext } from "../src/contracts.ts";
import { emptyState, status } from "../src/state.ts";
import { parseSpec } from "../src/tasks.ts";

const text = "# S\n\n## Goal\nBound retries.\n\n## 1: Backoff\n### Summary\nBound retry attempts.\n### Task\nKeep the selected constraint.\n### Questions\n- [x] Q1: Maximum?\n  - Answer: Three attempts.\n\n## 2: Report\n### Summary\nReport the last failure.\n### Task\nUNRELATED_DETAIL\n### Research\nUNRELATED_RESEARCH\n";
const parsed = parseSpec(text);
const state = { ...emptyState(undefined, text), tasks: { 1: "draft" as const, 2: "agreed" as const } };
const snapshot = { text, parsed, state, view: status(parsed, state) };

test("focused contracts include the current task and other summaries, not other detailed plans", () => {
	const contract = contractFor(snapshot, "1");
	assert.match(contract.context, /Keep the selected constraint/);
	assert.match(contract.context, /Answer: Three attempts/);
	assert.match(contract.context, /2: Report · approved/);
	assert.match(contract.context, /Report the last failure/);
	assert.doesNotMatch(contract.context, /UNRELATED_DETAIL|UNRELATED_RESEARCH/);
	assert.ok(contract.tools.includes(READ_SPEC));
	assert.equal(allowsWrite(contract, { kind: "task", id: "2" }), false, "visibility is not permission to edit related tasks");
	assert.doesNotMatch(specContext(snapshot), /Keep the selected constraint|Answer:|UNRELATED_DETAIL/);
});

test("finalisation is compilation-only and one existing brief can be patched in discussion", () => {
	const finalise = contractFor(snapshot, "1", { finalise: "1" });
	assert.deepEqual(finalise.tools, ["pair_read", "pair_write"]);
	assert.deepEqual(finalise.sections, ["Summary", "Task", "Questions"]);
	assert.match(finalise.instruction, /no source or web research tools/);
	assert.match(finalise.instruction, /save Questions only/);
	assert.deepEqual(contractFor(snapshot, "1").sections, ["Summary", "Task", "Questions"]);
	const saved = { ...state, tasks: { ...state.tasks, 1: "finalised" as const } };
	const finished = contractFor({ ...snapshot, state: saved, view: status(parsed, saved) }, "1", { finalise: "1" });
	assert.deepEqual(finished.tools, []);
	assert.match(finished.instruction, /Wait for user review/);
});
