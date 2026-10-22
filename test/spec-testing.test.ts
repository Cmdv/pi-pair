import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { contractFor } from "../src/contracts.ts";
import { loadSpec } from "../src/proposals.ts";
import { pairContract, type Request } from "../src/requests.ts";
import { authority } from "../src/lifecycle.ts";
import type { Profile } from "../src/settings.ts";
import { emptyState, parseState, status, type State } from "../src/state.ts";
import { parseSpec } from "../src/tasks.ts";
import { seedSpec } from "./fixtures/spec.ts";

const METHODS: Record<string, Profile["testing"]> = {
	hands_off: { tests: "asked", running: "never" }, light: { tests: "asked", running: "handback" },
	with_changes: { tests: "with", running: "handback" }, tdd: { tests: "first", running: "each" },
};
const request: Request = { authority: authority(), id: 9, generation: 1, text: "Go on.", task: "1: One" };
const profile = (driver: Profile["driver"], testing: Profile["testing"]): Profile =>
	({ driver, assistance: "solution", checkpoint: "each_step", learning: "off", testing });
const CONFLICT = /If an approved Task outcome, Done when or Check needs a new test, explain that need in one line and use pair_ask for explicit user authorization; don't write it and don't skip it silently/;
const COMMAND = /A Check that only names a command to run needs no new test/;
const ASSERT = /If Task outcomes, Done when and the Checks don't say what the test should assert, ask rather than invent it/;

test("a spec that needs a new test the method does not create is raised once and left to the developer", () => {
	for (const driver of ["human", "model"] as const) for (const [name, testing] of Object.entries(METHODS)) {
		const text = pairContract(request, profile(driver, testing), false, true);
		const raises = testing.tests === "asked";
		// E1: only the methods that create no tests carry the conflict rule, and it never says to write the test.
		assert.equal(CONFLICT.test(text), raises, `${driver} ${name}`);
		assert.equal(COMMAND.test(text), raises, `${driver} ${name}`);
		// E2: test first asks what to assert rather than inventing it, and no other method says so.
		assert.equal(ASSERT.test(text), testing.tests === "first", `${driver} ${name}`);
		assert.equal(text.split("Testing, ").length - 1, 1, `${driver} ${name}: still one testing sentence`);
	}
	// A guidance-only response and a stale or paused request follow the same rule: only the first carries it.
	const guide = pairContract({ ...request, guide: "hint", response: { request: 8, text: "Add backoff." } }, profile("model", METHODS.hands_off), false, true);
	assert.match(guide, CONFLICT);
	const stale = pairContract(request, profile("model", METHODS.hands_off), true, true);
	const paused = pairContract({ ...request, paused: "The developer is driving now." }, profile("model", METHODS.light), false, true);
	for (const text of [stale, paused]) assert.doesNotMatch(text, /approved Task outcome|When you run tests/);
});

test("specs are written as outcomes and never order a test, whatever the method", (t) => {
	const cwd = mkdtempSync(join(tmpdir(), "pair-spec-testing-"));
	t.after(() => rmSync(cwd, { recursive: true, force: true }));
	const file = join(cwd, "s.md");
	seedSpec(file, "# S\n\n## Goal\nG.\n\n## 1: One\n### Summary\nAn outcome.\n");
	const snapshot = loadSpec(file);
	const discussion = contractFor(snapshot, "1");
	const finalise = contractFor(snapshot, "1", { finalise: "1" });
	assert.equal(discussion.phase, "discuss");
	assert.deepEqual(discussion.sections, ["Summary", "Questions"]);
	assert.equal(finalise.phase, "finalise");
	assert.match(finalise.instruction, /observable verification/);
	assert.match(finalise.instruction, /Verification describes outcomes, not authorization to create or run tests/);
	assert.deepEqual(finalise.tools, ["pair_read", "pair_write"]);
	assert.deepEqual(finalise.sections, ["Summary", "Task", "Questions"]);
	for (const { instruction, context } of [discussion, finalise]) assert.doesNotMatch(instruction + context, /on_request|run_existing|alongside|test_first|Hands-off/);
});

test("E3: changing the testing method leaves every agreement as it was", () => {
	const spec = parseSpec("# S\n\n## Goal\nG.\n\n## 1: One\n### Task\nX.\n### Proposed solution\nY.\n### Done when\nZ.\n\n## 2: Two\n### Task\nA.\n### Proposed solution\nB.\n### Done when\nC.\n");
	const base: State = { ...emptyState(), tasks: { 1: "done", 2: "agreed" }, orderChosen: true, specAgreed: true };
	const before = status(spec, { ...base, profile: { ...profile("human", METHODS.hands_off) } });
	assert.deepEqual([before.agreed, before.completed, before.ready], [2, 1, true]);
	for (const [name, testing] of Object.entries(METHODS)) {
		const changed = { ...base, profile: profile("model", testing) };
		assert.deepEqual(status(spec, changed), before, name);
		// And the saved file round-trips with the method it was given.
		assert.deepEqual(parseState(JSON.stringify(changed)).profile?.testing, testing);
	}
});
