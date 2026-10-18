import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { contractFor } from "../src/contracts.ts";
import { loadSpec } from "../src/proposals.ts";
import { pairContract, type Request } from "../src/requests.ts";
import type { Profile } from "../src/settings.ts";
import { emptyState, parseState, status } from "../src/state.ts";
import { parseSpec } from "../src/tasks.ts";

const METHODS = ["on_request", "run_existing", "alongside", "test_first"] as const;
const request: Request = { id: 9, generation: 1, text: "Go on.", task: "1: One" };
const profile = (driver: Profile["driver"], testing: Profile["testing"]): Profile =>
	({ driver, assistance: "solution", checkpoint: "each_step", learning: "off", testing });
const CONFLICT = /If an agreed Done when or Check needs a new test, explain that need in one line and use pair_ask for explicit user authorization; don't write it and don't skip it silently/;
const COMMAND = /A Check that only names a command to run needs no new test/;
const ASSERT = /If Done when and the Checks don't say what the test should assert, ask rather than invent it/;

test("a spec that needs a new test the method does not create is raised once and left to the developer", () => {
	for (const driver of ["human", "model"] as const) for (const testing of METHODS) {
		const text = pairContract(request, profile(driver, testing), false, true);
		const raises = testing === "on_request" || testing === "run_existing";
		// E1: only the methods that create no tests carry the conflict rule, and it never says to write the test.
		assert.equal(CONFLICT.test(text), raises, `${driver} ${testing}`);
		assert.equal(COMMAND.test(text), raises, `${driver} ${testing}`);
		// E2: test first asks what to assert rather than inventing it, and no other method says so.
		assert.equal(ASSERT.test(text), testing === "test_first", `${driver} ${testing}`);
		assert.equal(text.split("Testing, ").length - 1, 1, `${driver} ${testing}: still one testing sentence`);
	}
	// A guidance-only response and a stale or paused request follow the same rule: only the first carries it.
	const guide = pairContract({ ...request, guide: "hint", response: { request: 8, text: "Add backoff." } }, profile("model", "on_request"), false, true);
	assert.match(guide, CONFLICT);
	const stale = pairContract(request, profile("model", "on_request"), true, true);
	const paused = pairContract({ ...request, paused: "The developer is driving now." }, profile("model", "run_existing"), false, true);
	for (const text of [stale, paused]) assert.doesNotMatch(text, /agreed Done when|When you run tests/);
});

test("specs are written as outcomes and never order a test, whatever the method", (t) => {
	const cwd = mkdtempSync(join(tmpdir(), "pair-spec-testing-"));
	t.after(() => rmSync(cwd, { recursive: true, force: true }));
	const file = join(cwd, "s.md");
	const contract = (text: string, selection?: string) => { writeFileSync(file, text); return contractFor(loadSpec(file), selection); };
	const OUTCOMES = /Write Done when and each Check as an observable outcome, naming the command that checks it where useful; don't order a test to be written, because the user's Testing choice decides when tests are created and run once work starts\./;
	// The whole spec in one turn (describe), and one task being filled in (populate), both carry it once.
	const describe = contract("# S\n");
	const populate = contract("# S\n\n## Goal\nG.\n\n## 1: One\n### Task\nX.\n", "1");
	assert.equal(describe.phase, "describe");
	assert.equal(populate.phase, "populate");
	for (const { instruction } of [describe, populate]) {
		assert.equal(instruction.split("observable outcome").length - 1, 1);
		assert.match(instruction, OUTCOMES);
	}
	// A task already written is only discussed: nothing to add there, and the spec itself is not told the method.
	const review = contract("# S\n\n## Goal\nG.\n\n## 1: One\n### Task\nX.\n### Proposed solution\nY.\n### Done when\nZ.\n", "1");
	assert.equal(review.phase, "review");
	assert.doesNotMatch(review.instruction, OUTCOMES);
	for (const { instruction, context } of [describe, populate, review]) assert.doesNotMatch(instruction + context, /on_request|run_existing|alongside|test_first|Only when the user asks/);
});

test("E3: changing the testing method leaves every agreement as it was", () => {
	const spec = parseSpec("# S\n\n## Goal\nG.\n\n## 1: One\n### Task\nX.\n### Proposed solution\nY.\n### Done when\nZ.\n\n## 2: Two\n### Task\nA.\n### Proposed solution\nB.\n### Done when\nC.\n");
	const [one, two] = spec.tasks;
	const base = { ...emptyState(), tasks: { 1: { agreedHash: one.hash, completedHash: one.hash }, 2: { agreedHash: two.hash, completedHash: null } }, specAgreed: true };
	const before = status(spec, { ...base, profile: { ...profile("human", "on_request") } });
	assert.deepEqual([before.agreed, before.completed, before.ready], [2, 1, true]);
	for (const testing of METHODS) {
		const changed = { ...base, profile: profile("model", testing) };
		assert.deepEqual(status(spec, changed), before, testing);
		// And the saved file round-trips with the method it was given.
		assert.equal(parseState(JSON.stringify(changed)).profile?.testing, testing);
	}
});
