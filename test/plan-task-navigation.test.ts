/** Plan-task browsing is passive; native Pi input is its only discussion composer. */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import { loadPlan } from "../src/app/workspace.ts";
import { writeTask } from "../src/core/plans/plan.ts";
import { savePlan } from "./fixtures/records.ts";
import { harness, KEY } from "./fixtures/shell.ts";

type Harness = Awaited<ReturnType<typeof harness>>;
function footer(h: Harness) {
	const rows = h.draw().map(stripTerminalSequences);
	assert.match(rows.at(-1) ?? "", /manage plan/); assert.equal(rows.at(-2)?.trim(), "", "the page bar has its own blank row");
	assert.doesNotMatch(stripTerminalSequences(h.draw().at(-1) ?? ""), /\bBack\b|Settings/, "Back and Settings are not page-bar actions");
	assert.doesNotMatch(stripTerminalSequences(h.draw().at(-1) ?? ""), /\bAsk\b|Next task/, "no duplicate composer or cyclic navigation");
}
async function oneTaskPlan(h: Harness) {
	return (await h.edit((s) => s.createPlan({ title: "Flow", goal: "Do the flow.", tasks: [
		{ id: "1", name: "First", text: "First paragraph.", brief: "Implement the first paragraph.", questions: [] },
	] }))).value.id;
}
for (const count of [1, 2]) test(`editable Plan with ${count} tasks uses native discussion and passive navigation`, async (t) => {
	const h = await harness(t, { place: "plan", approved: [], seed: count === 2 }), id = count === 1 ? await oneTaskPlan(h) : h.planId;
	if (count === 1) { await h.command(`/pair:start ${id}`); await h.pick("Edit plan"); assert.doesNotMatch(h.text(), /Which Pi session/); }
	// A valid title can still exceed 14 terminal cells. Only the task's name is compacted, not its prefix.
	if (count === 2) await savePlan(h, (plan) => writeTask(plan, "2", { name: "Build 東京 flows" }));
	const before = structuredClone(loadPlan(h.cwd, id)); h.state.editorText = "Unsent native draft";
	// The dock names where a prompt actually goes: Edit plan addresses the whole Plan; a chosen task's page, that task.
	h.click("1  First"); footer(h); assert.match(h.nativeDock(), count === 1 ? /Send to Plan · Flow/ : /Send to Task 1 · First/);
	h.key("i"); h.key(KEY.esc); assert.equal(h.state.editorText, "Unsent native draft");
	assert.match(h.text(), /Flow\s+Plan/); assert.doesNotMatch(h.text(), / › /);
	if (count === 2) {
		h.click("2  Build 東京"); footer(h); assert.match(h.nativeDock(), /Send to Task 2 · Build 東京/); assert.doesNotMatch(h.nativeDock(), /flows/);
		h.key("["); h.key(KEY.up); footer(h); assert.match(h.nativeDock(), /Send to Task 1 · First/, "browsing with the folded list retargets the prompt with the page");
	}
	assert.deepEqual(loadPlan(h.cwd, id), before); assert.deepEqual(h.snapshot().works, {}); assert.equal(h.state.contracts.length, 0);
	for (let i = 0; i < 3 && !/\[home\]/.test(h.text().split("\n")[0]); i++) h.key(KEY.esc);
	assert.match(h.text().split("\n")[0], /\[home\]/); h.key("p"); if (count === 2) h.key("["); h.click("1  First");
	h.key("i"); await h.say("Discuss the first task", [{ type: "text", text: "The first task's reply." }]);
	if (count === 1) { assert.match(h.text(), /Which Pi session/); assert.equal(h.state.contracts.length, 0); await h.pick("Keep current session"); }
	assert.match(h.state.contracts.at(-1)!, /task 1/i); assert.match(h.text(), /Plan chat [─━]+\]/); assert.match(h.text(), /The first task's reply/);
	assert.deepEqual(loadPlan(h.cwd, id), before); assert.deepEqual(h.snapshot().works, {}); assert.deepEqual(h.errors, []);
});
async function readOnly(t: TestContext, closed: boolean, count: number) {
	const h = await harness(t, { place: closed || count === 1 ? "plan" : "work", seed: count === 2 });
	if (count === 1) {
		const id = await oneTaskPlan(h); await h.command(`/pair:start ${id}`); if (closed) { await h.pick("Edit plan"); await h.edit((s) => s.setPlanClosed({ planId: id, revision: loadPlan(h.cwd, id).revision }, true)); }
	} else if (closed) await h.edit((s) => s.setPlanClosed({ planId: h.planId, revision: h.plan().revision }, true));
	else await h.command("/pair:start --view-plan");
	return h;
}
for (const closed of [false, true]) for (const count of [1, 2]) test(`${closed ? "closed" : "read-only"} Plan with ${count} tasks retains passive selection and Back`, async (t) => {
	const h = await readOnly(t, closed, count), before = structuredClone(h.snapshot()), session = h.session; h.state.editorText = "Unsent native draft";
	h.click("1  First"); footer(h); assert.match(h.text(), /Flow\s+Plan/);
	if (count === 2) { h.click("2  Second"); footer(h); assert.match(h.text(), /Second/); }
	for (let i = 0; i < 3 && !/\[home\]/.test(h.text().split("\n")[0]); i++) h.key(KEY.esc);
	assert.match(h.text().split("\n")[0], /\[home\]/); h.key("p"); assert.match(h.text(), /Flow\s+Plan/);
	assert.equal(h.state.editorText, "Unsent native draft"); assert.equal(h.session, session); assert.equal(h.state.contracts.length, 0);
	assert.deepEqual(h.snapshot(), before); assert.deepEqual(h.errors, []);
});
