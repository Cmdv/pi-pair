/** Real Pi Work flow mixes optional reading, saved-source application and conceptual assessment. */
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { test } from "node:test";
import { reasoningFor } from "../src/core/lesson.ts";
import { memoryEvidence } from "../src/core/lesson-memory.ts";
import { learning, sibling, open, call, until } from "./fixtures/learning.ts";

for (const driver of ["user", "model"] as const) test(`${driver}: one Work mixes conceptual and source practice, settles evidence and resumes without its old Pi transcript`, async (t) => {
	const e = await learning(t, { driver, approach: "explain", editor: true }), { h } = e, b = await sibling(e, driver === "user" ? "model" : "user");
	const probe = { label: "Reasoning", question: "What does rebinding change, and why?", options: ["The binding changes, not the old value", "Both old and new values change"] };
	h.state.script = [[call("probe", "pair_ask", { purpose: "probe", questions: [probe] })], async () => [call("path", "pair_lesson", {
		action: "plan", basis: "Apply the actual distinction submitted in optional practice", evidence: reasoningFor(e.work(), e.task).map((entry) => entry.id).slice(-1), steps: [
			{ title: "Trace the binding", expectation: "read" }, { title: "Apply rebinding", expectation: "code" }, { title: "Predict the outcome", expectation: "answer" },
		],
	})], [call("reading", "pair_lesson", { action: "teach", content: "A binding identifies a value. Rebinding changes that association, not the old value." })], []];
	const starting = h.session.prompt("I want optional practice: probe my reasoning, then mix a reading, code application and conceptual prediction.");
	await until(() => h.text().includes("? questions")); h.key("?"); assert.doesNotMatch(h.text(), /recommended|Correct\.|Incorrect\./);
	h.click(probe.options[0], true); h.click("Send answers", true); await starting; await h.turn();
	assert.equal(h.result("path")?.isError, false); assert.equal(e.path()!.position, 0); assert.deepEqual(e.work().notes, {});
	await h.say("Why can another binding keep the old value?", [{ type: "text", text: "The two associations are independent." }]); assert.equal(e.path()!.position, 0);

	h.state.script = [[call("code-teaching", "pair_lesson", { action: "teach", content: "Apply rebinding while preserving the other association. Implementation is a separate request." })],
		[call("read-source", "read", { path: "a.txt" })], [call("guidance", "pair_note", { path: "a.txt", start_line: 1, note: "Change one binding while preserving the other association.", kind: "guidance" })],
		async () => [call("link", "pair_lesson", { action: "code", note: Object.values(e.work().notes)[0].id })], []];
	h.key("e"); await until(() => !!e.step()?.code && !h.session.isStreaming); await h.turn(); assert.equal(e.path()!.position, 1); assert.equal(h.result("link")?.isError, false);
	const original = structuredClone(Object.values(e.work().notes)[0]); h.key("e"); await h.turn(); assert.equal(e.path()!.position, 1);
	h.write("a.txt", "saved application preserving the other binding\n");
	h.state.script = [[call("assess", "pair_lesson", { action: "assess", passed: true, feedback: "The saved artifact changes one association independently." })], []];
	h.key("v"); await until(() => e.step()?.code?.attempts.at(-1)?.state === "passed"); await h.turn();
	assert.equal(e.path()!.position, 1); assert.deepEqual(e.work().notes[original.id].code, original.code); assert.deepEqual(e.work().notes[original.id].baselines, original.baselines);
	assert.equal(Object.values(e.record().evidence).find((item) => item.kind === "code")!.authorship, "unknown");
	assert.ok(!memoryEvidence(e.work(), e.task).some((item) => item.kind === "code"), "a source pass without learner attribution is not learner achievement");

	h.state.script = [[call("prediction", "pair_lesson", { action: "teach", content: "Predict which association survives." })], [call("question", "pair_lesson", { action: "question", question: {
		text: "Which association changes when x is rebound?", correct: 1, options: [{ text: "Both associations", feedback: "Rebinding does not mutate both associations." }, { text: "Only x's association", feedback: "Only the rebound name changes; the other association survives." }],
	} })], []];
	h.key("e"); await until(() => !!e.step()?.check && !h.session.isStreaming); await h.turn(); assert.equal(e.path()!.position, 2);
	const check = structuredClone(e.step().check!); h.key("q"); assert.doesNotMatch(h.text(), /recommended|other association survives/);
	h.click(`○ ${check.options.find((option) => option.id === check.correct)!.text}`); assert.equal(e.step().check!.attempt, undefined); h.click("Submit answer", true);
	await until(() => !!e.step().check!.attempt); await h.turn(); assert.equal(e.step().check!.attempt!.correct, true); assert.equal(e.path()!.position, 2);
	const saved = structuredClone(e.path()), old = h.session.sessionFile!, turns = h.state.contracts.length;
	await open(h, e.id); rmSync(old); assert.deepEqual(e.path(), saved); assert.equal(h.state.contracts.length, turns); assert.deepEqual(e.step().check!.options, check.options);
	await h.say("Review saved reasoning and results without advancing");
	assert.match(h.state.contracts.at(-1)!, /Why can another binding keep the old value/); assert.match(h.state.contracts.at(-1)!, /saved artifact changes one association/); assert.deepEqual(e.path(), saved);
	h.click("Continue", true); await h.turn(); h.key("e"); await h.turn(); assert.equal(e.path()!.position, 3);
	assert.equal(e.record().history.filter((entry) => entry.kind === "answer" && entry.check).length, 1); assert.equal(e.record().history.filter((entry) => entry.id.endsWith(":continue")).length, 1);
	assert.equal(e.record().history.filter((entry) => entry.id.endsWith(":next")).length, 1); assert.deepEqual(h.snapshot().works[b.id], b);
	assert.equal(h.plan().tasks.find((task) => task.id === e.task)!.done, undefined); assert.deepEqual(h.errors, []);
});
