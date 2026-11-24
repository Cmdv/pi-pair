/** Plan text, inline questions, saved submission state and explicit acceptance. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { approved, findTask, writeTask } from "../src/core/plans/plan.ts";
import { planToken } from "./workspace-fixtures.ts";
import { savePlan } from "./fixtures/records.ts";
import { call, harness, KEY, until } from "./fixtures/shell.ts";

const visible = (lines: string[]) => lines.map(stripTerminalSequences).join("\n");

test("? opens and folds the default Plan task's submitted answers without adopting it", async (t) => {
	const h = await harness(t, { place: "plan" });
	assert.match(h.text(), /Questions · 1 answered · all submitted/);
	const before = structuredClone(h.snapshot()), requests = h.state.contracts.length;
	h.key("?"); assert.match(h.text(), /Questions · 1 of 1 answered/); assert.match(h.text(), /All submitted\./);
	assert.match(h.text(), /Plan chat/); assert.match(h.text(), /Tasks/);
	h.key("?"); assert.match(h.text(), /Questions · 1 answered · all submitted/);
	assert.deepEqual(h.snapshot(), before); assert.equal(h.state.contracts.length, requests); assert.deepEqual(h.errors, []);
});

test("saved questions follow the scrolling task text and answer in place without folding panels", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] });
	await savePlan(h, (plan) => writeTask(plan, "1", {
		text: Array.from({ length: 70 }, (_, i) => `Task paragraph ${i}.`).join("\n\n"),
		questions: [{ q: "What output?", options: ["A", "B"] }, { q: "Where next?", options: ["Here", "There"] }],
	}));
	h.click("1  First"); h.key("]");
	assert.match(h.text(), /Task paragraph 0/); assert.doesNotMatch(h.text(), /What output\?/, "questions scroll after the task text rather than pinning ahead of it");
	for (const width of [38, 42, 64, 80, 130]) for (const height of [12, 16, 30]) {
		h.resize(height); const lines = h.draw(width);
		assert.ok(lines.length <= height && lines.every((line) => visibleWidth(line) <= width), `${width}×${height}`);
	}
	h.resize(30); h.draw(130);
	const reveal = () => { for (let i = 0; i < 240 && !h.text().includes("Questions ·"); i++) h.mouse({ type: "wheel", x: 50, y: 7, wheelDelta: 1 }); };
	reveal(); assert.match(h.text(), /Questions · 1 of 3 answered/);
	assert.match(h.text(), /Answer questions/); assert.doesNotMatch(h.text(), /Hide answers/, "required answers cannot offer an ineffective fold");
	h.click("Answer questions"); assert.match(h.text(), /What output\?/);
	assert.doesNotMatch(h.text(), /Question 1 of|Cancel/, "saved answers are not a modal");
	h.key(KEY.right); h.key(KEY.enter); await until(() => h.plan().tasks[0].questions[1].answer === "A", "first saved answer"); await h.turn();
	assert.match(h.text(), /Where next\?/); assert.equal(h.plan().tasks[0].questions[1].answer, "A");
	h.key(KEY.right); h.key(KEY.enter); await until(() => h.plan().tasks[0].questions[2].answer === "Here", "second saved answer"); await h.turn();
	assert.match(h.text(), /Submit answers/); assert.match(h.text(), /2 answers not submitted yet/);
	assert.match(h.text(), /Review answers/); assert.doesNotMatch(h.text(), /Hide answers/);
	assert.match(h.text(), /Chat \]/); assert.doesNotMatch(h.text(), /Plan chat/, "the folded chat stays folded");
	assert.deepEqual(h.errors, []);
});

test("long inline questions wrap and remain readable by scrolling at compact widths", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] });
	const question = "How should the very long metadata description and every subsequent item be shown when the task is reviewed?";
	await savePlan(h, (plan) => writeTask(plan, "1", { text: "Keep the task text readable.", questions: [{ q: question, options: ["Brief", "Full"] }] }));
	h.click("1  First"); h.resize(16);
	const lines = h.draw(38), text = visible(lines);
	assert.match(text, /Questions · 1 of 2 answered/);
	assert.match(text, /Keep the task text/); assert.match(text, /readable/);
	h.key("?");
	for (let i = 0; i < 12 && !visible(h.draw(38)).includes("How should"); i++) h.mouse({ type: "wheel", x: 20, y: 6, wheelDelta: -1 });
	assert.match(visible(h.draw(38)), /How should/, "scrolling reveals the beginning of a wrapped question above its selected list row");
	h.resize(40); h.key("?");
	const detail = h.text().split("\n").map((line) => line.split("│")[1]?.split("┆")[0]?.trim()).filter(Boolean).join(" ");
	assert.ok(detail.includes(question), "the full question is readable in the centre");
	h.key(KEY.esc); assert.equal(h.plan().tasks[0].questions[1].answer, undefined);
});

test("a live task question waits behind Keys; Cancel skips it without recording an answer", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] }); h.click("1  First");
	h.state.script = [[call("live", "pair_ask", { questions: [{ label: "Scope", question: "Which scope should this task cover?", options: ["Small", "Large"] }] })]];
	h.key("k"); const running = h.session.prompt("Ask about the task scope");
	try {
		await until(() => h.nativeDock().includes("? questions"), "live task question");
		assert.match(h.text(), /Everywhere/); assert.equal(h.result("live"), undefined);
		h.key(KEY.esc); // Closing Keys reveals the pending ask; it isn't a decision.
		assert.match(h.text(), /Which scope should this task cover\?/); assert.match(h.text(), /0 of 1 answered/);
		h.click("Cancel", true); await running; await h.turn(); assert.deepEqual(h.result("live").details.answers, [null]);
		assert.equal(h.result("live")?.isError, false);
	} finally { await h.session.abort(); await running; }
	assert.deepEqual(h.errors, []);
});

test("the live list advances to the next unanswered question; Esc discards even local picks", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] }); h.click("1  First");
	h.state.script = [[call("multi", "pair_ask", { questions: [
		{ label: "Scope", question: "Which scope should we use?", options: ["Scoped", "Broad"] },
		{ label: "Owner", question: "Who owns this task?", options: ["Team", "Individual"] },
	] })]];
	const running = h.session.prompt("Ask two task questions");
	try {
		await until(() => h.nativeDock().includes("? questions"), "live task questions");
		h.key(KEY.right); h.key(KEY.enter); assert.match(h.text(), /1 of 2 answered/); assert.match(h.text(), /Who owns this task\?/);
		h.key(KEY.up); assert.match(h.text(), /● Scoped/); h.key(KEY.esc); await running; await h.turn();
		assert.deepEqual(h.result("multi").details.answers, [null, null]);
		assert.equal(h.result("multi")?.isError, false);
	} finally { await h.session.abort(); await running; }
	assert.deepEqual(h.errors, []);
});

test("a fully answered task has review without a false pending cue", async (t) => {
	const h = await harness(t, { place: "plan" }); h.click("1  First");
	assert.match(h.text(), /▸ Questions · 1 answered · all submitted/);
	assert.doesNotMatch(h.text(), /Submit answers|not submitted yet/);
	h.click("Show answers"); assert.match(h.text(), /All submitted\. Change an answer/);
	h.key("?"); assert.match(h.text(), /▸ Questions/);
	assert.deepEqual(h.errors, []);
});

test("a busy saved draft keeps the existing question pane and fixed Activity strip",  async (t) => {
	const h = await harness(t, { place: "plan", approved: [] });
	await savePlan(h, (plan) => writeTask(plan, "1", { questions: [{ q: "Which source should we use?", options: ["Local", "Remote"] }] }));
	h.click("1  First");
	const block = h.block("release"); h.state.script = [block.step]; const running = h.session.prompt("Continue drafting the task");
	try {
		await block.entered;
		assert.match(h.text(), /Questions · 1 of 2 answered/); assert.match(h.text(), /Which source should we use\?/); assert.match(h.text(), /Activity[^\n]*d Details[\s\S]*running/);
		assert.match(h.text(), /Other…/);
		block.release(); await running; await h.turn();
		assert.match(h.text(), /Other…/);
	} finally { block.release(); await h.session.abort(); await running; }
	assert.deepEqual(h.errors, []);
});

test("an accepted answer stays editable, submits once and requires a fresh Accept even after the model refines its brief", async (t) => {
	const h = await harness(t, { place: "plan" }), sibling = structuredClone(h.plan().tasks[1]);
	h.click("1  First"); assert.equal(approved(h.plan().tasks[0]), true);
	h.click("Show answers"); h.click("Other…"); h.key("A changed decision"); h.key(KEY.enter);
	await until(() => h.plan().tasks[0].questions[0].answer === "A changed decision", "accepted answer edited");
	assert.deepEqual(h.plan().tasks[0].pendingAnswers, { Q1: "saved" }); assert.equal(approved(h.plan().tasks[0]), false);
	h.key(KEY.esc); assert.match(h.text(), /1 answer not submitted yet/); h.key("a"); await h.turn();
	assert.equal(approved(h.plan().tasks[0]), false); assert.equal(h.state.contracts.length, 0);
	h.state.script = [[call("refine-answer", "pair_plan_write", { kind: "task", id: "1", brief: "Review the changed decision before implementing." })]];
	h.key("?"); await h.pick("Submit answers", true);
	await until(() => !!h.result("refine-answer") && !h.session.isStreaming, "answer continuation"); await h.turn();
	assert.equal(new Set(h.state.contracts.map((text) => text.match(/^Pair request \d+/)?.[0])).size, 1, "tool follow-ups belong to one submitted request");
	assert.equal(h.result("refine-answer")?.isError, false, "the acknowledgement advances only this request's metadata revision");
	assert.match(h.state.contracts[0], /Changed 1 answer[\s\S]*A changed decision \(was: saved\)/);
	assert.equal(h.plan().tasks[0].pendingAnswers, undefined); assert.equal(approved(h.plan().tasks[0]), false);
	h.key("a"); await h.turn(); assert.equal(approved(h.plan().tasks[0]), true);
	assert.deepEqual(h.plan().tasks[1], sibling); assert.deepEqual(h.errors, []);
});

test("unsubmitted answers and their original baseline survive a native session restart and a cancelled submission", async (t) => {
	const h = await harness(t, { place: "plan" }); h.click("1  First");
	h.click("Show answers"); h.click("Other…"); h.key("Kept across restart"); h.key(KEY.enter);
	await until(() => !!h.plan().tasks[0].pendingAnswers, "saved pending answer"); h.key(KEY.esc);
	const native = h.session; await h.runtime.newSession(); assert.notEqual(h.session, native);
	await h.command(`/pair:start ${h.planId}`); await h.pick("1  First");
	assert.match(h.text(), /1 answer not submitted yet/); assert.equal(h.state.contracts.length, 0);
	h.key("?"); assert.match(h.text(), /Kept across restart/); assert.match(h.text(), /not submitted/);
	await h.pick("Submit answers", true); assert.match(h.text(), /Which Pi session/);
	await h.pick("Cancel"); assert.deepEqual(h.plan().tasks[0].pendingAnswers, { Q1: "saved" });
	assert.equal(approved(h.plan().tasks[0]), false); assert.equal(h.state.contracts.length, 0);
	h.state.script = [[]]; await h.pick("Submit answers", true); await h.pick("Keep current session");
	await until(() => h.state.contracts.length === 1 && !h.session.isStreaming, "restarted answer continuation"); await h.turn();
	assert.match(h.state.contracts[0], /Changed 1 answer[\s\S]*Kept across restart \(was: saved\)/);
	assert.equal(h.plan().tasks[0].pendingAnswers, undefined); assert.equal(approved(h.plan().tasks[0]), false);
	assert.deepEqual(h.errors, []);
});

test("a queued Submit keeps answers pending until its own continuation is delivered", async (t) => {
	const h = await harness(t, { place: "plan" }); h.click("1  First");
	h.click("Show answers"); h.click("Other…"); h.key("Wait for delivery"); h.key(KEY.enter);
	await until(() => !!h.plan().tasks[0].pendingAnswers, "pending pick saved"); h.draw();
	const block = h.block("release"); h.state.script = [block.step, []];
	const running = h.session.prompt("An earlier Plan request");
	try {
		await block.entered; h.click("Submit answers", true);
		await until(() => /queued/.test(h.nativeDock()), "answer request queued");
		assert.deepEqual(h.plan().tasks[0].pendingAnswers, { Q1: "saved" });
		assert.equal(h.state.contracts.length, 1, "the queued answer request has not reached the model");
		block.release(); await running; await h.turn();
		await until(() => h.state.contracts.length === 2 && !h.session.isStreaming, "queued submission delivered"); await h.turn();
		assert.equal(h.plan().tasks[0].pendingAnswers, undefined);
		assert.match(h.state.contracts[1], /Wait for delivery \(was: saved\)/);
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
