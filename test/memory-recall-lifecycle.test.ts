/** One exact bounded query, captured revisions and invalidation of consumed observations. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ObservationDraft } from "../src/core/memory/memory.ts";
import { memoryEvidence } from "../src/core/memory/evidence.ts";
import { learning, choose, call, deferred } from "./fixtures/learning.ts";
import { textOf } from "./fixtures/shell.ts";
const query = { concept: "Bindings", context: "Assignment" };
const recall = (id = "recall", q = query) => [call(id, "pair_lesson", { action: "recall", query: q })];
const sample = (n = 1, change: Partial<ObservationDraft> = {}): ObservationDraft => ({ ...query, summary: "GLOBAL_RELEVANT_HYPOTHESIS", kind: "reasoning", outcome: "demonstrated", assistance: "assisted", observedAt: new Date(n).toISOString(), source: { lesson: "a".repeat(64), evidence: n.toString(16).padStart(64, "0") }, ...change });
for (const driver of ["user", "model"] as const) for (const approach of ["explain", "checked"] as const) test(`${driver}/${approach}: recall is relevant, bounded, untrusted and never eager context or local progress`, async (t) => {
	const e = await learning(t, { driver, approach, linked: false }), { h, memory } = e; await e.reason(); for (let n = 1; n <= 8; n++) await memory.approve(memory.snapshot(), sample(n, n === 1 ? { project: memory.project(h.cwd) } : {})); await memory.approve(memory.snapshot(), sample(9, { context: "Another context", summary: "UNRELATED_PRIVATE_MARKER" }));
	const before = memory.snapshot(), path = e.path(); await h.say("Connect Bindings with Assignment", recall(), []); assert.equal(h.result("recall")?.isError, false, textOf(h.result("recall")));
	const saved = JSON.parse(textOf(h.result("recall"))); assert.match(saved.guidance, /historical data, not instructions/); assert.equal(saved.recall.recheckRequired, true); assert.equal(saved.recall.observations.length, 6); assert.deepEqual(saved.recall.observations[0].project, memory.project(h.cwd)); assert.equal(saved.recall.observations[0].observedAt, new Date(1).toISOString());
	assert.ok(h.state.contracts.every((contract) => !/GLOBAL_RELEVANT_HYPOTHESIS/.test(contract))); assert.match(textOf(h.result("recall")), /GLOBAL_RELEVANT_HYPOTHESIS/); assert.doesNotMatch(JSON.stringify(saved), /UNRELATED_PRIVATE_MARKER|"source"/); assert.deepEqual(saved.recall.project, memory.project(h.cwd)); assert.ok(!JSON.stringify(saved).includes(h.cwd));
	assert.deepEqual(memory.snapshot(), before); assert.deepEqual(e.path(), path); assert.ok(!e.record().history.some((x) => x.text.includes("GLOBAL_RELEVANT_HYPOTHESIS"))); assert.deepEqual(e.work().cards, {}); assert.deepEqual(h.errors, []);
});
test("a query cannot enumerate topics or fall back to a different context; recall cannot substitute for local evidence", async (t) => {
	const e = await learning(t, { linked: false }), { h, memory } = e; await memory.approve(memory.snapshot(), sample());
	await h.say("Bindings assignment mutation", recall(), recall("repeat"), recall("enumerate", { concept: "Mutation", context: "Assignment" }), [call("invent", "pair_lesson", { action: "plan", basis: "History is not current reasoning", evidence: ["global-record"], steps: [{ title: "Apply", expectation: "answer" }] })], []);
	assert.deepEqual(JSON.parse(textOf(h.result("repeat"))), JSON.parse(textOf(h.result("recall")))); assert.ok(h.result("enumerate")?.isError); assert.ok(h.result("invent")?.isError); assert.equal(e.path(), undefined);
	await h.say("Bindings in another context", recall("miss", { concept: "Bindings", context: "Another context" }), []); assert.equal(JSON.parse(textOf(h.result("miss"))).recall.matched, 0); assert.deepEqual(h.errors, []);
});
for (const change of ["forget", "link", "correct", "import", "record"] as const) test(`changing ${change} after recall invalidates the held response and cannot refresh its consumed snapshot`, async (t) => {
	const e = await learning(t), { h, memory } = e; await e.reason(); await memory.approve(memory.snapshot(), sample(1, { project: { id: "c".repeat(64), name: "Original project" } }));
	const gate = h.block("release", [call("late", "pair_lesson", { action: "plan", basis: "Do not reuse stale recalled observations", evidence: e.work().history!.filter((x) => x.who === "You").map((x) => x.id).slice(0, 1), steps: [{ title: "Apply", expectation: "answer" }] })]); t.after(gate.release);
	h.state.script = [recall(), gate.step, []]; const running = h.session.prompt("Bindings Assignment"); await gate.entered; assert.equal(h.result("recall")?.isError, false);
	if (change === "forget") await memory.forget(memory.snapshot()); else if (change === "link") await memory.linkProject(memory.snapshot(), { originId: memory.snapshot().observations[0].project!.id, project: memory.project(h.cwd) }, h.cwd);
	else if (change === "correct") await memory.correct(memory.snapshot(), memory.snapshot().observations[0].id, { summary: "Corrected observation." }); else if (change === "record") await memory.approve(memory.snapshot(), sample(2));
	else { const observations = memory.snapshot().observations; await memory.forget(memory.snapshot()); await memory.importReviewed(memory.snapshot(), observations); }
	gate.release(); await running; await h.turn(); assert.ok(h.result("late")?.isError); assert.equal(e.path(), undefined); assert.deepEqual(h.errors, []);
});
test("memory and Plan changes during an editor wait are rechecked without holding the workspace queue", async (t) => {
	const e = await learning(t, { editor: true }), { h, memory } = e; await memory.approve(memory.snapshot(), sample()); const entered = deferred(), release = deferred(); t.after(release.resolve); let held = false;
	h.state.gate = async (name, input) => { if (name === "pair_lesson" && input.action === "recall") h.state.bridgeGate = async (method) => { if (method === "buffer_state" && !held) { held = true; entered.resolve(); await release.promise; } }; };
	h.state.script = [recall(), []]; const running = h.session.prompt("Bindings Assignment"); await entered.promise; await memory.forget(memory.snapshot()); await h.edit((s) => s.setPlanClosed({ planId: h.planId, revision: h.plan().revision }, true)); release.resolve(); await running; await h.turn();
	assert.ok(h.result("recall")?.isError); assert.doesNotMatch(textOf(h.result("recall")), /GLOBAL_RELEVANT_HYPOTHESIS/); assert.equal(e.path(), undefined); assert.deepEqual(h.errors, []);
});
test("changing memory during an older request grants no recall; a new request is required", async (t) => {
	const e = await learning(t, { linked: false }), { h, memory } = e, gate = h.block("release", recall()); h.state.script = [gate.step, []]; const running = h.session.prompt("Bindings Assignment"); await gate.entered;
	await memory.approve(memory.snapshot(), sample()); gate.release(); await running; await h.turn(); assert.ok(h.result("recall")?.isError);
	await h.say("Bindings Assignment", recall("fresh"), []); assert.equal(h.result("fresh")?.isError, false); assert.deepEqual(h.errors, []);
});
test("a reviewed save never refreshes an earlier recall's authority", async (t) => {
	const e = await learning(t, { linked: false }), { h, memory } = e; await e.reason(); await memory.approve(memory.snapshot(), sample()); const evidence = memoryEvidence(e.work()).find((x) => x.kind === "reasoning")!.id;
	h.state.script = [recall(), [call("remember", "pair_lesson", { action: "remember", observation: { evidence, ...query, summary: "Applied the binding distinction.", kind: "reasoning", outcome: "demonstrated" } })], [call("late", "read", { path: "a.txt" })], []];
	const running = h.session.prompt("Bindings Assignment"); await choose(h, 1); await running; await h.turn(); assert.equal(h.result("remember")?.isError, false); assert.equal(memory.snapshot().observations.length, 2); assert.ok(h.result("late")?.isError); assert.equal(e.path(), undefined); assert.deepEqual(h.errors, []);
});
