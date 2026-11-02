/** Work-owned source checks keep provisional settlement and explicit Next as distinct boundaries. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { memoryEvidence } from "../src/core/lesson-memory.ts";
import { planPath, reasoningFor } from "../src/core/lesson.ts";
import { updateNote } from "../src/core/notes.ts";
import type { WorkView } from "../src/core/runtime-store.ts";
import { learning, prepare, sibling, assess, choose, call, KEY, until, deferred } from "./fixtures/learning.ts";
for (const driver of ["user", "model"] as const) test(`${driver}: a source pass settles only into its Work, stays unknown-authored, and waits for Next`, async (t) => {
	const e = await learning(t, { driver, editor: true }), { h } = e, b = await sibling(e); await prepare(e, "code"); const note = structuredClone(Object.values(e.work().notes)[0]);
	h.write("a.txt", "after\n"); const block = h.block("release"); t.after(block.release); h.state.script = [assess(), block.step]; h.click("Check my changes", true); await block.entered;
	assert.equal(e.step().code!.attempts.at(-1)!.state, "checking"); assert.equal(e.step().code!.attempts.at(-1)!.result!.passed, true); assert.ok(!Object.values(e.record().evidence).some((x) => x.kind === "code")); h.key("e"); assert.equal(e.path()!.position, 0);
	block.release(); await h.turn(); assert.equal(e.step().code!.attempts.at(-1)!.state, "passed"); assert.equal(e.path()!.position, 0);
	const evidence = Object.values(e.record().evidence).find((x) => x.kind === "code")!; assert.equal(evidence.authorship, "unknown"); assert.equal(evidence.assistance, "unknown"); assert.ok(!memoryEvidence(e.work(), e.task).some((x) => x.kind === "code"));
	assert.deepEqual(e.work().notes[note.id].baselines, note.baselines); assert.equal(e.work().notes[note.id].revisions!.at(-1)!.code.text, "after"); assert.deepEqual(h.snapshot().works[b.id], b);
	h.write("a.txt", "unassessed\n"); h.key("e"); await h.turn(); assert.equal(e.path()!.position, 0); h.key(KEY.esc); h.write("a.txt", "after\n");
	h.state.script = [[{ type: "text", text: "Explain the actual saved result." }], []]; h.key("e"); h.key("e"); await until(() => e.path()?.position === 1 && !h.session.isStreaming); await h.turn();
	assert.equal(e.record().history.filter((x) => x.id.endsWith(":next")).length, 1); assert.deepEqual(h.snapshot().works[b.id], b); assert.ok(!h.plan().tasks[0].done); assert.deepEqual(h.errors, []);
});
test("a separate Model implementation and delivery report never become learner achievement; teaching/assessment cannot write", async (t) => {
	const e = await learning(t, { driver: "model", editor: true }), { h } = e; await prepare(e, "code"); h.click("Conversation", true);
	await h.say("Implement this explicitly", [call("source", "read", { path: "a.txt" })], [call("implementation", "write", { path: "a.txt", content: "model artifact\n" })], [call("report", "pair_report", { status: "implemented", summary: "Changed the artifact.", checks: "Fixture only.", commitMessage: "fix: apply binding" })], []);
	assert.equal(h.result("implementation")?.isError, false); assert.equal(h.read("a.txt"), "model artifact\n"); assert.ok(Object.values(e.record().evidence).some((x) => x.kind === "delivery" && x.authorship === "model")); h.key("l");
	await h.say("Explain, never inherit implementation authority", [call("read-guide", "read", { path: "a.txt" })], [call("guide-write", "write", { path: "a.txt", content: "no\n" })], []); assert.ok(h.result("guide-write")?.isError);
	h.state.script = [assess(), [call("assess-write", "write", { path: "a.txt", content: "no\n" })], []]; h.key("v"); await until(() => e.step().code!.attempts.at(-1)?.state === "passed"); await h.turn(); assert.ok(h.result("assess-write")?.isError);
	assert.equal(h.read("a.txt"), "model artifact\n"); assert.ok(!memoryEvidence(e.work(), e.task).some((x) => x.kind === "code")); assert.deepEqual(h.errors, []);
});
for (const authorship of ["user", "model", "mixed"] as const) test(`explicit ${authorship} attribution preserves assistance unknown and only eligible learner contributions reach proposals`, async (t) => {
	const e = await learning(t, { driver: "model", linked: false, editor: true }), { h } = e; await prepare(e, "code"); h.write("a.txt", "attributed\n"); h.state.script = [assess(), []]; h.click("Identify contribution and check", true);
	await choose(h, authorship === "user" ? 1 : authorship === "model" ? 2 : 3);
	if (authorship === "mixed") { await until(() => h.text().includes("? questions")); h.key("?"); h.key(KEY.down); h.key(KEY.down); h.key(KEY.enter); await until(() => /Type|answer/i.test(h.nativeDock())); await h.session.prompt("I repaired the binding comparison after a supplied example."); h.click("Send answers", true); }
	await until(() => e.step().code!.attempts.at(-1)?.state === "passed", "attributed settled pass"); await h.turn();
	const evidence = Object.values(e.record().evidence).find((x) => x.kind === "code")!; assert.equal(evidence.authorship, authorship); assert.equal(evidence.assistance, "unknown");
	assert.equal(memoryEvidence(e.work()).some((x) => x.kind === "code"), authorship !== "model"); if (authorship === "mixed") assert.match(evidence.contribution!, /repaired the binding/); assert.deepEqual(h.errors, []);
});
for (const change of ["source", "guidance", "path", "profile", "context", "detach", "plan", "pause-resume", "cancel", "stop", "disconnect"] as const) test(`a provisional code pass cannot survive ${change} before settlement`, async (t) => {
	const e = await learning(t, { driver: "model", editor: true }), { h } = e, b = await sibling(e); await prepare(e, "code"); const context = e.record().selectedContextId;
	h.write("a.txt", "checked\n"); const block = h.block(change === "cancel" ? "abort" : "release"); t.after(block.release); h.state.script = [assess(), block.step]; h.key("v"); await block.entered;
	if (change === "source") h.write("a.txt", "changed again\n");
	else if (change === "guidance") await e.save((w) => ({ ...w, notes: updateNote(w.notes, e.step().code!.note, { text: "A new requirement" }) }));
	else if (change === "path") await e.save((w) => planPath(w, e.task, e.path()!.revision, "New future", reasoningFor(w, e.task).map((x) => x.id), [{ title: "New future", expectation: "answer" }]) as WorkView);
	else if (change === "profile" || change === "pause-resume") { await h.edit((s) => s.updateWork({ workId: e.id, revision: e.record().revision }, change === "profile" ? { profile: { ...e.profile, driver: "user" } } : { status: "paused" })); if (change === "pause-resume") await h.edit((s) => s.updateWork({ workId: e.id, revision: e.record().revision }, { status: "open" })); }
	else if (change === "context") await h.edit((s) => s.selectTask({ workId: e.id, revision: e.record().revision }, { planId: h.planId, revision: h.plan().revision }, "2"));
	else if (change === "detach") await h.edit((s) => s.detachWork({ workId: e.id, revision: e.record().revision }, { planId: h.planId, revision: h.plan().revision }));
	else if (change === "plan") await h.edit((s) => s.setPlanClosed({ planId: h.planId, revision: h.plan().revision }, true));
	else if (change === "cancel") await h.session.abort(); else if (change === "stop") await h.session.prompt("/pair:stop"); else h.disconnect();
	block.release(); await h.turn(); const path = e.record().contexts[context].path!; assert.equal(path.position, 0); assert.notEqual(path.steps[0].code!.attempts.at(-1)!.state, "passed"); assert.ok(!Object.values(e.record().evidence).some((x) => x.kind === "code")); assert.deepEqual(h.snapshot().works[b.id], b); assert.deepEqual(h.errors, []);
});
for (const change of ["dirty", "unchanged", "missing-capability"] as const) test(`Check refuses ${change} source without an attempt`, async (t) => {
	const e = await learning(t, { linked: false, editor: true, bufferState: change !== "missing-capability" }), { h } = e; await prepare(e, "code"); if (change !== "unchanged") h.write("a.txt", "saved\n"); if (change === "dirty") h.state.dirty = true;
	h.key("v"); await h.turn(); assert.equal(e.step().code!.attempts.length, 0); assert.equal(e.path()!.position, 0); assert.deepEqual(h.errors, []);
});
test("editor waits do not hold the storage queue and recheck changed guidance before starting", async (t) => {
	const e = await learning(t, { linked: false, editor: true }), { h } = e; await prepare(e, "code"); h.write("a.txt", "saved\n"); const entered = deferred(), release = deferred(); t.after(release.resolve); let held = false;
	h.state.bridgeGate = async (method) => { if (method === "buffer_state" && !held) { held = true; entered.resolve(); await release.promise; } }; h.key("v"); await entered.promise;
	await e.save((w) => ({ ...w, notes: updateNote(w.notes, e.step().code!.note, { text: "Changed during editor wait" }) })); release.resolve(); await h.turn(); assert.equal(e.step().code!.attempts.length, 0); assert.deepEqual(h.errors, []);
});
