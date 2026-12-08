/** Optional learning is a Work profile, not a competing creation flow or global-memory consent. */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import * as store from "../src/app/workspace.ts";
import { defaultProfile } from "../src/core/work/profile.ts";
import { planPath, teachStep } from "../src/core/learning/lesson.ts";
import { learning } from "./fixtures/learning.ts";
import { LearningMemory } from "../src/core/memory/memory.ts";
import { richEvidence, scope } from "./workspace-fixtures.ts";
import { call, harness, KEY, until } from "./fixtures/shell.ts";
type Harness = Awaited<ReturnType<typeof harness>>;
const owner = (h: Harness) => (h.session.sessionManager.getBranch().findLast((entry) => entry.type === "custom" && entry.customType === "pi-pair") as { data?: { subject?: string } } | undefined)?.data?.subject;
async function current(h: Harness) { await h.command("/pair:settings"); }
function reveal(h: Harness, label: string) { for (let i = 0; i < 70 && !h.text().includes(label); i++) h.key(KEY.tab); h.click(label); }
async function pick(h: Harness, label: string) { reveal(h, label); await h.turn(); }
function option(h: Harness, current: string, next: string) { h.click(`[ ${current} `); h.click(`○ ${next}`); }
async function setOption(h: Harness, current: string, next: string) { option(h, current, next); await h.turn(); }
const pathOf = (h: Harness) => h.record().contexts[h.record().selectedContextId].path!;
async function seed(h: Harness, unfinished = false) {
	await h.edit(async (storage) => {
		await storage.updateWork({ workId: h.workId, revision: h.record().revision }, { profile: { ...defaultProfile(), learning: { enabled: true, approach: "checked" } } });
		const delta = richEvidence(h.record());
		if (unfinished) { delta.path!.position = 1; delta.path!.steps[1].code = { card: delta.cards![0].value.id, attempts: [] }; delta.history = delta.history!.filter((entry) => entry.time <= 6); delta.evidence = delta.evidence!.filter((entry) => entry.kind !== "code"); }
		await storage.saveLocal(scope(storage, h.workId), delta);
	});
	mkdirSync(dirname(join(h.cwd, "src/example.ts")), { recursive: true }); h.write("src/example.ts", "const revision = 2;"); h.click("1  First"); h.draw();
	if (unfinished) { h.click(`2  ${pathOf(h).steps[1].title}`); for (let i = 0; i < 6 && !/Write and save the code/.test(h.text()); i++) h.key(">"); h.draw(); }
}

test("New work creates a Work draft with independent Model driving and optional checked learning", async (t) => {
	const h = await harness(t, { seed: false });
	await h.edit((storage) => storage.updateDefaults(0, { ...defaultProfile(), learning: { enabled: false, approach: "checked" } }));
	h.key("h"); assert.match(h.text(), /New work/); assert.doesNotMatch(h.text(), /New lesson|Create lesson/);
	h.click("New work"); h.key("Practice an argument"); h.click("Without a plan"); h.click("Continue to profile");
	option(h, "Off", "On"); option(h, "Explain with examples", "Practice with feedback"); assert.match(h.text(), /Model pauses/); assert.match(h.text(), /Practice with feedback/); assert.doesNotMatch(h.text(), /Help level/); await pick(h, "Continue to goal"); h.key("Explain a counterexample"); await pick(h, "Continue to start"); await pick(h, "Start work");
	assert.match(h.text(), /Which Pi session/); assert.equal(h.state.contracts.length, 0); await pick(h, "Keep current session");
	const [work] = Object.values(h.snapshot().works); assert.equal(work.profile.driver, "model"); assert.deepEqual(work.profile.learning, { enabled: true, approach: "checked" });
	assert.equal(work.intent, "Explain a counterexample"); assert.ok(work.history.every((entry) => entry.channel === "learn" && work.contexts[entry.contextId].binding.kind === "work")); assert.deepEqual(work.evidence, {}); assert.deepEqual(work.learningGoals, []);
	assert.equal(h.state.contracts.length, 1); assert.ok(!work.history.some((entry) => entry.who === "You" && entry.kind === "message"), "starting a lesson is an action, not a typed prompt"); assert.match(h.state.contracts[0], /Explicit Work intent: Explain a counterexample/);
	assert.doesNotMatch(h.text(), /Browsing only|Open work|Which Pi session/);
	h.key(KEY.esc); h.key("w"); h.key("s"); assert.match(h.text(), /\[ Model /); h.key(KEY.esc); assert.doesNotMatch(h.text(), /Learning setup|\bDeep\b|Saved Lesson|New lesson|Starting point/);
	for (const [width, height] of [[38, 12], [80, 24], [130, 48]]) { h.resize(height); assert.ok(h.draw(width).every((line) => visibleWidth(line) <= width)); }
	h.key(KEY.esc); assert.doesNotMatch(h.text(), /Continue setup|Learning setup/); assert.equal(h.state.contracts.length, 1, "browsing does not restart learning"); assert.deepEqual(h.errors, []);
});

test("a source pointer is a Read card and a requested next step is a system note, not a user message", async (t) => {
	const e = await learning(t, { approach: "explain", driver: "model" }), { h } = e;
	await e.save((w) => planPath(w, e.task, 0, "Read the example", [], ["Inspect the source", "Follow the example"].map((title) => ({ title, expectation: "read" }))));
	await e.save((w) => teachStep(w, e.task, e.path()!.revision, e.step().id, [{ title: "Look here", body: "Read this line.", at: { path: "a.txt", start_line: 1, end_line: 1 } }]));
	assert.match(h.text(), /Lessons[\s\S]*0\/2 done · 1 step/); assert.match(h.text(), /1 code/); assert.match(h.text(), /0 steps · Not taught yet/);
	e.go("Open step"); assert.match(h.text(), /Read this line/);
	assert.match(h.text(), /a\.txt:1/); assert.doesNotMatch(h.text(), /Check my changes/); h.click("Next lesson", true); await h.turn();
	assert.equal(e.path()!.position, 1);
	const note = h.session.messages.find((m) => m.role === "custom" && (m.details as { label?: string } | undefined)?.label?.startsWith("Writing step 2"));
	assert.ok(note?.role === "custom" && (note.details as { systemNote?: boolean }).systemNote);
	assert.ok(!e.record().history.some((m) => m.who === "You" && /(?:Write|Writing) step 2/.test(m.text ?? "")));
	assert.deepEqual(h.errors, []);
});

test("Settings shows no profile without a current Work and leaves memory/permissions separate", async (t) => {
	const h = await harness(t, { seed: false }), memory = new LearningMemory(), before = memory.snapshot(); await current(h);
	assert.match(h.text(), /No current Work/); assert.doesNotMatch(h.text(), /Choose scope|Future Work defaults|Code writer/);
	assert.match(h.text(), /Permissions/); assert.match(h.text(), /Everywhere/); assert.equal(store.snapshot(h.cwd), undefined);
	assert.equal(store.snapshot(h.cwd), undefined, "viewing Settings creates no defaults or Work");
	assert.deepEqual(memory.snapshot(), before); assert.equal(h.state.contracts.length, 0); h.key(KEY.esc); assert.deepEqual(h.errors, []);
});

test("current profile changes isolate Works and new setup starts with a fresh profile", async (t) => {
	const h = await harness(t), b = await h.edit(async (storage) => (await storage.createWork({ title: "Distinct B", profile: { ...defaultProfile(), driver: "user", help: "solution", run: "asked" } })).value);
	await current(h); await setOption(h, "Off", "On"); await setOption(h, "Explain with examples", "Practice with feedback"); await setOption(h, "Model", "Human"); await setOption(h, "Hints", "Examples"); await setOption(h, "Human", "Model");
	const a = structuredClone(h.record()); assert.equal(a.profile.driver, "model"); assert.equal(a.profile.help, "examples"); assert.deepEqual(h.snapshot().works[b.id], b); assert.deepEqual(h.snapshot().defaults.profile, defaultProfile());
	assert.deepEqual(h.record(), a); assert.deepEqual(h.snapshot().works[b.id], b); h.key(KEY.esc); h.key("h"); h.click("New work"); h.key("Fresh profile"); h.click("Without a plan"); h.click("Continue to profile"); await pick(h, "Continue to goal"); await pick(h, "Continue to start"); await pick(h, "Start work"); assert.doesNotMatch(h.text(), /Which Pi session/); assert.equal(owner(h), a.id);
	const c = Object.values(h.snapshot().works).find((work) => ![a.id, b.id].includes(work.id))!; assert.deepEqual(c.profile, defaultProfile()); assert.deepEqual(h.snapshot().works[a.id], a); assert.deepEqual(h.snapshot().works[b.id], b); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("future defaults do not invalidate a captured implementation request on an existing Work", async (t) => {
	const h = await harness(t), gate = h.block("release", [call("still-owned", "write", { path: "a.txt", content: "valid existing request\n" })]);
	h.state.script = [[call("read-existing", "read", { path: "a.txt" })], gate.step]; const running = h.session.prompt("Implement in this Work");
	try {
		await gate.entered; const profile = structuredClone(h.record().profile), epoch = h.record().authorityEpoch; h.key("s");
		await h.edit((storage) => storage.updateDefaults(0, { ...defaultProfile(), driver: "user" })); assert.deepEqual(h.record().profile, profile); assert.equal(h.record().authorityEpoch, epoch); h.key(KEY.esc);
	} finally { gate.release(); await running; await h.turn(); }
	assert.equal(h.result("still-owned").isError, false); assert.equal(h.read("a.txt"), "valid existing request\n"); assert.equal(h.record().profile.driver, "model"); assert.deepEqual(h.errors, []);
});

test("Learning hides only its approach while retaining preferences; TDD never overwrites saved run", async (t) => {
	const h = await harness(t); await h.edit((storage) => storage.updateWork({ workId: h.workId, revision: h.record().revision }, { intent: "Conceptual practice only", profile: { ...defaultProfile(), help: "solution", pauses: "task", create: "with", run: "asked", learning: { enabled: true, approach: "checked" } } }));
	const expected = structuredClone(h.record().profile); await current(h); await setOption(h, "On", "Off");
	assert.doesNotMatch(h.text(), /Help level|Approach/); assert.equal(h.record().profile.help, "solution"); assert.equal(h.record().profile.learning.approach, "checked");
	await setOption(h, "Model", "Human"); assert.match(h.text(), /Help level/); assert.match(h.text(), /\[ Solution/); assert.match(h.text(), /Model pauses/); assert.equal(h.record().profile.pauses, "task");
	await setOption(h, "Human", "Model"); await setOption(h, "Off", "On"); assert.match(h.text(), /Practice with feedback/); assert.equal(h.record().profile.help, "solution");
	h.key("2"); await setOption(h, "With changes", "Tests first (TDD)"); assert.equal(h.record().profile.create, "tdd"); assert.equal(h.record().profile.run, "asked"); assert.match(h.text(), /Fixed by Tests first/);
	h.click("[ After each change"); h.draw(); assert.match(h.text(), /Fixed by Tests first/); h.click("Close"); assert.equal(h.record().profile.run, "asked"); await setOption(h, "Tests first (TDD)", "With changes"); assert.deepEqual(h.record().profile, expected);
	assert.equal(h.state.contracts.length, 0); h.key(KEY.esc); assert.deepEqual(h.errors, []);
});

test("editing intent/goals uses a cancellable Work-only draft and preserves learning data", async (t) => {
	const h = await harness(t); await seed(h); const old = structuredClone(h.record());
	await current(h); await h.pick("Edit goals"); reveal(h, "Back to name and goal"); h.click("Describe what you want"); h.key("Discard this objective"); h.key(KEY.esc);
	assert.deepEqual(h.record(), old); assert.equal(h.state.contracts.length, 0);
	await current(h); await h.pick("Edit goals"); reveal(h, "Add goal");
	h.key("Justify a counterexample from the saved case"); // The inserted objective replaces the focused Add control.
	reveal(h, "Back to name and goal"); h.click("Describe what you want"); h.key("Explore the existing example"); h.click("Continue to profile"); await pick(h, "Save Work settings");
	const saved = h.record(); assert.equal(saved.intent, "Explore the existing example"); assert.ok(saved.learningGoals.some((goal) => goal.text === "Justify a counterexample from the saved case" && goal.origin === "explicit"));
	assert.deepEqual(saved.evidence, old.evidence); assert.deepEqual(saved.contexts, old.contexts); assert.deepEqual(saved.cards, old.cards); assert.deepEqual(saved.history, old.history); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("turning Learning off and on cannot revive a provisional assessment; saved path/evidence remain local", async (t) => {
	const h = await harness(t, { editor: true }); await seed(h, true); const gate = h.block("release");
	// A companion call keeps the loop going past the assessment, which would otherwise end the request.
	h.state.script = [[call("provisional", "pair_lesson", { action: "assess", passed: true, feedback: "Not yet settled" }), call("hold", "read", { path: "a.txt" })], gate.step];
	try {
		await until(() => h.text().includes("Saved change found in src/example.ts."), "named saved change enables the Try check");
		h.click("Check my changes", true); await until(() => !!h.result("provisional"), "provisional assessment"); await gate.entered;
		const data = { path: structuredClone(pathOf(h)), evidence: structuredClone(h.record().evidence), cards: structuredClone(h.record().cards) };
		h.key("s"); option(h, "On", "Off");
		await until(() => !h.record().profile.learning.enabled, "profile invalidated");
		option(h, "Off", "On"); await until(() => h.record().profile.learning.enabled, "learning reenabled");
		assert.deepEqual(pathOf(h), data.path); assert.deepEqual(h.record().evidence, data.evidence); assert.deepEqual(h.record().cards, data.cards); h.key(KEY.esc);
	} finally { gate.release(); await h.turn(); }
	assert.notEqual(pathOf(h).steps[1].code!.attempts.at(-1)!.state, "passed"); assert.equal(pathOf(h).position, 1); assert.equal(h.read("src/example.ts"), "const revision = 2;");
	await h.say("Discuss the saved example afresh"); assert.match(h.state.contracts.at(-1)!, /Learning: Guided practice/); assert.deepEqual(h.errors, []);
});

test("Learning Off preserves a readable path and a queued action cannot replay after On", async (t) => {
	const h = await harness(t); await seed(h); const saved = structuredClone(h.record()), gate = h.block("release");
	let retained = saved.evidence;
	h.state.script = [gate.step]; const running = h.session.prompt("Discuss the saved learning");
	try {
		await gate.entered; retained = structuredClone(h.record().evidence); await h.session.prompt("Queued teaching", { streamingBehavior: "steer" }); h.key("s"); option(h, "On", "Off");
		await until(() => !h.record().profile.learning.enabled, "learning paused"); h.key(KEY.esc); assert.ok(h.work().lesson?.paths); assert.ok(h.work().history?.some((entry) => entry.kind === "answer")); assert.deepEqual(pathOf(h), saved.contexts[saved.selectedContextId].path); assert.deepEqual(h.record().evidence, retained);
		h.key("s"); option(h, "Off", "On"); await until(() => h.record().profile.learning.enabled, "learning on"); h.key(KEY.esc);
	} finally { gate.release(); await running; await h.turn(); }
	assert.equal(h.state.contracts.length, 1); assert.equal(pathOf(h).position, 2); assert.deepEqual(h.record().evidence, retained);
	await h.say("A fresh learning request"); assert.equal(h.state.contracts.length, 2); assert.match(h.state.contracts.at(-1)!, /Learning: Guided practice/); assert.deepEqual(h.errors, []);
});

test("changing Driving during an editor wait rejects the old implementation without a source effect", async (t) => {
	const h = await harness(t, { editor: true }); let enter!: () => void, release!: () => void, armed = false;
	const entered = new Promise<void>((resolve) => { enter = resolve; }), held = new Promise<void>((resolve) => { release = resolve; });
	h.state.gate = async (name) => { if (name === "write") armed = true; }; h.state.bridgeGate = async (method) => { if (armed && method === "buffer_state") { enter(); await held; } };
	h.state.script = [[call("read-before-profile", "read", { path: "a.txt" })], [call("old-driver-write", "write", { path: "a.txt", content: "obsolete assumptions\n" })]];
	const running = h.session.prompt("Implement with the captured driver");
	try { await entered; h.key("s"); option(h, "Model", "Human"); await until(() => h.record().profile.driver === "user", "driver changed"); h.key(KEY.esc); }
	finally { release(); await running; await h.turn(); }
	assert.notEqual(h.result("old-driver-write")?.isError, false); assert.equal(h.read("a.txt"), "before\n"); assert.equal(h.record().profile.driver, "user"); assert.deepEqual(h.errors, []);
});
