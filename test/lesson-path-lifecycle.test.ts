/** Unified Work learning: explicit turns, no fabricated source prerequisites or shared personal state. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import { currentStep, journeyFor, planPath, reasoningFor } from "../src/core/lesson.ts";
import * as store from "../src/core/runtime-store.ts";
import { learning, prepare, sibling, open, call, KEY, until, deferred } from "./fixtures/learning.ts";
const probe = { label: "Reasoning", question: "What changes after assignment, and why?", options: ["The binding changes, not the old value", "The old value changes too"] };
const plan = (cwd: string, id: string, task?: string, expectation: "read" | "answer" = "answer") => async () => [call("plan", "pair_lesson", { action: "plan", basis: "Use actual reasoning about bindings", evidence: reasoningFor(store.loadWork(cwd, id), task).map((e) => e.id).slice(-1), steps: [{ title: "Follow the binding", expectation }, { title: "Apply the distinction", expectation: "answer" }] })];
const teach = [call("teach", "pair_lesson", { action: "teach", content: "A binding names a value; assignment changes the binding." })];
for (const driver of ["user", "model"] as const) test(`Explain under ${driver} answers without gates; requested practice is optional and teaching cannot edit`, async (t) => {
	const e = await learning(t, { driver, approach: "explain", linked: driver === "model" }), { h } = e;
	assert.equal(h.state.contracts.length, 0); assert.equal(e.path(), undefined);
	await h.say("Explain bindings with an example", [{ type: "text", text: "Two names may refer to one value." }]);
	assert.equal(e.path(), undefined); assert.deepEqual(e.work().notes, {}); assert.match(h.state.contracts.at(-1)!, /without mandatory probes|no mandatory probes/);
	assert.ok(h.state.tools.at(-1)!.includes("pair_lesson")); assert.ok(!h.state.tools.at(-1)!.includes("write"));
	await h.say("Discuss, do not implement", [call("read", "read", { path: "a.txt" })], [call("write", "write", { path: "a.txt", content: "unauthorized\n" })], []);
	assert.ok(h.result("write")?.isError); assert.equal(h.read("a.txt"), "before\n");
	await h.say("Now I want optional reading practice: a binding is separate from its value", plan(h.cwd, e.id, e.task, "read"), teach, []);
	assert.equal(h.result("plan")?.isError, false); assert.equal(e.path()!.position, 0);
	h.state.script = [teach, []]; h.key("e"); h.key("e"); await until(() => e.path()?.position === 1 && !h.session.isStreaming); await h.turn();
	assert.deepEqual(e.work().notes, {}); assert.ok(!Object.values(e.record().evidence).some((x) => x.kind === "code" || x.kind === "question")); assert.deepEqual(h.errors, []);
});
for (const driver of ["user", "model"] as const) test(`checked ${driver} begins explicitly, captures an ungraded probe and saves a code-free path`, async (t) => {
	const e = await learning(t, { driver, linked: false }), { h } = e;
	h.state.script = [[call("probe", "pair_ask", { purpose: "probe", questions: [probe] })], plan(h.cwd, e.id), teach, []]; h.click("Begin checked learning", true);
	await until(() => h.text().includes("? questions")); assert.equal(e.path(), undefined); assert.deepEqual(reasoningFor(e.work()), []);
	h.key("?"); assert.doesNotMatch(h.text(), /recommended|KEY_|Correct\./); h.click(probe.options[0], true); h.click("Send answers", true);
	await until(() => !!e.step()?.content && !h.session.isStreaming); await h.turn();
	assert.equal(h.result("plan")?.isError, false); assert.equal(e.path()!.revision, 2); assert.equal(e.path()!.position, 0);
	assert.ok(Object.values(e.record().evidence).some((x) => x.kind === "reasoning" && e.record().history.find((v) => v.id === x.historyId)?.kind === "answer"));
	h.key("e"); await h.turn(); assert.equal(e.path()!.position, 0); assert.deepEqual(e.work().notes, {});
	for (const width of [38, 64, 130]) assert.ok(h.draw(width).every((line) => visibleWidth(line) === width)); assert.deepEqual(h.errors, []);
});
test("skipped probes provide no evidence and are not silently reopened; recommendations are refused", async (t) => {
	const e = await learning(t, { linked: false }), { h } = e;
	h.state.script = [[call("skip", "pair_ask", { purpose: "probe", questions: [probe] })], plan(h.cwd, e.id), []]; h.click("Begin checked learning", true);
	await until(() => h.text().includes("? questions")); h.key("?"); h.key(KEY.esc); await h.turn();
	assert.equal(e.path(), undefined); assert.ok(h.result("plan")?.isError); assert.equal(Object.keys(e.record().evidence).length, 0); assert.doesNotMatch(h.text(), /\? questions/);
	await h.say("Do not recommend a probe answer", [call("leading", "pair_ask", { purpose: "probe", questions: [{ ...probe, recommended: 0 }] })], []); assert.ok(h.result("leading")?.isError); assert.deepEqual(h.errors, []);
});
test("two linked Works with different drivers own separate dialogue, paths and evidence on the same task", async (t) => {
	const e = await learning(t), { h } = e, b = await sibling(e); await prepare(e); const first = structuredClone(e.record()), planBefore = structuredClone(h.plan());
	await open(h, b.id); await h.say("B_ONLY_REASONING: assignment reads y and rebinds x", plan(h.cwd, b.id, e.task), teach, []);
	const second = store.workRecord(h.cwd, b.id); assert.ok(second.contexts[second.selectedContextId].path); assert.notEqual(second.contexts[second.selectedContextId].path!.id, first.contexts[first.selectedContextId].path!.id);
	assert.doesNotMatch(h.state.contracts.at(-1)!, /Apply the actual binding distinction|KEY_RIGHT/); assert.deepEqual(e.record(), first); assert.deepEqual(h.plan(), planBefore);
	assert.ok(Object.values(second.evidence).every((x) => x.workId === b.id && x.contextId === second.selectedContextId)); assert.deepEqual(h.errors, []);
});
for (const change of ["profile", "context", "detach", "plan", "path", "pause", "cancel", "stop"] as const) test(`a held teaching response cannot publish into stale ${change} authority`, async (t) => {
	const e = await learning(t), { h } = e, b = await sibling(e), gate = deferred(), release = deferred(); t.after(release.resolve);
	h.state.gate = async (name, input) => { if (name === "pair_lesson" && input.action === "plan") { gate.resolve(); await release.promise; } };
	h.state.script = [plan(h.cwd, e.id, e.task), []]; const running = h.session.prompt("Assignment rebinds x, while y remains separate."); await gate.promise;
	if (change === "profile" || change === "pause") await h.edit((s) => s.updateWork({ workId: e.id, revision: e.record().revision }, change === "pause" ? { status: "paused" } : { profile: { ...e.profile, driver: "model" } }));
	else if (change === "context") await h.edit((s) => s.selectTask({ workId: e.id, revision: e.record().revision }, { planId: h.planId, revision: h.plan().revision }, "2"));
	else if (change === "detach") await h.edit((s) => s.detachWork({ workId: e.id, revision: e.record().revision }, { planId: h.planId, revision: h.plan().revision }));
	else if (change === "plan") await h.edit((s) => s.setPlanClosed({ planId: h.planId, revision: h.plan().revision }, true));
	else if (change === "path") await e.save((w) => planPath(w, e.task, 0, "Newer path", reasoningFor(w, e.task).map((x) => x.id), [{ title: "Current external path", expectation: "answer" }]) as store.WorkView);
	else if (change === "cancel") { const abort = h.session.abort(); release.resolve(); await abort; }
	else await h.session.prompt("/pair:stop");
	release.resolve(); await running; await h.turn(); const a = e.record(), originalContext = a.contexts[Object.keys(a.contexts).find((id) => a.contexts[id].binding.kind !== "work" && (a.contexts[id].binding as any).taskId === "1")!];
	assert.equal(originalContext.path?.basis, change === "path" ? "Newer path" : undefined); assert.deepEqual(store.workRecord(h.cwd, b.id), b); assert.ok(!a.history.some((x) => x.text.startsWith("Learning path:"))); assert.deepEqual(h.errors, []);
});
test("accepted delivery and a closed Plan retain learning, while pause/resume does not revive an old request", async (t) => {
	const e = await learning(t, { driver: "model" }), { h } = e; await prepare(e); const saved = structuredClone(e.path());
	await h.edit(async (s) => { await s.setTaskDone({ planId: h.planId, revision: h.plan().revision }, "1", true); await s.setPlanClosed({ planId: h.planId, revision: h.plan().revision }, true); await s.updateWork({ workId: e.id, revision: e.record().revision }, { status: "finished" }); });
	await h.say("Explain the unfinished learning step", [{ type: "text", text: "The accepted artifact does not answer your prediction." }]); assert.ok(h.state.tools.at(-1)!.includes("pair_lesson")); assert.deepEqual(e.path(), saved);
	h.key("w"); await h.say("Do not implement a closed Plan task", [call("late-write", "write", { path: "a.txt", content: "no\n" })], []); assert.equal(h.read("a.txt"), "before\n"); h.key("l");
	await h.edit((s) => s.updateWork({ workId: e.id, revision: e.record().revision }, { status: "paused" })); assert.equal(e.record().status, "paused");
	await h.edit((s) => s.updateWork({ workId: e.id, revision: e.record().revision }, { status: "finished" })); const turns = h.state.contracts.length; await open(h, e.id); assert.deepEqual(e.path(), saved); assert.equal(h.state.contracts.length, turns);
	await h.say("Resume from the saved question, not onboarding"); assert.match(h.state.contracts.at(-1)!, /KEY_|Predict assignment/); assert.deepEqual(e.path(), saved); assert.deepEqual(h.errors, []);
});
