/** Real UI submissions retain the existing shuffled, hidden-key, single-attempt mechanism. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { sliceByColumn, stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { planPath, questionStep, submitAnswer, teachStep } from "../src/core/learning/lesson.ts";
import { painter } from "../src/view/theme/paint.ts";
import { memoryEvidence } from "../src/core/memory/evidence.ts";
import type { WorkView } from "../src/app/workspace.ts";
import { learning, prepare, submit, sibling, draft, call, KEY, until } from "./fixtures/learning.ts";
const chatText = (h: Awaited<ReturnType<typeof learning>>["h"]) => h.text().split("\n").map((row) => row.split("┆").at(-1)).join(" ").replace(/▐/g, "").replace(/\s+/g, " ");
for (const driver of ["user", "model"] as const) test(`${driver}: embedded modal choices, hidden key, keyboard answer and separate explicit Next`, async (t) => {
	const e = await learning(t, { driver }), { h } = e, b = await sibling(e, driver === "user" ? "model" : "user"); await prepare(e, "answer", false);
	await h.say("Prepare the application question", [call("question", "pair_lesson", { action: "question", question: draft })], []);
	const check = structuredClone(e.step().check!); assert.equal(check.options.length, 3); assert.equal(new Set(check.options.map((x) => x.id)).size, 3);
	assert.doesNotMatch(JSON.stringify(h.result("question").content), /KEY_|"correct"|recommended/); assert.doesNotMatch(h.state.contracts.at(-1)!, /KEY_|"correct"/);
	e.answer(); assert.match(h.text(), /Choose answer/); assert.ok(h.text().includes(`○ ${check.options[0].text}`), "the modal's circular choices are embedded in the middle panel");
	h.key("]"); // Preparing the question opened its conversation; exercise the folded journey too.
	const focus = painter(h.theme, true).fg("controlFocus", "▏").split("▏")[0];
	for (const width of [80, 130, 200]) {
		h.draw(width); h.key(KEY.right);
		const focused = () => h.draw(width).some((line) => stripTerminalSequences(line).includes(check.options[0].text) && stripTerminalSequences(line).includes("▏○ ") && line.includes(focus));
		assert.ok(focused(), `Right reaches the answers with conversation folded at ${width} columns:\n${h.text(width)}`);
		h.key(KEY.left); h.key(KEY.tab); assert.ok(focused(), "Tab reaches the middle panel without activating a card");
		h.key(KEY.tab); assert.doesNotMatch(h.text(width), /[▾▸] Choose|▶ 1\./, "Tab never expands a second step list in Next");
		h.key("\u001b[Z"); assert.ok(focused(), "Shift+Tab returns to the answers");
		assert.equal(e.step().check!.attempt, undefined, "panel traversal never submits an answer");
		h.key(KEY.left);
	}
	h.key(KEY.right); assert.doesNotMatch(h.text(), /KEY_|recommended|Other…|Submit answer|1\. /); const screen = h.text(); assert.ok(screen.indexOf(check.options[0].text) < screen.indexOf(check.options[1].text));
	h.key(KEY.down); assert.equal(e.step().check!.attempt, undefined, "moving focus is not answering"); h.key(KEY.esc);
	assert.deepEqual(e.step().check, check); assert.match(h.text(), /Cards \(2\)/, "Escape leaves the collection without an attempt");
	e.answer(); assert.match(h.text(), /Choose answer/); assert.doesNotMatch(h.text(), /KEY_/);
	// Enter saves only the attempt and feedback. Next is a separate explicit action.
	let release!: () => void; const writing = new Promise<void>((resolve) => { release = resolve; });
	h.state.script = [async () => { await writing; return [call("next-notes", "pair_lesson", { action: "teach", cards: [{ title: "The repair", body: "Apply the binding distinction again." }] })]; },
		[call("next-question", "pair_lesson", { action: "question", question: draft })], []]; h.key(KEY.tab);
	for (let i = 0; i < check.options.findIndex((option) => option.id === check.correct); i++) h.key(KEY.down);
	h.key(KEY.enter); h.key(KEY.enter); // A repeated activation cannot manufacture a second attempt.
	await until(() => !!e.path()!.steps[0].check!.attempt, "keyboard submission"); await h.turn(); const saved = structuredClone(e.path()!.steps[0].check!);
	assert.equal(e.path()!.position, 0); assert.equal(h.result("next-notes"), undefined); assert.equal(e.record().history.filter((row) => row.id === `${check.id}:continue`).length, 0);
	assert.match(h.text(), /KEY_RIGHT/); const requestsBeforeNext = h.state.contracts.length;
	h.key("n"); await h.turn(); assert.equal(e.path()!.position, 0); assert.equal(h.state.contracts.length, requestsBeforeNext, "browsing the answer never requests teaching");
	h.key(KEY.esc); h.click("Next step", true);
	try {
		await until(() => h.session.isStreaming, "next-step teaching has started");
		const requests = h.state.contracts.length;
		h.key(KEY.esc); assert.match(h.text(), /Lessons[\s\S]*1\/2 done/);
		h.click("1  Predict assignment"); h.key("c"); h.key(">");
		assert.match(h.text(), /KEY_RIGHT/); assert.equal(h.state.contracts.length, requests, "browsing never duplicates teaching or cancels it");
	} finally { release(); }
	await until(() => !h.session.isStreaming); await h.turn(); assert.equal(e.path()!.position, 1); assert.match(h.text(), /KEY_RIGHT/); assert.match(h.state.contracts.at(-1)!, /Write step 2/);
	assert.equal(saved.attempt!.correct, true); assert.equal(e.path()!.steps.length, 2);
	const evidence = memoryEvidence(e.work(), e.task).find((x) => x.kind === "question")!; assert.equal(evidence.outcome, "demonstrated"); assert.equal(e.record().evidence[evidence.id].authorship, "user"); assert.equal(e.record().evidence[evidence.id].assistance, "unknown");
	assert.equal(e.record().history.filter((x) => x.id === `${check.id}:answer`).length, 1); assert.equal(e.record().history.filter((x) => x.id === `${check.id}:continue`).length, 1); assert.deepEqual(e.work().cards, {});
	assert.equal(Object.values(e.record().evidence).filter((x) => x.kind === "question").length, 1);
	assert.deepEqual(h.snapshot().works[b.id], b); assert.equal(e.record().completedTasks, undefined);
	if (!h.text().includes("Card 2 chat")) h.key("]");
	assert.match(chatText(h), /Read the feedback on this card.*browse the saved feedback/);
	const requests = h.state.contracts.length;
	h.key(KEY.esc); h.key(KEY.esc); h.click("2  Explain the repair"); h.key("c"); assert.match(h.text(), /Apply the binding distinction again/);
	h.key(">"); h.key(KEY.right);
	const last = e.step().check!; h.state.script = [[]];
	for (let i = 0; i < last.options.findIndex((option) => option.id === last.correct); i++) h.key(KEY.down);
	h.key(KEY.enter); await until(() => !!e.path()!.steps[1].check!.attempt); await h.turn(); assert.equal(e.path()!.position, 1);
	h.key(KEY.esc); h.click("Next step", true); await h.turn(); assert.equal(e.path()!.position, 2);
	assert.doesNotMatch(h.text(), /Finish the Plan\?/); assert.equal(e.record().status, "open"); assert.equal(e.record().completedTasks, undefined);
	h.key(KEY.esc); assert.match(h.text(), /Lessons[\s\S]*2\/2 done/);
	assert.equal(h.state.contracts.length, requests, "following saved cards and finishing the path never requests them again");
	assert.deepEqual(e.path()!.steps[0].check, { ...saved, continued: true }); assert.deepEqual(h.errors, []);
});
test("an incorrect answer keeps feedback and order, never inserts a review, and waits for explicit Next", async (t) => {
	const e = await learning(t, { driver: "model", linked: false }), { h } = e; await prepare(e);
	const order = e.path()!.steps.map((step) => step.id), requests = h.state.contracts.length, check = structuredClone(await submit(e, false));
	assert.equal(e.path()!.position, 0); assert.deepEqual(e.path()!.steps.map((step) => step.id), order); assert.ok(e.path()!.steps.every((step) => !step.review)); assert.equal(h.state.contracts.length, requests);
	assert.equal(memoryEvidence(e.work(), e.task).find((x) => x.kind === "question")!.outcome, "difficulty");
	assert.match(h.text(), /KEY_WRONG|KEY_OTHER/);
	if (!h.text().includes("Card 2 chat")) h.key("]");
	assert.match(chatText(h), /Read the feedback on this card.*choose Next/);
	await h.say("Let me answer again", [call("again", "pair_lesson", { action: "question", question: draft })], []); assert.ok(h.result("again")?.isError);
	assert.deepEqual(e.path()!.steps[0].check, check); assert.equal(Object.values(e.record().evidence).filter((x) => x.kind === "question").length, 1);
	h.state.script = [[]]; h.key(KEY.esc); h.click("Next step", true); await h.turn();
	assert.equal(e.path()!.position, 1); assert.deepEqual(e.path()!.steps.map((step) => step.id), order); assert.match(h.state.contracts.at(-1)!, /Write step 2/); assert.doesNotMatch(h.state.contracts.at(-1)!, /reviews the question/);
	await e.save((w) => teachStep(w, e.task, e.path()!.revision, e.step().id, [{ title: "Repair", body: "Rebinding never changes the old value." }]) as WorkView);
	await e.save((w) => questionStep(w, e.task, e.path()!.revision, e.step().id, draft) as WorkView);
	await submit(e, false); assert.equal(e.path()!.position, 1); assert.deepEqual(e.path()!.steps.map((step) => step.id), order);
	h.key(KEY.esc); h.click("Next step", true); await h.turn(); assert.equal(e.path()!.position, 2); assert.deepEqual(h.errors, []);
});
test("explicit Next retains and opens an already-saved review without inserting another", async (t) => {
	const e = await learning(t), { h } = e; await prepare(e);
	await e.save((work) => { const path = e.path()!; return { ...work, lesson: { ...work.lesson!, paths: { [e.task ?? "0"]: { ...path, revision: path.revision + 1, steps: path.steps.map((step, i) => i === 1 ? { ...step, title: "Saved review", review: true as const } : step) } } } }; });
	const step = e.step(), check = step.check!;
	await e.save((work) => submitAnswer(work, e.task, e.path()!.revision, step.id, check.id, check.options.find((o) => o.id !== check.correct)!.id) as WorkView);
	h.key("s"); h.key(KEY.left); assert.match(h.text(), /Step chat/); assert.doesNotMatch(h.text(), /KEY_WRONG|KEY_RIGHT|KEY_OTHER/);
	h.state.script = [[]]; h.key("n"); await h.turn();
	assert.equal(e.path()!.position, 1); assert.equal(e.step().review, true); assert.equal(e.path()!.steps.length, 2); assert.match(h.text(), /Saved review/);
	assert.doesNotMatch(h.text(), /Learning summary/); assert.deepEqual(e.path()!.steps[0].check!.attempt, { choice: check.options.find((o) => o.id !== check.correct)!.id, correct: false });
	assert.equal(e.record().history.filter((row) => row.id === `${check.id}:answer`).length, 1); assert.deepEqual(h.errors, []);
});
for (const change of ["off", "context", "stop"] as const) test(`an embedded answer cannot submit once ${change} removes its authority`, async (t) => {
	const e = await learning(t), { h } = e; await prepare(e); const context = e.record().selectedContextId, check = e.step().check!;
	e.answer(); h.key("s"); assert.equal(e.step().check!.attempt, undefined);
	if (change === "off") await h.edit((s) => s.updateWork({ workId: e.id, revision: e.record().revision }, { profile: { ...e.profile, learning: { enabled: false, approach: "explain" } } }));
	else if (change === "context") await h.edit((s) => s.selectTask({ workId: e.id, revision: e.record().revision }, { planId: h.planId, revision: h.plan().revision }, "2"));
	else { await h.session.prompt("/pair:stop"); await h.turn(); assert.equal(e.record().contexts[context].path!.steps[0].check!.attempt, undefined); return; }
	await h.turn(); if (h.text().includes(check.options[0].text)) { h.click(check.options[0].text); await h.turn(); }
	assert.equal(e.record().contexts[context].path!.steps[0].check!.attempt, undefined); assert.ok(!e.record().history.some((x) => x.id === `${check.id}:answer`)); assert.deepEqual(h.errors, []);
});
test("checked-origin steps cannot become reading-only completion after a profile switch; narrow choices remain cancellable", async (t) => {
	const e = await learning(t, { linked: false }), { h } = e; await prepare(e, "answer", false);
	const long = { ...draft, text: "Predict and explain. ".repeat(30), options: draft.options.map((x) => ({ ...x, text: `${x.text}: ${"binding and value ".repeat(20)}` })) };
	await h.say("Prepare a long question", [call("long", "pair_lesson", { action: "question", question: long })], []); const saved = structuredClone(e.path()); e.answer(); h.key("s");
	for (const rows of [12, 16, 30]) for (const width of [38, 64, 130]) { h.resize(rows); assert.ok(h.draw(width).every((line) => visibleWidth(line) === width)); } h.key(KEY.esc); assert.deepEqual(e.path(), saved); h.resize(48);
	await h.edit((s) => s.updateWork({ workId: e.id, revision: e.record().revision }, { profile: { ...e.profile, learning: { enabled: true, approach: "explain" } } })); h.key("n"); await h.turn(); assert.deepEqual(e.path(), saved); assert.deepEqual(h.errors, []);
});
test("a step opens its lesson, never an unread card; the collection's pager and arrows select details", async (t) => {
	const e = await learning(t), { h } = e; await prepare(e);
	h.key("s"); assert.doesNotMatch(h.text(), /Assignment changes the left-hand binding/);
	h.click("Cards (2)"); assert.match(h.text(), /Assignment changes the left-hand binding/, "entering Cards displays the first member");
	h.key(">"); assert.match(h.text(), /Choose answer/);
	h.key(">"); assert.match(h.text(), /Choose answer/);
	h.key("<"); assert.match(h.text(), /Assignment changes the left-hand binding/);
	h.key(KEY.down); assert.match(h.text(), /Choose answer/, "arrows in the card list open the card they reach");
	h.key(KEY.esc); assert.match(h.text(), /Cards \(2\)/); assert.doesNotMatch(h.text(), /Choose answer/, "Back restores the lesson, not the pending question");
});
test("Esc leaves a step for its steps", async (t) => {
	const e = await learning(t), { h } = e; await prepare(e); await submit(e);
	assert.match(h.text(), /Card 2 chat/);
	h.key(KEY.esc); assert.match(h.text(), /Cards \(2\)/); h.key(KEY.esc); assert.match(h.text(), /Lessons[\s\S]*0\/2 done/); assert.doesNotMatch(h.text(), /Previous step|Next card/);
	assert.doesNotMatch(h.text(), /[▾▸] Choose|▶ 1\./, "Steps already has a path, not a second outline hidden in Next");
});
test("[ and ] fold their panels without replacing the step or its task's Steps", async (t) => {
	const e = await learning(t), { h } = e; await prepare(e); e.answer();
	assert.match(h.text(), /Card 2 chat/); h.key("]"); assert.doesNotMatch(h.text(), /Card 2 chat/); assert.match(h.text(), /┆\]/);
	h.key("]"); h.key("<"); assert.match(h.text(), /Card 1 chat/); h.key(KEY.esc);
	h.key("["); assert.match(h.text(), /\[\s*┆ Predict assignment/); h.key("["); assert.match(h.text(), /Steps.*\[\s*┆ Predict assignment/);
	h.key(KEY.esc); assert.match(h.text(), /Task chat/); const saved = structuredClone(e.path());
	await h.say("A question about the whole path", [{ type: "text", text: "Path-wide reply." }]); const requests = h.state.contracts.length;
	for (const width of [38, 64, 80, 130, 200]) {
		const rows = h.draw(width).map(stripTerminalSequences), view = rows.join("\n");
		assert.ok(rows.every((row) => visibleWidth(row) <= width)); assert.match(view, /Lessons[\s\S]*0\/2 done/);
		if (width >= 80) { assert.match(view, /Path-wide reply\./); assert.match(view, /Task chat/); }
		else assert.match(view, width < 52 ? /Chat \]/ : /┆\]/);
	}
	assert.deepEqual(e.path(), saved); assert.equal(h.state.contracts.length, requests);
	h.key("s"); h.key("i"); await h.say("Why does assignment rebind?", [{ type: "text", text: "Because names are bindings." }]);
	assert.match(chatText(h), /Because names are bindings/);
});
test("a long card reopens where it was left, and at the top once Pair's width changed", async (t) => {
	const e = await learning(t), { h } = e, evidence = await e.reason(), pageDown = "\x1b[6~";
	await e.save((w) => planPath(w, e.task, 0, "Apply the binding distinction", [evidence], [{ title: "Predict assignment", expectation: "answer" }]) as WorkView);
	const body = Array.from({ length: 80 }, (_, i) => `Paragraph line ${i + 1}.`).join("\n\n");
	await e.save((w) => teachStep(w, e.task, 1, e.step().id, [{ title: "Assignment rebinds", body }]) as WorkView);
	await e.save((w) => questionStep(w, e.task, 2, e.step().id, draft) as WorkView);
	e.answer(); h.key("<"); assert.match(h.text(), /Paragraph line 1\./);
	const top = (width = 130) => h.text(width).match(/Paragraph line \d+/)?.[0];
	h.key(pageDown); h.key(pageDown); const read = top(); assert.match(read ?? "", /Paragraph line [1-9]\d/);
	h.key(">"); assert.match(h.text(), /Choose answer/);
	h.key("<"); assert.equal(top(), read);
	h.key(">"); h.text(110); h.key("<"); assert.equal(top(110), "Paragraph line 1");
	// The centre remains visible when the right chat cannot fit.
	h.text(80); h.key(pageDown); const narrow = top(80); assert.notEqual(narrow, "Paragraph line 1");
	h.key("]"); assert.equal(top(80), narrow); assert.match(h.text(80), /┆\]/);
	h.key("]"); assert.equal(top(80), narrow);
});

test("arrows open a step's cards and highlight their code; Enter on the open card, or the footer's Edit file, opens its file and ends the highlight", async (t) => {
	const e = await learning(t, { editor: true }), { h } = e;
	for (const name of ["a.txt", "b.txt"]) h.write(name, Array.from({ length: 6 }, (_, i) => `${name} ${i + 1}`).join("\n") + "\n");
	const evidence = await e.reason();
	await e.save((w) => planPath(w, e.task, 0, "basis", [evidence], [{ title: "Read the path", expectation: "answer" }, { title: "Later", expectation: "answer" }]) as WorkView);
	await e.save((w) => teachStep(w, e.task, 1, e.step().id, [0, 1].map((i) => ({ title: `Card ${i + 1}`, body: `Body ${i + 1}`, at: { path: i ? "b.txt" : "a.txt", start_line: i + 1, end_line: i + 2 } }))) as WorkView);
	await e.save((w) => questionStep(w, e.task, 2, e.step().id, draft) as WorkView);
	e.go("Open step"); h.key("c");
	const sent = (method: string) => h.state.views.filter(([name]) => name === method).map(([, args]) => args);
	await until(() => sent("show").length === 1, "the first card's code");
	h.key(KEY.down); h.draw();
	await until(() => sent("show").length === 2, "the second card's code");
	assert.deepEqual(sent("show")[1].ranges, [{ path: "b.txt", start_line: 2, end_line: 3 }]);
	assert.deepEqual(sent("open_location"), [], "highlighting never opens the file");
	const cleared = sent("clear").length;
	h.key(KEY.enter); h.draw();
	await until(() => sent("open_location").length === 1, "Enter opens the open card's file");
	assert.deepEqual(sent("open_location")[0], { path: "b.txt", start_line: 2, end_line: 3 });
	await until(() => sent("clear").length === cleared + 1, "editing ends the highlight");
	h.key(KEY.up); h.draw();
	await until(() => sent("show").length === 3, "the first card's code again");
	h.click("Edit file", true);
	await until(() => sent("open_location").length === 2, "the footer's Edit file opens it too");
	assert.deepEqual(sent("open_location")[1], { path: "a.txt", start_line: 1, end_line: 2 });
});

test("a step's card list, its card and its conversation are separate selectable parts, each copying only its own text", async (t) => {
	const e = await learning(t), { h } = e;
	const evidence = await e.reason();
	await e.save((w) => planPath(w, e.task, 0, "basis", [evidence], [{ title: "Read the path", expectation: "answer" }]) as WorkView);
	await e.save((w) => teachStep(w, e.task, 1, e.step().id, [{ title: "Card one", body: "Alpha body text" }, { title: "Card two", body: "Beta body text" }]) as WorkView);
	await e.save((w) => questionStep(w, e.task, 2, e.step().id, draft) as WorkView);
	e.go("Open step"); h.key("c");
	await h.say("Ask about alpha", [{ type: "text", text: "Gamma reply text" }]);
	const parts = () => {
		const frame = { root: { children: [] as { rect: { x: number; y: number; width: number; height: number }; scrollView: { scrollTop: number }; scrollContentLines: string[] }[] } };
		const lines = h.draw(132); h.screen.applySelection(lines, frame);
		return { boxes: frame.root.children, lines };
	};
	const { boxes, lines } = parts(), text = (box: (typeof boxes)[number]) => box.scrollContentLines.join("\n");
	const list = boxes.find((box) => /Card two/.test(text(box))), card = boxes.find((box) => /Alpha body text/.test(text(box))), talk = boxes.find((box) => /Gamma reply text/.test(text(box)));
	assert.ok(list && card && talk && new Set([list, card, talk]).size === 3, "list, card and conversation are three parts");
	assert.doesNotMatch(text(card), /Card two|Gamma/); assert.doesNotMatch(text(talk), /Alpha body|Card two/);
	assert.doesNotMatch(text(list), /[│╭╮╰╯─]/, "a part copies text, not the frames around it");
	// Copied columns line up with the screen, so a drag copies exactly what it covers.
	for (const box of boxes) for (let row = 0; row < box.rect.height; row++) {
		const copy = box.scrollContentLines[box.scrollView.scrollTop + row] ?? "", indent = copy.length - copy.trimStart().length;
		if (copy.trim()) assert.equal(sliceByColumn(stripTerminalSequences(lines[box.rect.y + row]), box.rect.x + indent, visibleWidth(copy) - indent), copy.trimStart());
	}
	h.key("k");
	assert.equal(parts().boxes.length, 1, "an open dialog is the only part");
});
