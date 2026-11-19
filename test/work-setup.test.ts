/** One Work draft, automatic Learning route setup and explicit task starts, using the real Pi renderer. */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { defaultProfile } from "../src/core/work/profile.ts";
import { visibleWidth } from "@earendil-works/pi-tui";
import * as store from "../src/app/workspace.ts";
import { suggestedGoals, MAX_SETUP_GOALS } from "../src/core/work/setup.ts";
import { planToken, task } from "./workspace-fixtures.ts";
import { call, harness, KEY, until } from "./fixtures/shell.ts";
import { privateMemory } from "./fixtures/learning.ts";
async function setup(t: TestContext) { const env = privateMemory(t); return { h: await harness(t, { seed: false }), memory: env.memory }; }
type Harness = Awaited<ReturnType<typeof harness>>;
const type = (h: Harness, text: string) => { for (const ch of text) h.key(ch); };
const intents = new WeakMap<Harness, string>();
function details(h: Harness, title = "Concept practice", intent = "Compare deductive and inductive reasoning") {
	intents.set(h, intent); h.click("New work"); type(h, title);
	assert.doesNotMatch(h.text(), /What do you want to work on or learn\?/);
}
function preview(h: Harness, title?: string, intent?: string) { details(h, title, intent); h.click("Without a plan"); h.click("Continue to profile"); }
function reveal(h: Harness, label: string) { for (let i = 0; i < 70 && !h.text().includes(label); i++) h.key(KEY.tab); h.click(label); }
async function pick(h: Harness, label: string) { reveal(h, label); await h.turn(); }
async function start(h: Harness, linked = false) {
	await pick(h, linked ? "Continue to start" : "Continue to goal");
	if (!linked) {
		assert.match(h.text(), /New work · Goal/); assert.equal(h.state.contracts.length, 0);
		type(h, intents.get(h) ?? ""); await pick(h, "Continue to start");
	}
}

for (const linked of [false, true]) for (const driver of ["model", "user"] as const) for (const learning of ["off", "explain", "checked"] as const) {
	test(`setup profile matrix: ${linked ? "linked" : "standalone"}, ${driver}, ${learning}`, async (t) => {
		const { h, memory } = await setup(t); h.state.editorText = "Unrelated unsent native draft";
		if (learning !== "checked") await memory.setEnabled(memory.snapshot(), false);
		const defaults = { ...defaultProfile(), learning: { enabled: false, approach: learning === "checked" ? "checked" as const : "explain" as const } };
		if (learning === "checked") await h.edit((storage) => storage.updateDefaults(0, defaults));
		let planId = "";
		if (linked) planId = (await h.edit(async (storage) => (await storage.createPlan({ title: "Reasoning Plan", goal: "Evaluate an argument", tasks: [task()] })).value)).id;
		details(h); h.click(linked ? "With a plan" : "Without a plan"); if (linked) h.click("Reasoning Plan", true); h.click("Continue to profile");
		assert.match(h.text(), /Model drives/); assert.match(h.text(), /Learning/); assert.doesNotMatch(h.text(), /Starting point|New lesson|Create lesson|\bDeep\b/);
		if (driver === "user") h.click("You drive");
		if (learning !== "off") h.click("On");
		if (learning === "checked") h.click("Guided practice");
		assert.match(h.text(), /Test style/); assert.doesNotMatch(h.text(), /Model pauses|Run tests|Suggested|Learning goals/);
		assert.equal(/Approach/.test(h.text()), learning !== "off", "Learning On reveals its teaching approach"); assert.equal(/Help level/.test(h.text()), learning !== "off" || driver === "user");
		if (learning !== "off") assert.match(h.text(), new RegExp(`✓\\s*${learning === "checked" ? "Guided practice" : "Guided walkthrough"}`));
		assert.equal(Object.keys(store.snapshot(h.cwd)?.works ?? {}).length, 0); assert.equal(h.state.contracts.length, 0);
		await start(h, linked);
		if (learning === "explain") {
			assert.match(h.text(), /Learning memory is off/); assert.equal(Object.keys(store.snapshot(h.cwd)?.works ?? {}).length, 0); assert.equal(memory.snapshot().enabled, false);
			assert.equal(h.state.contracts.length, 0); await pick(h, driver === "model" ? "Enable memory" : "Keep memory off");
		}
		assert.match(h.text(), /New work · Start/); assert.doesNotMatch(h.text(), /New work · Goal/); assert.equal(Object.keys(store.snapshot(h.cwd)?.works ?? {}).length, 0);
		assert.equal(memory.snapshot().enabled, learning === "checked", "memory consent stays a draft until the session choice");
		assert.equal(/automatically\./.test(h.text()), learning !== "off");
		if (learning !== "off") h.state.script = [[call("setup-route", "pair_route", {
			basis: "Use the saved conceptual goal; no prior knowledge assumed.", goals: [linked ? "Evaluate an argument" : "Compare deductive and inductive reasoning"],
			tasks: [linked ? { id: "1", focus: "learn", writes: [] } : { id: "1", name: "Compare reasoning", text: "Compare deductive and inductive reasoning conceptually.", focus: "learn", writes: [] }],
		})], [{ type: "text", text: "Review this conceptual route." }]];
		const previousSession = h.session;
		await pick(h, driver === "model" ? "Keep current session" : "Start new session");
		const [created] = Object.values(h.snapshot().works);
		await until(() => (h.session.sessionManager.getBranch().findLast((entry) => entry.type === "custom" && entry.customType === "pi-pair") as { data?: { subject?: string } } | undefined)?.data?.subject === created.id && h.shown(), "created Work owns the chosen session");
		if (learning !== "off") { await until(() => h.result("setup-route")?.isError === false && !h.session.isStreaming, "read-only setup completes"); await h.turn(); }
		const work = h.snapshot().works[created.id];
		assert.equal(h.session === previousSession, driver === "model");
		assert.equal(memory.snapshot().enabled, learning === "checked" || learning === "explain" && driver === "model");
		assert.deepEqual(memory.snapshot().observations, []);
		assert.equal(work.title, "Concept practice"); assert.equal(work.intent, linked ? undefined : "Compare deductive and inductive reasoning"); assert.equal(work.profile.driver, driver);
		assert.deepEqual(work.profile.learning, { enabled: learning !== "off", approach: learning === "checked" ? "checked" : "explain" });
		assert.equal(work.planId, linked ? planId : undefined); assert.equal(work.status, "open");
		assert.deepEqual(work.learningGoals, [], "creation does not invent learning goals");
		assert.deepEqual(work.evidence, {}); assert.ok(work.history.every((entry) => entry.channel === "work" && work.contexts[entry.contextId].binding.kind === "work"), "creation only starts route dialogue, not learning or implementation"); assert.ok(Object.values(work.contexts).every((context) => !context.participates && context.progress === "idle" && !context.path && !context.targets.length));
		const setupRequests = learning === "off" ? 0 : 2; // One route request, two scripted model turns.
		assert.deepEqual(h.snapshot().defaults.profile, defaults); assert.equal(h.state.contracts.length, setupRequests); assert.equal(h.state.editorText, "Unrelated unsent native draft");
		if (linked || learning !== "off") {
			assert.match(h.text(), /Goal/); assert.match(h.text(), linked ? /Evaluate an argument/ : /Compare deductive and inductive reasoning/);
			assert.doesNotMatch(h.text(), /Tasks\s+(?:Evaluate an argument|Compare deductive)/);
		}
		if (learning !== "off") {
			assert.equal(h.result("setup-route")?.isError, false); assert.equal(work.route?.status, "draft"); assert.equal(work.outline, undefined);
			assert.match(h.text(), /Review learning setup/); assert.match(h.text(), /Accept setup/);
			assert.match(h.state.contracts[0], /Work out my learning route from the saved Work goal/);
		}
		for (const width of [38, 64, 130]) assert.ok(h.draw(width).every((line) => visibleWidth(line) <= width));
		assert.doesNotMatch(h.text(), /Browsing only|Open work|Which Pi session|Write first prompt|Talk about this task here|collect on the right/);
		assert.equal(h.key("x"), false, "new Work setup finishes with native prompt input"); h.key(KEY.esc);
		if (linked) { assert.equal(h.snapshot().plans[planId].title, "Reasoning Plan"); assert.deepEqual(h.snapshot().plans[planId].tasks, [task()]); if (learning !== "off") await h.pick("Skip setup"); await h.pick("1  Retain an approval"); assert.equal(h.state.contracts.length, setupRequests); }
		// The first explicit prompt uses the shared learning workflow; no Learn-mode detour.
		await h.say("Discuss this conceptual example without changing source");
		const contract = h.state.contracts.at(-1)!;
		assert.match(contract, new RegExp(`Driving: ${driver === "model" ? "Model drives" : "You drive"}`));
		assert.match(contract, new RegExp(`Learning: ${learning === "off" ? "Off" : learning === "explain" ? "Guided walkthrough" : "Guided practice"}`));
		assert.match(contract, linked ? /Goal: Evaluate an argument/ : /Explicit Work intent: Compare deductive/);
		if (learning !== "off") { assert.match(contract, /not demonstrated prior knowledge/); assert.match(contract, /focused clarification questions with pair_ask/); }
		if (learning === "explain") assert.match(contract, /without mandatory understanding gates/);
		if (learning === "checked") assert.match(contract, /With Guided practice: before saving a small path, use a few relevant ungraded reasoning probes/);
		assert.equal(Object.keys(store.workRecord(h.cwd, work.id).cards).length, 0); assert.equal(h.read("a.txt"), "before\n"); assert.deepEqual(h.errors, []);
	});
}

test("compact setup previews approach help without selecting or saving the draft", async (t) => {
	const { h } = await setup(t); preview(h); h.click("On"); h.click("Guided walkthrough");
	const before = structuredClone(store.snapshot(h.cwd)), description = () => h.text().replace(/[│┆]/g, " ").replace(/\s+/g, " ");
	h.key(KEY.right); assert.match(description(), /check your understanding and get feedback/); assert.match(h.text(), /✓\s*Guided walkthrough/);
	h.key(KEY.tab); assert.match(description(), /No quizzes or required exercises/);
	assert.deepEqual(store.snapshot(h.cwd), before); assert.equal(h.state.contracts.length, 0);
	h.click("Guided practice"); h.key(KEY.tab); assert.match(h.text(), /✓\s*Guided practice/); assert.match(description(), /check your understanding and get feedback/);
	for (const width of [50, 80, 130]) assert.ok(h.draw(width).every((line) => visibleWidth(line) <= width));
	assert.deepEqual(store.snapshot(h.cwd), before); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("compact creation ignores legacy defaults, preserves chosen preferences and defers goals", async (t) => {
	for (const intent of ["", "  ", "???"]) assert.deepEqual(suggestedGoals(intent), []);
	const fromPlan = suggestedGoals("", { goal: "Compare two explanations" }); assert.ok(fromPlan.length <= MAX_SETUP_GOALS); assert.match(fromPlan[0].text, /Compare two explanations/);
	assert.ok(suggestedGoals("x".repeat(2000)).every((goal) => goal.text.length < 300 && goal.origin === "suggested" && !goal.evidenceIds.length));
	const { h, memory } = await setup(t), defaults = { ...defaultProfile(), help: "solution" as const, pauses: "task" as const, run: "asked" as const, learning: { enabled: false, approach: "checked" as const } };
	await memory.setEnabled(memory.snapshot(), false);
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
	traversal(10); // Driving, Learning, test style, then Continue / Back / Cancel (inline or wrapped).
	h.click("You drive"); h.click("On"); assert.match(h.text(), /✓\s*Guided walkthrough/); assert.match(h.text(), /✓\s*Hints/);
	reveal(h, "Guided walkthrough"); reveal(h, "Examples"); reveal(h, "TDD");
	await pick(h, "Continue to goal"); assert.match(h.text(), /What do you want to learn\?/);
	const intent = Array.from({ length: 24 }, (_, i) => `Reasoning line ${i + 1}`).join("\n");
	for (const [i, line] of intent.split("\n").entries()) { if (i) h.key("\x1b[13;2u"); h.key(line); }
	h.resize(20); h.draw(50); assert.match(h.text(50), /Reasoning line 24/, "growing text keeps its caret in the modal viewport");
	h.key(KEY.up); h.key(KEY.down); assert.match(h.text(50), /Reasoning line 24/, "arrows edit text instead of leaving the field");
	h.resize(48); await pick(h, "Back to profile"); assert.match(h.text(), /✓\s*Tests first \(TDD\)/);
	await pick(h, "Continue to goal"); assert.match(h.text(), /Reasoning line 24/);
	await pick(h, "Continue to start"); assert.match(h.text(), /Learning memory is off/);
	traversal(4); // Keep off / Enable, then Back / Cancel: every bottom-row button is reachable.
	await memory.setEnabled(memory.snapshot(), false); // A concurrent preference write invalidates the displayed choice.
	await pick(h, "Enable memory"); assert.match(h.text(), /New work · Start/); await pick(h, "Keep current session"); assert.match(h.text(), /Learning memory changed/); assert.equal(memory.snapshot().enabled, false);
	assert.equal(Object.keys(h.snapshot().works).length, 0);
	await pick(h, "Back to goal"); await pick(h, "Continue to start"); await pick(h, "Enable memory"); await pick(h, "Keep current session");
	assert.equal(memory.snapshot().enabled, true); const [work] = Object.values(h.snapshot().works); assert.equal(work.intent, intent);
	assert.deepEqual(work.profile, { ...defaultProfile(), driver: "user", learning: { enabled: true, approach: "explain" }, help: "examples", create: "tdd" });
	assert.deepEqual(h.snapshot().defaults.profile, defaults); assert.deepEqual(work.learningGoals, []); assert.deepEqual(work.evidence, {});
	assert.equal(h.state.contracts.length, 1); assert.match(h.state.contracts[0], /Work out my learning route/);
	h.key(KEY.esc); h.resize(80); const overview = h.text(80);
	assert.match(overview, /Goal/); assert.match(overview, /Reasoning line 1\b/); assert.match(overview, /Reasoning line 24\b/);
	assert.doesNotMatch(overview, /^\s+Tasks\s*$/m, "no empty task list before a route supplies an outline"); assert.deepEqual(h.errors, []);
});

test("missing intent starts clarification automatically, reusing a selected Plan's goal", async (t) => {
	const { h } = await setup(t); preview(h, "Empty objectives", ""); assert.doesNotMatch(h.text(), /No goals yet|Add goal|Suggested/);
	h.key(KEY.esc); assert.equal(store.snapshot(h.cwd), undefined);
	const plan = await h.edit(async (storage) => (await storage.createPlan({ title: "Available context", goal: "Explain a causal claim", tasks: [task()] })).value);
	details(h, "Contextual objectives", ""); h.click("With a plan"); h.click("Available context", true); h.click("Continue to profile");
	h.click("On"); assert.doesNotMatch(h.text(), /Explain a causal claim|Learning goals/); await start(h, true); await pick(h, "Keep current session");
	const [work] = Object.values(h.snapshot().works); assert.equal(work.planId, plan.id); assert.deepEqual(work.learningGoals, []); assert.equal(h.state.contracts.length, 1);
	assert.match(h.state.contracts[0], /Goal: Explain a causal claim/); assert.match(h.state.contracts[0], /Work out my learning route/);
	assert.doesNotMatch(h.text(), /Browsing only|Which Pi session/);
	assert.equal(h.key("x"), false, "new Work setup finishes with native prompt input"); h.key(KEY.esc);
	await h.pick("Skip setup"); await h.pick("1  Retain an approval"); await h.say("Help me learn this");
	assert.match(h.state.contracts.at(-1)!, /Goal: Explain a causal claim/); assert.match(h.state.contracts.at(-1)!, /unclear, even with a Plan, ask a few focused clarification questions with pair_ask/);
	assert.deepEqual(h.errors, []);
});

for (const step of ["details", "memory"]) for (const cancel of ["escape", "button"]) test(`cancel ${step === "memory" ? "session with pending memory consent" : step} via ${cancel} publishes no draft or memory change`, async (t) => {
	const { h, memory } = await setup(t), before = await memory.setEnabled(memory.snapshot(), false);
	h.state.editorText = "Keep my unsent intent"; details(h, "Discarded name");
	if (step === "memory") { h.click("Without a plan"); h.click("Continue to profile"); h.click("On"); h.click("You drive"); h.click("TDD"); await start(h); assert.match(h.text(), /Learning memory is off/); await pick(h, "Enable memory"); assert.match(h.text(), /New work · Start/); }
	if (cancel === "escape") h.key(KEY.esc); else reveal(h, "Cancel setup");
	assert.equal(store.snapshot(h.cwd), undefined); assert.equal(h.state.contracts.length, 0); assert.equal(h.state.editorText, "Keep my unsent intent"); assert.deepEqual(memory.snapshot(), before);
	h.click("New work"); assert.doesNotMatch(h.text(), /Discarded name|Compare deductive/); h.key(KEY.esc); assert.deepEqual(h.errors, []);
});

test("creation rechecks the selected Plan revision instead of adopting newer approval or reopening", async (t) => {
	const { h } = await setup(t); const plan = await h.edit(async (storage) => (await storage.createPlan({ title: "Chosen Plan", goal: "Reason about it", tasks: [task()] })).value);
	details(h); h.click("With a plan"); h.click("Chosen Plan", true); h.click("Continue to profile");
	await h.edit(async (storage) => { await storage.setPlanClosed({ planId: plan.id, revision: plan.revision }, true); await storage.setPlanClosed({ planId: plan.id, revision: storage.inspect()!.plans[plan.id].revision }, false); });
	await pick(h, "Continue to start"); assert.match(h.text(), /chosen Plan changed/); assert.equal(Object.keys(h.snapshot().works).length, 0); assert.equal(h.state.contracts.length, 0); h.key(KEY.esc); assert.deepEqual(h.errors, []);
});

test("an accepted Plan creates first and additional independent Works through explicit Pi-session choices", async (t) => {
	const h = await harness(t, { place: "plan" }), original = structuredClone(h.plan()), firstSession = h.session;
	h.state.editorText = "Unsent native draft";
	assert.match(h.text(), /Create new work/); assert.equal(Object.keys(h.snapshot().works).length, 0);
	h.click("Create new work"); assert.match(h.text(), /New work · Profile/); assert.equal(h.state.contracts.length, 0);
	await h.pick("Continue to start"); assert.match(h.text(), /current Pi session or a new Pi session/);
	assert.match(h.text(), /Keep current session/); assert.match(h.text(), /Start new session/);
	h.click("Cancel setup"); await h.turn();
	assert.equal(Object.keys(h.snapshot().works).length, 0); assert.equal(h.session, firstSession);
	assert.equal(h.state.editorText, "Unsent native draft");
	h.click("Create new work"); await h.pick("Continue to start"); await h.pick("Keep current session");
	const [first] = Object.values(h.snapshot().works);
	assert.equal(first.planId, h.planId); assert.equal(first.status, "open"); assert.equal(h.session, firstSession);
	assert.deepEqual(first.history, []); assert.equal(h.state.contracts.length, 0);
	await h.command(`/pair:start ${h.planId}`);
	assert.match(h.text(), /Create new work/); assert.match(h.text(), /Linked work/);
	await h.pick("Create new work"); await h.pick("Continue to start"); await h.pick("Start new session");
	await until(() => Object.keys(h.snapshot().works).length === 2 && h.session !== firstSession, "additional linked Work in a new Pi session");
	const second = Object.values(h.snapshot().works).find((work) => work.id !== first.id)!;
	assert.equal(second.planId, h.planId); assert.equal(second.status, "open"); assert.notEqual(second.id, first.id);
	assert.deepEqual(second.history, []); assert.deepEqual(h.snapshot().works[first.id], first);
	assert.deepEqual(h.plan().tasks, original.tasks); assert.equal(h.plan().title, original.title);
	assert.equal(h.plan().goal, original.goal); assert.equal(h.state.editorText, "Unsent native draft");
	assert.equal(h.state.contracts.length, 0, "creating Work does not dispatch implementation"); assert.deepEqual(h.errors, []);
});

for (const state of ["unaccepted", "changed", "closed"] as const) test(`${state} Plan cannot create linked Work`, async (t) => {
	const h = await harness(t, { place: "plan", approved: state === "unaccepted" ? [] : ["1", "2"] });
	if (state === "changed") await h.edit((storage) => storage.editPlan(planToken(storage.inspect()!.plans[h.planId]), {
		tasks: h.plan().tasks.map((item, i) => i ? item : { ...item, text: "Changed since acceptance" }),
	}));
	if (state === "closed") await h.edit((storage) => storage.setPlanClosed(planToken(storage.inspect()!.plans[h.planId]), true));
	assert.doesNotMatch(h.text(), /Create new work/);
	await assert.rejects(h.edit((storage) => storage.createWork({ title: "Not linked", plan: planToken(storage.inspect()!.plans[h.planId]) })), /Link requires/);
	assert.equal(Object.keys(h.snapshot().works).length, 0); assert.equal(h.state.contracts.length, 0);
});

test("Plan changes during linked setup block creation without consuming the native draft", async (t) => {
	const h = await harness(t, { place: "plan" }), session = h.session;
	h.state.editorText = "Keep this draft"; h.click("Create new work");
	await h.edit((storage) => storage.editPlan(planToken(storage.inspect()!.plans[h.planId]), {
		tasks: h.plan().tasks.map((item, i) => i ? item : { ...item, text: "Changed during setup" }),
	}));
	await h.pick("Continue to start"); assert.match(h.text(), /chosen Plan changed/);
	assert.equal(Object.keys(h.snapshot().works).length, 0); assert.equal(h.session, session);
	assert.equal(h.state.editorText, "Keep this draft"); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

for (const outcome of ["cancelled", "failed"] as const) test(`post-commit ${outcome} Pi-session activation reports one saved linked Work`, async (t) => {
	const h = await harness(t, { place: "plan" }), session = h.session, original = h.runtime.newSession;
	h.runtime.newSession = async () => outcome === "cancelled" ? { cancelled: true } : Promise.reject(new Error("Session switch failed"));
	t.after(() => { h.runtime.newSession = original; });
	h.state.editorText = "Unsent native draft";
	h.click("Create new work"); await h.pick("Continue to start"); await h.pick("Start new session");
	await until(() => Object.keys(h.snapshot().works).length === 1 && h.text().includes("remains saved"), "saved Work activation warning");
	const [saved] = Object.values(h.snapshot().works), warning = h.text();
	assert.equal(saved.planId, h.planId); assert.ok(store.entryOf(h.cwd, saved.id), "saved Work remains discoverable");
	assert.ok(warning.includes(`Work "${saved.title}" remains saved (${saved.id})`));
	assert.match(warning, /Pi-session activation did not complete/);
	assert.match(warning, outcome === "cancelled" ? /cancelled after saving the Work/ : /Session switch failed/);
	assert.equal(Object.keys(h.snapshot().works).length, 1); assert.equal(h.session, session);
	assert.equal(h.state.editorText, "Unsent native draft"); assert.equal(h.state.contracts.length, 0);
});

test("hiding or stopping an unconfirmed setup leaves native input and persisted state alone", async (t) => {
	const { h } = await setup(t); details(h, "Unconfirmed work"); h.key(KEY.toggle); await h.say("Ordinary native chat while hidden");
	assert.equal(h.state.contracts.length, 0); assert.equal(store.snapshot(h.cwd), undefined); h.key(KEY.toggle); assert.match(h.text(), /Unconfirmed work/);
	await h.command("/pair:stop"); await h.command("/pair:start"); assert.doesNotMatch(h.text(), /Work setup|Unconfirmed work/); assert.equal(store.snapshot(h.cwd), undefined); assert.deepEqual(h.errors, []);
});
