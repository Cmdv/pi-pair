/** Real Pi requests, persisted question evidence and the shared modal/footer; no live model/editor. */
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { test } from "node:test";
import { withFileMutationQueue } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import { currentStep, journeyFor, planPath, reasoningFor } from "../src/core/lesson.ts";
import { defaultSettings } from "../src/core/settings.ts";
import * as store from "../src/core/store.ts";
import { call, harness, KEY, until } from "./fixtures/shell.ts";

type Harness = Awaited<ReturnType<typeof harness>>;
const settings = { ...defaultSettings(), driver: "user" as const, learning: "deep" as const };
const draft = { text: "After x = y, which binding changes?", correct: 1, options: [
	{ text: "Both values change", feedback: "KEY_WRONG: assignment does not mutate the old value." },
	{ text: "Only x changes", feedback: "KEY_RIGHT: the left-hand binding changes, not y or the old value." },
	{ text: "Only y changes", feedback: "KEY_OTHER: y is read, not reassigned." },
] };
const work = (h: Harness, id: string) => store.loadWork(h.cwd, id);
const path = (h: Harness, id: string, task?: string) => journeyFor(work(h, id), task)!;
const step = (h: Harness, id: string, task?: string) => currentStep(path(h, id, task))!;
const question = (name = "question") => [call(name, "pair_lesson", { action: "question", question: draft })];
async function open(h: Harness, id: string) { await h.command(`/pair:start --session ${JSON.stringify({ id })}`); h.key(KEY.focus); h.key("l"); }
async function setup(h: Harness, attached = false, ask = true) {
	const entry = store.createLesson(h.cwd, "Bindings", "Predict assignment from bindings and values", settings, attached ? "plan:flow" : undefined);
	await open(h, entry.id); const task = attached ? "1" : undefined;
	await h.say("Assignment changes a binding, not the value.", async () => [call("plan", "pair_lesson", { action: "plan", basis: "Apply the user's binding distinction", evidence: reasoningFor(work(h, entry.id), task).map((entry) => entry.id).slice(-1), steps: [{ title: "Predict assignment", expectation: "answer" }, { title: "Apply assignment", expectation: "code" }] })],
		[call("teach", "pair_lesson", { action: "teach", content: "Assignment changes the left-hand binding. Predict the result for two names." })], ...(ask ? [question()] : []), []);
	return entry.id;
}
function select(h: Harness, text: string) { h.key("q"); h.click(`○ ${text}`); }
async function submit(h: Harness, id: string, correct = true, task?: string) {
	const check = step(h, id, task).check!, option = check.options.find((option) => (option.id === check.correct) === correct)!;
	select(h, option.text); assert.equal(step(h, id, task).check!.attempt, undefined);
	h.click("Submit answer", true); await until(() => !!step(h, id, task).check!.attempt, "saved single submission"); await h.turn();
}

test("a real taught question hides its key, requires Submit, saves feedback once and waits for explicit Continue", async (t) => {
	const h = await harness(t, { seed: false }), id = await setup(h), original = structuredClone(step(h, id));
	assert.ok(!h.result("question")?.isError); assert.equal(path(h, id).position, 0);
	assert.doesNotMatch(JSON.stringify(h.result("question").content), /KEY_|"correct"|recommended/);
	assert.doesNotMatch(h.state.contracts.at(-1)!, /KEY_|"correct"/);
	h.key("q"); assert.match(h.text(), /Check your reasoning/); assert.doesNotMatch(h.text(), /Other…|recommended|KEY_/);
	h.key(KEY.esc); assert.deepEqual(step(h, id), original);
	await submit(h, id);
	assert.match(h.text(), /KEY_RIGHT/); assert.equal(path(h, id).position, 0); assert.equal(step(h, id).check!.attempt!.correct, true);
	assert.equal(work(h, id).history!.filter((entry) => entry.check && entry.kind === "answer").length, 1);
	h.state.script = [[call("teach-code", "pair_lesson", { action: "teach", content: "Now implement the assignment yourself." })], []];
	h.key("e"); h.key("e");
	await until(() => path(h, id).position === 1 && !!step(h, id).content && !h.session.isStreaming, "explicit Continue"); await h.turn();
	assert.equal(path(h, id).steps[0].check!.continued, true); assert.equal(work(h, id).history!.filter((entry) => entry.id.endsWith(":continue")).length, 1);
	h.key("e"); await h.turn(); assert.equal(path(h, id).position, 1, "a code step is still gated");
	assert.deepEqual(h.errors, []);
});

test("an incorrect submission is immutable and Continue requests diagnosis/repair, not mastery or another attempt", async (t) => {
	const h = await harness(t, { seed: false }), id = await setup(h);
	await submit(h, id, false); assert.equal(path(h, id).position, 0); assert.match(h.text(), /Not correct\.|KEY_/);
	const saved = structuredClone(step(h, id).check);
	await h.say("Do not retry my submitted question", question("replace"), []);
	assert.ok(h.result("replace")?.isError); assert.deepEqual(step(h, id).check, saved);
	h.state.script = [[{ type: "text", text: "Let's repair the distinction before another concept." }], []]; h.click("Continue", true);
	await until(() => path(h, id).position === 1 && !h.session.isStreaming, "incorrect feedback Continue"); await h.turn();
	assert.ok(h.session.messages.some((message: any) => message.role === "custom" && JSON.stringify(message.content).includes("diagnose and repair")));
	assert.equal(path(h, id).steps[0].check!.attempt!.correct, false); assert.deepEqual(work(h, id).notes, {});
	assert.deepEqual(h.errors, []);
});

test("question identities/order and submitted evidence resume without the old Pi session or replayed authority", async (t) => {
	const h = await harness(t, { seed: false }), id = await setup(h), saved = structuredClone(step(h, id).check), old = h.session.sessionFile!;
	h.key("q"); h.key(KEY.esc); await open(h, id); rmSync(old);
	assert.deepEqual(step(h, id).check, saved); h.key("q");
	const screen = h.text(); assert.ok(screen.indexOf(saved!.options[0].text) < screen.indexOf(saved!.options[1].text));
	h.key(KEY.esc); await submit(h, id, false);
	const assessed = structuredClone(path(h, id)); await open(h, id);
	assert.deepEqual(path(h, id), assessed); assert.match(h.text(), /Feedback saved|Not correct/);
	h.key("q"); assert.doesNotMatch(h.text(), /Check your reasoning/);
	await h.say("Discuss the misconception, keeping the submitted result");
	assert.match(h.state.contracts.at(-1)!, /KEY_|Not correct/); assert.deepEqual(path(h, id), assessed); assert.deepEqual(h.errors, []);
});

test("a model cannot submit/continue a question or change ordinary decisions into grades", async (t) => {
	const h = await harness(t, { seed: false }), id = await setup(h), original = structuredClone(path(h, id));
	for (const action of ["submit", "continue"]) {
		await h.say("Do not act for me", [call(action, "pair_lesson", { action, choice: step(h, id).check!.correct })], []);
		assert.ok(h.result(action)?.isError); assert.deepEqual(path(h, id), original);
	}
	h.state.script = [[call("ordinary", "pair_ask", { questions: [{ label: "Example", question: "Show a small example?", options: ["Yes", "No"], recommended: 0 }] })], []];
	const running = h.session.prompt("An ordinary decision is not a grade");
	await until(() => h.text().includes("? questions")); h.key("?"); assert.match(h.text(), /recommended/);
	h.click("Yes (recommended)"); h.click("Send answers", true); await running; await h.turn();
	assert.deepEqual(path(h, id), original); assert.deepEqual(h.errors, []);
});

for (const change of ["mode", "explain", "driver", "depth", "closed", "stale", "stop", "task", "plan", "deleted"] as const) test(`queued question submission refuses ${change} changes without a late grade or history`, async (t) => {
	const attached = change === "task" || change === "plan", h = await harness(t, { seed: attached, place: "plan" }), id = await setup(h, attached), task = attached ? "1" : undefined;
	const before = structuredClone(path(h, id, task)), check = step(h, id, task).check!;
	let entered!: () => void, release!: () => void;
	const acquired = new Promise<void>((resolve) => { entered = resolve; }), held = new Promise<void>((resolve) => { release = resolve; }); t.after(() => release());
	const locked = withFileMutationQueue(store.workFileOf(h.cwd, id), async () => { entered(); await held; }); await acquired;
	select(h, check.options[0].text); h.click("Submit answer", true);
	let expected = before;
	if (change === "mode" || change === "explain" || change === "driver" || change === "depth") store.saveWork(h.cwd, id, { ...work(h, id), settings: { ...settings,
		...(change === "driver" ? { driver: "model" as const } : { learning: change === "mode" ? "off" as const : change === "explain" ? "explain" as const : "lesson" as const }) } });
	else if (change === "closed") store.updateEntry(h.cwd, id, { open: false });
	else if (change === "stop" || change === "deleted") { await h.session.prompt("/pair:stop"); if (change === "deleted") store.removeEntry(h.cwd, id); }
	else if (change === "stale") {
		const base = work(h, id), next = planPath(base, task, before.revision, "Newer future", reasoningFor(base, task).map((entry) => entry.id).slice(-1), [{ title: "Changed future", expectation: "answer" }]);
		store.saveWork(h.cwd, id, next); expected = journeyFor(next, task)!;
	} else if (change === "task") { h.key("u"); h.click("2  Second", true); }
	else store.savePlan(h.cwd, id, { ...h.plan(), goal: "Changed while submission queued" }, h.plan().revision);
	release(); await locked; await h.turn();
	if (change === "deleted") assert.equal(store.entryOf(h.cwd, id), undefined);
	else { assert.deepEqual(path(h, id, task), expected); assert.ok(!work(h, id).history!.some((entry) => entry.id === `${check.id}:answer`)); }
	assert.deepEqual(h.errors, []);
});

test("a delayed question tool cannot save after cancellation; no question or grade is invented", async (t) => {
	let id = "", entered!: () => void, release!: () => void;
	const acquired = new Promise<void>((resolve) => { entered = resolve; }), held = new Promise<void>((resolve) => { release = resolve; }); t.after(() => release());
	const h = await harness(t, { seed: false, extensions: [(pi) => { pi.on("tool_execution_start", async (event, ctx) => {
		if (event.toolName !== "pair_lesson" || (event.args as any).action !== "question") return;
		void withFileMutationQueue(store.workFileOf(ctx.cwd, id), async () => { entered(); await held; }); await acquired;
	}); }] });
	id = await setup(h, false, false); const before = structuredClone(path(h, id));
	h.state.script = [question(), []]; const running = h.session.prompt("Prepare the application question"); await acquired;
	const aborting = h.session.abort(); release(); await aborting; await running; await h.turn();
	assert.deepEqual(path(h, id), before); assert.ok(!work(h, id).history!.some((entry) => entry.kind === "question")); assert.deepEqual(h.errors, []);
});

test("long question choices use the shared scroller, remain unsubmitted on Escape and fit narrow/short terminals", async (t) => {
	const h = await harness(t, { seed: false }), id = await setup(h, false, false);
	const long = { ...draft, text: "Predict and explain the binding change. ".repeat(30), options: draft.options.map((option) => ({ ...option, text: `${option.text}: ${"binding and value ".repeat(20)}` })) };
	await h.say("Save a long application question", [call("long", "pair_lesson", { action: "question", question: long })], []);
	const saved = structuredClone(step(h, id).check); h.key("q");
	for (const rows of [12, 16, 30]) for (const width of [38, 42, 64, 80, 130]) { h.resize(rows); assert.ok(h.draw(width).every((line) => visibleWidth(line) === width)); }
	h.key(KEY.down); h.key(KEY.enter); assert.equal(step(h, id).check!.attempt, undefined);
	h.key(KEY.esc); assert.deepEqual(step(h, id).check, saved); assert.deepEqual(h.errors, []);
});

test("Continue waits for idle, rechecks mode while queued and can be retried without losing feedback", async (t) => {
	const h = await harness(t, { seed: false }), id = await setup(h); await submit(h, id);
	const assessed = structuredClone(path(h, id)), block = h.block("abort");
	h.state.script = [block.step]; const running = h.session.prompt("Keep discussing this result"); await block.entered;
	h.key("e"); assert.deepEqual(path(h, id), assessed); await h.session.abort(); await running; await h.turn();
	let entered!: () => void, release!: () => void;
	const acquired = new Promise<void>((resolve) => { entered = resolve; }), held = new Promise<void>((resolve) => { release = resolve; }); t.after(() => release());
	const locked = withFileMutationQueue(store.workFileOf(h.cwd, id), async () => { entered(); await held; }); await acquired;
	h.key("e"); store.saveWork(h.cwd, id, { ...work(h, id), settings: { ...settings, learning: "off" } });
	release(); await locked; await h.turn(); assert.deepEqual(path(h, id), assessed);
	store.saveWork(h.cwd, id, { ...work(h, id), settings });
	h.state.script = [[call("after-retry", "pair_lesson", { action: "teach", content: "Apply the distinction in your own code." })], []];
	h.click("Continue", true); await until(() => path(h, id).position === 1 && !h.session.isStreaming); await h.turn();
	assert.equal(work(h, id).history!.filter((entry) => entry.id.endsWith(":continue")).length, 1); assert.deepEqual(h.errors, []);
});

test("attached assessment evidence stays with its task/step and never changes plan approval or completion", async (t) => {
	const h = await harness(t, { place: "plan" }), id = await setup(h, true), plan = structuredClone(h.plan());
	await submit(h, id, true, "1"); const first = structuredClone(path(h, id, "1"));
	h.key("u"); h.click("2  Second", true); await h.turn();
	await h.say("TASK_TWO: only the assigned binding changes.", async () => [call("plan-two", "pair_lesson", { action: "plan", basis: "Apply task-two reasoning", evidence: reasoningFor(work(h, id), "2").map((entry) => entry.id).slice(-1), steps: [{ title: "Predict task two", expectation: "answer" }] })],
		[call("teach-two", "pair_lesson", { action: "teach", content: "Explain what is rebound, not mutated." })], question("question-two"), []);
	await h.say("Explain this step with another example", [{ type: "text", text: "Assignment changes the name on the left, rather than rewriting the old value." }]);
	assert.equal(work(h, id).history!.findLast((entry) => entry.text === "Assignment changes the name on the left, rather than rewriting the old value.")!.step, step(h, id, "2").id, "discussion uses the captured step");
	await submit(h, id, false, "2");
	assert.deepEqual(path(h, id, "1"), first); assert.deepEqual(h.plan(), plan);
	const checks = work(h, id).history!.filter((entry) => entry.check); assert.ok(checks.some((entry) => entry.task === "1")); assert.ok(checks.some((entry) => entry.task === "2"));
	assert.ok(checks.every((entry) => path(h, id, entry.task).steps.some((step) => step.id === entry.step && step.check?.id === entry.check)));
	assert.deepEqual(h.errors, []);
});
