/** Memory is automatic during learning; each compact save still needs review of Work-local evidence. */
import assert from "node:assert/strict";

import { test } from "node:test";
import { planPath, reasoningFor } from "../src/core/learning/lesson.ts";
import { memoryEvidence } from "../src/core/memory/evidence.ts";
import type { WorkView } from "../src/app/workspace.ts";
import { learning, prepare, submit, sibling, choose, call, KEY, until, type Learning } from "./fixtures/learning.ts";
const proposal = (e: Learning, change = {}) => ({ evidence: memoryEvidence(e.work(), e.task).find((x) => x.kind === "reasoning")!.id, concept: "Bindings", context: "Assignment", summary: "Distinguished rebinding from mutation.", kind: "reasoning", outcome: "demonstrated", ...change });
const remember = (e: Learning, id = "remember", change = {}) => [call(id, "pair_lesson", { action: "remember", observation: proposal(e, change) })];
function start(e: Learning, id = "remember", change = {}) { e.h.state.script = [remember(e, id, change), []]; return e.h.session.prompt("Review a compact observation from my saved reasoning"); }
for (const driver of ["user", "model"] as const) test(`${driver}: Learning On uses memory automatically; review defaults to rejection and only explicit save collects`, async (t) => {
	const e = await learning(t, { driver, linked: false }), { h, memory } = e; await e.reason();
	assert.equal(memory.snapshot().enabled, true); assert.equal(memory.snapshot().observations.length, 0);
	let running = start(e, "reject"); await until(() => h.text().includes("? questions")); assert.equal(memory.snapshot().observations.length, 0);
	h.key("?"); assert.match(h.text(), /assistance unknown|Local evidence/); assert.doesNotMatch(h.text(), /recommended/); h.key(KEY.esc); await running; await h.turn(); assert.equal(memory.snapshot().observations.length, 0);
	running = start(e, "save"); await choose(h, 1); await running; await h.turn(); assert.equal(h.result("save")?.isError, false);
	const saved = memory.snapshot().observations[0]; assert.equal(saved.assistance, "unknown"); assert.equal(saved.observedAt, new Date(1).toISOString()); assert.doesNotMatch(JSON.stringify(saved), /Assignment rebinds|a\.txt/); assert.deepEqual(saved.project, memory.project(h.cwd)); assert.ok(!JSON.stringify(saved).includes(h.cwd));
	assert.equal(e.path(), undefined); assert.deepEqual(e.work().cards, {}); assert.deepEqual(h.errors, []);
});
test("editing assistance and interpretation requires a return to full review; rejection is not renewable consent", async (t) => {
	const e = await learning(t, { linked: false }), { h, memory } = e; await e.reason(); h.state.editorText = "Unsent teaching question";
	let running = start(e); await choose(h, 4); await until(() => h.dialogText().includes("Memory summary"));
	assert.equal(h.state.editorText, "Unsent teaching question"); h.key("Needed a hint to distinguish rebinding."); h.key(KEY.enter);
	await choose(h, 5); await choose(h, 2); await choose(h, 6); await choose(h, 1); assert.equal(memory.snapshot().observations.length, 0); await choose(h, 1); await running; await h.turn();
	const saved = memory.snapshot().observations[0]; assert.equal(saved.assistance, "assisted"); assert.equal(saved.kind, "self-report"); assert.equal(saved.outcome, "reported"); assert.equal(h.state.editorText, "Unsent teaching question");
	h.state.script = [remember(e, "reject"), remember(e, "repeat"), []]; running = h.session.prompt("Review at most once"); await choose(h, 0); await running; await h.turn(); assert.ok(h.result("repeat")?.isError); assert.equal(memory.snapshot().observations.length, 1); assert.deepEqual(h.errors, []);
});
// Which relationship changes make a captured request stale is runtime-lifecycle's job; profile stands in for them here.
for (const change of ["forget", "record", "import", "profile", "path", "cancel", "stop"] as const) test(`an open memory review refuses stale ${change} before saving`, async (t) => {
	const e = await learning(t), { h, memory } = e; await e.reason(); const b = await sibling(e), running = start(e); await until(() => h.text().includes("? questions"));
	if (change === "forget") await memory.forget(memory.snapshot()); else if (change === "record") await memory.approve(memory.snapshot(), { concept: "Old concept", context: "Other context", summary: "A separate reviewed note.", kind: "self-report", outcome: "reported", assistance: "unknown", observedAt: new Date(2).toISOString(), source: { lesson: "a".repeat(64), evidence: "b".repeat(64) } });
	else if (change === "import") { const other = (await memory.approve(memory.snapshot(), { concept: "Old concept", context: "Other context", summary: "A prior observation.", kind: "self-report", outcome: "reported", assistance: "unknown", observedAt: new Date(2).toISOString(), source: { lesson: "a".repeat(64), evidence: "b".repeat(64) } })).observations[0]; await memory.forget(memory.snapshot()); await memory.importReviewed(memory.snapshot(), [other]); }
	else if (change === "profile") await h.edit((s) => s.updateWork({ workId: e.id, revision: e.record().revision }, { profile: { ...e.profile, driver: "model" } }));
	else if (change === "path") await e.save((w) => planPath(w, e.task, 0, "New path during review", reasoningFor(w, e.task).map((x) => x.id), [{ title: "Apply", expectation: "answer" }]) as WorkView);
	else if (change === "cancel") { await h.session.abort(); await running; await h.turn(); assert.equal(memory.snapshot().observations.length, 0); return; }
	else { await h.session.prompt("/pair:stop"); await running; await h.turn(); assert.equal(memory.snapshot().observations.length, 0); return; }
	await choose(h, 1); await running; await h.turn(); assert.ok(h.result("remember")?.isError); assert.equal(memory.snapshot().observations.length, change === "import" || change === "record" ? 1 : 0); assert.deepEqual(h.snapshot().works[b.id], b); assert.deepEqual(h.errors, []);
});
test("memory changes midway grant no rights, and another Work's same-task evidence is not eligible", async (t) => {
	const e = await learning(t), { h, memory } = e; await e.reason(); const b = await sibling(e), gate = h.block("release", remember(e)); h.state.script = [gate.step, []]; const running = h.session.prompt("Old memory snapshot"); await gate.entered;
	await memory.forget(memory.snapshot()); gate.release(); await running; await h.turn(); assert.ok(h.result("remember")?.isError);
	await h.say("Never borrow evidence", remember(e, "borrow", { evidence: b.id }), []); assert.ok(h.result("borrow")?.isError); assert.equal(memory.snapshot().observations.length, 0); assert.deepEqual(h.errors, []);
});
test("a genuinely submitted conceptual answer is eligible, with its immutable difficulty and unknown assistance", async (t) => {
	const e = await learning(t, { driver: "model", linked: false }), { h, memory } = e; await prepare(e); await submit(e, false); const before = structuredClone(e.path());
	const evidence = memoryEvidence(e.work()).find((x) => x.kind === "question")!; await h.say("Preserve the result", remember(e, "wrong", { evidence: evidence.id, kind: "question", outcome: "demonstrated" }), []); assert.ok(h.result("wrong")?.isError);
	const running = start(e, "save-question", { evidence: evidence.id, kind: "question", outcome: "difficulty" }); await until(() => h.text().includes("? questions")); h.key("?"); assert.doesNotMatch(h.text(), /Change interpretation/); h.key(KEY.right); h.key(KEY.down); h.key(KEY.enter); h.key(KEY.enter); await running; await h.turn();
	assert.equal(h.result("save-question")?.isError, false); assert.equal(memory.snapshot().observations[0].outcome, "difficulty"); assert.equal(memory.snapshot().observations[0].assistance, "unknown"); assert.deepEqual(e.path(), before); assert.deepEqual(e.work().cards, {}); assert.deepEqual(h.errors, []);
});
