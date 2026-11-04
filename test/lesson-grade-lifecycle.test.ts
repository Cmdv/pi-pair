/** Real UI submissions retain the existing shuffled, hidden-key, single-attempt mechanism. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import { planPath, questionStep, teachStep } from "../src/core/lesson.ts";
import { memoryEvidence } from "../src/core/lesson-memory.ts";
import type { WorkView } from "../src/core/runtime-store.ts";
import { learning, prepare, submit, sibling, draft, call, KEY, until } from "./fixtures/learning.ts";
for (const driver of ["user", "model"] as const) test(`${driver}: hidden saved choices, explicit submission, real evidence and one automatic step finish`, async (t) => {
	const e = await learning(t, { driver }), { h } = e, b = await sibling(e, driver === "user" ? "model" : "user"); await prepare(e, "answer", false);
	await h.say("Prepare the application question", [call("question", "pair_lesson", { action: "question", question: draft })], []);
	const check = structuredClone(e.step().check!); assert.equal(check.options.length, 3); assert.equal(new Set(check.options.map((x) => x.id)).size, 3);
	assert.doesNotMatch(JSON.stringify(h.result("question").content), /KEY_|"correct"|recommended/); assert.doesNotMatch(h.state.contracts.at(-1)!, /KEY_|"correct"/);
	e.answer(); assert.doesNotMatch(h.text(), /KEY_|recommended|Other…/); const screen = h.text(); assert.ok(screen.indexOf(check.options[0].text) < screen.indexOf(check.options[1].text)); h.key(KEY.esc);
	assert.deepEqual(e.step().check, check);
	// Submitting finishes the step and asks for the next step's cards at once.
	h.state.script = [[{ type: "text", text: "Step 2's notes." }], []]; const saved = await submit(e);
	await until(() => !h.session.isStreaming); await h.turn(); assert.equal(e.path()!.position, 1); assert.match(h.text(), /KEY_RIGHT/); assert.match(h.state.contracts.at(-1)!, /Write step 2/);
	assert.equal(saved.attempt!.correct, true); assert.equal(e.path()!.steps.length, 2);
	const evidence = memoryEvidence(e.work(), e.task).find((x) => x.kind === "question")!; assert.equal(evidence.outcome, "demonstrated"); assert.equal(e.record().evidence[evidence.id].authorship, "user"); assert.equal(e.record().evidence[evidence.id].assistance, "unknown");
	assert.equal(e.record().history.filter((x) => x.id === `${check.id}:answer`).length, 1); assert.equal(e.record().history.filter((x) => x.id === `${check.id}:continue`).length, 1); assert.deepEqual(e.work().notes, {});
	assert.equal(Object.values(e.record().evidence).filter((x) => x.kind === "question").length, 1);
	assert.deepEqual(h.snapshot().works[b.id], b); assert.ok(!h.plan().tasks[0].done); assert.deepEqual(h.errors, []);
});
test("an incorrect answer stays immutable; a review step then asks a fresh question on the same idea", async (t) => {
	const e = await learning(t, { driver: "model", linked: false }), { h } = e; await prepare(e);
	h.state.script = [[{ type: "text", text: "Repairing the distinction." }], []]; const check = await submit(e, false); await until(() => !h.session.isStreaming); await h.turn();
	assert.equal(e.path()!.position, 1); assert.equal(e.path()!.steps[1].review, true); assert.equal(e.path()!.steps.length, 3); assert.match(h.state.contracts.at(-1)!, /Step 2 reviews the question the user just missed/);
	assert.equal(memoryEvidence(e.work()).find((x) => x.kind === "question")!.outcome, "difficulty");
	await h.say("Let me answer again", [call("again", "pair_lesson", { action: "question", question: draft })], []); assert.ok(h.result("again")?.isError);
	assert.deepEqual(e.path()!.steps[0].check, check); assert.equal(Object.values(e.record().evidence).filter((x) => x.kind === "question").length, 1);
	// A missed review question does not add yet another review.
	await e.save((w) => teachStep(w, e.task, e.path()!.revision, e.step().id, [{ title: "Repair", body: "Rebinding never changes the old value." }]) as WorkView);
	await e.save((w) => questionStep(w, e.task, e.path()!.revision, e.step().id, draft) as WorkView);
	h.state.script = [[{ type: "text", text: "Next." }], []]; await submit(e, false); await until(() => !h.session.isStreaming); await h.turn();
	assert.equal(e.path()!.steps.length, 3); assert.equal(e.path()!.position, 2); assert.deepEqual(h.errors, []);
});
for (const change of ["off", "context", "stop"] as const) test(`a chosen answer cannot be submitted once ${change} removes its authority`, async (t) => {
	const e = await learning(t), { h } = e; await prepare(e); const context = e.record().selectedContextId, check = e.step().check!;
	e.answer(); h.click(`○ ${check.options[0].text}`); assert.match(h.text(), /Submit answer/);
	if (change === "off") await h.edit((s) => s.updateWork({ workId: e.id, revision: e.record().revision }, { profile: { ...e.profile, learning: { enabled: false, approach: "explain" } } }));
	else if (change === "context") await h.edit((s) => s.selectTask({ workId: e.id, revision: e.record().revision }, { planId: h.planId, revision: h.plan().revision }, "2"));
	else { await h.session.prompt("/pair:stop"); await h.turn(); assert.equal(e.record().contexts[context].path!.steps[0].check!.attempt, undefined); return; }
	await h.turn(); if (h.text().includes("Submit answer")) { h.click("Submit answer", true); await h.turn(); }
	assert.equal(e.record().contexts[context].path!.steps[0].check!.attempt, undefined); assert.ok(!e.record().history.some((x) => x.id === `${check.id}:answer`)); assert.deepEqual(h.errors, []);
});
test("checked-origin steps cannot become reading-only completion after a profile switch; narrow choices remain cancellable", async (t) => {
	const e = await learning(t, { linked: false }), { h } = e; await prepare(e, "answer", false);
	const long = { ...draft, text: "Predict and explain. ".repeat(30), options: draft.options.map((x) => ({ ...x, text: `${x.text}: ${"binding and value ".repeat(20)}` })) };
	await h.say("Prepare a long question", [call("long", "pair_lesson", { action: "question", question: long })], []); const saved = structuredClone(e.path()); e.answer();
	for (const rows of [12, 16, 30]) for (const width of [38, 64, 130]) { h.resize(rows); assert.ok(h.draw(width).every((line) => visibleWidth(line) === width)); } h.key(KEY.esc); assert.deepEqual(e.path(), saved); h.resize(48);
	await h.edit((s) => s.updateWork({ workId: e.id, revision: e.record().revision }, { profile: { ...e.profile, learning: { enabled: true, approach: "explain" } } })); h.key("e"); await h.turn(); assert.deepEqual(e.path(), saved); assert.deepEqual(h.errors, []);
});
test("< and > move between a step's cards", async (t) => {
	const e = await learning(t), { h } = e; await prepare(e);
	e.answer(); assert.match(h.text(), /Card 2 of 2/);
	h.key(">"); assert.match(h.text(), /Card 2 of 2/);
	h.key("<"); assert.match(h.text(), /Card 1 of 2 · Assignment rebinds/);
	h.key("<"); assert.match(h.text(), /Card 1 of 2/);
	h.key(">"); assert.match(h.text(), /Card 2 of 2/);
});
test("< and > move between the steps you have reached", async (t) => {
	const e = await learning(t), { h } = e; await prepare(e); await submit(e);
	h.key(KEY.esc); assert.match(h.text(), /Step 1 of 2 · Predict assignment/); assert.doesNotMatch(h.text(), /Previous step/);
	h.key(">"); assert.match(h.text(), /Step 2 of 2 · Explain the repair/);
	h.key(">"); assert.match(h.text(), /Step 2 of 2/);
	h.key("<"); assert.match(h.text(), /Step 1 of 2/);
});
test("Learning's Show/Hide conversation holds on every Learning page until Pair is left", async (t) => {
	const e = await learning(t), { h } = e; await prepare(e);
	e.answer(); assert.match(h.text(), /About card 2/); assert.match(h.text(), /Hide conversation/);
	h.key("v"); assert.doesNotMatch(h.text(), /About card 2/);
	h.key("<"); assert.doesNotMatch(h.text(), /About card 1/); assert.match(h.text(), /Show conversation/);
	h.key("v"); h.key(KEY.esc); assert.match(h.text(), /Step 1 of 2/); assert.match(h.text(), /Hide conversation/);
	h.key(KEY.toggle); h.key(KEY.toggle); assert.match(h.text(), /Step 1 of 2/); assert.match(h.text(), /Show conversation/);
	// Sending a prompt shows the conversation its reply lands in, even after Hide.
	h.key("v"); h.key("v"); assert.match(h.text(), /Show conversation/);
	h.key("i"); await h.say("Why does assignment rebind?", [{ type: "text", text: "Because names are bindings." }]);
	assert.match(h.text(), /Hide conversation/); assert.match(h.text(), /Because names are bindings/);
});
test("a long card reopens where it was left, and at the top once Pair's width changed", async (t) => {
	const e = await learning(t), { h } = e, evidence = await e.reason(), pageDown = "\x1b[6~";
	await e.save((w) => planPath(w, e.task, 0, "Apply the binding distinction", [evidence], [{ title: "Predict assignment", expectation: "answer" }]) as WorkView);
	const body = Array.from({ length: 80 }, (_, i) => `Paragraph line ${i + 1} about bindings.`).join("\n\n");
	await e.save((w) => teachStep(w, e.task, 1, e.step().id, [{ title: "Assignment rebinds", body }]) as WorkView);
	await e.save((w) => questionStep(w, e.task, 2, e.step().id, draft) as WorkView);
	e.answer(); h.key("<"); assert.match(h.text(), /Paragraph line 1 about/);
	h.key(pageDown); h.key(pageDown); const top = () => h.text().split("\n")[3].slice(0, 60), read = top(); assert.match(read, /Paragraph line [1-9]\d/);
	h.key(">"); assert.match(h.text(), /Card 2 of 2/);
	h.key("<"); assert.equal(top(), read);
	h.key(">"); h.text(110); h.key("<"); assert.match(h.text(110), /Paragraph line 1 about/);
});
