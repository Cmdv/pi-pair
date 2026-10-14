import { test } from "node:test";
import assert from "node:assert/strict";
import { describe, learns, profileFrom, profileQuestions, STARTING } from "../src/settings.ts";
import { labelled } from "../src/ask.ts";

test("profile dialog: current first; typed and skipped tabs keep it; nothing picked is a cancel", () => {
	assert.deepEqual(profileQuestions(STARTING).map((q) => q.options[0]), ["You (current)", "Hints (current)", "One step at a time (current)", "Off (current)"]);
	assert.deepEqual(profileQuestions(STARTING, { driver: "model" })[0].options, ["The model (proposed)", "You (current)"]);
	assert.deepEqual(labelled(profileQuestions(STARTING)[0].options), ["You (current)", "The model"]);
	assert.ok(profileQuestions(STARTING).every((question) => question.closed));
	assert.match(profileQuestions(STARTING)[2].question, /A request is one message/);
	assert.deepEqual(profileFrom(STARTING, [null, null, { answer: "Everything I asked for", typed: false }, null]),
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
	assert.equal(learns({ ...STARTING, learning: "on" }), true);
	// describe only shows learning when on, so legacy status strings are unchanged.
	assert.equal(describe(STARTING), "human drives \u00b7 hints \u00b7 One step at a time");
	assert.equal(describe({ ...STARTING, learning: "on" }), "human drives \u00b7 hints \u00b7 One step at a time \u00b7 learning");
	// An older profile without the field behaves as off.
	assert.equal(learns({ driver: "human", assistance: "hints", checkpoint: "each_step" }), false);
	assert.equal(describe({ driver: "human", assistance: "hints", checkpoint: "each_step" }), "human drives \u00b7 hints \u00b7 One step at a time");
});
