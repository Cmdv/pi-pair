/** Browsing never starts work; page-bar Start actions are explicit and guarded. */
import assert from "node:assert/strict";
import { test } from "node:test";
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
	assert.match(h.text().replace(/\s+/g, " "), /Accept its outline and brief/); assert.doesNotMatch(h.text(), /All tasks are complete|Start task/);
});
test("build task browsing is passive and Start task sends one request", async (t) => {
	const h = await harness(t, { overview: true }); h.click("2  Second"); await h.turn(); assert.equal(selected(h), "1");
	h.click("1  First"); await h.pick("Start task", true); assert.equal(h.state.contracts.length, 1);
	assert.match(h.state.contracts[0], /Start task|Task 1/); assert.equal(selected(h), "1"); assert.deepEqual(h.errors, []);
});
test("browsing keeps a task running; another task's Start waits until Pi has finished", async (t) => {
	const h = await harness(t), gate = h.block("release"); h.state.script = [gate.step]; const first = h.session.prompt("Work on the first task"); await gate.entered;
	try {
		assert.match(h.text(), /Running/); h.click("2  Second"); assert.equal(selected(h), "1"); assert.equal(h.state.contracts.length, 1);
		assert.match(h.text(), /Start task once Pi has finished the current request\./, "the greyed Start says why");
		h.click("Start task", true); h.key("s");
		assert.doesNotMatch(h.text(), /Stop and start|stops the running request/, "browsing offers no way to interrupt");
		assert.equal(selected(h), "1"); assert.equal(h.session.isStreaming, true); assert.equal(h.state.contracts.length, 1);
	} finally { gate.release(); await first; await h.turn(); }
	assert.equal(selected(h), "1"); await h.pick("Start task", true);
	await until(() => h.text().includes("Start out of order"), "out-of-order choice once Pi is idle"); await h.pick("Start out of order");
	assert.equal(selected(h), "2"); assert.equal(h.state.contracts.length, 2); assert.deepEqual(h.errors, []);
});
test("a linked Work without goals learns toward its task and Plan goal, not its title", async (t) => {
	const h = await harness(t, { overview: true }); await learning(h); assert.equal(h.work().lesson?.goal, "First · Do the flow.");
});
