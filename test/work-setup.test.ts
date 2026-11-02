/** One Work draft, explicit creation and a separate first request, using the real Pi renderer. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import { defaultProfile } from "../src/core/settings.ts";
import * as store from "../src/core/runtime-store.ts";
import { suggestedGoals, MAX_SETUP_GOALS } from "../src/core/work-setup.ts";
import { task } from "./workspace-fixtures.ts";
import { harness, KEY } from "./fixtures/shell.ts";
type Harness = Awaited<ReturnType<typeof harness>>;
const type = (h: Harness, text: string) => { for (const ch of text) h.key(ch); };
function details(h: Harness, title = "Concept practice", intent = "Compare deductive and inductive reasoning") {
	h.click("New work"); type(h, title); h.key(KEY.enter); type(h, intent);
}
function preview(h: Harness, title?: string, intent?: string) { details(h, title, intent); h.click("Without a plan"); h.click("Continue to profile"); }
function reveal(h: Harness, label: string) { for (let i = 0; i < 70 && !h.text().includes(label); i++) h.key(KEY.tab); h.click(label); }
async function pick(h: Harness, label: string) { reveal(h, label); await h.turn(); }
function options(h: Harness) { const x = h.text().split("\n")[1].indexOf("Options") + 1; assert.ok(x > 0); h.mouse({ type: "click", button: "left", x, y: 1 }); }

for (const linked of [false, true]) for (const driver of ["model", "user"] as const) for (const learning of ["off", "explain", "checked"] as const) {
	test(`setup profile matrix: ${linked ? "linked" : "standalone"}, ${driver}, ${learning}`, async (t) => {
		const h = await harness(t, { seed: false }); h.state.editorText = "Unrelated unsent native draft";
		let planId = "";
		if (linked) planId = (await h.edit(async (storage) => (await storage.createPlan({ title: "Reasoning Plan", goal: "Evaluate an argument", tasks: [task()] })).value)).id;
		details(h); h.click(linked ? "With a plan" : "Without a plan"); if (linked) h.click("Reasoning Plan", true); h.click("Continue to profile");
		assert.match(h.text(), /Model drives/); assert.match(h.text(), /Learning/); assert.doesNotMatch(h.text(), /Starting point|New lesson|Create lesson|\bDeep\b/);
		if (driver === "user") h.click("You drive");
		if (learning !== "off") { h.click("On"); if (learning === "checked") h.click("Teach, practise and check"); }
		assert.equal(/Help level/.test(h.text()), driver === "user" || learning !== "off"); assert.equal(/Model pauses/.test(h.text()), driver === "model");
		assert.match(h.text(), /when code or tests are relevant/); assert.match(h.text(), /Suggested/);
		assert.equal(Object.keys(store.snapshot(h.cwd)?.works ?? {}).length, 0); assert.equal(h.state.contracts.length, 0);
		await pick(h, "Create Work"); const [work] = Object.values(h.snapshot().works);
		assert.equal(work.title, "Concept practice"); assert.equal(work.intent, "Compare deductive and inductive reasoning"); assert.equal(work.profile.driver, driver);
		assert.deepEqual(work.profile.learning, { enabled: learning !== "off", approach: learning === "checked" ? "checked" : "explain" });
		assert.equal(work.planId, linked ? planId : undefined); assert.equal(work.status, "open");
		assert.ok(work.learningGoals.every((goal) => goal.origin === "suggested" && goal.status === "active" && !goal.evidenceIds.length));
		assert.deepEqual(work.evidence, {}); assert.deepEqual(work.history, []); assert.ok(Object.values(work.contexts).every((context) => !context.participates && context.progress === "idle" && !context.path && !context.targets.length));
		assert.deepEqual(h.snapshot().defaults.profile, defaultProfile()); assert.equal(h.state.contracts.length, 0); assert.equal(h.state.editorText, "Unrelated unsent native draft");
		if (linked) { assert.equal(h.snapshot().plans[planId].title, "Reasoning Plan"); assert.deepEqual(h.snapshot().plans[planId].tasks, [task()]); await h.pick("1  Retain an approval"); assert.equal(h.state.contracts.length, 0); }
		if (learning !== "off") h.key("l"); // Learning is an explicit fresh request, never creation-time execution.
		await h.say("Discuss this conceptual example without changing source");
		const contract = h.state.contracts.at(-1)!;
		assert.match(contract, new RegExp(`Driving: ${driver === "model" ? "Model drives" : "You drive"}`));
		assert.match(contract, new RegExp(`Learning: ${learning === "off" ? "Off" : learning === "explain" ? "Explain as we go" : "Teach, practise and check"}`));
		assert.match(contract, /Explicit Work intent: Compare deductive/); assert.match(contract, /not demonstrated prior knowledge/);
		if (learning === "explain") assert.match(contract, /without mandatory understanding gates/);
		if (learning === "checked") assert.match(contract, /Saved checked learning setup/);
		assert.equal(Object.keys(store.workRecord(h.cwd, work.id).notes).length, 0); assert.equal(h.read("a.txt"), "before\n"); assert.deepEqual(h.errors, []);
	});
}

test("goal suggestions are bounded, empty without context, editable and not evidence", async (t) => {
	for (const intent of ["", "  ", "???"]) assert.deepEqual(suggestedGoals(intent), []);
	const fromPlan = suggestedGoals("", { goal: "Compare two explanations" }); assert.ok(fromPlan.length <= MAX_SETUP_GOALS); assert.match(fromPlan[0].text, /Compare two explanations/);
	assert.ok(suggestedGoals("x".repeat(2000)).every((goal) => goal.text.length < 300 && goal.origin === "suggested" && !goal.evidenceIds.length));
	const h = await harness(t, { seed: false }); preview(h);
	const suggested = suggestedGoals("Compare deductive and inductive reasoning")[0].text;
	h.click(suggested.slice(0, 30)); h.key("\x05"); for (let i = 0; i < suggested.length; i++) h.key("\x7f"); type(h, "Predict a counterexample and justify it");
	h.click("You drive"); h.click("On"); h.click("Teach, practise and check");
	reveal(h, "Back to name and intent"); h.click("Continue to profile");
	reveal(h, "Remove goal 2"); assert.match(h.text(), /Your objective/); assert.match(h.text(), /Predict a counterexample/);
	await pick(h, "Create Work"); const [work] = Object.values(h.snapshot().works);
	assert.equal(work.learningGoals.length, 1); assert.equal(work.learningGoals[0].text, "Predict a counterexample and justify it"); assert.equal(work.learningGoals[0].origin, "explicit"); assert.deepEqual(work.evidence, {});
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("insufficient intent keeps an editable empty preview; a relevant selected Plan can supply suggestions", async (t) => {
	const h = await harness(t, { seed: false }); preview(h, "Empty objectives", ""); assert.match(h.text(), /No goals yet/); h.click("Add goal");
	type(h, ""); // Adding an empty goal does not invent a learner outcome.
	h.key(KEY.esc); assert.equal(store.snapshot(h.cwd), undefined);
	const plan = await h.edit(async (storage) => (await storage.createPlan({ title: "Available context", goal: "Explain a causal claim", tasks: [task()] })).value);
	details(h, "Contextual objectives", ""); h.click("With a plan"); h.click("Available context", true); h.click("Continue to profile");
	assert.match(h.text(), /Explain a causal claim/); await pick(h, "Create Work");
	const [work] = Object.values(h.snapshot().works); assert.equal(work.planId, plan.id); assert.ok(work.learningGoals.every((goal) => /causal claim/.test(goal.text) && goal.origin === "suggested"));
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

for (const step of ["details", "profile"]) for (const cancel of ["escape", "button"]) test(`cancel ${step} via ${cancel} publishes no draft or chosen goal`, async (t) => {
	const h = await harness(t, { seed: false }); h.state.editorText = "Keep my unsent intent"; details(h, "Discarded name");
	if (step === "profile") { h.click("Without a plan"); h.click("Continue to profile"); h.click("On"); h.click("You drive"); h.click("Remove goal 1"); }
	if (cancel === "escape") h.key(KEY.esc); else reveal(h, "Cancel setup");
	assert.equal(store.snapshot(h.cwd), undefined); assert.equal(h.state.contracts.length, 0); assert.equal(h.state.editorText, "Keep my unsent intent");
	h.click("New work"); assert.doesNotMatch(h.text(), /Discarded name|Compare deductive/); h.key(KEY.esc); assert.deepEqual(h.errors, []);
});

test("creation rechecks the selected Plan revision instead of adopting newer approval or reopening", async (t) => {
	const h = await harness(t, { seed: false }); const plan = await h.edit(async (storage) => (await storage.createPlan({ title: "Chosen Plan", goal: "Reason about it", tasks: [task()] })).value);
	details(h); h.click("With a plan"); h.click("Chosen Plan", true); h.click("Continue to profile");
	await h.edit(async (storage) => { await storage.setPlanClosed({ planId: plan.id, revision: plan.revision }, true); await storage.setPlanClosed({ planId: plan.id, revision: storage.inspect()!.plans[plan.id].revision }, false); });
	await pick(h, "Create Work"); assert.match(h.text(), /chosen Plan changed/); assert.equal(Object.keys(h.snapshot().works).length, 0); assert.equal(h.state.contracts.length, 0); h.key(KEY.esc); assert.deepEqual(h.errors, []);
});

test("setup is mouse/keyboard reachable and bounded at narrow widths and short heights", async (t) => {
	const h = await harness(t, { seed: false }); details(h, "Small conceptual work", ""); h.key(KEY.enter); h.key(KEY.enter); h.click("Continue to profile");
	for (const width of [38, 42, 64, 80, 130]) { h.resize(16); assert.ok(h.draw(width).every((line) => visibleWidth(line) <= width)); }
	let reached = false;
	for (let i = 0; i < 45; i++) { h.key(KEY.tab); if (/Create Work/.test(h.draw(38).join("\n"))) reached = true; }
	assert.equal(reached, true); assert.equal(store.snapshot(h.cwd), undefined); h.key(KEY.esc);
	h.resize(48); preview(h, "Mouse draft", ""); await h.pick("Cancel setup"); assert.equal(store.snapshot(h.cwd), undefined);
	options(h); assert.match(h.text(), /Choose scope/); assert.doesNotMatch(h.text(), /This Work/); await h.pick("Future Work defaults");
	for (const width of [38, 42, 64, 80, 130]) { h.resize(16); assert.ok(h.draw(width).every((line) => visibleWidth(line) <= width)); }
	for (let i = 0; i < 35; i++) h.key(KEY.tab);
	h.key(KEY.esc); assert.equal(h.state.contracts.length, 0); assert.equal(Object.keys(store.snapshot(h.cwd)?.works ?? {}).length, 0); assert.deepEqual(h.errors, []);
});

test("hiding or stopping an unconfirmed setup leaves native input and persisted state alone", async (t) => {
	const h = await harness(t, { seed: false }); details(h, "Unconfirmed work"); h.key(KEY.toggle); await h.say("Ordinary native chat while hidden");
	assert.equal(h.state.contracts.length, 0); assert.equal(store.snapshot(h.cwd), undefined); h.key(KEY.toggle); assert.match(h.text(), /Unconfirmed work/);
	await h.command("/pair:stop"); await h.command("/pair:start"); assert.doesNotMatch(h.text(), /Work setup|Unconfirmed work/); assert.equal(store.snapshot(h.cwd), undefined); assert.deepEqual(h.errors, []);
});
