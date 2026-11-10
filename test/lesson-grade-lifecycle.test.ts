/** Real UI submissions retain the existing shuffled, hidden-key, single-attempt mechanism. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { sliceByColumn, stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { planPath, questionStep, teachStep } from "../src/core/learning/lesson.ts";
import { memoryEvidence } from "../src/core/memory/evidence.ts";
import type { WorkView } from "../src/app/workspace.ts";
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
	assert.equal(e.record().history.filter((x) => x.id === `${check.id}:answer`).length, 1); assert.equal(e.record().history.filter((x) => x.id === `${check.id}:continue`).length, 1); assert.deepEqual(e.work().cards, {});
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
test("a step opens on the card that needs you; < > and the card list's arrows move between its cards", async (t) => {
	const e = await learning(t), { h } = e; await prepare(e);
	h.click("Open step", true); assert.match(h.text(), /Step 1 › Card 1/, "an unread note comes first"); assert.match(h.text(), /1  Assignment rebinds/);
	h.key(">"); assert.match(h.text(), /Step 1 › Card 2/); assert.match(h.text(), /Choose an answer/);
	h.key(">"); assert.match(h.text(), /Card 2/);
	h.key("<"); assert.match(h.text(), /Step 1 › Card 1/);
	h.key(KEY.down); assert.match(h.text(), /Step 1 › Card 2/, "arrows in the card list open the card they reach");
	h.key(KEY.esc); h.click("Open step", true); assert.match(h.text(), /Step 1 › Card 2/, "the note was read, so the step reopens on its question");
});
test("Esc leaves a step for its steps", async (t) => {
	const e = await learning(t), { h } = e; await prepare(e); await submit(e);
	h.key(KEY.esc); assert.match(h.text(), /Path\s+1 of 2 done/); assert.doesNotMatch(h.text(), /Previous step|Next card/);
});
test("[ and ] fold a step's card list and its conversation; ] holds on the Steps page until Pair is left, and a prompt opens the conversation", async (t) => {
	const e = await learning(t), { h } = e, cards = /Cards\s+\[/, talk = /Ask about this card in the prompt/; await prepare(e);
	e.answer(); assert.match(h.text(), cards); assert.doesNotMatch(h.text(), talk, "the conversation starts folded");
	h.key("]"); assert.match(h.text(), talk); h.key("<"); assert.match(h.text(), talk, "it stays open on another card");
	h.key("["); assert.doesNotMatch(h.text(), cards); h.key("["); assert.match(h.text(), cards);
	h.key(KEY.esc); assert.match(h.text(), /Conversation\s+\]/, "the Steps page follows the same choice");
	h.key("]"); assert.doesNotMatch(h.text(), /Conversation\s+\]/, "] folds the Steps page's conversation too"); h.key("]");
	h.key(KEY.toggle); h.key(KEY.toggle); assert.doesNotMatch(h.text(), /Conversation\s+\]/, "leaving Pair resets it");
	h.click("Open step", true); assert.doesNotMatch(h.text(), talk);
	h.key("i"); await h.say("Why does assignment rebind?", [{ type: "text", text: "Because names are bindings." }]);
	assert.match(h.text(), /Because names are bindings/);
});
test("a long card reopens where it was left, and at the top once Pair's width changed", async (t) => {
	const e = await learning(t), { h } = e, evidence = await e.reason(), pageDown = "\x1b[6~";
	await e.save((w) => planPath(w, e.task, 0, "Apply the binding distinction", [evidence], [{ title: "Predict assignment", expectation: "answer" }]) as WorkView);
	const body = Array.from({ length: 80 }, (_, i) => `Paragraph line ${i + 1} about bindings.`).join("\n\n");
	await e.save((w) => teachStep(w, e.task, 1, e.step().id, [{ title: "Assignment rebinds", body }]) as WorkView);
	await e.save((w) => questionStep(w, e.task, 2, e.step().id, draft) as WorkView);
	e.answer(); h.key("<"); assert.match(h.text(), /Paragraph line 1 about/);
	const top = (width = 130) => h.text(width).match(/Paragraph line \d+/)?.[0];
	h.key(pageDown); h.key(pageDown); const read = top(); assert.match(read ?? "", /Paragraph line [1-9]\d/);
	h.key(">"); assert.match(h.text(), /Card 2/);
	h.key("<"); assert.equal(top(), read);
	h.key(">"); h.text(110); h.key("<"); assert.equal(top(110), "Paragraph line 1");
	// Too narrow for card and conversation side by side, they share one place and each keeps where it was.
	h.text(80); h.key(pageDown); const narrow = top(80); assert.notEqual(narrow, "Paragraph line 1");
	h.key("]"); assert.equal(top(80), undefined); assert.match(h.text(80), /Ask about this card/);
	h.key("]"); assert.equal(top(80), narrow);
});

test("arrows open a step's cards and highlight their code; Enter on the open card, or the footer's Edit file, opens its file and ends the highlight", async (t) => {
	const e = await learning(t, { editor: true }), { h } = e;
	for (const name of ["a.txt", "b.txt"]) h.write(name, Array.from({ length: 6 }, (_, i) => `${name} ${i + 1}`).join("\n") + "\n");
	const evidence = await e.reason();
	await e.save((w) => planPath(w, e.task, 0, "basis", [evidence], [{ title: "Read the path", expectation: "answer" }, { title: "Later", expectation: "answer" }]) as WorkView);
	await e.save((w) => teachStep(w, e.task, 1, e.step().id, [0, 1].map((i) => ({ title: `Card ${i + 1}`, body: `Body ${i + 1}`, at: { path: i ? "b.txt" : "a.txt", start_line: i + 1, end_line: i + 2 } }))) as WorkView);
	await e.save((w) => questionStep(w, e.task, 2, e.step().id, draft) as WorkView);
	e.go("Open step");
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
	e.go("Open step"); h.key("]");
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
