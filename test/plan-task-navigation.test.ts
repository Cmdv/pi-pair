/** Plan-task browsing is passive; native Pi input is its only discussion composer. */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import { loadPlan } from "../src/app/workspace.ts";
import { harness, KEY } from "./fixtures/shell.ts";

type Harness = Awaited<ReturnType<typeof harness>>;
const footer = (h: Harness) => stripTerminalSequences(h.draw().at(-1) ?? "");
function onlyBack(h: Harness) {
	assert.match(footer(h), /Back/);
	assert.doesNotMatch(footer(h), /\bAsk\b|Next task/, "the task footer has no duplicate composer or cyclic navigation");
}

async function oneTaskPlan(h: Harness) {
	return (await h.edit((storage) => storage.createPlan({ title: "Flow", goal: "Do the flow.", tasks: [
		{ id: "1", name: "First", text: "First paragraph.", brief: "Implement the first paragraph.", questions: [] },
	] }))).value.id;
}
for (const count of [1, 2]) test(`editable Plan task with ${count} task${count === 1 ? "" : "s"} uses native discussion and passive navigation`, async (t) => {
	const h = await harness(t, { place: "plan", approved: [], seed: count === 2 });
	const planId = count === 1 ? await oneTaskPlan(h) : h.planId;
	if (count === 1) { await h.command(`/pair:start ${planId}`); await h.pick("Edit plan"); await h.pick("Keep current session"); }
	const plan = () => loadPlan(h.cwd, planId), before = structuredClone(plan());
	h.state.editorText = "Unsent native draft";
	h.click("1  First"); onlyBack(h);
	assert.match(h.nativeDock(), /Send to Task 1/);
	h.key("i"); assert.match(h.text(), /Esc Back/); h.key(KEY.esc);
	assert.equal(h.state.editorText, "Unsent native draft", "closing the native composer retains its unsent draft");
	for (const key of ["s", "n"]) { h.key(key); onlyBack(h); }
	assert.match(h.text(), /Plans › Flow › Task 1/);
	if (count === 2) {
		h.click("2 Second"); onlyBack(h);
		assert.match(h.text(), /Plans › Flow › Task 2/); assert.match(h.nativeDock(), /Send to Task 2/);
		h.key("["); h.key(KEY.up); onlyBack(h);
		assert.match(h.text(), /Plans › Flow › Task 1/, "the folded task rail still opens the selected task");
	}
	assert.deepEqual(plan(), before, "browsing never accepts, starts or completes a task");
	assert.deepEqual(h.snapshot().works, {}); assert.equal(h.state.contracts.length, 0);
	assert.equal(h.state.editorText, "Unsent native draft");
	h.click("Back"); assert.match(h.text(), /Plans › Flow/); assert.doesNotMatch(h.text(), /Plans › Flow › Task/);
	h.click("1  First");
	h.key("i"); await h.say("Discuss the first task", [{ type: "text", text: "The first task's reply." }]);
	assert.match(h.state.contracts.at(-1)!, /task 1/i, "a native submission is scoped to the displayed task");
	assert.match(h.text(), /Conversation\s+\]/); assert.match(h.text(), /The first task's reply/);
	assert.deepEqual(plan(), before, "a discussion reply cannot accept or complete the task");
	assert.deepEqual(h.snapshot().works, {}); assert.deepEqual(h.errors, []);
});

async function readOnly(t: TestContext, closed: boolean, count: number) {
	const h = await harness(t, { place: closed || count === 1 ? "plan" : "work", seed: count === 2 });
	if (count === 1) {
		const id = await oneTaskPlan(h);
		await h.command(`/pair:start ${id}`);
		if (closed) { await h.pick("Edit plan"); await h.pick("Keep current session"); }
		if (closed) await h.edit((storage) => storage.setPlanClosed({ planId: id, revision: loadPlan(h.cwd, id).revision }, true));
	} else if (closed) await h.edit((storage) => storage.setPlanClosed({ planId: h.planId, revision: h.plan().revision }, true));
	else await h.command("/pair:start --view-plan");
	return h;
}
for (const closed of [false, true]) for (const count of [1, 2]) test(`${closed ? "closed" : "read-only"} Plan with ${count} task${count === 1 ? "" : "s"} keeps Back and direct selection`, async (t) => {
	const h = await readOnly(t, closed, count), before = structuredClone(h.snapshot()), session = h.session;
	h.state.editorText = "Unsent native draft";
	h.click("1  First"); onlyBack(h);
	if (closed) assert.match(h.text(), /Plan closed/); else assert.match(h.text(), /Plan in use|Preview/);
	if (count === 2) { h.click("2 Second"); onlyBack(h); assert.match(h.text(), /Plans › Flow › Task 2/); }
	h.click("Back"); assert.match(h.text(), /Plans › Flow/); assert.doesNotMatch(h.text(), /Plans › Flow › Task/);
	assert.equal(h.state.editorText, "Unsent native draft"); assert.equal(h.session, session);
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.snapshot(), before); assert.deepEqual(h.errors, []);
});
