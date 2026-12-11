/** Existing Question guarantees exercised through the in-place Lesson reader. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { sliceByColumn, stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { planPath, questionStep, submitAnswer, teachStep } from "../src/core/learning/lesson.ts";
import { memoryEvidence } from "../src/core/memory/evidence.ts";
import { shellAction } from "./fixtures/ui-completion.ts";
import type { WorkView } from "../src/app/workspace.ts";
import { learning, prepare, submit, sibling, draft, call, KEY, until } from "./fixtures/learning.ts";
const chatText = (h: Awaited<ReturnType<typeof learning>>["h"]) => h.text().split("\n").map((row) => row.split("┆").at(-1)).join(" ").replace(/▐/g, "").replace(/\s+/g, " ");
for (const driver of ["user", "model"] as const) test(`${driver}: hidden shuffled key, one keyboard answer, saved feedback and separate Next lesson`, async (t) => {
	const e = await learning(t, { driver }), { h } = e, b = await sibling(e, driver === "user" ? "model" : "user"); await prepare(e, "answer", false);
	await h.say("Prepare the application question", [call("question", "pair_lesson", { action: "question", question: draft })], []);
	const check = structuredClone(e.step().check!); assert.equal(check.options.length, 3); assert.equal(new Set(check.options.map((option) => option.id)).size, 3);
	assert.doesNotMatch(JSON.stringify(h.result("question").content), /KEY_|"correct"|recommended/); assert.doesNotMatch(h.state.contracts.at(-1)!, /KEY_|"correct"/);
	e.answer(); assert.match(h.text(), /Choose answer/); assert.doesNotMatch(h.text(), /KEY_|recommended|Other…|Submit answer/);
	for (const width of [80, 130, 200]) { assert.ok(h.draw(width).every((line) => visibleWidth(line) === width)); assert.equal(e.step().check!.attempt, undefined); }
	h.click("Choose answer", true); h.key(KEY.down); assert.equal(e.step().check!.attempt, undefined); h.key(KEY.esc);
	assert.deepEqual(e.step().check, check); assert.match(h.text(), /Lessons[\s\S]*0\/2 done/); e.answer();
	let release!: () => void; const writing = new Promise<void>((resolve) => { release = resolve; }); t.after(() => release());
	h.state.script = [async () => { await writing; return [call("next-notes", "pair_lesson", { action: "teach", cards: [{ title: "The repair", body: "Apply the binding distinction again." }] })]; }, [call("next-question", "pair_lesson", { action: "question", question: draft })], []];
	h.click("Choose answer", true);
	for (let i = 0; i < check.options.findIndex((option) => option.id === check.correct); i++) h.key(KEY.down);
	h.key(KEY.enter); h.key(KEY.enter); await until(() => !!e.path()!.steps[0].check!.attempt, "keyboard submission"); await h.turn();
	const saved = structuredClone(e.path()!.steps[0].check!); assert.equal(e.path()!.position, 0); assert.equal(h.result("next-notes"), undefined); assert.match(h.text(), /KEY_RIGHT/);
	assert.equal(e.record().history.filter((row) => row.id === `${check.id}:continue`).length, 0);
	h.click("Next lesson", true);
	try { await until(() => h.session.isStreaming); const requests = h.state.contracts.length; h.key(KEY.esc); h.click("1  Predict assignment"); e.answer(); assert.match(h.text(), /KEY_RIGHT/); assert.equal(h.state.contracts.length, requests); }
	finally { release(); }
	await until(() => !h.session.isStreaming); await h.turn(); assert.equal(e.path()!.position, 1); assert.match(h.text(), /KEY_RIGHT/);
	const evidence = memoryEvidence(e.work(), e.task).find((entry) => entry.kind === "question")!;
	assert.equal(evidence.outcome, "demonstrated"); assert.equal(e.record().evidence[evidence.id].authorship, "user"); assert.equal(e.record().evidence[evidence.id].assistance, "unknown");
	assert.equal(e.record().history.filter((row) => row.id === `${check.id}:answer`).length, 1); assert.equal(e.record().history.filter((row) => row.id === `${check.id}:continue`).length, 1);
	assert.equal(Object.values(e.record().evidence).filter((entry) => entry.kind === "question").length, 1); assert.deepEqual(e.work().cards, {}); assert.deepEqual(h.snapshot().works[b.id], b);
	h.key(KEY.esc); h.click("2  Explain the repair"); await submit(e); assert.equal(e.path()!.position, 1);
	h.click("Return to task review", true); await h.turn(); assert.equal(e.path()!.position, 2); assert.equal(e.record().status, "open"); assert.equal(e.record().completedTasks, undefined);
	assert.doesNotMatch(h.text(), /Finish the Plan\?/); assert.deepEqual(e.path()!.steps[0].check, { ...saved, continued: true }); assert.deepEqual(h.errors, []);
});
test("an incorrect answer retains feedback and order without inserting a review or advancing", async (t) => {
	const e = await learning(t, { driver: "model", linked: false }), { h } = e; await prepare(e);
	const order = e.path()!.steps.map((step) => step.id), requests = h.state.contracts.length, check = structuredClone(await submit(e, false));
	assert.equal(e.path()!.position, 0); assert.deepEqual(e.path()!.steps.map((step) => step.id), order); assert.ok(e.path()!.steps.every((step) => !step.review)); assert.equal(h.state.contracts.length, requests);
	assert.equal(memoryEvidence(e.work(), e.task).find((entry) => entry.kind === "question")!.outcome, "difficulty"); assert.match(h.text(), /KEY_WRONG|KEY_OTHER/);
	assert.match(chatText(h), /Next lesson/, "feedback remains visible and advancing is a separate action");
	await h.say("Let me answer again", [call("again", "pair_lesson", { action: "question", question: draft })], []); assert.ok(h.result("again")?.isError); assert.deepEqual(e.step().check, check);
	h.state.script = [[]]; h.click("Next lesson", true); await h.turn(); assert.equal(e.path()!.position, 1); assert.deepEqual(e.path()!.steps.map((step) => step.id), order);
	await e.save((work) => teachStep(work, e.task, e.path()!.revision, e.step().id, [{ title: "Repair", body: "Rebinding never changes the old value." }]) as WorkView);
	await e.save((work) => questionStep(work, e.task, e.path()!.revision, e.step().id, draft) as WorkView);
	await submit(e, false); assert.equal(e.path()!.position, 1); h.click("Return to task review", true); await h.turn(); assert.equal(e.path()!.position, 2); assert.deepEqual(h.errors, []);
});
test("explicit Next retains an already-saved review without inserting another", async (t) => {
	const e = await learning(t), { h } = e; await prepare(e);
	await e.save((work) => { const path = e.path()!; return { ...work, lesson: { ...work.lesson!, paths: { [e.task ?? "0"]: { ...path, revision: path.revision + 1, steps: path.steps.map((step, i) => i === 1 ? { ...step, title: "Saved review", review: true as const } : step) } } } }; });
	const step = e.step(), check = step.check!;
	await e.save((work) => submitAnswer(work, e.task, e.path()!.revision, step.id, check.id, check.options.find((option) => option.id !== check.correct)!.id) as WorkView);
	e.go("Open step"); h.state.script = [[]]; h.key("n"); await h.turn();
	assert.equal(e.path()!.position, 1); assert.equal(e.step().review, true); assert.equal(e.path()!.steps.length, 2); assert.match(h.text(), /Saved review/); assert.doesNotMatch(h.text(), /Learning summary/);
	assert.equal(e.record().history.filter((row) => row.id === `${check.id}:answer`).length, 1); assert.deepEqual(h.errors, []);
});
for (const change of ["off", "context", "stop"] as const) test(`an answer cannot submit once ${change} removes its authority`, async (t) => {
	const e = await learning(t), { h } = e; await prepare(e); const context = e.record().selectedContextId, check = e.step().check!; e.answer();
	if (change === "off") await h.edit((storage) => storage.updateWork({ workId: e.id, revision: e.record().revision }, { profile: { ...e.profile, learning: { enabled: false, approach: "explain" } } }));
	else if (change === "context") await h.edit((storage) => storage.selectTask({ workId: e.id, revision: e.record().revision }, { planId: h.planId, revision: h.plan().revision }, "2"));
	else { await h.session.prompt("/pair:stop"); await h.turn(); }
	await h.turn(); if (h.text().includes(check.options[0].text)) { h.click(check.options[0].text); await h.turn(); }
	assert.equal(e.record().contexts[context].path!.steps[0].check!.attempt, undefined); assert.ok(!e.record().history.some((row) => row.id === `${check.id}:answer`)); assert.deepEqual(h.errors, []);
});
test("checked-origin completion cannot turn into reading after a profile switch; narrow reading is cancellable", async (t) => {
	const e = await learning(t, { linked: false }), { h } = e; await prepare(e, "answer", false);
	const long = { ...draft, text: "Predict and explain. ".repeat(30), options: draft.options.map((option) => ({ ...option, text: `${option.text}: ${"binding and value ".repeat(20)}` })) };
	await h.say("Prepare a long question", [call("long", "pair_lesson", { action: "question", question: long })], []); const saved = structuredClone(e.path()); e.answer();
	for (const rows of [12, 16, 30]) for (const width of [38, 64, 130]) { h.resize(rows); assert.ok(h.draw(width).every((line) => visibleWidth(line) === width)); }
	h.key(KEY.esc); assert.deepEqual(e.path(), saved); h.resize(48);
	await h.edit((storage) => storage.updateWork({ workId: e.id, revision: e.record().revision }, { profile: { ...e.profile, learning: { enabled: true, approach: "explain" } } }));
	h.key("n"); await h.turn(); assert.deepEqual(e.path(), saved); assert.deepEqual(h.errors, []);
});
test("a Lesson opens its first saved Step, not its unread Question; arrows select in place", async (t) => {
	const e = await learning(t), { h } = e; await prepare(e); e.go("Open step");
	assert.match(h.text(), /Assignment changes the left-hand binding/); assert.doesNotMatch(h.text(), /→ Cards|Choose answer/);
	h.key(">"); assert.match(h.text(), /Choose answer/); h.key(">"); assert.match(h.text(), /Choose answer/);
	h.key("<"); assert.match(h.text(), /Assignment changes the left-hand binding/); h.key(KEY.down); assert.match(h.text(), /Choose answer/);
	h.key(KEY.esc); assert.match(h.text(), /Lessons[\s\S]*0\/2 done/); h.key(KEY.enter); assert.match(h.text(), /Choose answer/, "reopen restores the chosen Step"); assert.equal(e.step().check!.attempt, undefined);
});
test("Esc returns directly to Task without advancing a submitted Question", async (t) => {
	const e = await learning(t), { h } = e; await prepare(e); await submit(e); h.key(KEY.esc);
	assert.match(h.text(), /Lessons[\s\S]*0\/2 done/); assert.doesNotMatch(h.text(), /Previous step|Next card|Cards \(/); assert.equal(e.path()!.position, 0);
});
test("folds retain the selected Step and task-wide conversations remain separate", async (t) => {
	const e = await learning(t), { h } = e; await prepare(e); e.answer();
	h.key("]"); assert.match(h.text(), /┆\]/); h.key("]"); h.key("<"); assert.match(h.text(), /Assignment changes/);
	h.key("["); assert.match(h.text(), /\[\s*┆/); h.key("["); assert.match(h.text(), /Lessons/);
	h.key(KEY.esc); assert.match(h.text(), /Task chat/); const saved = structuredClone(e.path());
	await h.say("A question about the whole path", [{ type: "text", text: "Path-wide reply." }]); const requests = h.state.contracts.length;
	for (const width of [38, 64, 80, 130, 200]) { const rows = h.draw(width).map(stripTerminalSequences); assert.ok(rows.every((row) => visibleWidth(row) <= width)); if (width >= 80) assert.match(rows.join("\n"), /Path-wide reply\./); }
	assert.deepEqual(e.path(), saved); assert.equal(h.state.contracts.length, requests); e.go("Open step");
	await h.say("Why does assignment rebind?", [{ type: "text", text: "Because names are bindings." }]); assert.match(chatText(h), /Because names are bindings/);
});
test("long Step text restores its position across selection, width changes and folds", async (t) => {
	const e = await learning(t), { h } = e, evidence = await e.reason();
	await e.save((work) => planPath(work, e.task, 0, "Apply the binding distinction", [evidence], [{ title: "Predict assignment", expectation: "answer" }]) as WorkView);
	await e.save((work) => teachStep(work, e.task, 1, e.step().id, [{ title: "Assignment rebinds", body: Array.from({ length: 80 }, (_, i) => `Paragraph line ${i + 1}.`).join("\n\n") }]) as WorkView);
	await e.save((work) => questionStep(work, e.task, 2, e.step().id, draft) as WorkView);
	e.answer(); h.key("<"); const top = (width = 130) => h.text(width).match(/Paragraph line \d+/)?.[0]; assert.equal(top(), "Paragraph line 1");
	h.key("\x1b[6~"); h.key("\x1b[6~"); const reading = top(); assert.notEqual(reading, "Paragraph line 1");
	h.key(">"); h.key("<"); assert.equal(top(), reading); h.text(110); assert.notEqual(top(110), "Paragraph line 1");
	h.key("]"); const folded = top(110); h.key("]"); assert.equal(top(110), folded); assert.equal(e.path()!.position, 0);
});
test("Code selection previews actual ranges; Enter opens each real file and clears its preview", async (t) => {
	const e = await learning(t, { editor: true }), { h } = e; for (const name of ["a.txt", "b.txt"]) h.write(name, `${name} one\n${name} two\n${name} three\n`);
	const evidence = await e.reason(); await e.save((work) => planPath(work, e.task, 0, "basis", [evidence], [{ title: "Read the path", expectation: "answer" }]) as WorkView);
	await e.save((work) => teachStep(work, e.task, 1, e.step().id, [0, 1].map((i) => ({ title: `Code ${i + 1}`, body: `Body ${i + 1}`, at: { path: i ? "b.txt" : "a.txt", start_line: i + 1, end_line: i + 2 } }))) as WorkView);
	await e.save((work) => questionStep(work, e.task, 2, e.step().id, draft) as WorkView);
	const press = (key: string, method: "showRange" | "editAt") => shellAction(t, method, () => h.key(key));
	const a = { path: "a.txt", start_line: 1, end_line: 2 }, b = { path: "b.txt", start_line: 2, end_line: 3 };
	const start = h.state.views.length;
	await shellAction(t, "showRange", () => e.go("Open step")); await press(KEY.down, "showRange"); await press(KEY.enter, "editAt");
	await press(KEY.up, "showRange"); await press(KEY.enter, "editAt");
	assert.deepEqual(h.state.views.slice(start), [
		["show", { ranges: [a] }], ["show", { ranges: [b] }], ["open_location", b], ["clear", { all: true }],
		["show", { ranges: [a] }], ["open_location", a], ["clear", { all: true }],
	]);
});
test("Step list, reading pane and conversation copy only their own visible text", async (t) => {
	const e = await learning(t), { h } = e, evidence = await e.reason();
	await e.save((work) => planPath(work, e.task, 0, "basis", [evidence], [{ title: "Read the path", expectation: "answer" }]) as WorkView);
	await e.save((work) => teachStep(work, e.task, 1, e.step().id, [{ title: "Step one", body: "Alpha body text" }, { title: "Step two", body: "Beta body text" }]) as WorkView);
	await e.save((work) => questionStep(work, e.task, 2, e.step().id, draft) as WorkView); e.go("Open step"); await h.say("Ask about alpha", [{ type: "text", text: "Gamma reply text" }]);
	const frame = { root: { children: [] as { rect: { x: number; y: number; width: number; height: number }; scrollView: { scrollTop: number }; scrollContentLines: string[] }[] } }, lines = h.draw(132); h.screen.applySelection(lines, frame);
	const boxes = frame.root.children, text = (box: typeof boxes[number]) => box.scrollContentLines.join("\n");
	const list = boxes.find((box) => /Step two/.test(text(box))), reading = boxes.find((box) => /Alpha body text/.test(text(box))), talk = boxes.find((box) => /Gamma reply text/.test(text(box)));
	assert.ok(list && reading && talk && new Set([list, reading, talk]).size === 3); assert.doesNotMatch(text(reading), /Step two|Gamma/); assert.doesNotMatch(text(talk), /Alpha body|Step two/);
	for (const box of boxes) for (let row = 0; row < box.rect.height; row++) { const copy = box.scrollContentLines[box.scrollView.scrollTop + row] ?? "", indent = copy.length - copy.trimStart().length; if (copy.trim()) assert.equal(sliceByColumn(stripTerminalSequences(lines[box.rect.y + row]), box.rect.x + indent, visibleWidth(copy) - indent), copy.trimStart()); }
});
