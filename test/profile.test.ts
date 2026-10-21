import { test } from "node:test";
import assert from "node:assert/strict";
import { describe, learns, modeOf, presetOf, profileFrom, profileQuestions, PRESETS, STARTING, TICKS, ticksOf, toggle, type Testing } from "../src/settings.ts";
import { labelled } from "../src/ask.ts";

const COACH = "Coach · the user writes, the model guides";
const DELEGATE = "Delegate · the model writes, the user reviews";

test("profile dialog: three tabs, current first; typed and skipped tabs keep it; nothing picked is a cancel", () => {
	const questions = profileQuestions(STARTING);
	assert.deepEqual(questions.map((q) => q.label), ["Mode", "Help level", "Model pauses"]);
	assert.deepEqual(questions.map((q) => q.options[0]), [`${COACH} (current)`, "Hints (current)", "After each small change (current)"]);
	assert.ok(questions.every((question) => question.closed));
	assert.deepEqual(questions[0].options.map((option) => option.split(" · ")[0]), ["Coach", "Learn", "Delegate"]);
	assert.deepEqual(profileQuestions(STARTING, { mode: "delegate" })[0].options.map((option) => option.split(" · ")[0]), ["Delegate", "Learn", "Coach"]);
	assert.match(profileQuestions(STARTING, { mode: "delegate" })[0].options.join("|"), /\(proposed\).*\(current\)/);
	assert.deepEqual(labelled(profileQuestions(STARTING)[0].options)[0], `${COACH} (current)`);
	assert.doesNotMatch(JSON.stringify(questions), /pending|; current:|\b(you|your|I)\b|hand-back|settlement|grant|Testing/);
	assert.match(questions[2].question, /^When should the model pause\?/);
	assert.match(questions[2].question, /Requested work means the latest user message or selected task.*Neither option starts another task/);
	assert.match(questions[2].question, /Pausing does not mark a task complete; the user reviews changes and marks completion/);
	assert.match(questions[0].question, /Submit saves all choices for the next user message or task start/);
	assert.match(questions[0].question, /Switching to Learn or Coach stops model edits immediately/);
	assert.equal(questions[1].question, "How much help should the model give while the user writes code?\nApplies to Learn and Coach; Delegate ignores it.");
	assert.deepEqual(profileFrom(STARTING, [null, null, { answer: "After finishing the requested work", typed: false }]), { ...STARTING, checkpoint: "after_slice" });
	assert.equal(profileFrom(STARTING, [null, null, null]), undefined);
	assert.equal(profileFrom(STARTING, [{ answer: DELEGATE, typed: true }, null, null]), undefined);
	assert.deepEqual(profileFrom(STARTING, [{ answer: `${DELEGATE} (proposed)`, typed: false }, { answer: "lots", typed: true }, null]), { ...STARTING, driver: "model" });
	// The proposal's reason heads the first tab.
	assert.match(profileQuestions(STARTING, { mode: "delegate" }, "Edits are mechanical.")[0].question, /^The model proposes a change: Edits are mechanical\.\n\nWho writes the code\?/);
});

test("a mode sets who writes and whether concepts are explained, and leaves help, pauses and testing alone", () => {
	const learn = "Learn · the user writes, the model explains concepts";
	const custom = { ...STARTING, assistance: "solution" as const, checkpoint: "after_slice" as const, testing: { ...PRESETS.tdd.testing } };
	assert.deepEqual(profileFrom(custom, [{ answer: learn, typed: false }, null, null]), { ...custom, driver: "human", learning: "on" });
	assert.deepEqual(profileFrom(custom, [{ answer: DELEGATE, typed: false }, null, null]), { ...custom, driver: "model", learning: "off" });
	assert.deepEqual(profileFrom({ ...custom, driver: "model" }, [{ answer: COACH, typed: false }, null, null]), { ...custom, driver: "human", learning: "off" });
	assert.equal(custom.learning, "off", "dialog choices never mutate the saved profile");
	assert.deepEqual([STARTING, { ...STARTING, learning: "on" as const }, { ...STARTING, driver: "model" as const }].map(modeOf), ["coach", "learn", "delegate"]);
	// Learning is the one optional stored field: a profile without it is Coach, never Learn.
	const { learning: _unset, ...plain } = STARTING;
	assert.equal(modeOf(plain), "coach");
	assert.equal(learns(plain), false);
	assert.deepEqual(profileQuestions({ ...STARTING, learning: "on" })[0].options[0], "Learn · the user writes, the model explains concepts (current)");
	assert.deepEqual(profileQuestions({ ...STARTING, driver: "model" })[0].options[0], `${DELEGATE} (current)`);
});

test("describe names the settings; tests are a style name or custom", () => {
	assert.equal(describe(STARTING), "user drives \u00b7 hints \u00b7 After each small change \u00b7 tests: Light");
	assert.equal(describe({ ...STARTING, learning: "on" }), "user drives \u00b7 hints \u00b7 After each small change \u00b7 learning \u00b7 tests: Light");
	assert.equal(describe({ ...STARTING, testing: PRESETS.tdd.testing }), "user drives \u00b7 hints \u00b7 After each small change \u00b7 tests: TDD");
	assert.equal(describe({ ...STARTING, testing: { tests: "with", running: "each" } }), "user drives \u00b7 hints \u00b7 After each small change \u00b7 tests: custom");
	assert.deepEqual(STARTING.testing, PRESETS.light.testing);
	assert.notEqual(STARTING.testing, PRESETS.light.testing, "the starting profile never shares an object with a preset");
});

test("testing styles are named sets of ticks, and the starting profile never shares an object with one", () => {
	assert.deepEqual(Object.keys(TICKS), ["write", "first", "run", "each"]);
	assert.deepEqual(Object.values(PRESETS).map((preset) => [preset.label, ticksOf(preset.testing)]), [
		["Light", { write: false, first: false, run: true, each: false }],
		["Hands-off", { write: false, first: false, run: false, each: false }],
		["With changes", { write: true, first: false, run: true, each: false }],
		["TDD", { write: true, first: true, run: true, each: true }],
	]);
	for (const preset of Object.values(PRESETS)) assert.equal(presetOf(preset.testing), preset.label);
	assert.equal(presetOf({ tests: "with", running: "each" }), undefined);
	assert.notEqual(STARTING.testing, PRESETS.light.testing);
});

test("ticking a part keeps the parts it depends on, and no impossible combination can be reached", () => {
	const light = PRESETS.light.testing, none = PRESETS.hands_off.testing;
	// Test first needs new tests and running them; every-change needs running.
	assert.deepEqual(toggle(none, "first"), { tests: "first", running: "handback" });
	assert.deepEqual(toggle(none, "each"), { tests: "asked", running: "each" });
	assert.deepEqual(toggle(light, "write"), PRESETS.with_changes.testing);
	assert.deepEqual(toggle(light, "run"), none);
	assert.deepEqual(toggle(PRESETS.tdd.testing, "each"), { tests: "first", running: "handback" });
	// Unticking what another part needs unticks that part too.
	assert.deepEqual(toggle(PRESETS.tdd.testing, "write"), { tests: "asked", running: "each" });
	assert.deepEqual(toggle(PRESETS.tdd.testing, "run"), { tests: "with", running: "never" });
	assert.deepEqual(toggle(toggle(PRESETS.tdd.testing, "first"), "first"), { tests: "first", running: "each" }, "ticking it back restores it");
	const reachable = new Set<string>();
	const walk = (testing: Testing) => {
		const key = JSON.stringify(testing);
		if (reachable.has(key)) return;
		reachable.add(key);
		for (const tick of Object.keys(TICKS) as (keyof typeof TICKS)[]) {
			const next = toggle(testing, tick);
			const ticks = ticksOf(next);
			assert.ok(!ticks.first || (ticks.write && ticks.run), `first needs write and run: ${JSON.stringify(next)}`);
			assert.ok(!ticks.each || ticks.run, `each needs run: ${JSON.stringify(next)}`);
			walk(next);
		}
	};
	walk(none);
	assert.equal(reachable.size, 8); // The 3 × 3 pairs, minus test first with running never.
});

test("every saved mode, help, pause and testing choice round-trips through its dialogs", () => {
	for (const driver of ["human", "model"] as const) for (const assistance of ["hints", "examples", "solution"] as const) {
		for (const checkpoint of ["each_step", "after_slice"] as const) for (const learning of ["off", "on"] as const) {
			const saved = { ...STARTING, driver, assistance, checkpoint, learning };
			const before = JSON.stringify(saved);
			const questions = profileQuestions(saved);
			// Delegate has no Learning of its own; only Learn and Coach do.
			const expected = driver === "model" ? { ...saved, learning: "off" } : saved;
			assert.deepEqual(profileFrom(saved, questions.map((q) => ({ answer: q.options[0], typed: false }))), expected);
			assert.equal(JSON.stringify(saved), before);
		}
	}
	// Every stored pair of testing choices reads back as ticks and forth again, whether or not it is a named style.
	for (const tests of ["asked", "with", "first"] as const) for (const running of ["never", "handback", "each"] as const) {
		const saved = { tests, running };
		const ticks = ticksOf(saved);
		assert.equal(ticks.write, tests !== "asked");
		assert.equal(ticks.first, tests === "first");
		assert.equal(ticks.run, running !== "never");
		assert.equal(ticks.each, running === "each");
		assert.equal(describe({ ...STARTING, testing: saved }).endsWith(`tests: ${presetOf(saved) ?? "custom"}`), true);
	}
});
