/** Unified Work learning: explicit turns, no fabricated source prerequisites or shared personal state. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import { planPath, reasoningFor } from "../src/core/learning/lesson.ts";
import * as store from "../src/app/workspace.ts";
import { learning, prepare, sibling, open, call, KEY, until, deferred } from "./fixtures/learning.ts";
const probe = { label: "Reasoning", question: "What changes after assignment, and why?", options: ["The binding changes, not the old value", "The old value changes too"] };
const plan = (cwd: string, id: string, task?: string) => async () => [call("plan", "pair_lesson", { action: "plan", basis: "Use actual reasoning about bindings", evidence: reasoningFor(store.loadWork(cwd, id), task).map((e) => e.id).slice(-1), lessons: [{ title: "Follow the binding" }, { title: "Apply the distinction" }] })];
const teach = [call("teach", "pair_lesson", { action: "teach", content: [{ kind: "read", title: "Bindings", body: "A binding names a value; assignment changes the binding." }] })];
const question = [call("question", "pair_lesson", { action: "question", question: { text: probe.question, correct: 0, options: probe.options.map((text) => ({ text, feedback: "Assignment changes the binding, not the old value." })) } })];
for (const driver of ["user", "model"] as const) test(`Guided walkthrough under ${driver} answers without gates; requested practice is optional and teaching cannot edit`, async (t) => {
	const e = await learning(t, { driver, approach: "explain", linked: driver === "model" }), { h } = e;
	assert.equal(h.state.contracts.length, 0); assert.equal(e.path(), undefined);
	await h.say("Explain bindings with an example", [{ type: "text", text: "Two names may refer to one value." }]);
	assert.equal(e.path(), undefined); assert.deepEqual(e.work().cards, {}); assert.match(h.state.contracts.at(-1)!, /No mandatory probes, quizzes/);
	assert.ok(h.state.tools.at(-1)!.includes("pair_lesson")); assert.ok(!h.state.tools.at(-1)!.includes("write"));
	await h.say("Discuss, do not implement", [call("read", "read", { path: "a.txt" })], [call("write", "write", { path: "a.txt", content: "unauthorized\n" })], []);
	assert.ok(h.result("write")?.isError); assert.equal(h.read("a.txt"), "before\n");
	await h.say("Now I want optional reading practice: a binding is separate from its value", plan(h.cwd, e.id, e.task), teach, []);
	assert.equal(h.result("plan")?.isError, false); assert.equal(e.work().lessonPath!.position, 0);
	e.go("Open step"); h.draw();
	h.state.script = [[call("teach-next", "pair_lesson", { action: "teach", content: [{ kind: "read", title: "A new binding", body: "Rebinding one name leaves the other name alone." }] })], []];
	await h.settledRequest("Next lesson preparation", () => h.key("n"));
	const path = e.work().lessonPath!;
	assert.equal(path.position, 1); assert.equal(path.lessons[1].steps[0]?.title, "A new binding"); assert.equal(h.result("teach-next")?.isError, false);
	assert.ok(h.state.tools.at(-1)!.includes("pair_lesson")); assert.ok(!h.state.tools.at(-1)!.includes("write"));
	assert.deepEqual(e.work().cards, {}); assert.ok(!Object.values(e.record().evidence).some((x) => x.kind === "code" || x.kind === "question")); assert.deepEqual(h.errors, []);
});
for (const driver of ["user", "model"] as const) test(`checked ${driver} begins explicitly, captures an ungraded probe and saves a code-free path`, async (t) => {
	const e = await learning(t, { driver, linked: false }), { h } = e;
	h.state.script = [[call("probe", "pair_ask", { purpose: "probe", questions: [probe] })], plan(h.cwd, e.id, e.task), teach, question, []]; h.click("Start learning", true);
	await until(() => h.text().includes("? questions")); assert.equal(e.path(), undefined); assert.deepEqual(reasoningFor(e.work()), []);
	h.key("?"); assert.doesNotMatch(h.text(), /recommended|KEY_|Correct\./); h.click(probe.options[0], true); h.click("Submit answers", true);
	await until(() => !!h.result("question") && !h.session.isStreaming); await h.turn();
	const path = () => e.work().lessonPath!;
	assert.equal(h.result("plan")?.isError, false); assert.equal(h.result("question")?.isError, false); assert.equal(path().position, 0);
	assert.deepEqual(path().lessons[0].steps.map((step) => step.kind), ["read", "question"]);
	assert.ok(Object.values(e.record().evidence).some((x) => x.kind === "reasoning" && e.record().history.find((v) => v.id === x.historyId)?.kind === "answer"));
	e.go("Open step"); h.key("n"); await h.turn(); assert.equal(path().position, 0, "the unanswered Question still gates Next"); assert.deepEqual(e.work().cards, {});
	for (const width of [38, 64, 130]) assert.ok(h.draw(width).every((line) => visibleWidth(line) === width)); assert.deepEqual(h.errors, []);
});
test("skipped probes provide no evidence and are not silently reopened; recommendations are refused", async (t) => {
	const e = await learning(t, { linked: false }), { h } = e;
	h.state.script = [[call("skip", "pair_ask", { purpose: "probe", questions: [probe] })], plan(h.cwd, e.id, e.task), []]; h.click("Start learning", true);
	await until(() => h.text().includes("? questions")); h.key("?"); h.key(KEY.esc); await h.turn();
	assert.equal(e.path(), undefined); assert.ok(h.result("plan")?.isError); assert.equal(Object.keys(e.record().evidence).length, 0); assert.doesNotMatch(h.text(), /\? questions/);
	await h.say("Do not recommend a probe answer", [call("leading", "pair_ask", { purpose: "probe", questions: [{ ...probe, recommended: 0 }] })], []); assert.ok(h.result("leading")?.isError); assert.deepEqual(h.errors, []);
});
test("two linked Works with different drivers own separate dialogue, paths and evidence on the same task", async (t) => {
	const e = await learning(t), { h } = e, b = await sibling(e); await prepare(e); const first = structuredClone(e.record()), planBefore = structuredClone(h.plan());
	await open(h, b.id); await h.say("B_ONLY_REASONING: assignment reads y and rebinds x", plan(h.cwd, b.id, e.task), teach, []);
	const second = store.workRecord(h.cwd, b.id); assert.ok(second.contexts[second.selectedContextId].lessonPath); assert.notEqual(second.contexts[second.selectedContextId].lessonPath!.id, first.contexts[first.selectedContextId].path!.id);
	assert.equal(second.contexts[second.selectedContextId].path, undefined, "new teaching does not flatten into the sibling's legacy path");
	assert.doesNotMatch(h.state.contracts.at(-1)!, /Apply the actual binding distinction|KEY_RIGHT/); assert.deepEqual(e.record(), first); assert.deepEqual(h.plan(), planBefore);
	assert.ok(Object.values(second.evidence).every((x) => x.workId === b.id && x.contextId === second.selectedContextId)); assert.deepEqual(h.errors, []);
});
// Which relationship changes make a captured request stale is runtime-lifecycle's job; profile stands in for them here.
for (const change of ["profile", "path", "cancel", "stop"] as const) test(`a held teaching response cannot publish into stale ${change} authority`, async (t) => {
	const e = await learning(t), { h } = e, b = await sibling(e), gate = deferred(), release = deferred(); t.after(release.resolve);
	h.state.gate = async (name, input) => { if (name === "pair_lesson" && input.action === "plan") { gate.resolve(); await release.promise; } };
	h.state.script = [plan(h.cwd, e.id, e.task), []]; const running = h.session.prompt("Assignment rebinds x, while y remains separate."); await gate.promise;
	if (change === "profile") await h.edit((s) => s.updateWork({ workId: e.id, revision: e.record().revision }, { profile: { ...e.profile, driver: "model" } }));
	else if (change === "path") await e.save((w) => planPath(w, e.task, 0, "Newer path", reasoningFor(w, e.task).map((x) => x.id), [{ title: "Current external path", expectation: "answer" }]) as store.WorkView);
	else if (change === "cancel") { const abort = h.session.abort(); release.resolve(); await abort; }
	else await h.session.prompt("/pair:stop");
	release.resolve(); await running; await h.turn(); const a = e.record(), originalContext = a.contexts[Object.keys(a.contexts).find((id) => a.contexts[id].binding.kind !== "work" && (a.contexts[id].binding as any).taskId === "1")!];
	assert.equal(originalContext.path?.basis, change === "path" ? "Newer path" : undefined); assert.deepEqual(store.workRecord(h.cwd, b.id), b); assert.ok(!a.history.some((x) => x.text.startsWith("Learning path:"))); assert.deepEqual(h.errors, []);
});
test("accepted delivery and a closed Plan retain learning without reviving an old request", async (t) => {
	const e = await learning(t, { driver: "model" }), { h } = e; await prepare(e); const saved = structuredClone(e.path());
	await h.edit(async (s) => { await s.setWorkTaskDone({ workId: e.id, revision: e.record().revision }, "1", true); await s.setPlanClosed({ planId: h.planId, revision: h.plan().revision }, true); await s.updateWork({ workId: e.id, revision: e.record().revision }, { status: "finished" }); });
	await h.say("Explain the unfinished learning step", [{ type: "text", text: "The accepted artifact does not answer your prediction." }]); assert.ok(h.state.tools.at(-1)!.includes("pair_lesson")); assert.deepEqual(e.path(), saved);
	h.key("w"); await h.say("Do not implement a closed Plan task", [call("late-write", "write", { path: "a.txt", content: "no\n" })], []); assert.equal(h.read("a.txt"), "before\n"); h.click("1  First");
	const turns = h.state.contracts.length; await open(h, e.id); assert.deepEqual(e.path(), saved); assert.equal(h.state.contracts.length, turns);
	await h.say("Resume from the saved question, not onboarding"); assert.match(h.state.contracts.at(-1)!, /KEY_|Predict assignment/); assert.deepEqual(e.path(), saved); assert.deepEqual(h.errors, []);
});
