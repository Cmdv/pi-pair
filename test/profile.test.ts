import { test } from "node:test";
import assert from "node:assert/strict";
import { describe, learns, profileFrom, profileQuestions, STARTING } from "../src/settings.ts";
import { labelled } from "../src/ask.ts";

test("profile dialog: current first; typed and skipped tabs keep it; nothing picked is a cancel", () => {
	assert.deepEqual(profileQuestions(STARTING).map((q) => q.options[0]), ["User (current)", "Hints (current)", "After each small change (current)", "Off (current)", "Run existing tests (current)"]);
	assert.deepEqual(profileQuestions(STARTING, { driver: "model" })[0].options, ["Model (proposed)", "User (current)"]);
	assert.deepEqual(labelled(profileQuestions(STARTING)[0].options), ["User (current)", "Model"]);
	assert.deepEqual(profileQuestions(STARTING).map((q) => q.label), ["Who's driving", "Assistance", "Model pauses", "Learning", "Testing"]);
	assert.ok(profileQuestions(STARTING).every((question) => question.closed));
	assert.doesNotMatch(JSON.stringify(profileQuestions(STARTING)), /pending|; current:/);
	const question = profileQuestions(STARTING)[2].question;
	assert.match(question, /^When should the model pause\?/);
	assert.match(question, /Requested work means the latest user message or selected task.*Neither option starts another task/);
	assert.match(question, /Pausing does not mark a task complete; the user reviews changes and marks completion/);
	assert.doesNotMatch(question, /Testing|Submit|hand-back|grant|settlement/);
	const saving = profileQuestions(STARTING)[0].question;
	assert.match(saving, /Submit saves all choices for the next user message or task start/);
	assert.match(saving, /Switching to User stops model edits immediately/);
	assert.equal(profileQuestions(STARTING)[1].question, "How much help should the model give while the user writes code?");
	assert.deepEqual(profileFrom(STARTING, [null, null, { answer: "After finishing the requested work", typed: false }, null]),
		{ ...STARTING, checkpoint: "after_slice" });
	assert.equal(profileFrom(STARTING, [null, null, null, null]), undefined);
	assert.equal(profileFrom(STARTING, [{ answer: "Model", typed: true }, null, null, null]), undefined);
	assert.deepEqual(profileFrom(STARTING, [{ answer: "Model (proposed)", typed: false }, { answer: "lots", typed: true }, null, null]),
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
	assert.deepEqual(profileFrom(current, [{ answer: "Model", typed: false }, null, null]), { ...current, driver: "model" });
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
	assert.deepEqual(tab.options, ["Run existing tests (current)", "Only when the user asks", "Add tests with changes", "Test first (TDD)"]);
	assert.deepEqual(profileQuestions({ ...STARTING, testing: "test_first" })[4].options,
		["Test first (TDD) (current)", "Only when the user asks", "Run existing tests", "Add tests with changes"]);
	// A proposal opens the tab on the proposed value, with the saved one still offered.
	assert.deepEqual(profileQuestions(STARTING, { testing: "test_first" })[4].options,
		["Test first (TDD) (proposed)", "Only when the user asks", "Run existing tests (current)", "Add tests with changes"]);
	for (const [label, value] of [["Only when the user asks", "on_request"], ["Run existing tests", "run_existing"], ["Add tests with changes", "alongside"], ["Test first (TDD)", "test_first"]] as const) {
		assert.deepEqual(profileFrom(STARTING, [null, null, null, null, { answer: label, typed: false }]), { ...STARTING, testing: value }, label);
	}
	const saved = { ...STARTING, testing: "test_first" as const };
	// E3: submitting without touching Testing, or typing something else into it, keeps the saved method.
	assert.deepEqual(profileFrom(saved, [{ answer: "Model", typed: false }, null, null, null, null]), { ...saved, driver: "model" });
	assert.deepEqual(profileFrom(saved, [{ answer: "Model", typed: false }, null, null, null, { answer: "Only when the user asks", typed: true }]), { ...saved, driver: "model" });
	assert.deepEqual(profileFrom(saved, [null, null, null, null, { answer: "Test first (TDD) (current)", typed: false }]), saved);
	assert.equal(describe({ ...STARTING, testing: "on_request" }), "user drives \u00b7 hints \u00b7 After each small change \u00b7 tests: Only when the user asks");
});

test("role-explicit labels round-trip every saved profile choice without migrating values", () => {
	for (const driver of ["human", "model"] as const) for (const assistance of ["hints", "examples", "solution"] as const) {
		for (const checkpoint of ["each_step", "after_slice"] as const) for (const testing of ["on_request", "run_existing", "alongside", "test_first"] as const) {
			for (const learning of ["off", "on"] as const) {
				const saved = { driver, assistance, checkpoint, testing, learning };
				const before = JSON.stringify(saved);
				const questions = profileQuestions(saved);
				assert.deepEqual(profileFrom(saved, questions.map((q) => ({ answer: q.options[0], typed: false }))), saved);
				assert.equal(JSON.stringify(saved), before);
				assert.doesNotMatch(JSON.stringify(questions), /\b(you|your|I)\b|hand-back|settlement|grant/);
			}
		}
	}
});
