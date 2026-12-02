/** Plan brief reading is presentation-only; acceptance stays explicit and guarded. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { approved, writeTask } from "../src/core/plans/plan.ts";
import { savePlan } from "./fixtures/records.ts";
import { planToken } from "./workspace-fixtures.ts";
import { call, harness, KEY, until } from "./fixtures/shell.ts";

const text = (lines: string[]) => lines.map(stripTerminalSequences).join("\n");
test("v opens a live Markdown brief reader from an offscreen control, with bounded paging and research tabs", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] });
	await savePlan(h, (plan) => writeTask(plan, "1", {
		text: Array.from({ length: 60 }, (_, i) => `Task paragraph ${i}.`).join("\n\n"),
		brief: "## Delivery\n\n**Bold outcome** and `inline code`.\n\n" + Array.from({ length: 90 }, (_, i) => `- Brief item ${i}`).join("\n"),
		research: "## Evidence\n\n**Saved finding**\n\n" + Array.from({ length: 50 }, (_, i) => `- Research item ${i}`).join("\n"),
	}));
	h.click("1  First"); const before = structuredClone(h.snapshot()), session = h.session.sessionManager.getSessionFile();
	assert.doesNotMatch(h.text(), /Bold outcome|View brief/, "the control scrolls with the task, but its shortcut stays available");
	h.key("v"); assert.match(h.text(), /Bold outcome/); assert.doesNotMatch(h.text(), /\*\*Bold outcome\*\*|## Delivery|`inline code`/);
	assert.match(h.text(), /↓ more · \d+%/); assert.match(h.text(), /Close/);
	h.key("\x1b[6~"); assert.match(h.text(), /↑ more/);
	h.key("\x1b[F"); assert.match(h.text(), /Brief item 89/); assert.match(h.text(), /↑ more · 100%/); assert.doesNotMatch(h.text(), /↓ more/);
	h.key(KEY.right); assert.match(h.text(), /Saved finding/); assert.doesNotMatch(h.text(), /\*\*Saved finding\*\*|Brief item/);
	for (const [width, height] of [[120, 40], [80, 30], [38, 12]]) {
		h.resize(height); const lines = h.draw(width);
		assert.ok(lines.length <= height && lines.every((line) => visibleWidth(line) <= width), `${width}×${height}`);
		assert.match(text(lines), /Close/);
	}
	h.resize(30); h.draw(80); h.key(KEY.left); assert.match(h.text(), /Bold outcome/);
	h.key(KEY.enter); assert.doesNotMatch(h.text(), /Bold outcome/); assert.deepEqual(h.snapshot(), before);
	assert.equal(h.session.sessionManager.getSessionFile(), session); assert.equal(h.state.contracts.length, 0);
	assert.deepEqual(h.errors, []);
});

test("the brief block has no raw brief, keeps v and a separate from saved answers, and shows Accepted", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] }); h.click("1  First");
	assert.match(h.text(), /Brief · 1 section\s+Research · 1 note\b/); assert.match(h.text(), /View brief\s+Accept/);
	assert.doesNotMatch(h.text(), /Implementation brief|Done when: the task is complete/);
	h.key("?"); assert.match(h.text(), /All submitted/); h.key(KEY.esc);
	h.key("a"); await until(() => approved(h.plan().tasks[0]), "explicit acceptance"); assert.match(h.text(), /✓ Accepted/);
	h.key("v"); assert.match(h.text(), /Done when/);
	const bounds = () => { const rows = h.draw().map(stripTerminalSequences); return [rows.findIndex(row => /╭.*Task 1/.test(row)), rows.findIndex(row => /\bClose\b/.test(row))]; };
	const frame = bounds(); assert.ok(frame[0] >= 0 && frame[1] > frame[0]);
	h.key(KEY.right); assert.deepEqual(bounds(), frame, "Research keeps the original frame and Close");
	h.key(KEY.left); assert.deepEqual(bounds(), frame, "Brief returns without resizing"); h.key(KEY.esc);
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("unavailable Accept remains visible, explains a, and never changes the saved Plan", async (t) => {
	for (const state of ["brief", "questions", "pending", "task"] as const) await t.test(state, async (t) => {
		const h = await harness(t, { place: "plan", approved: [] }); h.click("1  First");
		if (state === "pending") await h.edit((store) => store.answerPlanQuestions(planToken(store.inspect()!.plans[h.planId!]), "1", { Q1: "changed" }));
		else await savePlan(h, (plan) => writeTask(plan, "1", state === "brief" ? { brief: "" } : state === "task" ? { text: "" } : { questions: [{ q: "Required decision?", options: ["Yes", "No"] }] }));
		const reason = state === "brief" ? /once the brief is written/ : state === "questions" ? /once 1 question is answered and submitted/ : state === "pending" ? /once you submit 1 answer/ : /once the task is drafted/;
		assert.match(h.text().replace(/\s+/g, " "), reason); assert.match(h.text(), /Accept/);
		const before = structuredClone(h.snapshot()); h.key("a");
		assert.match(h.text().replace(/\s+/g, " "), /Accept is available/); assert.deepEqual(h.snapshot(), before);
		assert.equal(h.state.contracts.length, 0); assert.equal(h.plan().tasks[0].approved, undefined);
		assert.deepEqual(h.errors, []);
	});
});

test("an open brief reader refreshes model saves, explains drafting, and cannot accept through the overlay", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] }); h.click("1  First");
	const block = h.block("release", [call("save-brief", "pair_plan_write", { kind: "task", id: "1", brief: "## Updated\n\n**Freshly saved brief**." })]);
	h.state.script = [block.step, [{ type: "text", text: "Saved." }]];
	const running = h.session.prompt("Update this task's brief"); await block.entered;
	try {
		assert.match(h.text(), /Brief · being written/); h.key("a"); assert.equal(h.plan().tasks[0].approved, undefined);
		h.key("v"); assert.match(h.text(), /still writing this brief/); h.key("a"); assert.equal(h.plan().tasks[0].approved, undefined);
		block.release(); await running; await h.turn();
		assert.equal(h.result("save-brief").isError, false); assert.match(h.text(), /Freshly saved brief/); assert.doesNotMatch(h.text(), /still writing this brief|\*\*Freshly saved brief\*\*/);
		h.key(KEY.esc); h.key("a"); await until(() => approved(h.plan().tasks[0]), "accept after reviewing saved brief");
		assert.deepEqual(h.errors, []);
	} finally { block.release(); await h.session.abort(); await running; }
});

test("a finished Plan keeps its reader available but cannot be accepted by the shortcut", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] });
	await h.edit((store) => store.setPlanClosed(planToken(store.inspect()!.plans[h.planId!]), true));
	h.click("1  First"); const before = structuredClone(h.snapshot());
	assert.match(h.text(), /once the Plan is reopened/);
	h.key("v"); assert.match(h.text(), /Done when/); h.key(KEY.esc); h.key("a");
	assert.match(h.text(), /Accept is available once the Plan is reopened/);
	assert.deepEqual(h.snapshot(), before); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("a missing brief with a failed draft points to Try again, without a retry or acceptance turn", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] }); h.click("1  First");
	await savePlan(h, (plan) => writeTask(plan, "1", { brief: "" }));
	await h.say("Write the missing brief", [call("failed-read", "read", { path: "not-here.txt" })]);
	assert.match(h.text().replace(/\s+/g, " "), /Brief · not saved\. Try again \(t\) writes it again\./);
	assert.match(h.text().replace(/\s+/g, " "), /once Try again saves the brief/);
	const before = structuredClone(h.snapshot()), requests = h.state.contracts.length; h.key("a");
	assert.deepEqual(h.snapshot(), before); assert.equal(h.state.contracts.length, requests); assert.deepEqual(h.errors, []);
});
