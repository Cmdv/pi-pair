import { test } from "node:test";
import assert from "node:assert/strict";
import { describe, learns, profileFrom, profileQuestions, STARTING } from "../src/settings.ts";
import { labelled } from "../src/ask.ts";

test("profile dialog: current first; typed and skipped tabs keep it; nothing picked is a cancel", () => {
	assert.deepEqual(profileQuestions(STARTING).map((q) => q.options[0]), ["User (current)", "Hints (current)", "After each small change (current)", "Off (current)"]);
	assert.deepEqual(profileQuestions(STARTING, { driver: "model" })[0].options, ["The model (proposed)", "User (current)"]);
	assert.deepEqual(labelled(profileQuestions(STARTING)[0].options), ["User (current)", "The model"]);
	assert.deepEqual(profileQuestions(STARTING).map((q) => q.label), ["Who's driving", "Assistance", "Checkpoint", "Learning"]);
	assert.ok(profileQuestions(STARTING).every((question) => question.closed));
	assert.doesNotMatch(JSON.stringify(profileQuestions(STARTING)), /pending|; current:/);
	const question = profileQuestions(STARTING)[2].question;
	assert.match(question, /^When should the model pause\?/);
	assert.match(question, /A request is one message.*Neither starts another task/);
	assert.match(question, /Pausing ends request edit access, not task approval/);
	assert.match(question, /Full review normally waits for task hand-back.*Testing cadence is separate/);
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
	// describe only shows learning when on, so legacy status strings are unchanged.
	assert.equal(describe(STARTING), "user drives \u00b7 hints \u00b7 After each small change");
	assert.equal(describe({ ...STARTING, learning: "on" }), "user drives \u00b7 hints \u00b7 After each small change \u00b7 learning");
	// An older profile without the field behaves as off.
	const legacy = { driver: "human", assistance: "hints", checkpoint: "each_step" } as const;
	assert.deepEqual(profileQuestions(legacy)[3].options, ["Off (current)", "On"]);
	assert.equal(learns(legacy), false);
	assert.equal(describe({ driver: "human", assistance: "hints", checkpoint: "each_step" }), "user drives \u00b7 hints \u00b7 After each small change");
});
