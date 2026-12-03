/** Native Lesson gating plus real Pi regressions: outcomes never substitute for explicit Next. */
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { test } from "node:test";
import { planPath, readNext, reasoningFor, teachStep, nextLesson, unfinishedLessonChecks, lessonStart, currentLesson, previewRange, viewLessonPath } from "../src/core/learning/lesson.ts";
import { nativeGate } from "./fixtures/lesson-gate.ts";
import { lessonReadKey } from "../src/core/storage/model.ts";
import { memoryEvidence } from "../src/core/memory/evidence.ts";
import { learning, sibling, open, call, until, KEY } from "./fixtures/learning.ts";

const linksFor = (e: Awaited<ReturnType<typeof nativeGate>>) => ({ workId: e.record().id, contextId: e.record().selectedContextId, cards: e.record().cards, evidence: e.record().evidence });
for (const order of ["question-first", "try-first"] as const) test(`native gate counts all interleaved checks (${order}) and retains wrong feedback without reviews`, async (t) => {
	const e = await nativeGate(t), initial = structuredClone(e.path()), ids = initial.lessons.map((lesson) => lesson.id);
	assert.equal(unfinishedLessonChecks(currentLesson(e.path())!, linksFor(e)), 2);
	assert.throws(() => nextLesson(e.path(), e.expected(), linksFor(e)), /2 try or question steps still to do/);
	await assert.rejects(e.shell.nextLesson(e.ctx, e.target()), /2 try or question steps still to do/); assert.deepEqual(e.path(), initial);
	if (order === "question-first") await e.answer(); else await e.settleTry("passed");
	assert.equal(e.path().position, 0); assert.equal(unfinishedLessonChecks(currentLesson(e.path())!, linksFor(e)), 1);
	assert.throws(() => nextLesson(e.path(), e.expected(), linksFor(e)), /1 try or question steps still to do/);
	await assert.rejects(e.shell.nextLesson(e.ctx, e.target()), /1 try or question steps still to do/); assert.equal(e.path().position, 0);
	if (order === "question-first") await e.settleTry("passed"); else await e.answer();
	const settled = structuredClone(e.path()); assert.equal(settled.position, 0); assert.equal(unfinishedLessonChecks(currentLesson(settled)!, linksFor(e)), 0);
	const next = nextLesson(settled, e.expected(), linksFor(e));
	assert.equal(next.position, 1); assert.equal(next.revision, settled.revision + 1); assert.deepEqual(next.lessons, settled.lessons); assert.deepEqual(next.lessons.map((lesson) => lesson.id), ids);
	assert.deepEqual(e.path(), settled, "pure gate does not persist or mutate progress");
	for (const step of settled.lessons[0].steps) if (step.kind === "question") assert.equal(step.question.attempt!.correct, false);
	assert.throws(() => nextLesson(settled, { ...e.expected(), revision: initial.revision }, linksFor(e)), /path changed/);
	assert.throws(() => nextLesson(settled, { ...e.expected(), lesson: "future" }, linksFor(e)), /actual current lesson/);
	assert.throws(() => nextLesson(settled, { ...e.expected(), contextId: "00000000-0000-4000-8000-000000000001" }, linksFor(e)), /path changed/);
	assert.deepEqual(await e.shell.nextLesson(e.ctx, e.target()), { lesson: "future" }); assert.deepEqual(e.path(), next, "only explicit Next persists the fully checked lesson");
	assert.equal(e.record().status, "open"); assert.equal(e.record().completedTasks, undefined);
});
for (const state of ["failed", "cancelled"] as const) test(`native ${state} Try is unfinished even with an answered Question`, async (t) => {
	const e = await nativeGate(t); await e.answer(); await e.settleTry(state);
	assert.equal(e.path().position, 0); assert.throws(() => nextLesson(e.path(), e.expected(), linksFor(e)), /1 try or question steps still to do/);
});
test("native provisional pass, stale guidance, invalid snapshot and missing evidence cannot unlock Next", async (t) => {
	const e = await nativeGate(t); await e.answer();
	const provisional = structuredClone(e.path()), step = provisional.lessons[0].steps.find((step) => step.id === "try-2");
	if (step?.kind !== "try") throw new Error("fixture Try"); step.check.attempts.at(-1)!.result = { passed: true, feedback: "Not settled." };
	assert.throws(() => nextLesson(provisional, e.expected(), linksFor(e)), /1 try or question steps still to do/);
	await e.settleTry("passed");
	const invalid = structuredClone(e.path()), checked = invalid.lessons[0].steps.find((step) => step.id === "try-2");
	if (checked?.kind !== "try") throw new Error("fixture Try"); const attempt = checked.check.attempts.at(-1)!;
	attempt.guidance = "0".repeat(64); assert.throws(() => nextLesson(invalid, e.expected(), linksFor(e)), /1 try or question steps still to do/);
	attempt.snapshot["src/new.ts"].text = "tampered"; assert.throws(() => nextLesson(invalid, e.expected(), linksFor(e)), /Invalid source check attempt/);
	assert.throws(() => nextLesson(e.path(), e.expected(), { ...linksFor(e), evidence: {} }), /reasoning|evidence/);
});
for (const owner of ["goal", "outline", "plan"] as const) test(`native Next persists only on explicit action (${owner}), opens the first step, and leaves task/Work completion separate`, async (t) => {
	const e = await nativeGate(t, owner, true, true), original = structuredClone(e.path());
	const receipt = { ...e.expected(), step: "read" }; const { revision: _revision, ...read } = receipt;
	await e.store.markLessonRead(e.record().id, read);
	for (const step of currentLesson(e.path())!.steps) previewRange(step);
	viewLessonPath(e.path()); currentLesson(e.path());
	assert.deepEqual(e.path(), original, "reading and inspection do not advance");
	const stale = e.target(); await e.save((value) => { value.lessonPath!.basis = "A freshly saved explanation"; });
	await assert.rejects(e.shell.nextLesson(e.ctx, stale), /path changed/); assert.equal(e.path().position, 0);
	const next = await e.shell.nextLesson(e.ctx, e.target()); assert.deepEqual(next, { lesson: "future" }); assert.equal(e.path().position, 1);
	await assert.rejects(e.shell.nextLesson(e.ctx, e.target()), /not been taught/);
	await e.save((value) => { value.lessonPath!.lessons[1] = { id: "future", title: "Next topic", state: "taught", steps: [{ id: "first", title: "First", kind: "read", body: "Read this." }, { id: "second", title: "Second", kind: "read", body: "Then this." }] }; });
	assert.deepEqual(lessonStart(e.path()), { lesson: "future", step: "first" });
	await assert.rejects(e.shell.nextLesson(e.ctx, { ...e.target(), lesson: original.lessons[0].id }), /actual current lesson/);
	assert.deepEqual(await e.shell.nextLesson(e.ctx, e.target()), {}); assert.equal(e.path().position, 2);
	await assert.rejects(e.shell.nextLesson(e.ctx, e.target()), /has ended/);
	const saved = e.store.inspect()!, record = saved.works[e.record().id];
	assert.equal(record.status, "open"); assert.equal(record.completedTasks, undefined); assert.equal(record.contexts[record.selectedContextId].progress, "idle");
	assert.ok(saved.read![record.id].includes(lessonReadKey(read)));
});

for (const outline of [false, true]) test(`Complete task counts unread steps without advancing the path (${outline ? "Work outline" : "Plan tasks"})`, async (t) => {
	const e = await learning(t, { approach: "explain", outline }), { h } = e;
	await e.save((w) => planPath(w, e.task, 0, "Two readings", [], ["First reading", "Second reading"].map((title) => ({ title, expectation: "read" }))));
	const done = () => e.task ? e.record().completedTasks?.includes(e.task) : undefined;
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
	const path = () => e.work().lessonPath!, current = () => currentLesson(path())!;
	const code = () => path().lessons[1].steps.find((step) => step.kind === "try")!.check;
	const question = () => path().lessons[2].steps.find((step) => step.kind === "question")!.question;
	const probe = { label: "Reasoning", question: "What does rebinding change, and why?", options: ["The binding changes, not the old value", "Both old and new values change"] };
	h.state.script = [[call("probe", "pair_ask", { purpose: "probe", questions: [probe] })], async () => [call("path", "pair_lesson", {
		action: "plan", basis: "Apply the actual distinction submitted in optional practice", evidence: reasoningFor(e.work(), e.task).map((entry) => entry.id).slice(-1), lessons: [
			{ title: "Trace the binding" }, { title: "Apply rebinding" }, { title: "Predict the outcome" },
		],
	})], [call("reading", "pair_lesson", { action: "teach", cards: [{ title: "Lesson", body: "A binding identifies a value. Rebinding changes that association, not the old value." }] })], []];
	const starting = h.session.prompt("I want optional practice: probe my reasoning, then mix a reading, code application and conceptual prediction.");
	await until(() => h.text().includes("? questions")); h.key("?"); assert.doesNotMatch(h.text(), /recommended|Correct\.|Incorrect\./);
	h.click(probe.options[0], true); h.key(KEY.enter); await starting; await h.turn();
	assert.equal(h.result("path")?.isError, false); assert.equal(path().position, 0); assert.deepEqual(e.work().cards, {});
	await h.say("Why can another binding keep the old value?", [{ type: "text", text: "The two associations are independent." }]); assert.equal(path().position, 0);

	// Next opens the untaught Lesson. Only the user's Write lesson requests teaching.
	h.key("o"); const turnsBeforeCode = h.state.contracts.length; h.click("Next lesson", true); await h.turn();
	assert.equal(path().position, 1); assert.equal(current().state, "untaught"); assert.equal(h.state.contracts.length, turnsBeforeCode);
	h.state.script = [[call("code-teaching", "pair_lesson", { action: "teach", cards: [{ title: "Lesson", body: "Apply rebinding while preserving the other association. Implementation is a separate request." }] })],
		[call("read-source", "read", { path: "a.txt" })], [call("guidance", "pair_card", { path: "a.txt", start_line: 1, text: "Change one binding while preserving the other association.", kind: "guidance" })],
		async () => [call("link", "pair_lesson", { action: "code", card: Object.values(e.work().cards)[0].id, expect: ["Changes one binding and keeps the other."] })], []];
	h.click("Write lesson", true); await until(() => !!h.result("link") && !h.session.isStreaming); await h.turn(); assert.equal(path().position, 1); assert.equal(h.result("link")?.isError, false);
	assert.deepEqual(current().steps.map((step) => step.kind), ["read", "try"]);
	const original = structuredClone(Object.values(e.work().cards)[0]);
	h.write("a.txt", "saved application preserving the other binding\n");
	// A passing check settles evidence but only explicit Next asks for step 3.
	h.state.script = [[call("assess", "pair_lesson", { action: "assess", passed: true, feedback: "The saved artifact changes one association independently." })], []];
	e.code(); await until(() => h.text().includes("Saved change found in a.txt.")); h.key("k"); await until(() => code().attempts.at(-1)?.state === "passed" && !h.session.isStreaming); await h.turn();
	assert.equal(path().position, 1); const turnsBeforePrediction = h.state.contracts.length;
	h.click("Next lesson", true); await h.turn(); assert.equal(path().position, 2); assert.equal(current().state, "untaught");
	assert.equal(h.state.contracts.length, turnsBeforePrediction);
	h.state.script = [[call("prediction", "pair_lesson", { action: "teach", content: [{ kind: "read", title: "Lesson", body: "Predict which association survives." }] })], [call("question", "pair_lesson", { action: "question", question: {
		text: "Which association changes when x is rebound?", correct: 1, options: [{ text: "Both associations", feedback: "Rebinding does not mutate both associations." }, { text: "Only x's association", feedback: "Only the rebound name changes; the other association survives." }],
	} })], []];
	h.click("Write lesson", true); await until(() => !!h.result("question") && !h.session.isStreaming); await h.turn();
	assert.equal(h.result("question")?.isError, false); assert.equal(code().attempts.at(-1)!.state, "passed");
	assert.deepEqual(e.work().cards[original.id].code, original.code); assert.deepEqual(e.work().cards[original.id].baselines, original.baselines);
	assert.equal(Object.values(e.record().evidence).find((item) => item.kind === "code")!.authorship, "unknown");
	assert.ok(!memoryEvidence(e.work(), e.task).some((item) => item.kind === "code"), "a source pass without learner attribution is not learner achievement");

	// Submitting the answer retains feedback; explicit Next finishes the path, not the task.
	const check = structuredClone(question()); e.answer(); assert.doesNotMatch(h.text(), /recommended|other association survives/);
	h.click(check.options.find((option) => option.id === check.correct)!.text);
	await until(() => !!question().attempt); await h.turn(); assert.equal(path().position, 2); assert.equal(question().attempt!.correct, true);
	h.click("Next lesson", true); await h.turn(); assert.equal(path().position, 3);
	const saved = structuredClone(path()), old = h.session.sessionFile!, turns = h.state.contracts.length;
	await open(h, e.id); rmSync(old); assert.deepEqual(path(), saved); assert.equal(h.state.contracts.length, turns); assert.deepEqual(question().options, check.options);
	await h.say("Review saved reasoning and results without advancing");
	assert.match(h.state.contracts.at(-1)!, /Why can another binding keep the old value/); assert.match(h.state.contracts.at(-1)!, /Predict the outcome/); assert.deepEqual(path(), saved);
	assert.equal(e.record().history.filter((entry) => entry.kind === "answer" && entry.check).length, 1);
	assert.equal(e.record().history.filter((entry) => entry.check && entry.workCard && entry.text.includes("saved artifact changes one association")).length, 1); assert.deepEqual(h.snapshot().works[b.id], b);
	assert.equal(e.record().completedTasks, undefined); assert.deepEqual(h.errors, []);
});
