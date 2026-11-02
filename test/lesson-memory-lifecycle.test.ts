/** Reviewed memory is optional, compact and based on Work-local authentic evidence. */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { planPath, reasoningFor } from "../src/core/lesson.ts";
import { memoryEvidence } from "../src/core/lesson-memory.ts";
import type { WorkView } from "../src/core/runtime-store.ts";
import { learning, prepare, submit, sibling, choose, call, KEY, until, type Learning } from "./fixtures/learning.ts";
const proposal = (e: Learning, change = {}) => ({ evidence: memoryEvidence(e.work(), e.task).find((x) => x.kind === "reasoning")!.id, concept: "Bindings", context: "Assignment", summary: "Distinguished rebinding from mutation.", kind: "reasoning", outcome: "demonstrated", ...change });
const remember = (e: Learning, id = "remember", change = {}) => [call(id, "pair_lesson", { action: "remember", observation: proposal(e, change) })];
function start(e: Learning, id = "remember", change = {}) { e.h.state.script = [remember(e, id, change), []]; return e.h.session.prompt("Review a compact observation from my saved reasoning"); }
for (const driver of ["user", "model"] as const) test(`${driver}: Learning On does not enable global memory; review defaults to rejection and only explicit save collects`, async (t) => {
	const e = await learning(t, { driver, linked: false }), { h, memory } = e; await e.reason();
	await h.say("Discuss bindings without collecting", remember(e), []); assert.ok(h.result("remember")?.isError); assert.equal(existsSync(memory.defaultDirectory), false);
	memory.setEnabled(memory.snapshot(), true); let running = start(e, "reject"); await until(() => h.text().includes("? questions")); assert.equal(memory.snapshot().observations.length, 0);
	h.key("?"); assert.match(h.text(), /assistance unknown|Local evidence/); assert.doesNotMatch(h.text(), /recommended/); h.key(KEY.esc); await running; await h.turn(); assert.equal(memory.snapshot().observations.length, 0);
	running = start(e, "save"); await choose(h, 1); await running; await h.turn(); assert.equal(h.result("save")?.isError, false);
	const saved = memory.snapshot().observations[0]; assert.equal(saved.assistance, "unknown"); assert.equal(saved.observedAt, new Date(1).toISOString()); assert.doesNotMatch(JSON.stringify(saved), /Assignment rebinds|pair-shell|a\.txt/);
	assert.equal(e.path(), undefined); assert.deepEqual(e.work().notes, {}); assert.deepEqual(h.errors, []);
});
test("editing assistance and interpretation requires a return to full review; rejection is not renewable consent", async (t) => {
	const e = await learning(t, { memory: true, linked: false }), { h, memory } = e; await e.reason(); h.state.editorText = "Unsent teaching question";
	let running = start(e); await choose(h, 4); await until(() => h.nativeDock().includes("Memory summary")); await h.session.prompt("Needed a hint to distinguish rebinding.");
	await choose(h, 5); await choose(h, 2); await choose(h, 6); await choose(h, 1); assert.equal(memory.snapshot().observations.length, 0); await choose(h, 1); await running; await h.turn();
	const saved = memory.snapshot().observations[0]; assert.equal(saved.assistance, "assisted"); assert.equal(saved.kind, "self-report"); assert.equal(saved.outcome, "reported"); assert.equal(h.state.editorText, "Unsent teaching question");
	h.state.script = [remember(e, "reject"), remember(e, "repeat"), []]; running = h.session.prompt("Review at most once"); await choose(h, 0); await running; await h.turn(); assert.ok(h.result("repeat")?.isError); assert.equal(memory.snapshot().observations.length, 1); assert.deepEqual(h.errors, []);
});
for (const change of ["forget", "disable", "relocate", "import", "profile", "context", "plan", "path", "pause-resume", "cancel", "stop"] as const) test(`an open memory review refuses stale ${change} before saving`, async (t) => {
	const e = await learning(t, { memory: true }), { h, memory } = e; await e.reason(); const b = await sibling(e), running = start(e); await until(() => h.text().includes("? questions"));
	if (change === "forget") memory.forget(memory.snapshot()); else if (change === "disable") memory.setEnabled(memory.snapshot(), false); else if (change === "relocate") memory.setDirectory(memory.snapshot(), join(e.home, "other"));
	else if (change === "import") { const other = memory.approve(memory.snapshot(), { concept: "Old concept", context: "Other context", summary: "A prior observation.", kind: "self-report", outcome: "reported", assistance: "unknown", observedAt: new Date(2).toISOString(), source: { lesson: "a".repeat(64), evidence: "b".repeat(64) } }).observations[0]; memory.forget(memory.snapshot()); memory.importReviewed(memory.snapshot(), [other]); }
	else if (change === "profile" || change === "pause-resume") { await h.edit((s) => s.updateWork({ workId: e.id, revision: e.record().revision }, change === "profile" ? { profile: { ...e.profile, driver: "model" } } : { status: "paused" })); if (change === "pause-resume") await h.edit((s) => s.updateWork({ workId: e.id, revision: e.record().revision }, { status: "open" })); }
	else if (change === "context") await h.edit((s) => s.selectTask({ workId: e.id, revision: e.record().revision }, { planId: h.planId, revision: h.plan().revision }, "2"));
	else if (change === "plan") await h.edit((s) => s.setPlanClosed({ planId: h.planId, revision: h.plan().revision }, true));
	else if (change === "path") await e.save((w) => planPath(w, e.task, 0, "New path during review", reasoningFor(w, e.task).map((x) => x.id), [{ title: "Apply", expectation: "answer" }]) as WorkView);
	else if (change === "cancel") { await h.session.abort(); await running; await h.turn(); assert.equal(memory.snapshot().observations.length, 0); return; }
	else { await h.session.prompt("/pair:stop"); await running; await h.turn(); assert.equal(memory.snapshot().observations.length, 0); return; }
	await choose(h, 1); await running; await h.turn(); assert.ok(h.result("remember")?.isError); assert.equal(memory.snapshot().observations.length, change === "import" ? 1 : 0); assert.deepEqual(h.snapshot().works[b.id], b); assert.deepEqual(h.errors, []);
});
test("enabling memory midway grants no rights, and another Work's same-task evidence is not eligible", async (t) => {
	const e = await learning(t), { h, memory } = e; await e.reason(); const b = await sibling(e), gate = h.block("release", remember(e)); h.state.script = [gate.step, []]; const running = h.session.prompt("Old consent snapshot"); await gate.entered;
	memory.setEnabled(memory.snapshot(), true); gate.release(); await running; await h.turn(); assert.ok(h.result("remember")?.isError);
	await h.say("Never borrow evidence", remember(e, "borrow", { evidence: b.id }), []); assert.ok(h.result("borrow")?.isError); assert.equal(memory.snapshot().observations.length, 0); assert.deepEqual(h.errors, []);
});
test("a genuinely submitted conceptual answer is eligible, with its immutable difficulty and unknown assistance", async (t) => {
	const e = await learning(t, { driver: "model", memory: true, linked: false }), { h, memory } = e; await prepare(e); await submit(e, false); const before = structuredClone(e.path());
	const evidence = memoryEvidence(e.work()).find((x) => x.kind === "question")!; await h.say("Preserve the result", remember(e, "wrong", { evidence: evidence.id, kind: "question", outcome: "demonstrated" }), []); assert.ok(h.result("wrong")?.isError);
	const running = start(e, "save-question", { evidence: evidence.id, kind: "question", outcome: "difficulty" }); await until(() => h.text().includes("? questions")); h.key("?"); assert.doesNotMatch(h.text(), /Change interpretation/); h.key(KEY.down); h.key(KEY.enter); h.key(KEY.enter); await running; await h.turn();
	assert.equal(h.result("save-question")?.isError, false); assert.equal(memory.snapshot().observations[0].outcome, "difficulty"); assert.equal(memory.snapshot().observations[0].assistance, "unknown"); assert.deepEqual(e.path(), before); assert.deepEqual(e.work().notes, {}); assert.deepEqual(h.errors, []);
});
