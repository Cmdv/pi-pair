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
function reveal(h: Harness, label: string) { for (let i = 0; i < 70 && !h.text().toLowerCase().includes(label.toLowerCase()); i++) h.key(KEY.tab); h.click(label); }
async function pick(h: Harness, label: string) { reveal(h, label); await h.turn(); }
function dropdown(h: Harness, current: string, choice: string) { reveal(h, current); h.draw(); reveal(h, `○ ${choice}`); h.draw(); }
function details(h: Harness, title = "Concept practice", intent = "Compare deductive and inductive reasoning") {
	intents.set(h, intent); h.click("new Work");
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
		let planId = "";
		if (linked) planId = (await h.edit(async (storage) => (await storage.createPlan({ title: "Reasoning Plan", goal: "Evaluate an argument", tasks: [task()] })).value)).id;
		details(h); if (linked) h.click("With a plan"); h.click("Continue to profile");
		if (driver === "user") dropdown(h, "[ Model", "Human");
		if (learning !== "off") dropdown(h, "[ Off", "On");
		if (learning === "checked") dropdown(h, "Explain with examples", "Practice with feedback");
		assert.equal(h.text().includes("Help level"), driver === "user");
		for (const label of ["Code writer", "Learning", "Model pauses", "Tests"]) assert.match(h.text(), new RegExp(label));
		if (learning === "off") assert.doesNotMatch(h.text(), /Approach/); else assert.match(h.text(), /Approach/);
		assert.doesNotMatch(h.text(), /Starting point|New lesson|Suggested|Learning goals|Test style/);
		h.click("Tests"); assert.match(h.text(), /Test style/); assert.match(h.text(), /Run tests/);
		const tdd = learning === "checked" && driver === "user";
		if (tdd) dropdown(h, "Only when asked", "Tests first (TDD)");
		assert.equal(Object.keys(store.snapshot(h.cwd)?.works ?? {}).length, 0); assert.equal(h.state.contracts.length, 0);
		await start(h, linked);
		assert.match(h.text(), /New work · Start/); assert.equal(Object.keys(store.snapshot(h.cwd)?.works ?? {}).length, 0);
		const review = modalWords(h.text(80));
		for (const line of [`Code writer: ${driver === "model" ? "Model" : "Human"}`, `Learning: ${learning === "off" ? "Off" : learning === "checked" ? "Practice with feedback" : "Explain with examples"}`,
			`Test style: ${tdd ? "Tests first (TDD)" : "Only when asked"}`, `Run tests: ${tdd ? "After each change" : "Before task hand-back"}`, "one coherent, reviewable change"]) assert.ok(review.includes(line), line);
		if (driver === "user") assert.match(review, /Help level: Hints/);
		assert.match(review, learning !== "off" ? linked ? /start Learning with “Keep approval”/ : /start Learning with your goal/ : linked ? /begin task “Keep approval”/ : /send your goal to Work chat/);
		assert.doesNotMatch(review, /Enable memory|Keep memory off|Saved approach/);
		assert.equal(memory.snapshot().enabled, true); assert.deepEqual(memory.snapshot().observations, []);
		if (learning !== "off") h.state.script = [[{ type: "text", text: "Let's look at an argument." }]];
		const session = h.session; await pick(h, "Start work");
		const [created] = Object.values(h.snapshot().works);
		assert.match(h.text(), /Which Pi session/); assert.equal(h.state.contracts.length, 0); assert.equal(owner(h), undefined);
		await pick(h, "Keep current session");
		await until(() => h.state.contracts.length > 0 && !h.session.isStreaming, "automatic start"); await h.turn();
		const work = h.snapshot().works[created.id];
		assert.equal(h.session, session); assert.doesNotMatch(h.text(), /Which Pi session/);
		assert.equal(memory.snapshot().enabled, true); assert.deepEqual(memory.snapshot().observations, []);
		assert.equal(work.title, "Concept practice"); assert.equal(work.intent, linked ? undefined : "Compare deductive and inductive reasoning"); assert.equal(work.profile.driver, driver);
		assert.deepEqual(work.profile.learning, { enabled: learning !== "off", approach: learning === "checked" ? "checked" : "explain" });
		assert.equal(work.planId, linked ? planId : undefined); assert.equal(work.status, "open"); assert.deepEqual(work.learningGoals, []); assert.deepEqual(work.evidence, {});
		if (linked) assert.ok(!work.history.some((entry) => entry.kind === "message" && entry.who === "You"), "generated task/setup starts do not impersonate the user");
		if (learning !== "off") {
			assert.equal(work.route, undefined); assert.equal(work.outline, undefined);
			assert.ok(work.history.some((entry) => entry.channel === "learn" && entry.text.includes("argument")));
			assert.doesNotMatch(h.text(), /Learning setup|Accept setup/);
		} else {
			assert.ok(Object.values(work.contexts).some((context) => context.participates), "the initial goal/task starts immediately");
			assert.ok(work.history.every((entry) => entry.channel === "work"));
		}
		const requests = 1;
		assert.equal(h.state.contracts.length, requests); assert.equal(h.state.editorText, "Unrelated unsent native draft");
		assert.match(h.state.contracts[0], linked ? learning === "off" ? /Begin task 1: Keep approval/ : /Begin a? ?Guided (?:practice|walkthrough)/ : /Compare deductive and inductive reasoning/);
		for (const width of [38, 64, 130]) assert.ok(h.draw(width).every((line) => visibleWidth(line) <= width));
		assert.equal(h.key("x"), false, "Start work returns focus to the native prompt"); h.key(KEY.esc);
		if (linked) { assert.deepEqual(h.snapshot().plans[planId].tasks, [task()]); await h.pick("1  Keep approval"); assert.equal(h.state.contracts.length, requests); }
		await h.say("Discuss this conceptual example without changing source");
		const contract = h.state.contracts.at(-1)!;
		assert.match(contract, new RegExp(`Driving: ${driver === "model" ? "Model drives" : "You drive"}`));
		assert.match(contract, new RegExp(`Learning: ${learning === "off" ? "Off" : learning === "explain" ? "Guided walkthrough" : "Guided practice"}`));
		assert.match(contract, linked ? /Goal: Evaluate an argument/ : /Explicit Work intent: Compare deductive/);
		assert.match(contract, /Answer questions directly; a question, request for advice or design discussion is not an instruction to implement your conclusion/);
		assert.match(contract, /In a mixed message, answer the questions and implement only the changes explicitly requested/);
		assert.match(contract, /If implementation intent is unclear, ask and wait before changing files/);
		if (driver === "model" && learning === "off") {
			assert.match(contract, /You may change source only for changes explicitly requested/);
			assert.doesNotMatch(contract, /You may change source in this request\./);
		}
		if (learning !== "off") { assert.match(contract, /not demonstrated prior knowledge/); assert.match(contract, /focused clarification questions with pair_ask/); }
		if (learning === "explain") assert.match(contract, /without mandatory understanding gates/);
		if (learning === "checked") assert.match(contract, /With Guided practice: before saving a small path, use a few relevant ungraded reasoning probes/);
		assert.equal(Object.keys(store.workRecord(h.cwd, work.id).cards).length, 0); assert.equal(h.read("a.txt"), "before\n"); assert.deepEqual(h.errors, []);
	});
}

test("dropdown focus and cancellation preserve the draft; setup and Settings share every profile label", async (t) => {
	const { h } = await setup(t); h.resize(60); preview(h);
	const before = structuredClone(store.snapshot(h.cwd)); h.click("[ Model");
	h.key(KEY.up); h.key(KEY.esc); assert.match(h.text(), /\[ Model/); assert.doesNotMatch(h.text(), /Help level/);
	dropdown(h, "[ Model", "Human"); dropdown(h, "[ Off", "On"); dropdown(h, "Explain with examples", "Practice with feedback");
	for (const label of ["Code writer", "Learning", "Approach", "Help level", "Model pauses"]) assert.match(h.text(), new RegExp(label));
	h.key("2"); assert.match(h.text(), /Test style/); assert.match(h.text(), /Run tests/);
	assert.deepEqual(store.snapshot(h.cwd), before); assert.equal(h.state.contracts.length, 0);
	for (const width of [50, 80, 130]) assert.ok(h.draw(width).every((line) => visibleWidth(line) <= width));
	h.key(KEY.esc); assert.deepEqual(store.snapshot(h.cwd), before); assert.deepEqual(h.errors, []);
});

test("profile dropdowns retain the dimmed page and explain focused and highlighted choices", async (t) => {
	const { h } = await setup(t); h.resize(60); preview(h);
	// The Home breadcrumb can share its row with right-aligned animation controls.
	const pageLine = () => h.draw().find((line) => /^\s*Home(?:\s|$)/.test(stripTerminalSequences(line)));
	const before = pageLine(); assert.ok(before, "the underlying Home breadcrumb remains visible above the dialog");
	assert.doesNotMatch(h.text(), /Approach/);
	h.click("[ Off"); assert.equal(pageLine(), before, "opening a nested menu does not undim the page");
	assert.match(h.text(), /Work without a structured learning path/);
	h.key(KEY.down); assert.match(h.text(), /Add a structured learning path/, "moving within the menu previews that choice");
	h.key(KEY.esc); assert.match(h.text(), /\[ Off/); assert.doesNotMatch(h.text(), /Approach/, "preview and cancel do not change values");
	h.click("[ Off"); h.click("○ On"); assert.match(h.text(), /Approach/);
	h.click("Explain with examples"); h.key(KEY.down); assert.match(h.text(), /Learn with practice, checks and feedback/);
	h.key(KEY.esc); assert.match(h.text(), /Explain with examples/, "cancelling keeps the chosen approach");
	h.resize(24); h.text(80); h.key(KEY.tab); assert.match(h.text(80), /continue to goal/, "actions stay visible on a short screen");
	assert.ok(h.draw(80).every((line) => visibleWidth(line) <= 80));
	assert.equal(Object.keys(store.snapshot(h.cwd)?.works ?? {}).length, 0); assert.deepEqual(h.errors, []);
});

test("profile explanations remain above the actions while keyboard focus moves on a short screen", async (t) => {
	const { h } = await setup(t); preview(h); h.resize(24); h.text(80);
	for (const [key, hint] of [[KEY.right, "The model implements requested changes"], [KEY.tab, "Work without a structured learning path"], [KEY.tab, "The model stops after a small"], ["2", "Write tests only when asked"], [KEY.tab, "Run relevant tests before task hand-back"]]) {
		h.key(key); const view = h.text(80);
		assert.ok(view.includes(hint), `shows the explanation for the focused setting: ${hint}`);
		assert.ok(view.indexOf(hint) < view.indexOf("continue to goal"), "the explanation sits above the pinned actions");
	}
	assert.deepEqual(h.errors, []);
});

test("all profile preferences and multiline Goal survive backtracking without a separate memory consent step", async (t) => {
	for (const intent of ["", "  ", "???"]) assert.deepEqual(suggestedGoals(intent), []);
	assert.ok(suggestedGoals("", { goal: "Compare two explanations" }).length <= MAX_SETUP_GOALS);
	assert.ok(suggestedGoals("x".repeat(2000)).every((goal) => goal.text.length < 300 && !goal.evidenceIds.length));
	const { h, memory } = await setup(t); h.resize(60); preview(h);
	dropdown(h, "[ Model", "Human"); dropdown(h, "[ Off", "On"); dropdown(h, "Hints", "Examples"); dropdown(h, "After a small change", "After the task"); h.click("Tests"); dropdown(h, "Only when asked", "Tests first (TDD)");
	assert.match(h.text(), /Fixed by Tests first/); await pick(h, "Continue to goal");
	const intent = Array.from({ length: 24 }, (_, i) => `Reasoning line ${i + 1}`).join("\n");
	for (const [i, line] of intent.split("\n").entries()) { if (i) h.key(i % 3 === 0 ? "\x1b[13;3u" : i % 3 === 1 ? "\x1b[13;2u" : "\n"); type(h, line); }
	h.resize(20); assert.match(h.text(50), /Reasoning line 24/); h.key(KEY.up); h.key(KEY.down); assert.match(h.text(50), /Reasoning line 24/);
	h.resize(60); h.key(KEY.esc); assert.match(h.text(), /Tests first/); await pick(h, "Continue to goal"); h.click("Reasoning line 1"); assert.match(h.text(), /Reasoning line 24/);
	await pick(h, "Continue to start"); assert.match(h.text(), /New work · Start/);
	assert.match(modalWords(h.text()), /Model pauses: after the task/);
	const changed = await memory.forget(memory.snapshot());
	assert.equal(Object.keys(store.snapshot(h.cwd)?.works ?? {}).length, 0);
	h.key(KEY.esc); await pick(h, "Continue to start"); await pick(h, "Start work"); await until(() => h.state.contracts.length === 1, "first request");
	assert.deepEqual(memory.snapshot(), changed, "setup does not write memory preferences or notes");
	assert.equal(memory.snapshot().enabled, true); const [work] = Object.values(h.snapshot().works); assert.equal(work.intent, intent);
	assert.deepEqual(work.profile, { ...defaultProfile(), driver: "user", learning: { enabled: true, approach: "explain" }, help: "examples", pauses: "task", create: "tdd" });
	assert.deepEqual(work.learningGoals, []); assert.deepEqual(work.evidence, {}); assert.equal(h.state.contracts.length, 1); assert.match(h.state.contracts[0], /Reasoning line 1/);
	assert.deepEqual(h.errors, []);
});

for (const learning of [false, true]) test(`empty Goal with Learning ${learning ? "on starts read-only clarification" : "off focuses the prompt without a model request"}`, async (t) => {
	const { h } = await setup(t); preview(h, "Empty objectives", "");
	if (learning) dropdown(h, "[ Off", "On"); await start(h);
	assert.match(modalWords(h.text()), learning ? /ask what you want to learn/ : /save only; no request will be sent/i);
	await pick(h, "Start work");
	if (learning) { assert.doesNotMatch(h.text(), /Which Pi session/); await until(() => h.state.contracts.length === 1, "first Learning request"); }
	else { assert.doesNotMatch(h.text(), /Which Pi session/); assert.equal(owner(h), undefined); }
	const [work] = Object.values(h.snapshot().works); assert.equal(work.intent, undefined); assert.deepEqual(work.learningGoals, []);
	assert.equal(h.state.contracts.length, learning ? 1 : 0); if (learning) assert.match(h.state.contracts[0], /If the goal is unclear, ask what I want to learn/);
	assert.equal(h.key("x"), false); assert.deepEqual(h.errors, []);
});

for (const step of ["details", "start"]) for (const cancel of ["escape", "button"]) test(`cancel ${step} via ${cancel} publishes no draft or memory change`, async (t) => {
	const { h, memory } = await setup(t), before = memory.snapshot();
	h.state.editorText = "Keep my unsent intent"; details(h, "Discarded name");
	if (step === "start") { h.click("Continue to profile"); dropdown(h, "[ Off", "On"); await start(h); }
	if (cancel === "escape") {
		if (step === "start") {
			h.key(KEY.esc); assert.match(h.text(), /New work · Goal/);
			h.key(KEY.esc); assert.match(h.text(), /New work · Profile/);
			h.key(KEY.esc); assert.match(h.text(), /Discarded name/);
		}
		h.key(KEY.esc);
	} else reveal(h, "Cancel");
	assert.equal(store.snapshot(h.cwd), undefined); assert.equal(h.state.contracts.length, 0); assert.equal(h.state.editorText, "Keep my unsent intent"); assert.deepEqual(memory.snapshot(), before);
	h.click("new Work"); assert.doesNotMatch(h.text(), /Discarded name|Compare deductive/); h.key(KEY.esc); assert.deepEqual(h.errors, []);
});

test("empty name stays in place, typing on a choice reaches Name and unavailable Plan choice does not jump", async (t) => {
	const { h } = await setup(t); h.click("new Work"); const initial = h.draw();
	const nameRow = initial.findIndex((line) => line.includes("Work name")); assert.ok(nameRow >= 0);
	h.key(KEY.enter); assert.match(h.text(), /Give the work a name/); assert.doesNotMatch(h.text(), /New work · Profile/);
	assert.equal(h.draw().findIndex((line) => line.includes("Work name")), nameRow, "validation keeps the modal and fields in place");
	h.click("With a plan"); assert.match(h.text(), /No Plans yet\. You can start without one/); assert.equal(h.draw().length, initial.length);
	type(h, "A typed name"); assert.match(h.text(), /A typed name/); h.click("Continue to profile"); await start(h); await pick(h, "Start work");
	assert.equal(Object.values(h.snapshot().works)[0].title, "A typed name"); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

for (const hasDraft of [false, true]) test(`Plan choices with ${hasDraft ? "only a draft" : "zero Plans"} have no hidden keyboard stop`, async (t) => {
	const { h } = await setup(t);
	if (hasDraft) await h.edit(storage => storage.createPlan({ title: "Draft only", goal: "Not accepted", tasks: [{ id: "1", name: "Draft task", text: "Under discussion", questions: [] }] }));
	h.key("W"); h.draw(); type(h, "Standalone");
	assert.match(modalWords(h.text()), hasDraft ? /No Plan is ready/ : /No Plans yet/);
	const focus = (key: string, label: string) => { h.key(key); assert.ok(h.text().includes(`▏${label}`), `focus: ${label}`); };
	focus(KEY.tab, "● without a plan"); focus(KEY.tab, "continue to profile"); focus(KEY.tab, "cancel");
	focus("\x1b[Z", "continue to profile"); focus("\x1b[Z", "● without a plan");
	h.key("\x1b[Z"); type(h, " name"); assert.match(h.text(), /Standalone name/);
	h.key(KEY.esc); assert.equal(h.state.contracts.length, 0);
});

for (const status of ["finished", "unaccepted"]) test(`a highlighted ${status} Plan does not seed the link or name even when another Plan is ready`, async t => {
	const { h } = await setup(t), title = "Accepted Plan with a long, distinctive ending";
	await h.edit(async storage => {
		const old = (await storage.createPlan({ title: "Do not suggest", goal: "Old goal", tasks: status === "finished" ? [task()] : [] })).value;
		if (status === "finished") await storage.setPlanClosed(planToken(old), true);
		await storage.createPlan({ title, goal: "Use this one", tasks: [task()] });
	});
	// Keyboard selection on Home, not an attempt to start from the Plan page.
	h.key("f"); type(h, "Do not suggest"); h.key(KEY.enter); h.draw(); h.key("W");
	assert.match(h.text(), /● without a plan/); assert.match(h.text(), /Name this Work/);
	h.click("With a plan"); assert.match(h.text(), /● with a plan/);
	assert.ok(modalWords(h.text(50)).includes(`Selected Plan: ${title}`));
	h.click("Continue to profile"); await start(h, true);
	assert.ok(modalWords(h.text()).includes(`Plan: ${title}`)); assert.match(h.text(), /Keep approval/);
	await pick(h, "Cancel"); assert.equal(Object.keys(h.snapshot().works).length, 0); assert.deepEqual(h.errors, []);
});

test("an eligible highlighted Plan supplies the name and first task on Home", async t => {
	const { h } = await setup(t);
	await h.edit(storage => storage.createPlan({ title: "Ready Plan", goal: "A first task", tasks: [task()] }));
	h.key("f"); type(h, "Ready Plan"); h.key(KEY.enter); h.draw(); h.key("W");
	const draft = modalWords(h.text()); assert.match(draft, /Work name\s+\[ Ready Plan/); assert.match(draft, /● with a plan\s+\[ Ready Plan/);
	h.click("Continue to profile"); await start(h, true); h.resize(24);
	const review = modalWords(h.text(80));
	for (const line of ["Plan: Ready Plan", "begin task “Keep approval”", "Code writer: Model", "Learning: Off", "Test style:", "Run tests:", "Model pauses:", "start work"]) assert.ok(review.includes(line), review);
	h.key(KEY.esc); assert.match(h.text(), /New work · Profile/); assert.equal(h.state.contracts.length, 0);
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
		await h.command(`/pair:start ${h.planId}`); await h.pick("new Work", true);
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
	assert.doesNotMatch(h.text(), /new Work/); h.key("W"); assert.doesNotMatch(h.text(), /╭─ New work/);
	await assert.rejects(h.edit((storage) => storage.createWork({ title: "Not linked", plan: planToken(storage.inspect()!.plans[h.planId]) })), /Link requires/);
	assert.equal(Object.keys(h.snapshot().works).length, 0); assert.equal(h.state.contracts.length, 0);
});

test("a Plan becoming ineligible on the Start screen preserves the native draft and blocks creation", async (t) => {
	const h = await harness(t, { place: "plan" }), session = h.session; h.state.editorText = "Keep this draft"; h.click("new Work", true); h.click("Continue to profile"); await pick(h, "Continue to start");
	await h.edit((storage) => storage.editPlan(planToken(storage.inspect()!.plans[h.planId]), { tasks: h.plan().tasks.map((item, i) => i ? item : { ...item, text: "Changed during setup" }) }));
	await pick(h, "Start work"); assert.match(h.text(), /This changed while you were looking at it/); assert.equal(Object.keys(h.snapshot().works).length, 0); assert.equal(h.session, session); assert.equal(h.state.editorText, "Keep this draft"); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

for (const outcome of ["cancelled", "failed"] as const) test(`post-commit ${outcome} activation offers reopening one saved Work without recreating it`, async (t) => {
	const h = await harness(t, { place: "plan" }), session = h.session, original = h.runtime.newSession;
	h.runtime.newSession = async () => outcome === "cancelled" ? { cancelled: true } : Promise.reject(new Error("Session switch failed")); t.after(() => { h.runtime.newSession = original; });
	h.state.editorText = "Unsent native draft"; h.click("new Work", true); h.click("Continue to profile"); await pick(h, "Continue to start"); await pick(h, "Start work"); await pick(h, "Start new session");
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
