import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyEnd, labelOf, reopened, settle, start, type Progress } from "../src/core/work/status.ts";
import { defaultSettings, effectiveRun } from "../src/core/work/profile.ts";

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
	assert.equal(label({}), undefined);
	assert.equal(label(start()), "paused");
	assert.equal(label(start(), false, true), "working");
	assert.equal(label(settle(start(), "ready")), "handed back");
	for (const end of ["aborted", "checkpoint", "blocked", "idle"] as const) assert.equal(label(settle(start(), end)), "paused", end);
	assert.equal(label(settle(start(), "ready"), true), "done");
	assert.equal(start().outcome, undefined);
	assert.equal(label(reopened()), "paused");
});

test("TDD fixes running to each change without replacing the saved run choice", () => {
	const defaults = defaultSettings();
	assert.deepEqual(defaults, { driver: "model", learning: "off", help: "hints", pauses: "small", create: "asked", run: "handback" });
	assert.equal(effectiveRun({ ...defaults, run: "handback" }), "handback");
	const tdd = { ...defaults, create: "tdd" as const, run: "handback" as const };
	assert.equal(effectiveRun(tdd), "each");
	assert.equal(effectiveRun({ ...tdd, create: "with" }), "handback"); // The saved choice returns when TDD is deselected.
});
