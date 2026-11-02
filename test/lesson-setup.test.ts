/** Optional learning is a Work profile, not a competing creation flow or global-memory consent. */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import * as store from "../src/core/runtime-store.ts";
import { defaultProfile } from "../src/core/settings.ts";
import { LearningMemory } from "../src/core/memory.ts";
import { richEvidence, scope } from "./workspace-fixtures.ts";
import { call, harness, KEY, until } from "./fixtures/shell.ts";
type Harness = Awaited<ReturnType<typeof harness>>;
function options(h: Harness) { const x = h.text().split("\n")[1].indexOf("Options") + 1; assert.ok(x > 0); h.mouse({ type: "click", button: "left", x, y: 1 }); }
async function current(h: Harness) { options(h); await h.pick("This Work"); }
function reveal(h: Harness, label: string) { for (let i = 0; i < 70 && !h.text().includes(label); i++) h.key(KEY.tab); h.click(label); }
async function pick(h: Harness, label: string) { reveal(h, label); await h.turn(); }
const pathOf = (h: Harness) => h.record().contexts[h.record().selectedContextId].path!;
async function seed(h: Harness, unfinished = false) {
	await h.edit(async (storage) => {
		await storage.updateWork({ workId: h.workId, revision: h.record().revision }, { profile: { ...defaultProfile(), learning: { enabled: true, approach: "checked" } } });
		const delta = richEvidence(h.record());
		if (unfinished) { delta.path!.position = 1; delta.path!.steps[1].code = { note: delta.notes![0].value.id, attempts: [] }; delta.history = delta.history!.filter((entry) => entry.time <= 6); delta.evidence = delta.evidence!.filter((entry) => entry.kind !== "code"); }
		await storage.saveLocal(scope(storage, h.workId), delta);
	});
	mkdirSync(dirname(join(h.cwd, "src/example.ts")), { recursive: true }); h.write("src/example.ts", "const revision = 2;"); h.key("l");
}

test("Learn creates the same Work draft with independent Model driving and optional checked learning", async (t) => {
	const h = await harness(t, { seed: false }); h.key("l"); assert.match(h.text(), /New work/); assert.doesNotMatch(h.text(), /New lesson|Create lesson/);
	h.click("New work"); h.key("Practice an argument"); h.key(KEY.enter); h.key("Explain a counterexample"); h.click("Without a plan"); h.click("Continue to profile");
	h.click("On"); h.click("Teach, practise and check"); await pick(h, "Create Work");
	const [work] = Object.values(h.snapshot().works); assert.equal(work.profile.driver, "model"); assert.deepEqual(work.profile.learning, { enabled: true, approach: "checked" });
	assert.equal(work.intent, "Explain a counterexample"); assert.deepEqual(work.history, []); assert.deepEqual(work.evidence, {}); assert.equal(h.state.contracts.length, 0);
	h.key("l"); assert.match(h.text(), /Model drives/); assert.match(h.text(), /Teach, practise and check/); assert.doesNotMatch(h.text(), /\bDeep\b|Saved Lesson|New lesson|Starting point/); assert.deepEqual(h.errors, []);
});

test("Options requires an explicit future-default scope with no current Work and leaves memory/permissions separate", async (t) => {
	const h = await harness(t, { seed: false }), memory = new LearningMemory(), before = memory.snapshot(); options(h);
	assert.match(h.text(), /Choose scope/); assert.match(h.text(), /No current Work/); assert.doesNotMatch(h.text(), /This Work|Model drives|You drive/);
	assert.match(h.text(), /Permissions/); assert.match(h.text(), /User-wide/); assert.equal(store.snapshot(h.cwd), undefined);
	await h.pick("Future Work defaults"); await h.pick("You drive"); await h.pick("On");
	assert.equal(Object.keys(h.snapshot().works).length, 0); assert.equal(h.snapshot().defaults.profile.driver, "user"); assert.equal(h.snapshot().defaults.profile.learning.enabled, true);
	assert.deepEqual(memory.snapshot(), before); assert.equal(h.state.contracts.length, 0); h.key(KEY.esc); assert.deepEqual(h.errors, []);
});

test("current profile and future defaults isolate two Works; only a third Work inherits changed defaults", async (t) => {
	const h = await harness(t), b = await h.edit(async (storage) => (await storage.createWork({ title: "Distinct B", profile: { ...defaultProfile(), driver: "user", help: "solution", run: "asked" } })).value);
	await current(h); await h.pick("On"); await h.pick("Teach, practise and check"); await h.pick("Examples");
	const a = structuredClone(h.record()); assert.equal(a.profile.driver, "model"); assert.equal(a.profile.help, "examples"); assert.deepEqual(h.snapshot().works[b.id], b); assert.deepEqual(h.snapshot().defaults.profile, defaultProfile());
	h.key("1"); await h.pick("Future Work defaults"); await h.pick("You drive"); await h.pick("On"); await h.pick("Solution");
	h.key("2"); await h.pick("With changes"); await h.pick("Only when asked", true);
	const defaults = structuredClone(h.snapshot().defaults.profile); assert.equal(defaults.driver, "user"); assert.equal(defaults.learning.approach, "explain"); assert.equal(defaults.create, "with"); assert.equal(defaults.run, "asked");
	assert.deepEqual(h.record(), a); assert.deepEqual(h.snapshot().works[b.id], b); h.key(KEY.esc); h.key("h"); h.click("New work"); h.key("Inherit defaults"); h.click("Without a plan"); h.click("Continue to profile"); await pick(h, "Create Work");
	const c = Object.values(h.snapshot().works).find((work) => ![a.id, b.id].includes(work.id))!; assert.deepEqual(c.profile, defaults); assert.deepEqual(h.snapshot().works[a.id], a); assert.deepEqual(h.snapshot().works[b.id], b); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("future defaults do not invalidate a captured implementation request on an existing Work", async (t) => {
	const h = await harness(t), gate = h.block("release", [call("still-owned", "write", { path: "a.txt", content: "valid existing request\n" })]);
	h.state.script = [[call("read-existing", "read", { path: "a.txt" })], gate.step]; const running = h.session.prompt("Implement in this Work");
	try {
		await gate.entered; const profile = structuredClone(h.record().profile), epoch = h.record().authorityEpoch; options(h); h.click("Future Work defaults"); h.click("You drive");
		await until(() => h.snapshot().defaults.profile.driver === "user", "default profile saved"); assert.deepEqual(h.record().profile, profile); assert.equal(h.record().authorityEpoch, epoch); h.key(KEY.esc);
	} finally { gate.release(); await running; await h.turn(); }
	assert.equal(h.result("still-owned").isError, false); assert.equal(h.read("a.txt"), "valid existing request\n"); assert.equal(h.record().profile.driver, "model"); assert.deepEqual(h.errors, []);
});

test("hidden help, pause, approach and test choices survive and TDD never overwrites saved run", async (t) => {
	const h = await harness(t); await h.edit((storage) => storage.updateWork({ workId: h.workId, revision: h.record().revision }, { intent: "Conceptual practice only", profile: { ...defaultProfile(), help: "solution", pauses: "task", create: "with", run: "asked", learning: { enabled: true, approach: "checked" } } }));
	const expected = structuredClone(h.record().profile); await current(h); await h.pick("Off");
	assert.doesNotMatch(h.text(), /Help level|Approach/); assert.equal(h.record().profile.help, "solution"); assert.equal(h.record().profile.learning.approach, "checked");
	await h.pick("You drive"); assert.match(h.text(), /Help level/); assert.doesNotMatch(h.text(), /Model pauses/); assert.equal(h.record().profile.pauses, "task");
	await h.pick("Model drives"); await h.pick("On"); assert.match(h.text(), /Teach, practise and check/); assert.equal(h.record().profile.help, "solution");
	h.key("2"); await h.pick("Before implementation (TDD)"); assert.equal(h.record().profile.create, "tdd"); assert.equal(h.record().profile.run, "asked"); assert.match(h.text(), /Fixed by TDD/);
	await h.pick("Before task hand-back"); assert.equal(h.record().profile.run, "asked"); await h.pick("With changes"); assert.deepEqual(h.record().profile, expected);
	assert.equal(h.state.contracts.length, 0); h.key(KEY.esc); assert.deepEqual(h.errors, []);
});

test("editing intent/goals uses a cancellable Work-only draft and preserves learning data", async (t) => {
	const h = await harness(t); await seed(h); const old = structuredClone(h.record());
	await current(h); await h.pick("Edit intent and goals"); reveal(h, "Back to name and intent"); h.click("What do you want to work on or learn?"); h.key("Discard this objective"); h.key(KEY.esc);
	assert.deepEqual(h.record(), old); assert.equal(h.state.contracts.length, 0);
	await current(h); await h.pick("Edit intent and goals"); reveal(h, "Add goal");
	h.key("Justify a counterexample from the saved case"); // The inserted objective replaces the focused Add control.
	reveal(h, "Back to name and intent"); h.click("optional"); h.key("Explore the existing example"); h.click("Continue to profile"); await pick(h, "Save Work options");
	const saved = h.record(); assert.equal(saved.intent, "Explore the existing example"); assert.ok(saved.learningGoals.some((goal) => goal.text === "Justify a counterexample from the saved case" && goal.origin === "explicit"));
	assert.deepEqual(saved.evidence, old.evidence); assert.deepEqual(saved.contexts, old.contexts); assert.deepEqual(saved.notes, old.notes); assert.deepEqual(saved.history, old.history); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

for (const change of ["learning", "driver"] as const) test(`${change} change cannot revive a provisional assessment; saved path/evidence remain local`, async (t) => {
	const h = await harness(t, { editor: true }); await seed(h, true); const gate = h.block("release");
	h.state.script = [[call("provisional", "pair_lesson", { action: "assess", passed: true, feedback: "Not yet settled" })], gate.step];
	try {
		h.click("Check my changes", true); await until(() => !!h.result("provisional"), "provisional assessment"); await gate.entered;
		const data = { path: structuredClone(pathOf(h)), evidence: structuredClone(h.record().evidence), notes: structuredClone(h.record().notes) };
		options(h); h.click("This Work"); h.click(change === "learning" ? "Off" : "You drive");
		await until(() => change === "learning" ? !h.record().profile.learning.enabled : h.record().profile.driver === "user", "profile invalidated");
		if (change === "learning") { h.click("On"); await until(() => h.record().profile.learning.enabled, "learning reenabled"); }
		assert.deepEqual(pathOf(h), data.path); assert.deepEqual(h.record().evidence, data.evidence); assert.deepEqual(h.record().notes, data.notes); h.key(KEY.esc);
	} finally { gate.release(); await h.turn(); }
	assert.notEqual(pathOf(h).steps[1].code!.attempts.at(-1)!.state, "passed"); assert.equal(pathOf(h).position, 1); assert.equal(h.read("src/example.ts"), "const revision = 2;");
	await h.say("Discuss the saved example afresh"); assert.match(h.state.contracts.at(-1)!, /Learning: Teach, practise and check/); assert.deepEqual(h.errors, []);
});

test("Learning Off preserves a readable path and a queued action cannot replay after On", async (t) => {
	const h = await harness(t); await seed(h); const saved = structuredClone(h.record()), gate = h.block("release");
	let retained = saved.evidence;
	h.state.script = [gate.step]; const running = h.session.prompt("Discuss the saved learning");
	try {
		await gate.entered; retained = structuredClone(h.record().evidence); await h.session.prompt("Queued teaching", { streamingBehavior: "steer" }); options(h); h.click("This Work"); h.click("Off");
		await until(() => !h.record().profile.learning.enabled, "learning paused"); h.key(KEY.esc); assert.ok(h.work().lesson?.paths); assert.ok(h.work().history?.some((entry) => entry.kind === "answer")); assert.deepEqual(pathOf(h), saved.contexts[saved.selectedContextId].path); assert.deepEqual(h.record().evidence, retained);
		options(h); h.click("This Work"); h.click("On"); await until(() => h.record().profile.learning.enabled, "learning on"); h.key(KEY.esc);
	} finally { gate.release(); await running; await h.turn(); }
	assert.equal(h.state.contracts.length, 1); assert.equal(pathOf(h).position, 2); assert.deepEqual(h.record().evidence, retained);
	await h.say("A fresh learning request"); assert.equal(h.state.contracts.length, 2); assert.match(h.state.contracts.at(-1)!, /Learning: Teach, practise and check/); assert.deepEqual(h.errors, []);
});

test("Options scope and controls remain reachable by mouse and keyboard at narrow, short dimensions", async (t) => {
	const h = await harness(t); await h.setSettings({ learning: "deep" }); const before = structuredClone(h.snapshot());
	for (const width of [38, 42, 64, 80, 130]) for (const rows of [16, 24]) {
		h.resize(rows); options(h);
		const click = (label: string) => {
			const lines = h.draw(width).map(stripTerminalSequences), y = lines.findIndex((line, i) => i >= 3 && line.includes(label));
			assert.ok(y >= 0, `visible ${label} at ${width}×${rows}`);
			h.mouse({ type: "click", button: "left", x: lines[y].indexOf(label) + 2, y, width, height: rows });
		};
		click("This Work"); assert.match(h.text(width), /●[^\n]*This Work/); click("Future Work defaults");
		assert.match(h.text(width), /●[^\n]*Future Work defaults/);
		h.key("2"); assert.match(h.text(width), /Create tests/);
		let close = false;
		for (let i = 0; i < 70; i++) {
			h.key(KEY.tab); const lines = h.draw(width); assert.ok(lines.every((line) => visibleWidth(line) <= width));
			if (lines.map(stripTerminalSequences).some((line) => /\bClose\b/.test(line))) close = true;
		}
		assert.equal(close, true, `reachable Close at ${width}×${rows}`); h.key(KEY.esc);
	}
	assert.deepEqual(h.snapshot(), before); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("changing Driving during an editor wait rejects the old implementation without a source effect", async (t) => {
	const h = await harness(t, { editor: true }); let enter!: () => void, release!: () => void, armed = false;
	const entered = new Promise<void>((resolve) => { enter = resolve; }), held = new Promise<void>((resolve) => { release = resolve; });
	h.state.gate = async (name) => { if (name === "write") armed = true; }; h.state.bridgeGate = async (method) => { if (armed && method === "buffer_state") { enter(); await held; } };
	h.state.script = [[call("read-before-profile", "read", { path: "a.txt" })], [call("old-driver-write", "write", { path: "a.txt", content: "obsolete assumptions\n" })]];
	const running = h.session.prompt("Implement with the captured driver");
	try { await entered; options(h); h.click("This Work"); h.click("You drive"); await until(() => h.record().profile.driver === "user", "driver changed"); h.key(KEY.esc); }
	finally { release(); await running; await h.turn(); }
	assert.notEqual(h.result("old-driver-write")?.isError, false); assert.equal(h.read("a.txt"), "before\n"); assert.equal(h.record().profile.driver, "user"); assert.deepEqual(h.errors, []);
});
