/** Reviewed proposals use real Pi requests and isolated user homes, never the live learner record. */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { withFileMutationQueue } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import { LearningMemory, type ObservationDraft } from "../src/core/memory.ts";
import { sha256 } from "../src/core/hash.ts";
import { currentStep, journeyFor, planPath, questionStep, submitAnswer, teachStep } from "../src/core/lesson.ts";
import { beginCode, finishCode, linkCode, recordCode } from "../src/core/lesson-code.ts";
import { memoryEvidence } from "../src/core/lesson-memory.ts";
import { addNote, codeChunk } from "../src/core/notes.ts";
import { defaultSettings } from "../src/core/settings.ts";
import * as store from "../src/core/store.ts";
import { call, harness, KEY, until } from "./fixtures/shell.ts";
type Harness = Awaited<ReturnType<typeof harness>>;
const settings = { ...defaultSettings(), driver: "user" as const, learning: "lesson" as const };
const proposal = { evidence: "reason", concept: "Bindings", context: "Assignment", summary: "Distinguished rebinding from mutation.", kind: "reasoning", outcome: "demonstrated" };
const remember = (id = "remember", change = {}) => [call(id, "pair_lesson", { action: "remember", observation: { ...proposal, ...change } })];
async function setup(t: TestContext, enabled = true, attached = false, editor = false) {
	const home = realpathSync(mkdtempSync(join(tmpdir(), "pair-proposal-"))), keys = ["HOME", "USERPROFILE", "LOCALAPPDATA", "XDG_DATA_HOME"], old = keys.map((key) => process.env[key]);
	process.env.HOME = home; process.env.USERPROFILE = home; process.env.LOCALAPPDATA = join(home, "AppData", "Local"); process.env.XDG_DATA_HOME = join(home, ".local", "share");
	t.after(() => { keys.forEach((key, i) => { if (old[i] === undefined) delete process.env[key]; else process.env[key] = old[i]; }); rmSync(home, { recursive: true, force: true }); });
	const memory = new LearningMemory(); if (enabled) memory.setEnabled(memory.snapshot(), true);
	const h = await harness(t, { seed: attached, place: "plan", editor }), entry = store.createLesson(h.cwd, "Bindings", "Distinguish assignment and mutation", settings, attached ? "plan:flow" : undefined), task = attached ? "1" : undefined;
	const work = store.loadWork(h.cwd, entry.id); store.saveWork(h.cwd, entry.id, { ...work, history: [{ id: "reason", task, channel: "learn", time: 1, kind: "message", who: "You", text: "Assignment rebinds a name, rather than mutating its previous value." }] });
	await h.command(`/pair:start --session ${JSON.stringify({ id: entry.id })}`); h.key(KEY.focus); h.key("l");
	return { h, id: entry.id, task, memory, home };
}
async function choose(h: Harness, index: number) {
	await until(() => h.text().includes("? questions"), "memory review question"); h.key("?");
	for (let i = 0; i < index; i++) h.key(KEY.down);
	h.key(KEY.enter); h.key(KEY.enter);
}
function start(h: Harness, change = {}, id = "remember") { h.state.script = [remember(id, change), []]; return h.session.prompt("Review a compact observation from my saved reasoning"); }
const sample = (): ObservationDraft => ({ concept: "Old concept", context: "Other context", summary: "EXISTING_ONLY_GLOBAL_MARKER", kind: "self-report", outcome: "reported", assistance: "unknown", observedAt: new Date(1).toISOString(), source: { lesson: "a".repeat(64), evidence: "b".repeat(64) } });

test("nothing is collected automatically or while disabled; existing global records are not teaching context", async (t) => {
	const { h, id, memory } = await setup(t, false); const before = store.loadWork(h.cwd, id);
	await h.say("Discuss the binding distinction", remember(), []); assert.ok(h.result("remember")?.isError);
	assert.equal(existsSync(memory.defaultDirectory), false); assert.equal(memory.snapshot().observations.length, 0);
	assert.doesNotMatch(h.state.contracts.at(-1)!, /Optional learning memory is enabled/);
	memory.approve(memory.setEnabled(memory.snapshot(), true), sample());
	await h.say("Discuss reasoning without collecting anything"); assert.equal(memory.snapshot().observations.length, 1);
	assert.match(h.state.contracts.at(-1)!, /Optional learning memory is enabled/); assert.doesNotMatch(h.state.contracts.at(-1)!, /EXISTING_ONLY_GLOBAL_MARKER/);
	assert.deepEqual(store.loadWork(h.cwd, id).lesson, before.lesson); assert.deepEqual(h.errors, []);
});
test("a real proposal requires explicit review, defaults to rejection and saves exact compact evidence only", async (t) => {
	const { h, id, memory } = await setup(t), before = store.loadWork(h.cwd, id); const running = start(h);
	await until(() => h.text().includes("? questions")); assert.equal(memory.snapshot().observations.length, 0);
	h.key("?"); assert.match(h.text(), /assistance unknown/); assert.match(h.text(), /Local evidence/); assert.doesNotMatch(h.text(), /recommended/);
	h.key(KEY.esc); await running; await h.turn(); assert.equal(memory.snapshot().observations.length, 0);
	const save = start(h, {}, "save"); await choose(h, 1); await save; await h.turn();
	assert.ok(!h.result("save")?.isError); const observation = memory.snapshot().observations[0];
	assert.equal(observation.summary, proposal.summary); assert.equal(observation.assistance, "unknown"); assert.equal(observation.observedAt, new Date(1).toISOString());
	assert.doesNotMatch(JSON.stringify(observation), /Assignment rebinds|pair-shell|lesson:|reason"/);
	assert.deepEqual(store.loadWork(h.cwd, id).lesson, before.lesson); assert.deepEqual(store.loadWork(h.cwd, id).notes, before.notes);
	assert.deepEqual(h.errors, []);
});
test("editing text/assistance/interpretation returns to full review, preserves prompt drafts and cannot train or advance", async (t) => {
	const { h, memory } = await setup(t); h.state.editorText = "Unsent teaching question"; const running = start(h);
	await choose(h, 4); await until(() => h.nativeDock().includes("Memory summary"));
	await h.session.prompt("Needed a hint to distinguish rebinding."); await until(() => h.text().includes("? questions"));
	assert.equal(h.state.editorText, "Unsent teaching question"); assert.equal(memory.snapshot().observations.length, 0);
	await choose(h, 5); await choose(h, 2); await choose(h, 6); await choose(h, 1);
	await choose(h, 1); await running; await h.turn();
	const saved = memory.snapshot().observations[0]; assert.equal(saved.summary, "Needed a hint to distinguish rebinding."); assert.equal(saved.assistance, "assisted");
	assert.equal(saved.kind, "self-report"); assert.equal(saved.outcome, "reported"); assert.deepEqual(h.errors, []);
});
test("rejection is not consent and cannot be automatically reopened by another call in the same request", async (t) => {
	const { h, memory } = await setup(t); h.state.script = [remember("reject"), remember("repeat"), []]; const running = h.session.prompt("Review this once");
	await choose(h, 0); await running; await h.turn(); assert.ok(!h.result("reject")?.isError); assert.ok(h.result("repeat")?.isError);
	assert.match(JSON.stringify(h.result("repeat").content), /already offered/); assert.equal(memory.snapshot().observations.length, 0); assert.deepEqual(h.errors, []);
});
for (const change of ["forget", "disable", "directory", "cancel", "mode", "driver", "closed", "evidence", "stop", "deleted", "plan", "dirty plan", "step"] as const) test(`a reviewed proposal queued for saving refuses ${change} without resurrecting or misattributing evidence`, async (t) => {
	const attached = change === "plan" || change === "dirty plan", { h, id, memory, home } = await setup(t, true, attached, change === "dirty plan");
	const running = start(h); await until(() => h.text().includes("? questions"));
	let entered!: () => void, release!: () => void;
	const acquired = new Promise<void>((resolve) => { entered = resolve; }), held = new Promise<void>((resolve) => { release = resolve; }); t.after(() => release());
	const locked = withFileMutationQueue(store.workFileOf(h.cwd, id), async () => { entered(); await held; }); await acquired;
	await choose(h, 1);
	if (change === "forget") memory.forget(memory.snapshot());
	else if (change === "disable") memory.setEnabled(memory.snapshot(), false);
	else if (change === "directory") memory.setDirectory(memory.snapshot(), join(home, "other-memory"));
	else if (change === "cancel") { const aborted = h.session.abort(); release(); await aborted; }
	else if (change === "mode" || change === "driver") { const work = store.loadWork(h.cwd, id); store.saveWork(h.cwd, id, { ...work, settings: { ...settings, ...(change === "mode" ? { learning: "off" as const } : { driver: "model" as const }) } }); }
	else if (change === "closed") store.updateEntry(h.cwd, id, { open: false });
	else if (change === "dirty plan") h.state.dirty = true;
	else if (change === "step") store.saveWork(h.cwd, id, planPath(store.loadWork(h.cwd, id), undefined, 0, "New path during review", ["reason"], [{ title: "Apply reasoning", expectation: "answer" }]));
	else if (change === "evidence") { const work = store.loadWork(h.cwd, id); store.saveWork(h.cwd, id, { ...work, history: work.history!.map((entry) => entry.id === "reason" ? { ...entry, text: "A corrected reasoning statement" } : entry) }); }
	else if (change === "stop" || change === "deleted") { await h.session.prompt("/pair:stop"); if (change === "deleted") store.removeEntry(h.cwd, id); }
	else store.savePlan(h.cwd, id, { ...h.plan(), goal: "Changed during memory review" }, h.plan().revision);
	release(); await locked; await running; await h.turn(); assert.equal(memory.snapshot().observations.length, 0);
	if (change === "deleted") assert.equal(store.entryOf(h.cwd, id), undefined);
	assert.deepEqual(h.errors, []);
});
test("the real tool refuses another task's reasoning rather than injecting or saving it", async (t) => {
	const { h, id, memory } = await setup(t, true, true), work = store.loadWork(h.cwd, id);
	store.saveWork(h.cwd, id, { ...work, history: [...work.history!, { id: "other", time: 2, channel: "learn", task: "2", kind: "message", who: "You", text: "OTHER_TASK_PRIVATE_REASONING" }] });
	await h.say("Only this selected task", remember("wrong-task", { evidence: "other" }), []);
	assert.ok(h.result("wrong-task")?.isError); assert.equal(memory.snapshot().observations.length, 0);
	assert.doesNotMatch(h.state.contracts.at(-1)!, /OTHER_TASK_PRIVATE_REASONING|"id":"other"/); assert.deepEqual(h.errors, []);
});
test("aborting during proposal text input cancels the pending input and restores the prompt draft", async (t) => {
	const { h, memory } = await setup(t); h.state.editorText = "Keep this draft"; const running = start(h);
	await choose(h, 4); await until(() => h.nativeDock().includes("Memory summary"));
	await h.session.abort(); await running; await h.turn();
	assert.equal(memory.snapshot().observations.length, 0); assert.equal(h.state.editorText, "Keep this draft"); assert.deepEqual(h.errors, []);
});
test("memory consent is captured at request start; enabling during an old request cannot authorize it", async (t) => {
	const { h, memory } = await setup(t, false), blocked = h.block("release", remember()); h.state.script = [blocked.step, []]; const running = h.session.prompt("Old request"); await blocked.entered;
	memory.setEnabled(memory.snapshot(), true); blocked.release(); await running; await h.turn();
	assert.ok(h.result("remember")?.isError); assert.equal(memory.snapshot().observations.length, 0); assert.deepEqual(h.errors, []);
});
test("repeat-delivery deduplicates, fresh sessions need fresh review, and deleting the source lesson retains only compact observations", async (t) => {
	const { h, id, memory } = await setup(t); let running = start(h); await choose(h, 1); await running; await h.turn(); const original = memory.snapshot().observations[0], old = h.session.sessionFile!;
	await h.command(`/pair:start --session ${JSON.stringify({ id })}`); h.key(KEY.focus); h.key("l"); rmSync(old);
	running = start(h, {}, "again"); await choose(h, 1); await running; await h.turn(); assert.ok(!h.result("again")?.isError);
	assert.equal(memory.snapshot().observations.length, 1); assert.deepEqual(memory.snapshot().observations[0], original);
	store.removeEntry(h.cwd, id); assert.deepEqual(memory.snapshot().observations, [original]); assert.deepEqual(h.errors, []);
});
for (const kind of ["question", "code"] as const) test(`reviewing real saved ${kind} evidence preserves its outcome, assessment and waiting gate`, async (t) => {
	const { h, id, memory } = await setup(t); let work = planPath(store.loadWork(h.cwd, id), undefined, 0, "Apply actual reasoning", ["reason"], [{ title: "Apply bindings", expectation: kind === "question" ? "answer" : "code" }]);
	const step = currentStep(journeyFor(work))!; work = teachStep(work, undefined, 1, step.id, "Apply the binding distinction.");
	if (kind === "question") {
		work = questionStep(work, undefined, 2, step.id, { text: "Which binding changes?", correct: 0, options: [{ text: "Left", feedback: "Only the left name changes." }, { text: "Both", feedback: "The right is only read." }] });
		const check = currentStep(journeyFor(work))!.check!; work = submitAnswer(work, undefined, 3, step.id, check.id, check.options.find((o) => o.id !== check.correct)!.id);
	} else {
		const before = Buffer.from("before\n"), after = Buffer.from("after\n"), at = { path: "a.txt", start_line: 1, end_line: 1 };
		writeFileSync(join(h.cwd, "a.txt"), after);
		work.notes = addNote({}, { id: "guidance", kind: "guidance", ...at, text: "Rebind the name", files: ["a.txt"], baselines: { "a.txt": sha256(before) }, code: codeChunk(at, before, sha256(before)) }).notes;
		work = linkCode(work, undefined, 2, step.id, "guidance"); work = beginCode(work, undefined, 3, step.id, { "a.txt": { digest: sha256(after), text: after.toString() } });
		const attempt = currentStep(journeyFor(work))!.code!.attempts[0]; work = recordCode(work, undefined, 4, step.id, attempt.id, true, "Applied rebinding rather than mutation."); work = finishCode(work, undefined, 5, step.id, attempt.id, true);
	}
	store.saveWork(h.cwd, id, work); const before = structuredClone(work), evidence = memoryEvidence(work).find((e) => e.kind === kind)!;
	await h.say("Do not invent an outcome", remember("wrong-outcome", { evidence: evidence.id, kind, outcome: kind === "question" ? "demonstrated" : "difficulty" }), []);
	assert.ok(h.result("wrong-outcome")?.isError); assert.equal(memory.snapshot().observations.length, 0);
	const running = start(h, { evidence: evidence.id, kind, outcome: evidence.outcome }); await until(() => h.text().includes("? questions")); h.key("?");
	assert.doesNotMatch(h.text(), /Change interpretation/); h.key(KEY.down); h.key(KEY.enter); h.key(KEY.enter); await running; await h.turn();
	assert.ok(!h.result("remember")?.isError); assert.equal(memory.snapshot().observations[0].outcome, evidence.outcome); assert.equal(memory.snapshot().observations[0].assistance, "unknown");
	assert.deepEqual(store.loadWork(h.cwd, id).lesson, before.lesson); assert.deepEqual(store.loadWork(h.cwd, id).notes, before.notes);
	assert.doesNotMatch(JSON.stringify(memory.snapshot().observations), /a\.txt|before|after|Which binding changes/); assert.deepEqual(h.errors, []);
});
test("narrow/short memory review stays width-safe and keyboard-saveable", async (t) => {
	const { h, memory } = await setup(t); h.resize(16); const running = start(h); await until(() => h.text().includes("? questions")); h.key("?");
	for (const width of [38, 42, 64, 80, 130]) for (const line of h.draw(width)) assert.ok(visibleWidth(line) <= width, `${width}: ${line}`);
	h.key(KEY.down); h.key(KEY.enter); h.key(KEY.enter); await running; await h.turn(); assert.equal(memory.snapshot().observations.length, 1); assert.deepEqual(h.errors, []);
});
