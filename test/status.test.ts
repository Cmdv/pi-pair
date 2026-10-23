import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyEnd, labelOf, reopened, settle, start, type Progress } from "../src/core/status.ts";
import { controlsFor, defaultSettings, effectiveRun } from "../src/core/settings.ts";
import { settingsFromLegacy } from "../src/core/legacy.ts";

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

test("labels come from progress, never from prose: Working, Paused, Ready for review, Complete", () => {
	const label = (progress: Progress, completed = false, running = false) => labelOf({ progress, completed, running });
	assert.equal(label({}), undefined); // Not started: nothing to say.
	assert.equal(label(start()), "Paused");
	assert.equal(label(start(), false, true), "Working");
	assert.equal(label(settle(start(), "ready")), "Ready for review");
	for (const end of ["aborted", "checkpoint", "blocked", "idle"] as const) assert.equal(label(settle(start(), end)), "Paused", end);
	assert.equal(label(settle(start(), "ready"), true), "Complete");
	// Starting again drops an earlier "ready" so a run that never settled cannot leave a stale label behind.
	assert.equal(start().outcome, undefined);
	assert.equal(label(reopened()), "Paused");
});

test("settings: defaults, TDD fixing the run choice, and controls that depend on who writes", () => {
	const defaults = defaultSettings();
	assert.deepEqual(defaults, { driver: "model", learning: "off", help: "hints", pauses: "small", create: "asked", run: "handback" });
	assert.equal(effectiveRun({ ...defaults, run: "handback" }), "handback");
	const tdd = { ...defaults, create: "tdd" as const, run: "handback" as const };
	assert.equal(effectiveRun(tdd), "each");
	assert.equal(effectiveRun({ ...tdd, create: "with" }), "handback"); // The saved choice returns when TDD is deselected.
	assert.deepEqual(controlsFor(defaults), ["driver", "learning", "pauses", "create", "run"]);
	assert.deepEqual(controlsFor({ ...defaults, driver: "user" }), ["driver", "learning", "help", "create", "run"]);
});

test("an earlier profile maps to settings, including old testing names, and an unreadable one is ignored", () => {
	const profile = (testing: unknown) => ({ driver: "model", assistance: "solution", checkpoint: "each_step", testing });
	assert.deepEqual(settingsFromLegacy(profile("alongside")), { driver: "model", learning: "off", help: "solution", pauses: "small", create: "with", run: "handback" });
	assert.deepEqual(settingsFromLegacy(profile({ tests: "first", running: "never" }))?.create, "tdd");
	assert.equal(settingsFromLegacy(profile("no_such_name")), undefined);
	assert.equal(settingsFromLegacy({ driver: "robot" }), undefined);
});
