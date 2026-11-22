/** Real Pi Work flow mixes optional reading, saved-source application and conceptual assessment. */
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { test } from "node:test";
import { planPath, readNext, reasoningFor, teachStep } from "../src/core/learning/lesson.ts";
import { memoryEvidence } from "../src/core/memory/evidence.ts";
import { learning, sibling, open, call, until, KEY } from "./fixtures/learning.ts";

for (const outline of [false, true]) test(`Complete task counts unread steps without advancing the path (${outline ? "Work outline" : "Plan tasks"})`, async (t) => {
	const e = await learning(t, { approach: "explain", outline }), { h } = e;
	await e.save((w) => planPath(w, e.task, 0, "Two readings", [], ["First reading", "Second reading"].map((title) => ({ title, expectation: "read" }))));
	const done = () => (outline ? e.record().outline! : h.plan().tasks).find((task) => task.id === e.task)!.done;
	const readOne = async () => {
		await e.save((w) => teachStep(w, e.task, e.path()!.revision, e.step().id, [{ title: "Read", body: "A concrete example." }]));
		await e.save((w) => readNext(w, e.task, e.path()!.revision));
	};
	h.key("c"); assert.match(h.text(), /2 steps unread\. Complete the task anyway\?/); assert.ok(!done());
	h.key(KEY.right); h.key(KEY.enter); await h.turn(); assert.ok(!done()); assert.equal(e.path()!.position, 0);
	await readOne(); h.key("c"); assert.match(h.text(), /1 step unread\. Complete the task anyway\?/);
	if (outline) { h.key(KEY.enter); await h.turn(); assert.equal(e.path()!.position, 1); }
	else { h.key(KEY.esc); await readOne(); h.key("c"); await h.turn(); assert.equal(e.path()!.position, 2); }
	assert.equal(done(), true); assert.equal(e.record().status, "open"); assert.deepEqual(h.errors, []);
});

for (const driver of ["user", "model"] as const) test(`${driver}: one Work mixes conceptual and source practice, settles evidence and resumes without its old Pi transcript`, async (t) => {
	const e = await learning(t, { driver, approach: "explain", editor: true, outline: driver === "model" }), { h } = e, b = await sibling(e, driver === "user" ? "model" : "user");
	const probe = { label: "Reasoning", question: "What does rebinding change, and why?", options: ["The binding changes, not the old value", "Both old and new values change"] };
	h.state.script = [[call("probe", "pair_ask", { purpose: "probe", questions: [probe] })], async () => [call("path", "pair_lesson", {
		action: "plan", basis: "Apply the actual distinction submitted in optional practice", evidence: reasoningFor(e.work(), e.task).map((entry) => entry.id).slice(-1), steps: [
			{ title: "Trace the binding", expectation: "read" }, { title: "Apply rebinding", expectation: "code" }, { title: "Predict the outcome", expectation: "answer" },
		],
	})], [call("reading", "pair_lesson", { action: "teach", cards: [{ title: "Lesson", body: "A binding identifies a value. Rebinding changes that association, not the old value." }] })], []];
	const starting = h.session.prompt("I want optional practice: probe my reasoning, then mix a reading, code application and conceptual prediction.");
	await until(() => h.text().includes("? questions")); h.key("?"); assert.doesNotMatch(h.text(), /recommended|Correct\.|Incorrect\./);
	h.click(probe.options[0], true); h.key(KEY.enter); await starting; await h.turn();
	assert.equal(h.result("path")?.isError, false); assert.equal(e.path()!.position, 0); assert.deepEqual(e.work().cards, {});
	await h.say("Why can another binding keep the old value?", [{ type: "text", text: "The two associations are independent." }]); assert.equal(e.path()!.position, 0);

	// Next step on the reading step finishes it and asks for step 2's cards straight away.
	h.state.script = [[call("code-teaching", "pair_lesson", { action: "teach", cards: [{ title: "Lesson", body: "Apply rebinding while preserving the other association. Implementation is a separate request." }] })],
		[call("read-source", "read", { path: "a.txt" })], [call("guidance", "pair_card", { path: "a.txt", start_line: 1, text: "Change one binding while preserving the other association.", kind: "guidance" })],
		async () => [call("link", "pair_lesson", { action: "code", card: Object.values(e.work().cards)[0].id, expect: ["Changes one binding and keeps the other."] })], []];
	h.click("Next step", true); await until(() => !!e.step()?.code && !h.session.isStreaming); await h.turn(); assert.equal(e.path()!.position, 1); assert.equal(h.result("link")?.isError, false);
	const original = structuredClone(Object.values(e.work().cards)[0]);
	h.write("a.txt", "saved application preserving the other binding\n");
	// A passing check finishes the code step and step 3's cards are written next.
	h.state.script = [[call("assess", "pair_lesson", { action: "assess", passed: true, feedback: "The saved artifact changes one association independently." })],
		[call("prediction", "pair_lesson", { action: "teach", cards: [{ title: "Lesson", body: "Predict which association survives." }] })], [call("question", "pair_lesson", { action: "question", question: {
			text: "Which association changes when x is rebound?", correct: 1, options: [{ text: "Both associations", feedback: "Rebinding does not mutate both associations." }, { text: "Only x's association", feedback: "Only the rebound name changes; the other association survives." }],
		} })], []];
	e.code(); h.key("m"); await until(() => !!e.step()?.check && !h.session.isStreaming); await h.turn(); assert.equal(e.path()!.position, 2);
	const code = e.path()!.steps[1].code!; assert.equal(code.attempts.at(-1)!.state, "passed");
	assert.deepEqual(e.work().cards[original.id].code, original.code); assert.deepEqual(e.work().cards[original.id].baselines, original.baselines);
	assert.equal(Object.values(e.record().evidence).find((item) => item.kind === "code")!.authorship, "unknown");
	assert.ok(!memoryEvidence(e.work(), e.task).some((item) => item.kind === "code"), "a source pass without learner attribution is not learner achievement");

	// Submitting the answer finishes the last step.
	const check = structuredClone(e.step().check!); e.answer(); assert.doesNotMatch(h.text(), /recommended|other association survives/);
	h.click(check.options.find((option) => option.id === check.correct)!.text);
	await until(() => e.path()!.position === 3); await h.turn(); assert.equal(e.path()!.steps[2].check!.attempt!.correct, true);
	const saved = structuredClone(e.path()), old = h.session.sessionFile!, turns = h.state.contracts.length;
	await open(h, e.id); rmSync(old); assert.deepEqual(e.path(), saved); assert.equal(h.state.contracts.length, turns); assert.deepEqual(e.path()!.steps[2].check!.options, check.options);
	await h.say("Review saved reasoning and results without advancing");
	assert.match(h.state.contracts.at(-1)!, /Why can another binding keep the old value/); assert.match(h.state.contracts.at(-1)!, /saved artifact changes one association/); assert.deepEqual(e.path(), saved);
	assert.equal(e.record().history.filter((entry) => entry.kind === "answer" && entry.check).length, 1); assert.equal(e.record().history.filter((entry) => entry.id.endsWith(":continue")).length, 1);
	assert.equal(e.record().history.filter((entry) => entry.id.endsWith(":next")).length, 1); assert.deepEqual(h.snapshot().works[b.id], b);
	assert.equal((driver === "model" ? e.record().outline! : h.plan().tasks).find((task) => task.id === e.task)!.done, undefined); assert.deepEqual(h.errors, []);
});
