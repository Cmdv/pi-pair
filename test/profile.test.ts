import { test } from "node:test";
import assert from "node:assert/strict";
import { describe, learns, profileFrom, profileQuestions, STARTING } from "../src/settings.ts";
import { labelled } from "../src/ask.ts";

test("profile dialog: current first; typed and skipped tabs keep it; nothing picked is a cancel", () => {
	assert.deepEqual(profileQuestions(STARTING).map((q) => q.options[0]), ["User (current)", "Hints (current)", "After each small change (current)", "Off (current)", "Run existing tests (current)"]);
	assert.deepEqual(profileQuestions(STARTING, { driver: "model" })[0].options, ["The model (proposed)", "User (current)"]);
	assert.deepEqual(labelled(profileQuestions(STARTING)[0].options), ["User (current)", "The model"]);
	assert.deepEqual(profileQuestions(STARTING).map((q) => q.label), ["Who's driving", "Assistance", "Checkpoint", "Learning", "Testing"]);
	assert.ok(profileQuestions(STARTING).every((question) => question.closed));
	assert.doesNotMatch(JSON.stringify(profileQuestions(STARTING)), /pending|; current:/);
	const question = profileQuestions(STARTING)[2].question;
	assert.match(question, /^When should the model pause\?/);
	assert.match(question, /A request is one message.*Neither starts another task/);
	assert.match(question, /Pausing ends request edit access, not task approval/);
	assert.match(question, /Full review normally waits for task hand-back.*When tests run is the Testing choice/);
	assert.match(question, /saved only when you Submit.*next message or task request/);
	assert.match(question, /Switching to User stops model edits immediately/);
	assert.deepEqual(profileFrom(STARTING, [null, null, { answer: "After completing this request", typed: false }, null]),
		{ ...STARTING, checkpoint: "after_slice" });
	assert.equal(profileFrom(STARTING, [null, null, null, null]), undefined);
	assert.equal(profileFrom(STARTING, [{ answer: "The model", typed: true }, null, null, null]), undefined);
	assert.deepEqual(profileFrom(STARTING, [{ answer: "The model (proposed)", typed: false }, { answer: "lots", typed: true }, null, null]),
		{ ...STARTING, driver: "model" });
});

test("learning is a separate, off-by-default tab chosen apart from the other three", () => {
	// Independent fourth dimension; default off; selecting it does not touch driver, assistance or checkpoint.
	const learningTab = profileQuestions(STARTING)[3];
	assert.equal(learningTab.label, "Learning");
	assert.deepEqual(learningTab.options, ["Off (current)", "On"]);
	assert.equal(STARTING.learning, "off");
	assert.equal(learns(STARTING), false);
	assert.deepEqual(profileFrom(STARTING, [null, null, null, { answer: "On", typed: false }]), { ...STARTING, learning: "on" });
	const current = { ...STARTING, learning: "on" as const };
	assert.deepEqual(profileQuestions(current)[3].options, ["On (current)", "Off"]);
	assert.deepEqual(profileFrom(current, [null, null, null, { answer: "Off", typed: false }]), { ...current, learning: "off" });
	assert.deepEqual(profileFrom(current, [{ answer: "The model", typed: false }, null, null]), { ...current, driver: "model" });
	assert.equal(current.learning, "on", "dialog choices never mutate the saved profile");
	assert.equal(learns(current), true);
	// describe shows learning only when on; the testing method is always named.
	assert.equal(describe(STARTING), "user drives \u00b7 hints \u00b7 After each small change \u00b7 tests: Run existing tests");
	assert.equal(describe({ ...STARTING, learning: "on" }), "user drives \u00b7 hints \u00b7 After each small change \u00b7 learning \u00b7 tests: Run existing tests");
	// Learning is the one optional field: a profile without it behaves as off.
	const { learning: _unset, ...plain } = STARTING;
	assert.deepEqual(profileQuestions(plain)[3].options, ["Off (current)", "On"]);
	assert.equal(learns(plain), false);
	assert.equal(describe(plain), "user drives \u00b7 hints \u00b7 After each small change \u00b7 tests: Run existing tests");
});

test("testing is the fifth and last tab: the saved method first, a skipped or typed tab keeps it, and it never touches the others", () => {
	const tab = profileQuestions(STARTING)[4];
	assert.equal(tab.label, "Testing");
	assert.match(tab.question, /^How should the model handle tests\?/);
	assert.ok(tab.closed);
	assert.equal(STARTING.testing, "run_existing");
	assert.deepEqual(tab.options, ["Run existing tests (current)", "Only when I ask", "Add tests with changes", "Test first (TDD)"]);
	assert.deepEqual(profileQuestions({ ...STARTING, testing: "test_first" })[4].options,
		["Test first (TDD) (current)", "Only when I ask", "Run existing tests", "Add tests with changes"]);
	// A proposal opens the tab on the proposed value, with the saved one still offered.
	assert.deepEqual(profileQuestions(STARTING, { testing: "test_first" })[4].options,
		["Test first (TDD) (proposed)", "Only when I ask", "Run existing tests (current)", "Add tests with changes"]);
	for (const [label, value] of [["Only when I ask", "on_request"], ["Run existing tests", "run_existing"], ["Add tests with changes", "alongside"], ["Test first (TDD)", "test_first"]] as const) {
		assert.deepEqual(profileFrom(STARTING, [null, null, null, null, { answer: label, typed: false }]), { ...STARTING, testing: value }, label);
	}
	const saved = { ...STARTING, testing: "test_first" as const };
	// E3: submitting without touching Testing, or typing something else into it, keeps the saved method.
	assert.deepEqual(profileFrom(saved, [{ answer: "The model", typed: false }, null, null, null, null]), { ...saved, driver: "model" });
	assert.deepEqual(profileFrom(saved, [{ answer: "The model", typed: false }, null, null, null, { answer: "Only when I ask", typed: true }]), { ...saved, driver: "model" });
	assert.deepEqual(profileFrom(saved, [null, null, null, null, { answer: "Test first (TDD) (current)", typed: false }]), saved);
	assert.equal(describe({ ...STARTING, testing: "on_request" }), "user drives \u00b7 hints \u00b7 After each small change \u00b7 tests: Only when I ask");
});
