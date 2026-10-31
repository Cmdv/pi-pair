/** One real-UI/Pi journey joins setup, probing, reading, code assessment, grading and durable resume. No live editor/model. */
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { test } from "node:test";
import { currentStep, journeyFor, reasoningFor } from "../src/core/lesson.ts";
import * as store from "../src/core/store.ts";
import { call, harness, KEY, until } from "./fixtures/shell.ts";

test("a created lesson probes, discusses, reads, checks user code, grades once and resumes all evidence without its old Pi file", async (t) => {
	const h = await harness(t, { seed: false, editor: true });
	h.key("l"); h.click("New lesson");
	for (const ch of "Binding journey") h.key(ch);
	h.key(KEY.enter); for (const ch of "Apply bindings and explain the result") h.key(ch);
	h.click("Without a plan"); h.click("Continue to profile"); h.click("Create lesson"); await h.turn();
	const entry = store.entries(h.cwd).find((entry) => entry.kind === "lesson")!;
	const work = () => store.loadWork(h.cwd, entry.id), path = () => journeyFor(work())!, step = () => currentStep(path())!;
	assert.equal(work().settings.learning, "lesson"); assert.equal(h.state.contracts.length, 0);
	const probe = { label: "Reasoning", question: "What does rebinding change, and why?", options: ["The binding changes, not the old value", "Both old and new values change"] };
	h.state.script = [[call("initial-probe", "pair_ask", { purpose: "probe", questions: [probe] })],
		async () => [call("path", "pair_lesson", { action: "plan", basis: "Apply the distinction demonstrated in your initial reasoning", evidence: reasoningFor(work()).map((entry) => entry.id).slice(-1), steps: [
			{ title: "Trace the binding", expectation: "read" }, { title: "Implement rebinding", expectation: "code" }, { title: "Explain the outcome", expectation: "answer" },
		] })], [call("read-step", "pair_lesson", { action: "teach", content: "A binding identifies a value. Rebinding changes that association, not the old value." })], []];
	h.click("Start lesson", true); await until(() => h.text().includes("? questions")); h.key("?");
	assert.doesNotMatch(h.text(), /recommended|Correct|Incorrect/);
	h.click(probe.options[0], true); h.click("Send answers", true);
	await until(() => !!currentStep(journeyFor(work()))?.content && !h.session.isStreaming); await h.turn();
	assert.equal(path().position, 0); assert.ok(work().history!.some((entry) => entry.kind === "answer" && entry.text.includes(probe.options[0])));
	await h.say("Why can another binding keep the old value?", [{ type: "text", text: "The two associations are independent; changing one does not rewrite the other." }]);
	assert.equal(path().position, 0);

	h.state.script = [[call("code-step", "pair_lesson", { action: "teach", content: "Implement the rebinding yourself, leaving the other association unchanged." })],
		[call("read-source", "read", { path: "a.txt" })], [call("code-guidance", "pair_note", { path: "a.txt", start_line: 1, note: "Change one binding while preserving the other association.", kind: "guidance" })],
		async () => [call("link-guidance", "pair_lesson", { action: "code", note: Object.values(work().notes)[0].id })], []];
	h.click("Next", true); await until(() => currentStep(journeyFor(work()))?.code !== undefined && !h.session.isStreaming); await h.turn();
	assert.equal(path().position, 1); assert.equal(h.result("link-guidance")?.isError, false);
	const original = structuredClone(Object.values(work().notes)[0]);
	h.key("e"); await h.turn(); assert.equal(path().position, 1, "code cannot use reading Next");
	h.write("a.txt", "user implementation preserving the other binding\n");
	h.state.script = [[call("code-result", "pair_lesson", { action: "assess", passed: true, feedback: "The saved implementation changes one association independently." })], []];
	h.key("v"); await until(() => currentStep(journeyFor(work()))?.code?.attempts.at(-1)?.state === "passed"); await h.turn();
	assert.equal(path().position, 1, "a passing result must not advance");
	assert.deepEqual(work().notes[original.id].code, original.code); assert.deepEqual(work().notes[original.id].baselines, original.baselines);
	assert.equal(work().notes[original.id].revisions!.at(-1)!.code.text, "user implementation preserving the other binding");

	h.state.script = [[call("answer-step", "pair_lesson", { action: "teach", content: "Predict which association survives and explain why." })],
		[call("application-question", "pair_lesson", { action: "question", question: { text: "Which association changes when x is rebound?", correct: 1, options: [
			{ text: "Both associations", feedback: "Rebinding is not mutation of both associations." },
			{ text: "Only x's association", feedback: "Only the rebound name changes; the other association survives." },
		] } })], []];
	h.key("e"); h.key("e"); await until(() => !!currentStep(journeyFor(work()))?.check && !h.session.isStreaming); await h.turn();
	assert.equal(path().position, 2); assert.equal(work().history!.filter((entry) => entry.id.endsWith(":next")).length, 1);
	const check = structuredClone(step().check!); h.key("q");
	assert.doesNotMatch(h.text(), /recommended|other association survives/);
	h.click(`○ ${check.options.find((option) => option.id === check.correct)!.text}`);
	assert.equal(step().check!.attempt, undefined); h.click("Submit answer", true);
	await until(() => !!currentStep(journeyFor(work()))?.check?.attempt); await h.turn();
	assert.equal(step().check!.attempt!.correct, true); assert.equal(path().position, 2);
	const saved = structuredClone(path()), old = h.session.sessionFile!;
	await h.command(`/pair:start --session ${JSON.stringify({ id: entry.id })}`); h.key(KEY.focus); h.key("l"); rmSync(old);
	assert.deepEqual(path(), saved); assert.deepEqual(step().check!.options, check.options);
	await h.say("Review my saved reasoning and assessed code, without changing progress");
	const context = h.state.contracts.at(-1)!;
	assert.match(context, /Why can another binding keep the old value/); assert.match(context, /saved implementation changes one association/);
	assert.match(context, /Only the rebound name changes/); assert.deepEqual(path(), saved);
	h.click("Continue", true); await h.turn(); h.key("e"); await h.turn();
	assert.equal(path().position, 3); assert.equal(work().history!.filter((entry) => entry.kind === "answer" && entry.check).length, 1);
	assert.equal(work().history!.filter((entry) => entry.id.endsWith(":continue")).length, 1);
	assert.equal(work().history!.filter((entry) => entry.id.endsWith(":next")).length, 1);
	assert.ok(work().history!.some((entry) => entry.step === path().steps[1].id && entry.note === original.id && entry.check));
	assert.deepEqual(h.errors, []);
});
