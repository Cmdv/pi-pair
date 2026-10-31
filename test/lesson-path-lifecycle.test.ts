/** Real Pi requests and shared Learn persistence; no live model or editor. */
import assert from "node:assert/strict";
import { existsSync, rmSync } from "node:fs";
import { test } from "node:test";
import { withFileMutationQueue } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import { currentStep, journeyFor, planPath, reasoningFor, teachStep } from "../src/core/lesson.ts";
import { defaultSettings } from "../src/core/settings.ts";
import * as store from "../src/core/store.ts";
import { call, harness, KEY, until } from "./fixtures/shell.ts";

type Harness = Awaited<ReturnType<typeof harness>>;
const settings = { ...defaultSettings(), driver: "user" as const, learning: "lesson" as const };
const said = (text: string) => ({ type: "text", text });
const question = { label: "Reasoning", question: "What changes after assignment, and why?", options: ["The binding changes, not the old value", "The old value changes too"] };
async function open(h: Harness, id: string) {
	await h.command(`/pair:start --session ${JSON.stringify({ id })}`); h.key(KEY.focus); h.key("l");
}
async function setup(h: Harness, depth: "lesson" | "deep" = "lesson", attached = false) {
	const entry = store.createLesson(h.cwd, "Bindings", "Distinguish names from values", { ...settings, learning: depth }, attached ? "plan:flow" : undefined);
	await open(h, entry.id); return entry.id;
}
const work = (h: Harness, id: string) => store.loadWork(h.cwd, id);
const path = (h: Harness, id: string, task?: string) => journeyFor(work(h, id), task);
function plan(h: Harness, id: string, task?: string, expectation: "read" | "code" | "answer" = "read") {
	return async () => [call(`plan-${task ?? "0"}`, "pair_lesson", { action: "plan", basis: "Reasoning distinguishes the binding from the value", evidence: reasoningFor(work(h, id), task).map((entry) => entry.id).slice(-1),
		steps: [{ title: "Follow the binding", expectation }, { title: "Apply assignment", expectation: "code" }, { title: "Explain the result", expectation: "answer" }] })];
}
const teach = (id = "teach") => [call(id, "pair_lesson", { action: "teach", content: "A binding names a value. After reassignment, predict which name changes and why." })];
const toolResult = (h: Harness, id: string) => h.session.messages.find((item: any) => item.role === "toolResult" && item.toolCallId === id) as any;

test("Start asks an ungraded probe, then atomically saves a path and teaching; reading Next advances exactly once to a gated code step", async (t) => {
	const h = await harness(t, { seed: false }), id = await setup(h);
	assert.equal(h.state.contracts.length, 0); assert.equal(path(h, id), undefined);
	h.state.script = [[call("probe", "pair_ask", { purpose: "probe", questions: [question] })], plan(h, id), teach(), []];
	h.click("Start lesson", true);
	await until(() => h.text().includes("? questions"), "initial reasoning probe");
	assert.equal(path(h, id), undefined); assert.deepEqual(reasoningFor(work(h, id)), [], "Start action is not user reasoning");
	h.key("?"); assert.doesNotMatch(h.text(), /recommended|Correct|Incorrect/);
	h.click(question.options[0], true); h.click("Send answers");
	await until(() => !!currentStep(path(h, id))?.content && !h.session.isStreaming, "saved path and teaching"); await h.turn();
	const initial = structuredClone(path(h, id)!);
	assert.equal(initial.revision, 2); assert.equal(initial.position, 0); assert.equal(initial.steps.length, 3);
	assert.match(work(h, id).history!.find((item) => item.kind === "answer")!.text, /→ The binding changes/);
	assert.equal(work(h, id).history!.filter((item) => item.text === initial.steps[0].content).length, 1);
	assert.ok(h.state.tools.some((tools) => tools.includes("pair_lesson")));
	assert.match(h.state.contracts[0], /ungraded initial probes|a few targeted/);
	assert.ok(!toolResult(h, "plan-0")?.isError); assert.ok(!toolResult(h, "teach")?.isError);
	h.state.script = [teach("teach-code"), []]; h.key("e"); h.key("e");
	await until(() => path(h, id)?.position === 1 && !!currentStep(path(h, id))?.content && !h.session.isStreaming, "one explicit Next"); await h.turn();
	assert.equal(path(h, id)!.revision, 4); assert.deepEqual(path(h, id)!.steps[0], initial.steps[0]);
	h.key("e"); await h.turn(); assert.equal(path(h, id)!.position, 1);
	assert.deepEqual(work(h, id).progress, { "0": { started: true, outcome: "paused" } });
	h.key("t"); assert.match(h.text(), /→ current 2|Apply assignment/); assert.doesNotMatch(h.text(), /100%|mastered/);
	for (const rows of [12, 16, 30]) { h.resize(rows); for (const width of [38, 42, 64, 80, 130]) assert.ok(h.draw(width).every((line) => visibleWidth(line) === width)); }
	assert.deepEqual(h.errors, []);
});

test("the saved step, rationale and teaching resume without the original Pi file or replayed permissions", async (t) => {
	const h = await harness(t, { seed: false }), id = await setup(h);
	await h.say("A name points to a value; assignment changes the name.");
	await h.say("Use that reasoning to build the path", plan(h, id), teach(), []);
	const saved = structuredClone(path(h, id)), old = h.session.sessionFile!;
	await open(h, id); rmSync(old);
	assert.deepEqual(path(h, id), saved); assert.match(h.text(), /A binding names a value/);
	await h.say("Continue this step, do not restart it");
	assert.match(h.state.contracts.at(-1)!, /Follow the binding|Reasoning distinguishes/);
	assert.match(h.state.contracts.at(-1)!, /A binding names a value/);
	assert.deepEqual(path(h, id), saved); assert.deepEqual(h.errors, []);
});

test("Deep exposes only checked expectations and never unlocks Next from an answer or teaching prose", async (t) => {
	const h = await harness(t, { seed: false }), id = await setup(h, "deep");
	await h.say("My prediction: only the binding changes, because values are separate.", plan(h, id, undefined, "answer"), teach(), []);
	assert.equal(currentStep(path(h, id))!.expectation, "answer");
	assert.match(h.state.contracts.at(-1)!, /Deep probes foundations/);
	h.key("e"); await h.say("I agree and I am sure I passed", [said("Agreement is not assessment.")]);
	assert.equal(path(h, id)!.position, 0); assert.equal(path(h, id)!.revision, 2);
	assert.deepEqual(h.errors, []);
});

test("reading Next waits for idle and rechecks mode after the work queue, without a poisoned retry", async (t) => {
	const h = await harness(t, { seed: false }), id = await setup(h);
	await h.say("A binding names a separate value.", plan(h, id), teach(), []);
	const original = structuredClone(path(h, id)), block = h.block("abort");
	h.state.script = [block.step]; const running = h.session.prompt("Hold this discussion open"); await block.entered;
	h.key("e"); assert.deepEqual(path(h, id), original);
	await h.session.abort(); await running; await h.turn();
	let entered!: () => void, release!: () => void;
	const acquired = new Promise<void>((resolve) => { entered = resolve; }), held = new Promise<void>((resolve) => { release = resolve; });
	t.after(() => release());
	const locked = withFileMutationQueue(store.workFileOf(h.cwd, id), async () => { entered(); await held; }); await acquired;
	h.key("e"); store.saveWork(h.cwd, id, { ...work(h, id), settings: { ...settings, learning: "off" } });
	release(); await locked; await h.turn(); assert.deepEqual(path(h, id), original);
	store.saveWork(h.cwd, id, { ...work(h, id), settings });
	h.state.script = [teach("retry-teach"), []]; h.click("Next", true);
	await until(() => path(h, id)?.position === 1 && !!currentStep(path(h, id))?.content && !h.session.isStreaming, "safe reading retry"); await h.turn();
	assert.equal(path(h, id)!.position, 1); assert.deepEqual(h.errors, []);
});

test("skipped probes cannot seed a path or silently reopen the question", async (t) => {
	const h = await harness(t, { seed: false }), id = await setup(h);
	h.state.script = [[call("skip-probe", "pair_ask", { purpose: "probe", questions: [question] })], plan(h, id), []];
	const running = h.session.prompt("Please first check what I understand");
	await until(() => h.text().includes("? questions")); h.key("?"); h.key(KEY.esc); await running; await h.turn();
	assert.equal(path(h, id), undefined);
	assert.match(work(h, id).history!.find((item) => item.kind === "answer")!.text, /Skipped/);
	assert.ok(toolResult(h, "plan-0")?.isError); assert.doesNotMatch(h.text(), /\? questions/);
	assert.deepEqual(h.errors, []);
});

test("probe recommendations and ordinary/non-lesson requests cannot acquire lesson authority", async (t) => {
	const h = await harness(t, { seed: false }), id = await setup(h);
	await h.say("Probe without suggesting an answer", [call("leading", "pair_ask", { purpose: "probe", questions: [{ ...question, recommended: 0 }] })]);
	assert.ok(toolResult(h, "leading")?.isError); assert.ok(!work(h, id).history?.some((item) => item.kind === "question"));
	h.key("c");
	await h.say("Ordinary chat must not write the lesson", [call("ordinary", "pair_lesson", { action: "teach", content: "Fake" })]);
	assert.ok(toolResult(h, "ordinary")?.isError); assert.ok(!h.state.tools.at(-1)!.includes("pair_lesson")); assert.equal(path(h, id), undefined);
	h.key("l");
	for (const patch of [{ learning: "off" }, { learning: "explain" }, { driver: "model" }]) {
		store.saveWork(h.cwd, id, { ...work(h, id), settings: { ...settings, ...patch } } as ReturnType<typeof work>);
		await h.say("Do not activate learning here", [call(`paused-${JSON.stringify(patch)}`, "pair_lesson", { action: "teach", content: "Fake" })]);
		assert.ok(!h.state.tools.at(-1)!.includes("pair_lesson")); assert.equal(path(h, id), undefined);
	}
	const ordinaryWork = store.createWork(h.cwd, "Profile only");
	store.saveWork(h.cwd, ordinaryWork.id, { ...work(h, ordinaryWork.id), settings, styleChosen: true }); await open(h, ordinaryWork.id);
	await h.say("A Work profile is not a saved lesson", [call("work-only", "pair_lesson", { action: "teach", content: "Fake" })]);
	assert.ok(toolResult(h, "work-only")?.isError); assert.ok(!h.state.tools.at(-1)!.includes("pair_lesson"));
	assert.deepEqual(h.errors, []);
});

test("attached task paths and evidence stay separate and never change plan approvals or completion", async (t) => {
	const h = await harness(t, { place: "plan" }), id = await setup(h, "lesson", true), before = structuredClone(h.plan());
	await h.say("TASK_ONE_REASONING: a binding changes.", plan(h, id, "1"), teach(), []);
	const first = structuredClone(path(h, id, "1"));
	h.key("u"); h.click("2  Second", true); await h.turn();
	assert.equal(path(h, id, "2"), undefined);
	await h.say("TASK_TWO_REASONING: the value remains separate.", plan(h, id, "2", "answer"), teach("teach-task2"), []);
	assert.doesNotMatch(h.state.contracts.at(-1)!, /TASK_ONE_REASONING/);
	assert.ok(path(h, id, "2")); assert.deepEqual(path(h, id, "1"), first);
	assert.deepEqual(h.plan(), before); assert.deepEqual(h.errors, []);
});

for (const change of ["stale", "mode", "closed", "cancel", "deleted", "plan"] as const) test(`a queued lesson save refuses ${change} state without a late path or teaching write`, async (t) => {
	let release!: () => void, entered!: () => void;
	const acquired = new Promise<void>((resolve) => { entered = resolve; });
	const held = new Promise<void>((resolve) => { release = resolve; }); t.after(() => release());
	let id = "", once = false;
	const h = await harness(t, { seed: change === "plan", place: "plan", extensions: [(pi) => {
		pi.on("tool_execution_start", async (event, ctx) => {
			if (event.toolName !== "pair_lesson" || once) return; once = true;
			void withFileMutationQueue(store.workFileOf(ctx.cwd, id), async () => { entered(); await held; });
			await acquired;
		});
	}] }); id = await setup(h, "lesson", change === "plan");
	const task = change === "plan" ? "1" : undefined;
	h.state.script = [plan(h, id, task), []]; const running = h.session.prompt("The binding changes, not the old value.");
	await acquired;
	let expected = undefined;
	if (change === "stale") {
		const base = work(h, id), planned = planPath(base, undefined, 0, "Newer external path", reasoningFor(base).map((entry) => entry.id), [{ title: "Newer step", expectation: "answer" }]);
		const next = teachStep(planned, undefined, 1, currentStep(journeyFor(planned))!.id, "Newer teaching"); store.saveWork(h.cwd, id, next); expected = journeyFor(next);
	} else if (change === "mode") store.saveWork(h.cwd, id, { ...work(h, id), settings: { ...settings, learning: "off" } });
	else if (change === "closed") store.updateEntry(h.cwd, id, { open: false });
	// Public deletion requires an idle/stopped owner; retire it before removing its Pair data.
	else if (change === "deleted") { await h.session.prompt("/pair:stop"); store.removeEntry(h.cwd, id); }
	else if (change === "plan") store.savePlan(h.cwd, id, { ...h.plan(), goal: "Changed while queued" }, h.plan().revision);
	const aborting = change === "cancel" ? h.session.abort() : Promise.resolve();
	release(); await aborting; await running; await h.turn();
	if (change === "deleted") { assert.equal(store.entryOf(h.cwd, id), undefined); assert.equal(existsSync(store.dirOf(h.cwd, id)), false); }
	else { assert.deepEqual(path(h, id, task), expected); assert.ok(!work(h, id).history!.some((item) => item.text.startsWith("Learning path:"))); }
	assert.deepEqual(h.errors, []);
});
