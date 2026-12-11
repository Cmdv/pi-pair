import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { selectSuites, suites } from "./scripts/suites.ts";

const files = readdirSync(new URL("./", import.meta.url)).filter(file => file.endsWith(".test.ts")).sort();

test("named suites cover every test exactly once and remain reasonably sized", () => {
	const selected = selectSuites(files), assigned = selected.flatMap(suite => suite.files);
	assert.deepEqual(assigned.sort(), files);
	assert.equal(new Set(assigned).size, files.length);
	for (const suite of selected) assert.ok(suite.files.length > 0 && suite.files.length <= 30, `${suite.name} should contain 1–30 test files`);
});

test("suite selection runs only the requested section and rejects typos", () => {
	const selected = selectSuites(files, ["permissions"]);
	assert.deepEqual(selected.map(suite => suite.name), ["permissions"]);
	assert.deepEqual(selected[0].files, suites.permissions.map(file => `${file}.test.ts`));
	assert.throws(() => selectSuites(files, ["typo"]), /Unknown test suite: typo/);
});

test("new or deleted tests cannot silently fall out of the sectioned runner", () => {
	assert.throws(() => selectSuites([...files, "unassigned.test.ts"]), /Unassigned test files: unassigned.test.ts/);
	assert.throws(() => selectSuites(files.slice(1)), /Missing test files:/);
});

test("the suite CLI lists sections without starting test workers", () => {
	const result = spawnSync(process.execPath, [fileURLToPath(new URL("./scripts/run.ts", import.meta.url)), "--list"], { encoding: "utf8" });
	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(result.stdout.trim().split("\n"), selectSuites(files).map(suite => `${suite.name}: ${suite.files.length} files`));
});

test("the runner forwards Node options and stops with a failing section's exit code", () => {
	const result = spawnSync(process.execPath, [fileURLToPath(new URL("./scripts/run.ts", import.meta.url)), "--not-a-real-node-test-option"], { encoding: "utf8" });
	assert.equal(result.status, 9, result.stderr); // Node's invalid-command-line-option exit code.
	assert.match(result.stderr, /bad option/);
	assert.match(result.stdout, /=== storage /);
	assert.doesNotMatch(result.stdout, /=== plans /);
});
