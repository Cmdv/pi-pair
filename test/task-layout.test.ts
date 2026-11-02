/** Fixed task controls/questions leave independently scrollable reading areas, including on small terminals. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { addTasks, approveTask, completeTask, writeTask } from "../src/core/plan.ts";
import * as store from "../src/core/store.ts";
import { call, harness, KEY, until } from "./fixtures/shell.ts";

const said = (text: string) => ({ type: "text", text });
const pageUp = "\x1b[5~", pageDown = "\x1b[6~";
type Harness = Awaited<ReturnType<typeof harness>>;
const rows = (h: Harness) => h.draw().map(stripTerminalSequences);
const footerAt = (h: Harness) => rows(h).findIndex((line) => line.includes("Next task"));
const withoutBars = (text: string) => text.replace(/[┃│]/g, " ");
function draft(h: Harness, count = 1) {
	const plan = h.plan();
	store.savePlan(h.cwd, "plan:flow", writeTask(plan, "1", {
		text: Array.from({ length: 90 }, (_, i) => `Task paragraph ${i}.`).join("\n\n"),
		questions: Array.from({ length: count }, (_, i) => ({ q: `Decision ${i + 1}?`, options: ["Yes", "No"] })),
	}), plan.revision);
}

test("task actions and questions stay pinned while either reading pane scrolls and replies arrive", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] }); draft(h);
	h.click("1  First"); h.resize(28);
	await h.say("Discuss this task", [said(Array.from({ length: 65 }, (_, i) => `Discussion line ${i}.`).join("\n"))]);
	const footer = footerAt(h), question = rows(h).findIndex((line) => line.includes("Decision 1?"));
	const dock = rows(h).findIndex((line) => line.includes("For you"));
	assert.equal(footer, h.draw().length - 1); assert.ok(question > dock && dock > 5);
	const left = () => withoutBars(rows(h).slice(3, footer).map((line) => line.slice(0, 73)).join("\n"));
	const right = () => withoutBars(rows(h).slice(3, dock).map((line) => line.slice(75)).join("\n"));
	const firstLeft = left(), firstRight = right();
	h.mouse({ type: "wheel", x: 5, y: 6, wheelDelta: 12 });
	assert.notEqual(left(), firstLeft); assert.equal(right(), firstRight);
	assert.equal(footerAt(h), footer); assert.equal(rows(h).findIndex((line) => line.includes("Decision 1?")), question);
	const scrolledLeft = left();
	h.mouse({ type: "wheel", x: 120, y: 5, wheelDelta: -12 });
	assert.notEqual(right(), firstRight); assert.equal(left(), scrolledLeft);
	assert.equal(footerAt(h), footer); assert.equal(rows(h).findIndex((line) => line.includes("Decision 1?")), question);
	const thumbs = rows(h).flatMap((line, y) => line.at(-1) === "┃" ? [y] : []);
	assert.ok(thumbs.length > 0); assert.ok(thumbs.every((y) => y >= 3 && y < dock), "conversation scrollbar stops above the question dock");
	await h.say("More discussion", [said("A later reply must not move the controls.")]);
	assert.equal(footerAt(h), footer); assert.equal(rows(h).findIndex((line) => line.includes("Decision 1?")), question);
	h.click("Answer"); assert.match(h.text(), /The model asks/); h.key(KEY.esc);
	h.click("Ask"); assert.match(h.text(), /Task 1 · First/); h.key(KEY.esc);
	h.key(KEY.right); h.key(KEY.enter); assert.match(h.text(), /Text 2\./, "plain footer links keep arrow-key activation");
	assert.deepEqual(h.errors, []);
});

test("an overflowing question dock scrolls independently, retains keyboard controls and resets on Next task", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] }); draft(h, 12);
	h.click("1  First"); h.resize(20);
	await h.say("A task discussion", [said("The conversation stays in its own viewport.")]);
	const footer = footerAt(h);
	const dock = rows(h).findIndex((line) => line.includes("For you")); assert.ok(dock > 3);
	const conversation = () => withoutBars(rows(h).slice(3, dock).map((line) => line.slice(75)).join("\n"));
	const before = conversation();
	h.mouse({ type: "wheel", x: 120, y: dock + 2, wheelDelta: 1000 });
	assert.match(h.text(), /Decision 12\?/); assert.equal(conversation(), before); assert.equal(footerAt(h), footer);
	h.click("Decision 12?"); assert.match(h.text(), /The model asks/); h.key(KEY.esc);
	h.key(pageUp); assert.doesNotMatch(h.text(), /Decision 12\?/); assert.equal(conversation(), before);
	h.mouse({ type: "wheel", x: 120, y: dock + 2, wheelDelta: -1000 });
	h.click("Decision 1?"); h.key(KEY.esc); h.key(KEY.down); h.key(KEY.enter);
	assert.match(h.text(), /The model asks/, "question controls must not be mistaken for conversation focus"); h.key(KEY.esc);
	h.click("Next task"); assert.match(h.text(), /Text 2\./); assert.doesNotMatch(h.text(), /For you/);
	h.click("Next task"); assert.match(h.text(), /Decision 1\?/); assert.doesNotMatch(h.text(), /Decision 12\?/);
	assert.deepEqual(h.errors, []);
});

test("task footers wrap within narrow terminals and PageDown scrolls text without moving them", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] }); draft(h, 3); h.click("1  First");
	for (const width of [38, 42, 64, 80, 130]) for (const height of [12, 16, 30]) {
		h.resize(height); const lines = h.draw(width);
		assert.ok(lines.length <= height); assert.ok(lines.every((line) => visibleWidth(line) <= width), `${width}×${height}`);
		const text = lines.map(stripTerminalSequences).join("\n");
		assert.match(text, /Next task/); assert.match(text, /Back/); assert.match(text, /For you/);
	}
	h.resize(28); h.draw(); h.click("Ask"); h.key(KEY.esc);
	const footer = footerAt(h), first = h.text(); h.key(pageDown);
	assert.notEqual(h.text(), first); assert.equal(footerAt(h), footer);
	h.key(pageUp); assert.equal(footerAt(h), footer); assert.match(h.text(), /Task paragraph 0\./);
	assert.deepEqual(h.errors, []);
});

test("expanded research and implementation brief wrap within narrow task panes without moving navigation", async (t) => {
	const h = await harness(t, { place: "plan" }), plan = h.plan();
	store.savePlan(h.cwd, "plan:flow", writeTask(plan, "1", {
		research: "Saved finding: café 界🙂 ".repeat(12), brief: "Implementation steps: verify the adapter. ".repeat(10),
	}), plan.revision);
	h.click("1  First"); h.click("Implementation brief"); h.click("Research");
	assert.match(h.text(), /Saved finding/); assert.match(h.text(), /Implementation steps/);
	for (const width of [38, 42, 64, 80, 130]) for (const height of [12, 16, 30]) {
		h.resize(height); const lines = h.draw(width), text = lines.map(stripTerminalSequences).join("\n");
		assert.ok(lines.length <= height); assert.ok(lines.every((line) => visibleWidth(line) <= width), `${width}×${height}`);
		assert.match(text, /Next task/); assert.match(text, /Back/);
	}
	h.resize(24); h.draw(); const footer = footerAt(h);
	h.mouse({ type: "wheel", x: 5, y: 6, wheelDelta: 1000 });
	assert.match(h.text(), /Implementation steps/); assert.equal(footerAt(h), footer);
	assert.deepEqual(h.errors, []);
});

test("live model questions use the fixed dock and release its space after answering", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] }); h.click("1  First"); h.resize(24);
	h.state.script = [[call("waiting", "pair_ask", { questions: [{ label: "Decision", question: "Keep this live question pinned?", options: ["Yes", "No"] }] })]];
	const running = h.session.prompt("Ask one question about this task");
	try {
		await until(() => h.text().includes("Keep this live question pinned?"), "live task question");
		const footer = footerAt(h), question = rows(h).findIndex((line) => line.includes("Keep this live question pinned?"));
		h.mouse({ type: "wheel", x: 120, y: 4, wheelDelta: -100 });
		assert.equal(footerAt(h), footer); assert.equal(rows(h).findIndex((line) => line.includes("Keep this live question pinned?")), question);
		h.key("1"); h.click("Yes"); h.click("Send answers"); await running; await h.turn();
		assert.doesNotMatch(h.text(), /For you/); assert.equal(footerAt(h), footer); assert.equal(h.result("waiting").isError, false);
	} finally { await h.session.abort(); await running; }
	assert.deepEqual(h.errors, []);
});

test("plan actions stay in the footer while tasks and conversation scroll, including closed plans and narrow layouts", async (t) => {
	const h = await harness(t, { place: "plan" });
	const plan = h.plan(); store.savePlan(h.cwd, "plan:flow", addTasks(plan, Array.from({ length: 18 }, (_, i) => `Extra task ${i}`)), plan.revision);
	h.resize(24);
	await h.say("Discuss this plan", [said(Array.from({ length: 60 }, (_, i) => `Plan discussion ${i}.`).join("\n"))]);
	const footer = () => rows(h).findIndex((line) => line.includes("Show file")), bottom = h.draw().length - 1;
	assert.equal(footer(), bottom); assert.match(rows(h)[bottom], /Add task.*Start work.*Close.*Delete.*Show file/);
	const first = withoutBars(rows(h).slice(3, bottom).map((line) => line.slice(0, 81)).join("\n"));
	h.mouse({ type: "wheel", x: 5, y: 6, wheelDelta: 18 });
	const scrolled = withoutBars(rows(h).slice(3, bottom).map((line) => line.slice(0, 81)).join("\n"));
	assert.notEqual(scrolled, first); assert.equal(footer(), bottom);
	h.mouse({ type: "wheel", x: 120, y: 5, wheelDelta: -18 });
	assert.equal(withoutBars(rows(h).slice(3, bottom).map((line) => line.slice(0, 81)).join("\n")), scrolled); assert.equal(footer(), bottom);
	h.key("e"); await h.turn(); assert.equal(h.plan().closed, true); assert.match(rows(h)[bottom], /Reopen.*Delete.*Show file/);
	h.key("r"); await h.turn(); assert.equal(h.plan().closed, undefined); assert.equal(footer(), bottom);
	for (const width of [38, 42, 64, 80, 130]) for (const height of [12, 16, 30]) {
		h.resize(height); const lines = h.draw(width), text = lines.map(stripTerminalSequences);
		assert.equal(text.findIndex((line) => line.includes("Show file")), lines.length - 1);
		assert.ok(lines.length <= height); assert.ok(lines.every((line) => visibleWidth(line) <= width));
		for (const label of ["Add task", "Start work", "Close", "Delete"]) assert.ok(text.some((line) => line.includes(label)), `${label} at ${width}×${height}`);
	}
	assert.deepEqual(h.errors, []);
});

test("the plan meter counts approvals, not completed drafts, and completed work retains its approval credit", async (t) => {
	const h = await harness(t, { place: "plan", approved: ["1"] });
	let plan = addTasks(h.plan(), ["Third", "Fourth"]);
	for (const id of ["3", "4"]) plan = writeTask(plan, id, { text: `Draft ${id}.`, brief: `Brief ${id}.` });
	plan = store.savePlan(h.cwd, "plan:flow", plan, plan.revision).plan;
	assert.match(h.text(), /1 of 4 approved/); assert.match(h.text(), /4 drafted/); assert.match(h.text(), /███░{7}/);
	plan = store.savePlan(h.cwd, "plan:flow", approveTask(plan, "2"), plan.revision).plan;
	assert.match(h.text(), /2 of 4 approved/); assert.match(h.text(), /█{5}░{5}/);
	plan = store.savePlan(h.cwd, "plan:flow", writeTask(plan, "2", { text: "Changed since approval." }), plan.revision).plan;
	assert.match(h.text(), /1 of 4 approved/); assert.match(h.text(), /███░{7}/);
	store.savePlan(h.cwd, "plan:flow", completeTask(plan, "1"), plan.revision);
	assert.match(h.text(), /1 of 4 approved/); assert.match(h.text(), /███░{7}/);
	assert.deepEqual(h.errors, []);
});
