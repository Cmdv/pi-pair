/** Browsing never starts work; page-bar Start actions are explicit and guarded. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { foregroundAnsi, stripTerminalSequences } from "@earendil-works/pi-tui";
import { paletteFor } from "../src/view/theme/palette.ts";
import { harness, KEY, until } from "./fixtures/shell.ts";
import { defaultProfile } from "../src/core/work/profile.ts";
import { planToken } from "./workspace-fixtures.ts";
import { savePlan } from "./fixtures/records.ts";
import { writeTask } from "../src/core/plans/plan.ts";
async function learning(h: Awaited<ReturnType<typeof harness>>) {
	await h.edit((s) => s.updateWork({ workId: h.workId, revision: h.record().revision }, { profile: { ...defaultProfile(), driver: "user", learning: { enabled: true, approach: "checked" } } }));
	await h.pick("Learning setup");
}
const selected = (h: Awaited<ReturnType<typeof harness>>) => { const w = h.record(), binding = w.contexts[w.selectedContextId].binding; return binding.kind === "plan-task" ? binding.taskId : undefined; };

test("learning tasks browse directly without a skip dialog, saved selection or request", async (t) => {
	const h = await harness(t, { overview: true }); await learning(h); await h.pick("Not now");
	h.click("2  Second"); assert.match(h.text(), /Start learning/); assert.doesNotMatch(h.text(), /Skip ahead/);
	assert.equal(selected(h), "1"); assert.equal(h.state.contracts.length, 0);
	assert.ok(Object.values(h.record().contexts).every((c) => c.progress === "idle")); assert.deepEqual(h.errors, []);
});
test("earlier unfinished task warnings use the moved Plan order without selecting a runtime context", async (t) => {
	const h = await harness(t, { overview: true }); await learning(h); await h.pick("Not now");
	h.click("2  Second"); await h.edit((s) => s.reorderPlan(planToken(s.inspect()!.plans[h.planId]), ["2", "1"])); h.click("1  First");
	const side = h.text().split("\n").map((row) => row.split("┆").at(-1)).join(" ").replace(/\s+/g, " ");
	assert.match(side, /Earlier unfinished tasks: 2 · Second/); assert.equal(selected(h), "1"); assert.equal(h.state.contracts.length, 0);
	assert.ok(Object.values(h.record().contexts).every((c) => c.progress === "idle")); assert.deepEqual(h.errors, []);
});
test("Start learning sends exactly one guide request for the selected task", async (t) => {
	const h = await harness(t, { overview: true }); await learning(h); await h.pick("Not now"); h.click("1  First"); await h.pick("Start learning", true);
	assert.equal(h.state.contracts.length, 1); assert.match(h.state.contracts[0], /Begin checked learning|teaching request/);
	assert.equal(selected(h), "1"); assert.deepEqual(h.errors, []);
});
test("tasks needing Plan acceptance are not complete and cannot start delivery", async (t) => {
	const h = await harness(t, { overview: true }); await savePlan(h, (p) => writeTask(writeTask(p, "1", { text: "Changed first." }), "2", { text: "Changed second." }));
	assert.doesNotMatch(h.text(), /\bDone\b/, "no task is complete"); h.click("1  First");
	assert.match(h.text().replace(/\s+/g, " "), /Accept its outline and brief/); assert.doesNotMatch(h.text(), /All tasks are complete|Begin task/);
});
test("build task browsing is passive and Begin task sends one request", async (t) => {
	const h = await harness(t, { overview: true }); h.click("2  Second"); await h.turn(); assert.equal(selected(h), "1");
	h.click("1  First"); await h.pick("Begin task", true); assert.equal(h.state.contracts.length, 1);
	assert.match(h.state.contracts[0], /Begin task 1: First\./); assert.equal(selected(h), "1"); assert.deepEqual(h.errors, []);
});
test("an unstarted Build task offers a top Begin button and the b shortcut without starting on browse", async (t) => {
	for (const method of ["button", "shortcut"] as const) await t.test(method, async (t) => {
		const h = await harness(t, { overview: true }); h.click("1  First");
		const screen = h.text().replace(/\s+/g, " ");
		assert.match(screen, /Begin this task with its brief, or write your own prompt\./);
		assert.equal((screen.match(/Begin task/g) ?? []).length, 2, "one action near the top and one on the page bar");
		const top = h.draw().find((line) => stripTerminalSequences(line).includes("Begin task"))!;
		const keyColor = foregroundAnsi(paletteFor(h.theme).key, h.theme.getColorMode());
		assert.ok(top.replace(/\x1b\[(?:1|22)m/g, "").includes(`${keyColor}B`), "the top Begin highlights its actual shortcut");
		assert.equal(h.state.contracts.length, 0, "opening the task is passive");
		if (method === "button") h.click("Begin task"); else h.key("b");
		await until(() => h.state.contracts.length === 1, "explicit start dispatched"); await h.turn();
		assert.match(h.state.contracts[0], /Begin task 1: First\./); assert.equal(selected(h), "1");
		assert.doesNotMatch(h.text(), /Begin this task with its brief/, "the empty-state guidance goes away after starting");
		assert.deepEqual(h.errors, []);
	});
});
test("the top Begin button keeps the out-of-order confirmation", async (t) => {
	const h = await harness(t, { overview: true }); h.click("2  Second"); h.click("Begin task");
	await until(() => h.text().includes("Begin out of order"), "out-of-order confirmation");
	assert.equal(h.state.contracts.length, 0, "the button asks before dispatching");
	await h.pick("Cancel"); assert.equal(h.state.contracts.length, 0, "cancelling does not dispatch");
	h.click("Begin task"); await until(() => h.text().includes("Begin out of order"), "confirmation again");
	await h.pick("Begin out of order"); await until(() => h.state.contracts.length === 1, "start dispatched");
	assert.equal(selected(h), "2"); assert.deepEqual(h.errors, []);
});
test("browsing keeps a task running; another task's Begin waits until Pi has finished", async (t) => {
	const h = await harness(t), gate = h.block("release"); h.state.script = [gate.step]; const first = h.session.prompt("Work on the first task"); await gate.entered;
	try {
		assert.match(h.text(), /Running/); h.click("2  Second"); assert.equal(selected(h), "1"); assert.equal(h.state.contracts.length, 1);
		assert.match(h.text(), /Begin task once Pi has finished the current request\./, "the greyed Begin says why");
		const top = h.draw().find((line) => stripTerminalSequences(line).includes("Begin task"))!;
		const keyColor = foregroundAnsi(paletteFor(h.theme).key, h.theme.getColorMode());
		assert.ok(!top.replace(/\x1b\[(?:1|22)m/g, "").includes(`${keyColor}B`), "the disabled top button does not advertise a shortcut");
		h.click("Begin task"); h.click("Begin task", true); h.key("b");
		assert.doesNotMatch(h.text(), /Stop and begin|stops the running request/, "browsing offers no way to interrupt");
		assert.equal(selected(h), "1"); assert.equal(h.session.isStreaming, true); assert.equal(h.state.contracts.length, 1);
	} finally { gate.release(); await first; await h.turn(); }
	assert.equal(selected(h), "1"); await h.pick("Begin task", true);
	await until(() => h.text().includes("Begin out of order"), "out-of-order choice once Pi is idle"); await h.pick("Begin out of order");
	assert.equal(selected(h), "2"); assert.equal(h.state.contracts.length, 2); assert.deepEqual(h.errors, []);
});
test("a linked Work without goals learns toward its task and Plan goal, not its title", async (t) => {
	const h = await harness(t, { overview: true }); await learning(h); assert.equal(h.work().lesson?.goal, "First · Do the flow.");
});
