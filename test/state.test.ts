import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { emptyState, GENERATED, parseState, readState, renderSpec, stateFile, status, writeState, type State } from "../src/state.ts";
import { parseSpec } from "../src/tasks.ts";

const SPEC = "# S\n\n## Goal\nG.\n\n## 1: One\n### Summary\nOne outcome.\n### Task\nDo one; observe one.\n### Proposed solution\nLike this.\n\n## 2: Two\n### Summary\nTwo outcomes.\n### Task\nDo two.\n### Proposed solution\nLike that.\n";

test("validates code-owned content, revisions, stages and profile fields", () => {
	const valid: State = { ...emptyState("2026-03-20T12:00:00.000Z", SPEC), tasks: { 1: "finalised", 2: "agreed" } };
	assert.deepEqual(parseState(JSON.stringify(valid)), valid);
	for (const field of ["content", "revision", "tasks", "specAgreed", "orderChosen", "created"] as const) {
		const { [field]: _missing, ...incomplete } = valid;
		assert.throws(() => parseState(JSON.stringify(incomplete)), new RegExp(field));
	}
	assert.throws(() => parseState(JSON.stringify({ ...valid, revision: -1 })), /revision/);
	assert.throws(() => parseState(JSON.stringify({ ...valid, tasks: { 1: "invented" } })), /tasks/);
	assert.throws(() => parseState(JSON.stringify({ ...valid, unknown: true })), /unknown/);
	assert.throws(() => parseState("{"), /not valid JSON/);
	assert.throws(() => parseState("[]"), /State \//);
	assert.equal(stateFile("/p/spec.md"), "/p/spec.state.json");
	const profile = { driver: "human", assistance: "hints", checkpoint: "each_step", learning: "on", testing: { tests: "first", running: "each" } } as const;
	const parsed = (value: object) => parseState(JSON.stringify({ ...valid, profile: value }));
	assert.deepEqual(parsed(profile).profile, profile);
	// Specs saved with the earlier single testing name read as the same two choices.
	const old = { on_request: ["asked", "never"], run_existing: ["asked", "handback"], alongside: ["with", "handback"], test_first: ["first", "each"] };
	for (const [name, [tests, running]] of Object.entries(old)) assert.deepEqual(parsed({ ...profile, testing: name }).profile?.testing, { tests, running });
	const { testing: _missing, ...without } = profile;
	assert.throws(() => parsed(without), /testing/);
	assert.throws(() => parsed({ ...profile, testing: "always" }), /testing/);
	assert.throws(() => parsed({ ...profile, testing: { tests: "first", running: "sometimes" } }), /testing/);
	assert.throws(() => parsed({ ...profile, testing: { tests: "first" } }), /testing/);
	const { learning: _off, ...plain } = profile;
	assert.equal(parsed(plain).profile?.learning, undefined);
	assert.throws(() => parsed({ ...profile, learning: "maybe" }), /learning/);
});

test("all tasks must be finalised, agreed and ordered before spec approval", () => {
	const spec = parseSpec(SPEC);
	const state = emptyState(undefined, SPEC);
	const fresh = status(spec, state);
	assert.deepEqual(fresh.tasks.map((task) => [task.stage, task.outlined, task.populated, task.finalised]), [["draft", true, true, false], ["draft", true, true, false]]);
	assert.equal(fresh.approvable, false, "content alone cannot finalise or agree a task");
	state.tasks = { 1: "agreed", 2: "finalised" };
	assert.equal(status(spec, state).orderable, false);
	state.tasks[2] = "agreed";
	assert.equal(status(spec, state).orderable, true);
	assert.equal(status(spec, state).approvable, true, "the startup action is visible before a model order exists");
	state.specAgreed = true;
	assert.equal(status(spec, state).ready, false, "implementation still needs an order");
	state.specAgreed = false;
	state.orderChosen = true;
	assert.equal(status(spec, state).approvable, true);
	assert.equal(status(spec, state).ready, false);
	state.specAgreed = true;
	state.tasks[1] = "done";
	assert.deepEqual([status(spec, state).ready, status(spec, state).completed], [true, 1]);
	state.tasks[1] = "draft";
	assert.deepEqual([status(spec, state).ready, status(spec, state).completed], [false, 0]);
	assert.equal(status(parseSpec("# Empty\n"), { ...emptyState(), specAgreed: true, orderChosen: true }).ready, false);
});

test("incomplete details, unresolved questions and malformed content block advancement", () => {
	const state: State = { ...emptyState(undefined, SPEC), tasks: { 1: "agreed", 2: "agreed" }, specAgreed: true, orderChosen: true };
	for (const content of [SPEC.replace("Do one; observe one.", ""), SPEC + "### Questions\n- [ ] Q1: Unresolved?\n"]) {
		assert.equal(status(parseSpec(content), state).ready, false);
	}
	assert.equal(status(parseSpec(SPEC + "### Questions\n- [x] Q1: Unanswered?\n"), state).ready, false);
	const bad = status(parseSpec(SPEC), { ...state, tasks: { 9: "agreed" } });
	assert.deepEqual(bad.problems.map((p) => p.message), ["The state records 9, which is not in the spec."]);
	assert.equal(bad.ready, false);
	assert.equal(status(parseSpec(SPEC.replace("Like this.", "")), state).ready, true, "Task alone is the implementation brief; neither a separate solution nor Done when is required");
});

test("data is saved atomically with a revision; rendering is a separate, replaceable view", (t) => {
	const dir = mkdtempSync(join(tmpdir(), "pi-pair-state-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const file = join(dir, "nested", "s.md");
	assert.throws(() => readState(stateFile(file)), /ENOENT/);
	const state = emptyState(undefined, SPEC);
	writeState(stateFile(file), state);
	const saved = readState(stateFile(file));
	assert.deepEqual(saved, { ...state, revision: 1 });
	renderSpec(file, saved);
	assert.equal(readFileSync(file, "utf8"), GENERATED + SPEC);
	writeFileSync(file, "Hand edit, not authoritative.");
	assert.equal(readState(stateFile(file)).content, SPEC);
	renderSpec(file, saved);
	assert.equal(readFileSync(file, "utf8"), GENERATED + SPEC);
	assert.deepEqual(readdirSync(join(dir, "nested")).sort(), ["s.md", "s.state.json"]);
	writeState(stateFile(file), { ...saved, tasks: { 1: "draft" } });
	assert.equal(readState(stateFile(file)).revision, 2);
	writeFileSync(stateFile(file), "{ nope");
	assert.throws(() => readState(stateFile(file)), /State is not valid JSON/);
});
