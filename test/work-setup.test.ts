/** Draft-only setup, immediate guarded activation and saved-Work recovery in real Pi. */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { defaultProfile } from "../src/core/work/profile.ts";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import * as store from "../src/app/workspace.ts";
import { suggestedGoals, MAX_SETUP_GOALS } from "../src/core/work/setup.ts";
import { planToken, task } from "./workspace-fixtures.ts";
import { call, harness, KEY, modalWords, until } from "./fixtures/shell.ts";
import { privateMemory } from "./fixtures/learning.ts";
async function setup(t: TestContext) { const env = privateMemory(t); return { h: await harness(t, { seed: false }), memory: env.memory }; }
type Harness = Awaited<ReturnType<typeof harness>>;
const owner = (h: Harness) => (h.session.sessionManager.getBranch().findLast((entry) => entry.type === "custom" && entry.customType === "pi-pair") as { data?: { subject?: string } } | undefined)?.data?.subject;
const type = (h: Harness, text: string) => { for (const ch of text) h.key(ch); };
const intents = new WeakMap<Harness, string>();
function reveal(h: Harness, label: string) { for (let i = 0; i < 70 && !h.text().includes(label); i++) h.key(KEY.tab); h.click(label); }
async function pick(h: Harness, label: string) { reveal(h, label); await h.turn(); }
function dropdown(h: Harness, current: string, choice: string) { reveal(h, current); h.draw(); reveal(h, `○ ${choice}`); h.draw(); }
function details(h: Harness, title = "Concept practice", intent = "Compare deductive and inductive reasoning") {
	intents.set(h, intent); h.click("New work");
	// A selected Plan can suggest the initial Work name; replace it with this scenario’s title.
	const rows = h.text().split("\n"), y = rows.findIndex(row => row.includes("Work name"));
	h.mouse({ type: "click", button: "left", y, x: rows[y].indexOf("[") + 1 }); h.key("\x01"); h.key("\x0b"); type(h, title);
}
function preview(h: Harness, title?: string, intent?: string) { details(h, title, intent); h.click("Continue to profile"); }
async function start(h: Harness, linked = false) {
	await pick(h, linked ? "Continue to start" : "Continue to goal");
	if (!linked) { assert.match(h.text(), /New work · Goal/); type(h, intents.get(h) ?? ""); await pick(h, "Continue to start"); }
}

for (const linked of [false, true]) for (const driver of ["model", "user"] as const) for (const learning of ["off", "explain", "checked"] as const) {
	test(`setup profile matrix: ${linked ? "linked" : "standalone"}, ${driver}, ${learning}`, async (t) => {
		const { h, memory } = await setup(t); h.resize(60); h.state.editorText = "Unrelated unsent native draft";
		if (learning !== "checked") await memory.setEnabled(memory.snapshot(), false);
		let planId = "";
		if (linked) planId = (await h.edit(async (storage) => (await storage.createPlan({ title: "Reasoning Plan", goal: "Evaluate an argument", tasks: [task()] })).value)).id;
		details(h); if (linked) h.click("With a plan"); h.click("Continue to profile");
		if (driver === "user") dropdown(h, "Model drives", "You drive");
		if (learning !== "off") dropdown(h, "[ Off", "On");
		if (learning === "checked") dropdown(h, "Guided walkthrough", "Guided practice");
		for (const label of ["Driving", "Learning", "Help", "Model pauses", "Test style", "Run tests"]) assert.match(h.text(), new RegExp(label));
		if (learning === "off") assert.doesNotMatch(h.text(), /Approach/); else assert.match(h.text(), /Approach/);
		assert.doesNotMatch(h.text(), /Starting point|Help level|New lesson|Suggested|Learning goals/);
		assert.equal(Object.keys(store.snapshot(h.cwd)?.works ?? {}).length, 0); assert.equal(h.state.contracts.length, 0);
		await start(h, linked);
		if (learning === "explain") {
			assert.match(h.text(), /Learning memory is off/); assert.equal(memory.snapshot().enabled, false);
			assert.equal(h.state.contracts.length, 0); await pick(h, driver === "model" ? "Enable memory" : "Keep memory off");
		}
		assert.match(h.text(), /New work · Start/); assert.equal(Object.keys(store.snapshot(h.cwd)?.works ?? {}).length, 0);
		assert.equal(memory.snapshot().enabled, learning === "checked", "consent remains a draft until Start work");
		if (learning !== "off") h.state.script = [[call("setup-route", "pair_route", {
			basis: "Use the saved conceptual goal; no prior knowledge assumed.", goals: [linked ? "Evaluate an argument" : "Compare deductive and inductive reasoning"],
			tasks: [linked ? { id: "1", focus: "learn", writes: [] } : { id: "1", name: "Reasoning", text: "Compare deductive and inductive reasoning conceptually.", focus: "learn", writes: [] }],
		})], [{ type: "text", text: "Review this conceptual route." }]];
		const session = h.session; await pick(h, "Start work");
		const [created] = Object.values(h.snapshot().works);
		assert.match(h.text(), /Which Pi session/); assert.equal(h.state.contracts.length, 0); assert.equal(owner(h), undefined);
		await pick(h, "Keep current session");
		await until(() => h.state.contracts.length > 0 && !h.session.isStreaming, "automatic start"); await h.turn();
		const work = h.snapshot().works[created.id];
		assert.equal(h.session, session); assert.doesNotMatch(h.text(), /Which Pi session/);
		assert.equal(memory.snapshot().enabled, learning === "checked" || learning === "explain" && driver === "model"); assert.deepEqual(memory.snapshot().observations, []);
		assert.equal(work.title, "Concept practice"); assert.equal(work.intent, linked ? undefined : "Compare deductive and inductive reasoning"); assert.equal(work.profile.driver, driver);
		assert.deepEqual(work.profile.learning, { enabled: learning !== "off", approach: learning === "checked" ? "checked" : "explain" });
		assert.equal(work.planId, linked ? planId : undefined); assert.equal(work.status, "open"); assert.deepEqual(work.learningGoals, []); assert.deepEqual(work.evidence, {});
		if (linked) assert.ok(!work.history.some((entry) => entry.kind === "message" && entry.who === "You"), "generated task/setup starts do not impersonate the user");
		if (learning !== "off") {
			assert.equal(h.result("setup-route")?.isError, false); assert.equal(work.route?.status, "draft"); assert.equal(work.outline, undefined);
			assert.ok(work.history.every((entry) => entry.channel === "route"));
			assert.ok(Object.values(work.contexts).every((context) => !context.participates && !context.path && !context.targets.length));
			assert.match(h.text(), /Learning setup|Accept setup/);
		} else {
			assert.ok(Object.values(work.contexts).some((context) => context.participates), "the initial goal/task starts immediately");
			assert.ok(work.history.every((entry) => entry.channel === "work"));
		}
		const requests = learning === "off" ? 1 : 2;
		assert.equal(h.state.contracts.length, requests); assert.equal(h.state.editorText, "Unrelated unsent native draft");
		assert.match(h.state.contracts[0], linked ? learning === "off" ? /Start task 1: Keep approval/ : /Work out my learning route/ : /Compare deductive and inductive reasoning/);
		for (const width of [38, 64, 130]) assert.ok(h.draw(width).every((line) => visibleWidth(line) <= width));
		assert.equal(h.key("x"), false, "Start work returns focus to the native prompt"); h.key(KEY.esc);
		if (linked) { assert.deepEqual(h.snapshot().plans[planId].tasks, [task()]); if (learning !== "off") await h.pick("Not now"); await h.pick("1  Keep approval"); assert.equal(h.state.contracts.length, requests); }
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

test("dropdown focus and cancellation preserve the draft; setup and Settings share every profile label", async (t) => {
	const { h } = await setup(t); h.resize(60); preview(h);
	const before = structuredClone(store.snapshot(h.cwd)); h.click("Model drives");
	h.key(KEY.up); h.key(KEY.esc); assert.match(h.text(), /Model drives/); assert.doesNotMatch(h.text(), /You drive/);
	dropdown(h, "Model drives", "You drive"); dropdown(h, "[ Off", "On"); dropdown(h, "Guided walkthrough", "Guided practice");
	for (const label of ["Driving", "Learning", "Approach", "Help", "Model pauses", "Test style", "Run tests"]) assert.match(h.text(), new RegExp(label));
	assert.deepEqual(store.snapshot(h.cwd), before); assert.equal(h.state.contracts.length, 0);
	for (const width of [50, 80, 130]) assert.ok(h.draw(width).every((line) => visibleWidth(line) <= width));
	h.key(KEY.esc); assert.deepEqual(store.snapshot(h.cwd), before); assert.deepEqual(h.errors, []);
});

test("profile dropdowns retain the dimmed page and explain focused and highlighted choices", async (t) => {
	const { h } = await setup(t); h.resize(60); preview(h);
	const pageLine = () => h.draw().find((line) => stripTerminalSequences(line).includes("Filter ["));
	const before = pageLine(); assert.ok(before, "the underlying Home page is visible");
	assert.doesNotMatch(h.text(), /Approach/);
	h.click("[ Off"); assert.equal(pageLine(), before, "opening a nested menu does not undim the page");
	assert.match(h.text(), /Work without a structured learning path/);
	h.key(KEY.down); assert.match(h.text(), /Add a structured learning path/, "moving within the menu previews that choice");
	h.key(KEY.esc); assert.match(h.text(), /\[ Off/); assert.doesNotMatch(h.text(), /Approach/, "preview and cancel do not change values");
	h.click("[ Off"); h.click("○ On"); assert.match(h.text(), /Approach/);
	h.click("Guided walkthrough"); h.key(KEY.down); assert.match(h.text(), /Learn with practice, checks and feedback/);
	h.key(KEY.esc); assert.match(h.text(), /Guided walkthrough/, "cancelling keeps the chosen approach");
	h.resize(24); h.text(80); h.key(KEY.tab); assert.match(h.text(80), /Continue to goal/, "actions stay visible on a short screen");
	assert.ok(h.draw(80).every((line) => visibleWidth(line) <= 80));
	assert.equal(Object.keys(store.snapshot(h.cwd)?.works ?? {}).length, 0); assert.deepEqual(h.errors, []);
});

test("profile explanations remain above the actions while keyboard focus moves on a short screen", async (t) => {
	const { h } = await setup(t); preview(h); h.resize(24); h.text(80);
	for (const hint of ["Run relevant tests before task hand-back", "Write tests only when asked", "The model stops after a small", "Start with hints", "Work without a structured learning path", "The model implements requested changes"]) {
		h.key("\x1b[Z"); const view = h.text(80);
		assert.ok(view.includes(hint), `shows the explanation for the focused setting: ${hint}`);
		assert.ok(view.indexOf(hint) < view.indexOf("Continue to goal"), "the explanation sits above the pinned actions");
	}
	assert.deepEqual(h.errors, []);
});

test("all profile preferences, multiline Goal and memory consent survive backtracking and a concurrent memory change", async (t) => {
	for (const intent of ["", "  ", "???"]) assert.deepEqual(suggestedGoals(intent), []);
	assert.ok(suggestedGoals("", { goal: "Compare two explanations" }).length <= MAX_SETUP_GOALS);
	assert.ok(suggestedGoals("x".repeat(2000)).every((goal) => goal.text.length < 300 && !goal.evidenceIds.length));
	const { h, memory } = await setup(t); h.resize(60); await memory.setEnabled(memory.snapshot(), false); preview(h);
	dropdown(h, "Model drives", "You drive"); dropdown(h, "[ Off", "On"); dropdown(h, "Hints", "Examples"); dropdown(h, "After a small change", "After the task"); dropdown(h, "Only when asked", "Tests first (TDD)");
	assert.match(h.text(), /Fixed by Tests first/); await pick(h, "Continue to goal");
	const intent = Array.from({ length: 24 }, (_, i) => `Reasoning line ${i + 1}`).join("\n");
	for (const [i, line] of intent.split("\n").entries()) { if (i) h.key(i % 3 === 0 ? "\x1b[13;3u" : i % 3 === 1 ? "\x1b[13;2u" : "\n"); type(h, line); }
	h.resize(20); assert.match(h.text(50), /Reasoning line 24/); h.key(KEY.up); h.key(KEY.down); assert.match(h.text(50), /Reasoning line 24/);
	h.resize(60); await pick(h, "Back to profile"); assert.match(h.text(), /Tests first/); await pick(h, "Continue to goal"); h.click("Reasoning line 1"); assert.match(h.text(), /Reasoning line 24/);
	await pick(h, "Continue to start"); assert.match(h.text(), /Learning memory is off/);
	await memory.setEnabled(memory.snapshot(), false); await pick(h, "Enable memory"); await pick(h, "Start work");
	assert.match(h.text(), /This changed while you were looking at it/); assert.equal(memory.snapshot().enabled, false); assert.equal(Object.keys(h.snapshot()?.works ?? {}).length, 0);
	await pick(h, "Back to goal"); await pick(h, "Continue to start"); await pick(h, "Enable memory"); await pick(h, "Start work"); await pick(h, "Keep current session");
	assert.equal(memory.snapshot().enabled, true); const [work] = Object.values(h.snapshot().works); assert.equal(work.intent, intent);
	assert.deepEqual(work.profile, { ...defaultProfile(), driver: "user", learning: { enabled: true, approach: "explain" }, help: "examples", pauses: "task", create: "tdd" });
	assert.deepEqual(work.learningGoals, []); assert.deepEqual(work.evidence, {}); assert.equal(h.state.contracts.length, 1); assert.match(h.state.contracts[0], /Reasoning line 1/);
	assert.deepEqual(h.errors, []);
});

for (const learning of [false, true]) test(`empty Goal with Learning ${learning ? "on starts read-only clarification" : "off focuses the prompt without a model request"}`, async (t) => {
	const { h, memory } = await setup(t); await memory.setEnabled(memory.snapshot(), true); preview(h, "Empty objectives", "");
	if (learning) dropdown(h, "[ Off", "On"); await start(h); await pick(h, "Start work");
	if (learning) { assert.match(h.text(), /Which Pi session/); await pick(h, "Keep current session"); }
	else { assert.doesNotMatch(h.text(), /Which Pi session/); assert.equal(owner(h), undefined); }
	const [work] = Object.values(h.snapshot().works); assert.equal(work.intent, undefined); assert.deepEqual(work.learningGoals, []);
	assert.equal(h.state.contracts.length, learning ? 1 : 0); if (learning) assert.match(h.state.contracts[0], /Work out my learning route/);
	assert.equal(h.key("x"), false); assert.deepEqual(h.errors, []);
});

for (const step of ["details", "memory"]) for (const cancel of ["escape", "button"]) test(`cancel ${step} via ${cancel} publishes no draft or memory change`, async (t) => {
	const { h, memory } = await setup(t), before = await memory.setEnabled(memory.snapshot(), false);
	h.state.editorText = "Keep my unsent intent"; details(h, "Discarded name");
	if (step === "memory") { h.click("Continue to profile"); dropdown(h, "[ Off", "On"); await start(h); await pick(h, "Enable memory"); }
	if (cancel === "escape") h.key(KEY.esc); else reveal(h, "Cancel");
	assert.equal(store.snapshot(h.cwd), undefined); assert.equal(h.state.contracts.length, 0); assert.equal(h.state.editorText, "Keep my unsent intent"); assert.deepEqual(memory.snapshot(), before);
	h.click("New work"); assert.doesNotMatch(h.text(), /Discarded name|Compare deductive/); h.key(KEY.esc); assert.deepEqual(h.errors, []);
});

test("empty name stays in place, typing on a choice reaches Name and unavailable Plan choice does not jump", async (t) => {
	const { h } = await setup(t); h.click("New work"); const initial = h.draw();
	const nameRow = initial.findIndex((line) => line.includes("Work name")); assert.ok(nameRow >= 0);
	h.key(KEY.enter); assert.match(h.text(), /Give the work a name/); assert.doesNotMatch(h.text(), /New work · Profile/);
	assert.equal(h.draw().findIndex((line) => line.includes("Work name")), nameRow, "validation keeps the modal and fields in place");
	h.click("With a plan"); assert.match(h.text(), /No Plan has every task accepted yet/); assert.equal(h.draw().length, initial.length);
	type(h, "A typed name"); assert.match(h.text(), /A typed name/); h.click("Continue to profile"); await start(h); await pick(h, "Start work");
	assert.equal(Object.values(h.snapshot().works)[0].title, "A typed name"); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("creation rechecks the selected Plan revision instead of adopting newer approval or reopening", async (t) => {
	const { h } = await setup(t); const plan = await h.edit(async (storage) => (await storage.createPlan({ title: "Chosen Plan", goal: "Reason about it", tasks: [task()] })).value);
	details(h); h.click("With a plan"); h.click("Continue to profile");
	await h.edit(async (storage) => { await storage.setPlanClosed({ planId: plan.id, revision: plan.revision }, true); await storage.setPlanClosed({ planId: plan.id, revision: storage.inspect()!.plans[plan.id].revision }, false); });
	await pick(h, "Continue to start"); assert.match(h.text(), /This changed while you were looking at it/); assert.equal(Object.keys(h.snapshot().works).length, 0); assert.equal(h.state.contracts.length, 0); h.key(KEY.esc); assert.deepEqual(h.errors, []);
});

test("first linked Work is prefilled, later names are empty and duplicates are rejected atomically; starts use the shared chooser", async (t) => {
	const h = await harness(t, { place: "plan" }), original = structuredClone(h.plan()), session = h.session;
	h.state.editorText = "Unsent native draft"; h.key("W"); assert.match(h.text(), /╭─ New work/); assert.match(h.text(), /Flow/); h.click("Continue to profile"); await pick(h, "Continue to start"); await pick(h, "Cancel");
	for (const title of ["Flow", "Another delivery"]) {
		await h.command(`/pair:start ${h.planId}`); await h.pick("New work");
		if (title !== "Flow") {
			assert.match(h.text(), /Name this Work/); type(h, "Flow"); h.click("Continue to profile"); assert.match(h.text(), /A Work from this Plan already uses that name/);
			h.key("\x01"); h.key("\x0b"); type(h, title);
		}
		h.click("Continue to profile"); await pick(h, "Continue to start"); await pick(h, "Start work");
		assert.match(h.text(), /Which Pi session/); assert.equal(h.session, session); await pick(h, "Keep current session");
	}
	const works = Object.values(h.snapshot().works); assert.deepEqual(works.map((work) => work.title), ["Flow", "Another delivery"]);
	assert.equal(h.state.contracts.length, 2); assert.equal(h.state.editorText, "Unsent native draft"); assert.deepEqual(h.plan().tasks, original.tasks);
	await assert.rejects(h.edit((storage) => storage.createWork({ title: " flow ", plan: planToken(storage.inspect()!.plans[h.planId]) })), /A Work from this Plan already uses that name/);
	assert.equal(Object.keys(h.snapshot().works).length, 2); assert.deepEqual(h.errors, []);
});

for (const state of ["unaccepted", "changed", "closed"] as const) test(`${state} Plan cannot create linked Work`, async (t) => {
	const h = await harness(t, { place: "plan", approved: state === "unaccepted" ? [] : ["1", "2"] });
	if (state === "changed") await h.edit((storage) => storage.editPlan(planToken(storage.inspect()!.plans[h.planId]), { tasks: h.plan().tasks.map((item, i) => i ? item : { ...item, text: "Changed since acceptance" }) }));
	if (state === "closed") await h.edit((storage) => storage.setPlanClosed(planToken(storage.inspect()!.plans[h.planId]), true));
	assert.doesNotMatch(h.text(), /New work/); h.key("W"); assert.doesNotMatch(h.text(), /╭─ New work/);
	await assert.rejects(h.edit((storage) => storage.createWork({ title: "Not linked", plan: planToken(storage.inspect()!.plans[h.planId]) })), /Link requires/);
	assert.equal(Object.keys(h.snapshot().works).length, 0); assert.equal(h.state.contracts.length, 0);
});

test("Plan changes during setup preserve the native draft and block creation", async (t) => {
	const h = await harness(t, { place: "plan" }), session = h.session; h.state.editorText = "Keep this draft"; h.click("New work"); h.click("Continue to profile");
	await h.edit((storage) => storage.editPlan(planToken(storage.inspect()!.plans[h.planId]), { tasks: h.plan().tasks.map((item, i) => i ? item : { ...item, text: "Changed during setup" }) }));
	await pick(h, "Continue to start"); assert.match(h.text(), /This changed while you were looking at it/); assert.equal(Object.keys(h.snapshot().works).length, 0); assert.equal(h.session, session); assert.equal(h.state.editorText, "Keep this draft"); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

for (const outcome of ["cancelled", "failed"] as const) test(`post-commit ${outcome} activation offers reopening one saved Work without recreating it`, async (t) => {
	const h = await harness(t, { place: "plan" }), session = h.session, original = h.runtime.newSession;
	h.runtime.newSession = async () => outcome === "cancelled" ? { cancelled: true } : Promise.reject(new Error("Session switch failed")); t.after(() => { h.runtime.newSession = original; });
	h.state.editorText = "Unsent native draft"; h.click("New work"); h.click("Continue to profile"); await pick(h, "Continue to start"); await pick(h, "Start work"); await pick(h, "Start new session");
	await until(() => h.text().includes("start incomplete"), "saved Work recovery"); const [saved] = Object.values(h.snapshot().works);
	assert.equal(saved.planId, h.planId); assert.match(h.text(), /was saved with its name, goal and profile/); assert.doesNotMatch(h.text(), new RegExp(saved.id));
	assert.match(modalWords(h.text()), outcome === "cancelled" ? /cancelled after saving the Work/ : /Session switch failed/);
	await pick(h, "Reopen Work"); assert.equal(Object.keys(h.snapshot().works).length, 1); assert.equal(h.session, session); assert.equal(h.state.editorText, "Unsent native draft"); assert.equal(h.state.contracts.length, 0);
});

test("hiding or stopping unconfirmed setup leaves native input and persisted state alone", async (t) => {
	const { h } = await setup(t); details(h, "Unconfirmed work"); h.key(KEY.toggle); await h.say("Ordinary native chat while hidden");
	assert.equal(h.state.contracts.length, 0); assert.equal(store.snapshot(h.cwd), undefined); h.key(KEY.toggle); assert.match(h.text(), /Unconfirmed work/);
	await h.command("/pair:stop"); await h.command("/pair:start"); assert.doesNotMatch(h.text(), /Work setup|Unconfirmed work/); assert.equal(store.snapshot(h.cwd), undefined); assert.deepEqual(h.errors, []);
});
