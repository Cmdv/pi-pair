/** Real UI submissions retain the existing shuffled, hidden-key, single-attempt mechanism. */
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { test } from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import { planPath, reasoningFor } from "../src/core/lesson.ts";
import { memoryEvidence } from "../src/core/lesson-memory.ts";
import type { WorkView } from "../src/core/runtime-store.ts";
import { learning, prepare, submit, sibling, open, draft, call, KEY, until } from "./fixtures/learning.ts";
for (const driver of ["user", "model"] as const) test(`${driver}: hidden saved choices, explicit submission, real evidence and exactly one Continue`, async (t) => {
	const e = await learning(t, { driver }), { h } = e, b = await sibling(e, driver === "user" ? "model" : "user"); await prepare(e, "answer", false);
	await h.say("Prepare the application question", [call("question", "pair_lesson", { action: "question", question: draft })], []);
	const check = structuredClone(e.step().check!); assert.equal(check.options.length, 3); assert.equal(new Set(check.options.map((x) => x.id)).size, 3);
	assert.doesNotMatch(JSON.stringify(h.result("question").content), /KEY_|"correct"|recommended/); assert.doesNotMatch(h.state.contracts.at(-1)!, /KEY_|"correct"/);
	h.key("q"); assert.doesNotMatch(h.text(), /KEY_|recommended|Other…/); const screen = h.text(); assert.ok(screen.indexOf(check.options[0].text) < screen.indexOf(check.options[1].text)); h.key(KEY.esc);
	assert.deepEqual(e.step().check, check); await submit(e); assert.equal(e.path()!.position, 0); assert.match(h.text(), /KEY_RIGHT/);
	const evidence = memoryEvidence(e.work(), e.task).find((x) => x.kind === "question")!; assert.equal(evidence.outcome, "demonstrated"); assert.equal(e.record().evidence[evidence.id].authorship, "user"); assert.equal(e.record().evidence[evidence.id].assistance, "unknown");
	assert.equal(e.record().history.filter((x) => x.id === `${check.id}:answer`).length, 1); assert.deepEqual(e.work().notes, {});
	h.state.script = [[{ type: "text", text: "Apply the distinction to another prediction." }], []]; h.key("e"); h.key("e"); await until(() => e.path()?.position === 1 && !h.session.isStreaming); await h.turn();
	assert.equal(e.record().history.filter((x) => x.id === `${check.id}:continue`).length, 1); assert.equal(Object.values(e.record().evidence).filter((x) => x.kind === "question").length, 1);
	assert.deepEqual(h.snapshot().works[b.id], b); assert.ok(!h.plan().tasks[0].done); assert.deepEqual(h.errors, []);
});
test("incorrect answers remain immutable; Continue requests repair, never another attempt or mastery", async (t) => {
	const e = await learning(t, { driver: "model", linked: false }), { h } = e; await prepare(e); await submit(e, false);
	const check = structuredClone(e.step().check); assert.equal(e.path()!.position, 0); assert.equal(memoryEvidence(e.work()).find((x) => x.kind === "question")!.outcome, "difficulty");
	for (const action of ["submit", "continue", "question"]) { await h.say("Discuss my mistake without taking my place", [call(action, "pair_lesson", { action, question: draft, choice: check!.correct })], []); assert.ok(h.result(action)?.isError); assert.deepEqual(e.step().check, check); }
	h.state.script = [[{ type: "text", text: "Let's repair the distinction before the next concept." }], []]; h.click("Continue", true); await until(() => e.path()?.position === 1 && !h.session.isStreaming); await h.turn();
	assert.match(h.state.contracts.at(-1)!, /[Dd]iagnos.*repair/); assert.equal(e.path()!.steps[0].check!.attempt!.correct, false); assert.equal(Object.values(e.record().evidence).filter((x) => x.kind === "question").length, 1); assert.deepEqual(h.errors, []);
});
test("saved choices and feedback resume passively without the old transcript or replayed authority", async (t) => {
	const e = await learning(t, { linked: false }), { h } = e; await prepare(e); await submit(e, false); await h.say("Discuss my answer without changing the step"); const saved = structuredClone(e.path()), old = h.session.sessionFile!, turns = h.state.contracts.length;
	await open(h, e.id); rmSync(old); assert.deepEqual(e.path(), saved); assert.equal(h.state.contracts.length, turns); assert.match(h.text(), /Feedback saved|Not correct/);
	h.key("q"); assert.doesNotMatch(h.text(), /Check your reasoning/); await h.say("Discuss the misconception without restarting"); assert.match(h.state.contracts.at(-1)!, /KEY_|Not correct/); assert.deepEqual(e.path(), saved); assert.deepEqual(h.errors, []);
});
for (const change of ["off", "approach", "driver", "pause", "context", "plan", "path", "stop"] as const) test(`an open submission modal cannot use stale ${change} authority`, async (t) => {
	const e = await learning(t), { h } = e; await prepare(e); const context = e.record().selectedContextId, check = e.step().check!;
	h.key("q"); h.click(`○ ${check.options[0].text}`);
	if (["off", "approach", "driver", "pause"].includes(change)) await h.edit((s) => s.updateWork({ workId: e.id, revision: e.record().revision }, change === "pause" ? { status: "paused" } : { profile: { ...e.profile, ...(change === "driver" ? { driver: "model" } : { learning: { enabled: change !== "off", approach: "explain" } }) } }));
	else if (change === "context") await h.edit((s) => s.selectTask({ workId: e.id, revision: e.record().revision }, { planId: h.planId, revision: h.plan().revision }, "2"));
	else if (change === "plan") await h.edit((s) => s.setPlanClosed({ planId: h.planId, revision: h.plan().revision }, true));
	else if (change === "path") await e.save((w) => planPath(w, e.task, e.path()!.revision, "Newer future", reasoningFor(w, e.task).map((x) => x.id), [{ title: "New future", expectation: "answer" }]) as WorkView);
	else { await h.session.prompt("/pair:stop"); await h.turn(); assert.equal(e.record().contexts[context].path!.steps[0].check!.attempt, undefined); return; }
	h.click("Submit answer", true); await h.turn(); assert.equal(e.record().contexts[context].path!.steps[0].check!.attempt, undefined); assert.ok(!e.record().history.some((x) => x.id === `${check.id}:answer`)); assert.deepEqual(h.errors, []);
});
test("checked-origin steps cannot become reading-only completion after a profile switch; narrow choices remain cancellable", async (t) => {
	const e = await learning(t, { linked: false }), { h } = e; await prepare(e, "answer", false);
	const long = { ...draft, text: "Predict and explain. ".repeat(30), options: draft.options.map((x) => ({ ...x, text: `${x.text}: ${"binding and value ".repeat(20)}` })) };
	await h.say("Prepare a long question", [call("long", "pair_lesson", { action: "question", question: long })], []); const saved = structuredClone(e.path()); h.key("q");
	for (const rows of [12, 16, 30]) for (const width of [38, 64, 130]) { h.resize(rows); assert.ok(h.draw(width).every((line) => visibleWidth(line) === width)); } h.key(KEY.esc); assert.deepEqual(e.path(), saved); h.resize(48);
	await h.edit((s) => s.updateWork({ workId: e.id, revision: e.record().revision }, { profile: { ...e.profile, learning: { enabled: true, approach: "explain" } } })); h.key("e"); await h.turn(); assert.deepEqual(e.path(), saved); assert.deepEqual(h.errors, []);
});
