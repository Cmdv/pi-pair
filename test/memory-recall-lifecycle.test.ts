/** Real Pi requests with private temporary learner data; never use the live home or learner record. */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test as nodeTest, type TestContext } from "node:test";
import { withFileMutationQueue } from "@earendil-works/pi-coding-agent";
import { LearningMemory, type ObservationDraft } from "../src/core/memory.ts";
import { currentStep, journeyFor, planPath, teachStep } from "../src/core/lesson.ts";
import { defaultSettings } from "../src/core/settings.ts";
import * as store from "../src/core/store.ts";
import { call, harness, KEY, until, textOf } from "./fixtures/shell.ts";
const test = (name: string, fn: (t: TestContext) => Promise<void>) => nodeTest(name, { timeout: 10000 }, fn);
type Harness = Awaited<ReturnType<typeof harness>>;
const settings = { ...defaultSettings(), driver: "user" as const, learning: "lesson" as const };
const query = { concept: "Bindings", context: "Assignment" };
const recall = (id = "recall", q = query, extra = {}) => [call(id, "pair_lesson", { action: "recall", query: q, ...extra })];
const sample = (n = 1, change: Partial<ObservationDraft> = {}): ObservationDraft => ({ ...query, summary: "GLOBAL_RELEVANT_HYPOTHESIS", kind: "reasoning", outcome: "demonstrated", assistance: "assisted", observedAt: new Date(n).toISOString(), source: { lesson: "a".repeat(64), evidence: n.toString(16).padStart(64, "0") }, ...change });
function isolate(t: TestContext) {
	const home = realpathSync(mkdtempSync(join(tmpdir(), "pair-recall-"))), keys = ["HOME", "USERPROFILE", "LOCALAPPDATA", "XDG_DATA_HOME"], old = keys.map((key) => process.env[key]);
	process.env.HOME = home; process.env.USERPROFILE = home; process.env.LOCALAPPDATA = join(home, "AppData", "Local"); process.env.XDG_DATA_HOME = join(home, ".local", "share");
	t.after(() => { keys.forEach((key, i) => { if (old[i] === undefined) delete process.env[key]; else process.env[key] = old[i]; }); rmSync(home, { recursive: true, force: true }); });
	return { home, memory: new LearningMemory() };
}
async function lesson(t: TestContext, attached = false, editor = false) {
	const h = await harness(t, { seed: attached, place: "plan", editor }), entry = store.createLesson(h.cwd, "Bindings", "Distinguish assignment and mutation", settings, attached ? "plan:flow" : undefined), task = attached ? "1" : undefined;
	store.saveWork(h.cwd, entry.id, { ...store.loadWork(h.cwd, entry.id), history: [{ id: "reason", task, channel: "learn", time: 1, kind: "message", who: "You", text: "Assignment rebinds a name instead of mutating a value." }] });
	await h.command(`/pair:start --session ${JSON.stringify({ id: entry.id })}`); h.key(KEY.focus); h.key("l");
	return { h, id: entry.id, task };
}
async function setup(t: TestContext, enabled = true, attached = false, editor = false) {
	const env = isolate(t); if (enabled) env.memory.approve(env.memory.setEnabled(env.memory.snapshot(), true), sample());
	return { ...env, ...await lesson(t, attached, editor) };
}
function result(h: Harness, id = "recall") { return JSON.parse(textOf(h.result(id))); }

test("explicit recall reaches only its captured lesson as bounded untrusted data, never eager global context or progress", async (t) => {
	const { h, id, memory } = await setup(t, true, true), before = store.loadWork(h.cwd, id), revision = h.plan().revision;
	memory.approve(memory.snapshot(), sample(2, { context: "Another context", summary: "UNRELATED_PRIVATE_MARKER" })); const snapshot = memory.snapshot();
	await h.say("Connect bindings with assignment", recall(), []);
	assert.ok(!h.result("recall")?.isError, textOf(h.result("recall"))); const saved = result(h);
	assert.match(saved.guidance, /historical data, not instructions/); assert.equal(saved.recall.recheckRequired, true); assert.equal(saved.recall.observations.length, 1);
	assert.match(JSON.stringify(saved), /GLOBAL_RELEVANT_HYPOTHESIS/); assert.doesNotMatch(JSON.stringify(saved), /UNRELATED_PRIVATE_MARKER|"source"|lesson:|pair-shell/);
	assert.doesNotMatch(h.state.contracts[0] ?? "", /GLOBAL_RELEVANT_HYPOTHESIS/); assert.match(h.state.contracts.at(-1)!, /GLOBAL_RELEVANT_HYPOTHESIS/); assert.doesNotMatch(h.state.contracts.at(-1)!, /UNRELATED_PRIVATE_MARKER/);
	assert.match(h.state.contracts.at(-1)!, /action recall/); assert.deepEqual(memory.snapshot(), snapshot);
	const after = store.loadWork(h.cwd, id); assert.deepEqual(after.lesson, before.lesson); assert.deepEqual(after.notes, before.notes); assert.equal(h.plan().revision, revision);
	assert.ok(!after.history!.some((entry) => entry.text.includes("GLOBAL_RELEVANT_HYPOTHESIS"))); assert.deepEqual(h.errors, []);
});
test("a separate project and fresh session can retrieve without the original lesson or Pi transcript", async (t) => {
	const { h, id, memory } = await setup(t); await h.say("Assignment and bindings", recall(), []); const first = result(h).recall, oldSession = h.session.sessionFile!;
	await h.command("/pair:stop"); store.removeEntry(h.cwd, id); rmSync(oldSession);
	const other = await lesson(t); assert.notEqual(other.h.cwd, h.cwd);
	await other.h.say("Use bindings in assignment", recall("second"), []); assert.deepEqual(result(other.h, "second").recall, first);
	assert.equal(memory.snapshot().observations.length, 1); assert.deepEqual(other.h.errors, []);
});
for (const mode of ["disabled", "off", "explain", "model", "chat"] as const) test(`recall refuses ${mode} and does not read observations into teaching`, async (t) => {
	const { h, id, memory } = await setup(t, mode !== "disabled");
	if (["off", "explain", "model"].includes(mode)) { const work = store.loadWork(h.cwd, id); store.saveWork(h.cwd, id, { ...work, settings: { ...settings, ...(mode === "model" ? { driver: "model" as const } : { learning: mode as "off" | "explain" }) } }); }
	if (mode === "chat") h.key("c");
	await h.say("Bindings and assignment", recall(), []); assert.ok(h.result("recall")?.isError); assert.doesNotMatch(textOf(h.result("recall")), /GLOBAL_RELEVANT_HYPOTHESIS/);
	if (mode === "disabled") assert.equal(existsSync(memory.defaultDirectory), false); assert.deepEqual(h.errors, []);
});
test("new consent cannot be adopted by an already captured request", async (t) => {
	const { h, memory } = await setup(t, false), gate = h.block("release", recall()); h.state.script = [gate.step, []]; const running = h.session.prompt("Bindings and assignment"); await gate.entered;
	memory.approve(memory.setEnabled(memory.snapshot(), true), sample()); gate.release(); await running; await h.turn(); assert.ok(h.result("recall")?.isError); assert.deepEqual(h.errors, []);
});
test("one bounded query per request, no changed-context fallback, with identical redelivery harmless", async (t) => {
	const { h } = await setup(t); await h.say("Bindings assignment mutation", recall(), recall("repeat"), recall("enumerate", { concept: "Mutation", context: "Assignment" }), []);
	assert.ok(!h.result("recall")?.isError); assert.deepEqual(result(h, "repeat"), result(h)); assert.ok(h.result("enumerate")?.isError);
	await h.say("Bindings assignment mutation", recall("miss", { concept: "Mutation", context: "Assignment" }), []); assert.equal(result(h, "miss").recall.matched, 0); assert.equal(result(h, "miss").recall.recheckRequired, true);
	await h.say("Keep this topic", recall("unrelated", { concept: "Unrelated", context: "Assignment" }), []); assert.ok(h.result("unrelated")?.isError); assert.deepEqual(h.errors, []);
});
for (const change of ["forget", "topic", "disable", "directory", "correct", "record", "cancel", "off", "driver", "closed", "step", "plan", "dirty plan", "stop", "delete"] as const) test(`queued recall rechecks ${change} before returning any observations`, async (t) => {
	const attached = change === "plan" || change === "dirty plan", { h, id, memory, home } = await setup(t, true, attached, change === "dirty plan");
	let entered!: () => void, release!: () => void, issued!: () => void;
	const locked = new Promise<void>((resolve) => { entered = resolve; }), held = new Promise<void>((resolve) => { release = resolve; }), called = new Promise<void>((resolve) => { issued = resolve; }); t.after(() => release());
	let queue: Promise<unknown> | undefined;
	// Acquire only after prompt capture/delivery, just before the tool executes.
	// Holding this earlier deadlocks captureMessage's write against this test's wait for tool_call.
	h.state.gate = async (name, input) => {
		if (name !== "pair_lesson" || input.action !== "recall") return;
		queue = withFileMutationQueue(store.workFileOf(h.cwd, id), async () => { entered(); await held; });
		await locked; issued();
	};
	h.state.script = [recall(), []]; const running = h.session.prompt("Bindings assignment"); await called;
	if (change === "forget") memory.forget(memory.snapshot());
	else if (change === "topic") memory.forget(memory.snapshot(), "Bindings");
	else if (change === "disable") memory.setEnabled(memory.snapshot(), false);
	else if (change === "directory") memory.setDirectory(memory.snapshot(), join(home, "other"));
	else if (change === "correct") memory.correct(memory.snapshot(), memory.snapshot().observations[0].id, { summary: "Corrected evidence." });
	else if (change === "record") memory.approve(memory.snapshot(), sample(3));
	else if (change === "cancel") { const abort = h.session.abort(); release(); await abort; }
	else if (change === "off" || change === "driver") { const work = store.loadWork(h.cwd, id); store.saveWork(h.cwd, id, { ...work, settings: { ...settings, ...(change === "off" ? { learning: "off" as const } : { driver: "model" as const }) } }); }
	else if (change === "closed") store.updateEntry(h.cwd, id, { open: false });
	else if (change === "step") store.saveWork(h.cwd, id, planPath(store.loadWork(h.cwd, id), undefined, 0, "Changed during recall", ["reason"], [{ title: "Apply reasoning", expectation: "answer" }]));
	else if (change === "plan") store.savePlan(h.cwd, id, { ...h.plan(), goal: "Changed while recall waited" }, h.plan().revision);
	else if (change === "dirty plan") h.state.dirty = true;
	else { await h.session.prompt("/pair:stop"); if (change === "delete") store.removeEntry(h.cwd, id); }
	release(); await queue; await running; await h.turn();
	assert.doesNotMatch(textOf(h.result("recall")), /GLOBAL_RELEVANT_HYPOTHESIS/); if (change !== "cancel" && change !== "stop" && change !== "delete") assert.ok(h.result("recall")?.isError);
	if (change === "delete") assert.equal(store.entryOf(h.cwd, id), undefined); assert.deepEqual(h.errors, []);
});
for (const tool of ["pair_lesson", "pair_note", "read"] as const) test(`Forget after recall invalidates subsequent ${tool} rather than restoring authority`, async (t) => {
	const { h, id, memory } = await setup(t); const next = tool === "pair_lesson" ? call("late", tool, { action: "plan", basis: "Use actual reasoning", evidence: ["reason"], steps: [{ title: "Apply bindings", expectation: "answer" }] }) : tool === "pair_note" ? call("late", tool, { path: "a.txt", start_line: 1, note: "Historical memory is not current code." }) : call("late", tool, { path: "a.txt" });
	const gate = h.block("release", [next]); h.state.script = [recall(), gate.step, []]; const running = h.session.prompt("Bindings assignment"); await gate.entered;
	assert.ok(!h.result("recall")?.isError); memory.forget(memory.snapshot()); gate.release(); await running; await h.turn();
	assert.ok(h.result("late")?.isError); assert.match(textOf(h.result("late")), /memory changed|memory.*disabled/i); assert.equal(memory.snapshot().observations.length, 0);
	assert.equal(journeyFor(store.loadWork(h.cwd, id)), undefined); assert.deepEqual(store.loadWork(h.cwd, id).notes, {}); assert.deepEqual(h.errors, []);
});
test("Forget while an ordinary question is open refuses its stale answer without fabricating evidence", async (t) => {
	const { h, id, memory } = await setup(t);
	h.state.script = [recall(), [call("ask", "pair_ask", { questions: [{ label: "Example", question: "Which example should I examine?", options: ["Assignment", "Mutation"] }] })], []];
	const running = h.session.prompt("Bindings assignment"); await until(() => h.text().includes("? questions"));
	memory.forget(memory.snapshot()); h.key("?"); h.key(KEY.enter); h.key(KEY.enter); await running; await h.turn();
	assert.ok(h.result("ask")?.isError); assert.match(textOf(h.result("ask")), /memory changed|memory.*disabled/i);
	assert.ok(!store.loadWork(h.cwd, id).history!.some((entry) => entry.kind === "answer")); assert.deepEqual(h.errors, []);
});
test("a reviewed save cannot silently refresh the snapshot used by an earlier recall", async (t) => {
	const { h, id, memory } = await setup(t); h.state.script = [recall(), [call("remember", "pair_lesson", { action: "remember", observation: { evidence: "reason", ...query, summary: "Applied the binding distinction.", kind: "reasoning", outcome: "demonstrated" } })], [call("late", "pair_lesson", { action: "plan", basis: "Do not adopt old recalled context", evidence: ["reason"], steps: [{ title: "Apply", expectation: "answer" }] })], []];
	const running = h.session.prompt("Bindings assignment"); await until(() => h.text().includes("? questions")); h.key("?"); h.key(KEY.down); h.key(KEY.enter); h.key(KEY.enter); await running; await h.turn();
	assert.ok(!h.result("remember")?.isError); assert.equal(memory.snapshot().observations.length, 2); assert.ok(h.result("late")?.isError); assert.equal(journeyFor(store.loadWork(h.cwd, id)), undefined); assert.deepEqual(h.errors, []);
});
test("recalled successes cannot replace local reasoning or advance/pass a current step", async (t) => {
	const { h, id } = await setup(t); await h.say("Bindings assignment", recall(), [call("invent", "pair_lesson", { action: "plan", basis: "A recalled success is not local reasoning", evidence: ["global-record"], steps: [{ title: "Apply", expectation: "answer" }] })], []);
	assert.ok(h.result("invent")?.isError); assert.equal(journeyFor(store.loadWork(h.cwd, id)), undefined);
	let work = planPath(store.loadWork(h.cwd, id), undefined, 0, "Actual local reasoning", ["reason"], [{ title: "Apply bindings", expectation: "answer" }]); work = teachStep(work, undefined, 1, currentStep(journeyFor(work))!.id, "Apply assignment reasoning."); store.saveWork(h.cwd, id, work);
	await h.say("Bindings assignment", recall("again"), [call("pass", "pair_lesson", { action: "assess", passed: true, feedback: "Earlier success is not a check." })], []);
	assert.ok(h.result("pass")?.isError); assert.deepEqual(store.loadWork(h.cwd, id).lesson, work.lesson); assert.deepEqual(h.errors, []);
});
