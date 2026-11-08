/** One Work draft, explicit creation and a separate first request, using the real Pi renderer. */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { defaultProfile } from "../src/core/settings.ts";
import * as store from "../src/core/runtime-store.ts";
import { suggestedGoals, MAX_SETUP_GOALS } from "../src/core/work-setup.ts";
import { task } from "./workspace-fixtures.ts";
import { harness, KEY } from "./fixtures/shell.ts";
import { privateMemory } from "./fixtures/learning.ts";
async function setup(t: TestContext) { const { memory } = privateMemory(t); return { h: await harness(t, { seed: false }), memory }; }
type Harness = Awaited<ReturnType<typeof harness>>;
const type = (h: Harness, text: string) => { for (const ch of text) h.key(ch); };
function details(h: Harness, title = "Concept practice", intent = "Compare deductive and inductive reasoning") {
	h.click("New work"); type(h, title); h.key(KEY.enter); type(h, intent);
}
function preview(h: Harness, title?: string, intent?: string) { details(h, title, intent); h.click("Without a plan"); h.click("Continue to profile"); }
function reveal(h: Harness, label: string) { for (let i = 0; i < 70 && !h.text().includes(label); i++) h.key(KEY.tab); h.click(label); }
async function pick(h: Harness, label: string) { reveal(h, label); await h.turn(); }

for (const linked of [false, true]) for (const driver of ["model", "user"] as const) for (const learning of ["off", "explain", "checked"] as const) {
	test(`setup profile matrix: ${linked ? "linked" : "standalone"}, ${driver}, ${learning}`, async (t) => {
		const { h, memory } = await setup(t); h.state.editorText = "Unrelated unsent native draft";
		if (learning !== "checked") memory.setEnabled(memory.snapshot(), false);
		const defaults = { ...defaultProfile(), learning: { enabled: false, approach: learning === "checked" ? "checked" as const : "explain" as const } };
		if (learning === "checked") await h.edit((storage) => storage.updateDefaults(0, defaults));
		let planId = "";
		if (linked) planId = (await h.edit(async (storage) => (await storage.createPlan({ title: "Reasoning Plan", goal: "Evaluate an argument", tasks: [task()] })).value)).id;
		details(h); h.click(linked ? "With a plan" : "Without a plan"); if (linked) h.click("Reasoning Plan", true); h.click("Continue to profile");
		assert.match(h.text(), /Model drives/); assert.match(h.text(), /Learning/); assert.doesNotMatch(h.text(), /Starting point|New lesson|Create lesson|\bDeep\b/);
		if (driver === "user") h.click("You drive");
		if (learning !== "off") h.click("On");
		if (learning === "checked") h.click("Teach, practise and check");
		assert.match(h.text(), /Test style/); assert.doesNotMatch(h.text(), /Model pauses|Run tests|Suggested|Learning goals/);
		assert.equal(/Approach/.test(h.text()), learning !== "off", "Learning On reveals its teaching approach"); assert.equal(/Help level/.test(h.text()), learning !== "off" || driver === "user");
		if (learning !== "off") assert.match(h.text(), new RegExp(`✓\\s*${learning === "checked" ? "Teach, practise and check" : "Explain as we go"}`));
		assert.equal(Object.keys(store.snapshot(h.cwd)?.works ?? {}).length, 0); assert.equal(h.state.contracts.length, 0);
		await pick(h, "Create Work");
		if (learning === "explain") {
			assert.match(h.text(), /Learning memory is off/); assert.equal(Object.keys(store.snapshot(h.cwd)?.works ?? {}).length, 0); assert.equal(memory.snapshot().enabled, false);
			assert.equal(h.state.contracts.length, 0); await pick(h, driver === "model" ? "Enable memory" : "Keep memory off");
		}
		assert.equal(memory.snapshot().enabled, learning === "checked" || learning === "explain" && driver === "model");
		assert.deepEqual(memory.snapshot().observations, []); const [work] = Object.values(h.snapshot().works);
		assert.equal(work.title, "Concept practice"); assert.equal(work.intent, "Compare deductive and inductive reasoning"); assert.equal(work.profile.driver, driver);
		assert.deepEqual(work.profile.learning, { enabled: learning !== "off", approach: learning === "checked" ? "checked" : "explain" });
		assert.equal(work.planId, linked ? planId : undefined); assert.equal(work.status, "open");
		assert.deepEqual(work.learningGoals, [], "creation does not invent learning goals");
		assert.deepEqual(work.evidence, {}); assert.deepEqual(work.history, []); assert.ok(Object.values(work.contexts).every((context) => !context.participates && context.progress === "idle" && !context.path && !context.targets.length));
		assert.deepEqual(h.snapshot().defaults.profile, defaults); assert.equal(h.state.contracts.length, 0); assert.equal(h.state.editorText, "Unrelated unsent native draft");
		if (linked) { assert.equal(h.snapshot().plans[planId].title, "Reasoning Plan"); assert.deepEqual(h.snapshot().plans[planId].tasks, [task()]); if (learning !== "off") await h.pick("Skip route"); await h.pick("1  Retain an approval"); assert.equal(h.state.contracts.length, 0); }
		if (learning !== "off") h.key("l"); // Learning is an explicit fresh request, never creation-time execution.
		await h.say("Discuss this conceptual example without changing source");
		const contract = h.state.contracts.at(-1)!;
		assert.match(contract, new RegExp(`Driving: ${driver === "model" ? "Model drives" : "You drive"}`));
		assert.match(contract, new RegExp(`Learning: ${learning === "off" ? "Off" : learning === "explain" ? "Explain as we go" : "Teach, practise and check"}`));
		assert.match(contract, /Explicit Work intent: Compare deductive/);
		if (learning !== "off") { assert.match(contract, /not demonstrated prior knowledge/); assert.match(contract, /focused clarification questions with pair_ask/); }
		if (learning === "explain") assert.match(contract, /without mandatory understanding gates/);
		if (learning === "checked") assert.match(contract, /With Teach, practise and check: before saving a small path, use a few relevant ungraded reasoning probes/);
		assert.equal(Object.keys(store.workRecord(h.cwd, work.id).cards).length, 0); assert.equal(h.read("a.txt"), "before\n"); assert.deepEqual(h.errors, []);
	});
}

test("compact creation ignores legacy defaults, preserves chosen preferences and defers goals", async (t) => {
	for (const intent of ["", "  ", "???"]) assert.deepEqual(suggestedGoals(intent), []);
	const fromPlan = suggestedGoals("", { goal: "Compare two explanations" }); assert.ok(fromPlan.length <= MAX_SETUP_GOALS); assert.match(fromPlan[0].text, /Compare two explanations/);
	assert.ok(suggestedGoals("x".repeat(2000)).every((goal) => goal.text.length < 300 && goal.origin === "suggested" && !goal.evidenceIds.length));
	const { h, memory } = await setup(t), defaults = { ...defaultProfile(), help: "solution" as const, pauses: "task" as const, run: "asked" as const, learning: { enabled: false, approach: "checked" as const } };
	memory.setEnabled(memory.snapshot(), false);
	await h.edit((storage) => storage.updateDefaults(0, defaults)); preview(h);
	assert.doesNotMatch(h.text(), /Learning goals|Suggested|Help level|Model pauses|Run tests/);
	assert.match(h.text(), /✓ Model drives/);
	const traversal = (count: number) => {
		h.resize(80);
		for (const width of [50, 130]) {
			const tabOrder = Array.from({ length: count }, () => { const frame = h.draw(width); h.key(KEY.tab); return frame; });
			assert.deepEqual(h.draw(width), tabOrder[0], "Tab wraps to the first control");
			h.key(KEY.right); assert.deepEqual(h.draw(width), tabOrder[1], "Right visits the next choice in the row");
			h.key(KEY.down); assert.deepEqual(h.draw(width), tabOrder[2], "Down skips sibling choices to the next row");
			h.key(KEY.up); assert.deepEqual(h.draw(width), tabOrder[1], "Up restores the previous row's choice");
			h.key(KEY.left); assert.deepEqual(h.draw(width), tabOrder[0], "Left stays within the row");
		}
		h.resize(48);
	};
	traversal(10); // Driving, Learning, test style, then Create / Back / Cancel (inline or wrapped).
	h.click("You drive"); h.click("On"); assert.match(h.text(), /✓\s*Explain as we go/); assert.match(h.text(), /✓\s*Hints/);
	reveal(h, "Explain as we go"); reveal(h, "Examples"); reveal(h, "TDD");
	reveal(h, "Back to name and intent"); h.key(KEY.enter); h.key("\x01"); h.key("\x0b");
	const intent = Array.from({ length: 24 }, (_, i) => `Reasoning line ${i + 1}`).join("\n");
	for (const [i, line] of intent.split("\n").entries()) { if (i) h.key("\x1b[13;2u"); h.key(line); }
	h.resize(20); h.draw(50); assert.match(h.text(50), /Reasoning line 24/, "growing text keeps its caret in the modal viewport");
	h.key(KEY.up); h.key(KEY.down); assert.match(h.text(50), /Reasoning line 24/, "arrows edit text instead of leaving the field");
	h.resize(48); reveal(h, "Continue to profile"); assert.match(h.text(), /✓\s*Tests first \(TDD\)/);
	await pick(h, "Create Work"); assert.match(h.text(), /Learning memory is off/);
	traversal(4); // Keep off / Enable, then Back / Cancel: every bottom-row button is reachable.
	memory.setEnabled(memory.snapshot(), false); // A concurrent preference write invalidates the displayed choice.
	await pick(h, "Enable memory"); assert.match(h.text(), /Learning memory changed/); assert.equal(memory.snapshot().enabled, false);
	assert.equal(Object.keys(h.snapshot().works).length, 0);
	await pick(h, "Back to profile"); await pick(h, "Create Work"); await pick(h, "Enable memory");
	assert.equal(memory.snapshot().enabled, true); const [work] = Object.values(h.snapshot().works); assert.equal(work.intent, intent);
	assert.deepEqual(work.profile, { ...defaultProfile(), driver: "user", learning: { enabled: true, approach: "explain" }, help: "examples", create: "tdd" });
	assert.deepEqual(h.snapshot().defaults.profile, defaults); assert.deepEqual(work.learningGoals, []); assert.deepEqual(work.evidence, {});
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("missing intent defers clarification until learning starts, reusing a selected Plan's goal", async (t) => {
	const { h } = await setup(t); preview(h, "Empty objectives", ""); assert.doesNotMatch(h.text(), /No goals yet|Add goal|Suggested/);
	h.key(KEY.esc); assert.equal(store.snapshot(h.cwd), undefined);
	const plan = await h.edit(async (storage) => (await storage.createPlan({ title: "Available context", goal: "Explain a causal claim", tasks: [task()] })).value);
	details(h, "Contextual objectives", ""); h.click("With a plan"); h.click("Available context", true); h.click("Continue to profile");
	h.click("On"); assert.doesNotMatch(h.text(), /Explain a causal claim|Learning goals/); await pick(h, "Create Work");
	const [work] = Object.values(h.snapshot().works); assert.equal(work.planId, plan.id); assert.deepEqual(work.learningGoals, []); assert.equal(h.state.contracts.length, 0);
	await h.pick("Skip route"); await h.pick("1  Retain an approval"); h.key("l"); await h.say("Help me learn this");
	assert.match(h.state.contracts.at(-1)!, /Goal: Explain a causal claim/); assert.match(h.state.contracts.at(-1)!, /unclear, even with a Plan, ask a few focused clarification questions with pair_ask/);
	assert.deepEqual(h.errors, []);
});

for (const step of ["details", "memory"]) for (const cancel of ["escape", "button"]) test(`cancel ${step} via ${cancel} publishes no draft or memory change`, async (t) => {
	const { h, memory } = await setup(t), before = memory.setEnabled(memory.snapshot(), false);
	h.state.editorText = "Keep my unsent intent"; details(h, "Discarded name");
	if (step === "memory") { h.click("Without a plan"); h.click("Continue to profile"); h.click("On"); h.click("You drive"); h.click("TDD"); await pick(h, "Create Work"); assert.match(h.text(), /Learning memory is off/); }
	if (cancel === "escape") h.key(KEY.esc); else reveal(h, "Cancel setup");
	assert.equal(store.snapshot(h.cwd), undefined); assert.equal(h.state.contracts.length, 0); assert.equal(h.state.editorText, "Keep my unsent intent"); assert.deepEqual(memory.snapshot(), before);
	h.click("New work"); assert.doesNotMatch(h.text(), /Discarded name|Compare deductive/); h.key(KEY.esc); assert.deepEqual(h.errors, []);
});

test("creation rechecks the selected Plan revision instead of adopting newer approval or reopening", async (t) => {
	const { h } = await setup(t); const plan = await h.edit(async (storage) => (await storage.createPlan({ title: "Chosen Plan", goal: "Reason about it", tasks: [task()] })).value);
	details(h); h.click("With a plan"); h.click("Chosen Plan", true); h.click("Continue to profile");
	await h.edit(async (storage) => { await storage.setPlanClosed({ planId: plan.id, revision: plan.revision }, true); await storage.setPlanClosed({ planId: plan.id, revision: storage.inspect()!.plans[plan.id].revision }, false); });
	await pick(h, "Create Work"); assert.match(h.text(), /chosen Plan changed/); assert.equal(Object.keys(h.snapshot().works).length, 0); assert.equal(h.state.contracts.length, 0); h.key(KEY.esc); assert.deepEqual(h.errors, []);
});

test("hiding or stopping an unconfirmed setup leaves native input and persisted state alone", async (t) => {
	const { h } = await setup(t); details(h, "Unconfirmed work"); h.key(KEY.toggle); await h.say("Ordinary native chat while hidden");
	assert.equal(h.state.contracts.length, 0); assert.equal(store.snapshot(h.cwd), undefined); h.key(KEY.toggle); assert.match(h.text(), /Unconfirmed work/);
	await h.command("/pair:stop"); await h.command("/pair:start"); assert.doesNotMatch(h.text(), /Work setup|Unconfirmed work/); assert.equal(store.snapshot(h.cwd), undefined); assert.deepEqual(h.errors, []);
});
