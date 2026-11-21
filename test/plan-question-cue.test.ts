/** The next Plan-task question and its Answer entry stay in the reading lane. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { findTask, writeTask } from "../src/core/plans/plan.ts";
import { planToken } from "./workspace-fixtures.ts";
import { savePlan } from "./fixtures/records.ts";
import { call, harness, KEY, until } from "./fixtures/shell.ts";

const visible = (lines: string[]) => lines.map(stripTerminalSequences).join("\n");

test("saved questions remain next to Answer in the main lane when text scrolls and chat is folded", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] });
	await savePlan(h, (plan) => writeTask(plan, "1", {
		text: Array.from({ length: 70 }, (_, i) => `Task paragraph ${i}.`).join("\n\n"),
		questions: [{ q: "What output?", options: ["A", "B"] }, { q: "Where next?", options: ["Here", "There"] }],
	}));
	h.click("1  First"); h.key("]"); h.key("]"); // Open and fold the conversation without losing the task cue.
	assert.match(h.text(), /Question Q2 · 2 to answer/); assert.match(h.text(), /What output\?/);
	for (const width of [38, 42, 64, 80, 130]) for (const height of [12, 16, 30]) {
		h.resize(height);
		h.mouse({ type: "wheel", x: Math.max(32, Math.floor(width / 2)), y: 6, wheelDelta: -1000 });
		const lines = h.draw(width), text = visible(lines);
		assert.ok(lines.length <= height && lines.every((line) => visibleWidth(line) <= width), `${width}×${height}`);
		const questionRow = text.split("\n").findIndex((line) => line.includes("Question Q2"));
		const answerRow = text.split("\n").findIndex((line) => line.includes("Answer question"));
		assert.ok(questionRow >= 4 && answerRow > questionRow && answerRow - questionRow <= 3, `${width}×${height}: Answer belongs directly below the question`);
		assert.match(text, /What output\?/, `${width}×${height}: question in reading lane`);
		assert.ok(answerRow < height - 4, `${width}×${height}: Answer is not a footer action`);
		assert.match(text, /Task paragraph/, `${width}×${height}: task text remains visible`);
	}
	h.resize(12); h.draw(38); h.click("Answer question", true);
	assert.match(h.text(), /2 ☐ Q2/, "the short-screen Answer action opens the saved second question"); h.key(KEY.esc);
	h.resize(30); h.click("Answer question", true);
	assert.match(h.text(), /2 ☐ Q2/); assert.match(h.text(), /What output\?/);
	h.key(KEY.enter); await until(() => h.plan().tasks[0].questions[1].answer === "A", "first saved answer"); await h.turn();
	assert.equal(h.plan().tasks[0].questions[1].answer, "A");
	h.key(KEY.esc);
	assert.match(h.text(), /Question Q3/); assert.match(h.text(), /Where next\?/);
	assert.match(h.text(), /Answer question/);
	assert.deepEqual(h.errors, []);
});

test("long saved questions have a bounded pinned preview and open their full text", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] });
	const question = "How should the very long metadata description and every subsequent item be shown when the task is reviewed?";
	await savePlan(h, (plan) => writeTask(plan, "1", { text: "Keep the task text readable.", questions: [{ q: question, options: ["Brief", "Full"] }] }));
	h.click("1  First"); h.resize(16);
	const lines = h.draw(38), text = visible(lines);
	assert.match(text, /Question Q2/); assert.match(text, /How should/); assert.match(text, /…/); assert.match(text, /Answer question/);
	assert.match(text, /Keep the task text/); assert.match(text, /readable/);
	h.click("Answer question", true);
	h.resize(30); assert.match(h.text().replace(/\s+/g, " "), /How should the very long metadata description and every subsequent/);
	assert.match(h.text().replace(/\s+/g, " "), /be shown when the task is reviewed\?/);
	h.key(KEY.esc); assert.equal(h.plan().tasks[0].questions[1].answer, undefined);
});

test("a live task question remains visible after closing its dialog and Answer reopens it while drafting", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] }); h.click("1  First");
	h.state.script = [[call("live", "pair_ask", { questions: [{ label: "Scope", question: "Which scope should this task cover?", options: ["Small", "Large"] }] })]];
	const running = h.session.prompt("Ask about the task scope");
	try {
		await until(() => h.nativeDock().includes("? questions"), "live task question");
		h.key(KEY.esc); // Closing is not a decision or a cancellation.
		h.key("]"); h.key("]"); // The cue survives opening and folding the conversation.
		assert.match(h.text(), /Question Scope/); assert.match(h.text(), /Which scope should this task cover\?/);
		assert.match(h.text(), /Answer question/); assert.equal(h.result("live"), undefined);
		h.click("Answer question", true); assert.match(h.text(), /Which scope should this task cover\?/);
		h.click("Skip questions"); await running; await h.turn();
		assert.equal(h.result("live")?.isError, false);
	} finally { await h.session.abort(); await running; }
	assert.deepEqual(h.errors, []);
});

test("a live multi-question cue and Answer return to the same locally selected tab", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] }); h.click("1  First");
	h.state.script = [[call("multi", "pair_ask", { questions: [
		{ label: "Scope", question: "Which scope should we use?", options: ["Scoped", "Broad"] },
		{ label: "Owner", question: "Who owns this task?", options: ["Team", "Individual"] },
	] })]];
	const running = h.session.prompt("Ask two task questions");
	try {
		await until(() => h.nativeDock().includes("? questions"), "live task questions");
		h.click("Scoped"); h.key(KEY.esc); // A local choice is not a saved answer.
		assert.match(h.text(), /Question Owner · 2 to answer/);
		assert.match(h.text(), /Who owns this task\?/);
		h.click("Answer question", true);
		assert.match(h.text(), /Who owns this task\?/, "Answer opens the question shown in the task cue");
		h.click("Skip questions"); await running; await h.turn();
		assert.equal(h.result("multi")?.isError, false);
	} finally { await h.session.abort(); await running; }
	assert.deepEqual(h.errors, []);
});

test("a fully answered task has review without a false pending cue", async (t) => {
	const h = await harness(t, { place: "plan" }); h.click("1  First");
	assert.match(h.text(), /Review saved answers/);
	assert.doesNotMatch(h.text(), /Question Q\d|Answer question/);
	assert.deepEqual(h.errors, []);
});

test("a busy saved draft shows the question but not an ineligible Answer action", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] });
	await savePlan(h, (plan) => writeTask(plan, "1", { questions: [{ q: "Which source should we use?", options: ["Local", "Remote"] }] }));
	h.click("1  First");
	const block = h.block("release"); h.state.script = [block.step]; const running = h.session.prompt("Continue drafting the task");
	try {
		await block.entered;
		assert.match(h.text(), /Question Q2/); assert.match(h.text(), /Which source should we use\?/); assert.match(h.text(), /Drafting/);
		assert.match(h.text(), /Activity details/);
		assert.doesNotMatch(h.text(), /Answer question/);
		block.release(); await running; await h.turn();
		assert.match(h.text(), /Answer question/);
	} finally { block.release(); await h.session.abort(); await running; }
	assert.deepEqual(h.errors, []);
});

test("only the user's answer path can change a recorded answer; definition edits (and so model writes) still cannot", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] });
	const recorded = () => findTask(h.plan(), "1")!.questions.find((q) => q.answer !== undefined)!, id = recorded().id;
	await assert.rejects(h.edit(async (s) => {
		const plan = s.inspect()!.plans[h.planId];
		await s.editPlan(planToken(plan), { tasks: plan.tasks.map((task) => task.id !== "1" ? task : { ...task, questions: task.questions.map((q) => q.id === id ? { ...q, answer: "changed" } : q) }) });
	}), /Recorded user answers cannot be overwritten/);
	await h.edit(async (s) => { await s.answerPlanQuestions(planToken(s.inspect()!.plans[h.planId]), "1", { [id]: "changed" }); });
	assert.equal(recorded().answer, "changed");
	await assert.rejects(h.edit(async (s) => { await s.answerPlanQuestions(planToken(s.inspect()!.plans[h.planId]), "1", { [id]: " " }); }), /blank/);
});
