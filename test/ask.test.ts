import assert from "node:assert/strict";
import { test } from "node:test";
import { Value } from "typebox/value";
import { visibleWidth, stripTerminalSequences } from "@earendil-works/pi-tui";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { theme } from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
initTheme("dark");
import { OTHER, QUESTION_TITLE, answerText, askEach, askParameters, askTabs, type Question } from "../src/integrations/pi/ask.ts";

/** A UI that answers selects and inputs from REPLIES in order, recording what it was offered. */
function ui(...replies: (string | undefined)[]) {
	const offered: unknown[][] = [];
	const next = async (...args: unknown[]) => (offered.push(args), replies.shift());
	return { offered, select: next, input: next } as any;
}

const questions = [
	{ label: "Visibility", question: "Public or private?", options: ["Public", "Private"], recommended: 0 },
	{ label: "Licence", question: "Which licence?", options: ["GPL-3.0", "MIT"], recommended: 0 },
	{ label: "npm", question: "npm too?", options: ["Yes", "No"], recommended: 0 },
];

test("pair_ask takes 1–5 labelled questions with 2–5 options each", () => {
	assert.ok(Value.Check(askParameters, { questions }));
	assert.ok(Value.Check(askParameters, { questions: [...questions, ...questions].slice(0, 5) }));
	assert.ok(!Value.Check(askParameters, { questions: [] }));
	assert.ok(!Value.Check(askParameters, { questions: [...questions, ...questions] }));
	assert.ok(!Value.Check(askParameters, { questions: [{ label: "One", question: "Only one?", options: ["Yes"] }] }));
	assert.ok(!Value.Check(askParameters, { questions: [{ question: "No label?", options: ["Yes", "No"] }] }));
	assert.ok(!Value.Check(askParameters, { questions: [{ ...questions[0], label: "A label far too long" }] }));
});

test("each question offers its options plus Other, which asks for typed text", async () => {
	const fake = ui("Public (recommended)", OTHER, "  AGPL  ", "No");
	const answers = await askEach(fake, questions);
	// The recommendation is said, not implied by being first.
	assert.deepEqual(fake.offered[0].slice(0, 2), ["Public or private?", ["Public (recommended)", "Private", OTHER]]);
	assert.deepEqual(answers, [{ answer: "Public", typed: false }, { answer: "AGPL", typed: true }, { answer: "No", typed: false }]);
	assert.equal(answerText(questions, answers), "Public or private?\n→ Public\n\nWhich licence?\n→ AGPL (typed by the user)\n\nnpm too?\n→ No");
});

test("code-built questions without options go straight to typed input", async () => {
	const fake = ui("  30 seconds  ");
	const answers = await askEach(fake, [{ label: "Cap", question: "How long?", options: [] }]);
	assert.deepEqual(fake.offered, [["How long?", "User answer", { signal: undefined }]]);
	assert.deepEqual(answers, [{ answer: "30 seconds", typed: true }]);
});

test("dismissing a question, or an empty Other, stops asking", async () => {
	const partial = await askEach(ui("Public", undefined), questions);
	assert.deepEqual(partial, [{ answer: "Public", typed: false }, null, null]);
	assert.match(answerText(questions, partial), /^Public or private\?\n→ Public\n\nThe user skipped these questions; do not ask again[\s\S]*low-risk assumption[^\n]*\n- Which licence\?\n- npm too\?$/);
	const none = await askEach(ui(OTHER, "  "), questions.slice(0, 1));
	assert.deepEqual(none, [null]);
	assert.match(answerText(questions.slice(0, 1), none), /^The user skipped this question;[\s\S]*\n- Public or private\?$/);
});

const [RIGHT, LEFT, DOWN, ENTER, BACKTAB, ESC] = ["\x1b[C", "\x1b[D", "\x1b[B", "\r", "\x1b[Z", "\x1b"];

/** Run askTabs on QUESTIONS, pressing KEYS in order; returns the answers and the screen before each key. */
async function tabs(qs: Question[], keys: string[], signal?: AbortSignal, title?: string) {
	const screens: string[] = [];
	const custom = (factory: any) => new Promise((done, fail) => {
		const component = factory({ requestRender() {}, terminal: { rows: 30 } }, theme, {}, done); component.focused = true;
		for (const key of keys) {
			screens.push(component.render(80).map(stripTerminalSequences).join("\n"));
			component.handleInput(key);
		}
		// Fail rather than hang; with a SIGNAL the test finishes the dialog by aborting.
		if (!signal) fail(new Error("The keys ran out before the dialog finished"));
	});
	return { answers: await askTabs({ custom } as any, qs, signal, title), screens };
}

test("tabs move back and forth, keep answers, and submit with skipped questions", async () => {
	const { answers, screens } = await tabs(questions, [
		ENTER, // Visibility: Public, on to Licence
		DOWN, DOWN, ENTER, ..."AGPL", ENTER, // Licence: typed, on to npm
		BACKTAB, ENTER, "!", ENTER, // back to Licence: retyped from what was there
		BACKTAB, LEFT, DOWN, ENTER, // back to Visibility: Private
		RIGHT, RIGHT, ENTER, // skip npm; Submit
	]);
	assert.match(screens[0], /^╭[\s\S]*○ Visibility[\s\S]*○ Licence[\s\S]*○ npm[\s\S]*Submit/);
	assert.match(screens[0], /1\. Public \(recommended\)[\s\S]*2\. Private[\s\S]*3\. Other…/);
	assert.match(screens[8], /Your answer[\s\S]*─+[\s\S]*AGPL/);
	assert.match(screens[10], /✓ Visibility[\s\S]*✓ Licence[\s\S]*3\. Other… AGPL/);
	assert.match(screens[11], /Your answer[\s\S]*─+[\s\S]*AGPL/);
	assert.match(screens[15], /✓ Visibility[\s\S]*1\. Public/);
	assert.match(screens.at(-1)!, /Submit[\s\S]*Check user answers[\s\S]*Visibility: Private[\s\S]*Licence: AGPL![\s\S]*npm: skipped[\s\S]*│ ─+ │\n│ ▏Submit answers +Cancel/);
	assert.deepEqual(answers, [{ answer: "Private", typed: false }, { answer: "AGPL!", typed: true }, null]);
});

test("closed questions show their title and never offer typed answers in either UI", async () => {
	const closed = questions.map((q) => ({ ...q, closed: true }));
	const title = "Pair › Pairing › Profile";
	const fake = ui("Public", "MIT", "Yes");
	await askEach(fake, closed, undefined, title);
	assert.deepEqual(fake.offered[0].slice(0, 2), [`${title}\nPublic or private?`, ["Public (recommended)", "Private"]]);
	assert.equal(fake.offered.length, 3);
	const { answers, screens } = await tabs(closed, [DOWN, DOWN, ENTER, ENTER, ENTER, ENTER], undefined, title);
	assert.match(screens[0], /^╭─ Pair › Pairing › Profile[\s\S]*←/);
	assert.doesNotMatch(screens.join("\n"), /Other…|User answer:/);
	assert.deepEqual(answers, closed.map((q) => ({ answer: q.options[0], typed: false })));
	// Tabbing straight to Submit keeps the options each tab opened on.
	const passed = await tabs(closed, [RIGHT, RIGHT, RIGHT, ENTER]);
	assert.deepEqual(passed.answers, closed.map((q) => ({ answer: q.options[0], typed: false })));
	assert.doesNotMatch(passed.screens.at(-1)!, /skipped/);
	assert.deepEqual((await tabs(closed, [ESC])).answers, [null, null, null]);
	const empty = [{ ...closed[0], options: [] }];
	assert.deepEqual(await askEach(ui(), empty), [null]);
	assert.deepEqual((await tabs(empty, [DOWN, ENTER, ESC])).answers, [null]);
	assert.ok(!Value.Check(askParameters, { questions: closed })); // pair_ask has not gained this flag.
});

test("Esc, Cancel and an abort skip every question; one question needs no Submit", async () => {
	assert.deepEqual((await tabs(questions, [ENTER, ESC])).answers, [null, null, null]);
	assert.deepEqual((await tabs(questions, [LEFT, DOWN, ENTER])).answers, [null, null, null]);
	const aborted = new AbortController();
	const pending = tabs(questions, [], aborted.signal);
	aborted.abort();
	assert.deepEqual((await pending).answers, [null, null, null]);
	const single = await tabs(questions.slice(0, 1), [RIGHT, DOWN, ENTER]);
	assert.deepEqual(single.answers, [{ answer: "Private", typed: false }]);
	assert.doesNotMatch(single.screens.join("\n"), /Submit|Tab/);
});

test("Pair questions show the actual prompt and typed path, including at narrow widths", async () => {
	const fake = ui(OTHER, "Use the existing scope");
	await askEach(fake, questions.slice(0, 1), undefined, QUESTION_TITLE);
	assert.equal(fake.offered[0][0], "Pair question\nPublic or private?");
	assert.equal(fake.offered[1][0], fake.offered[0][0]);
	let screen: string[] = [];
	const custom = (factory: any) => new Promise<any>((done) => {
		const component = factory({ requestRender() {}, terminal: { rows: 30 } }, theme, {}, done);
		screen = component.render(24).map(stripTerminalSequences);
		component.handleInput(ESC);
		component.handleInput(ENTER); // A late key cannot mutate the cancelled result.
	});
	assert.deepEqual(await askTabs({ custom } as any, questions.slice(0, 1), undefined, QUESTION_TITLE), [null]);
	assert.match(screen.join("\n"), /^╭─ Pair question[\s\S]*Public or private\?/);
	assert.match(screen.join("\n"), /Other…/);
	assert.ok(screen.every((line) => visibleWidth(line) <= 24));
	assert.deepEqual((await tabs(questions.slice(0, 1), [DOWN, DOWN, ENTER, " ", ENTER, ESC, ESC])).answers, [null]);
	const multiline = await tabs(questions.slice(0, 1), [DOWN, DOWN, ENTER, "First line", "\x1b[13;2u", "Second line", ENTER]);
	assert.deepEqual(multiline.answers, [{ answer: "First line\nSecond line", typed: true }]);
	assert.match(multiline.screens.at(-1)!, /First line[\s\S]*Second line/, "both typed lines remain visible");
	assert.equal(multiline.screens.at(-1)!.split("\n").length, multiline.screens[3].split("\n").length, "the question keeps its bounded outer frame");
});

test("sequential cancellation rejects late choices and typed text without opening another prompt", async () => {
	for (const during of ["select", "input"] as const) {
		const controller = new AbortController();
		let inputs = 0;
		const fake = {
			select: async () => { if (during === "select") controller.abort(); return OTHER; },
			input: async () => { inputs++; controller.abort(); return "Late answer"; },
		};
		assert.deepEqual(await askEach(fake as any, questions, controller.signal), [null, null, null]);
		assert.equal(inputs, during === "input" ? 1 : 0);
	}
	const skipped = answerText(questions.slice(0, 1), [null]);
	assert.match(skipped, /do not ask again in chat or another Pair call/);
	assert.match(skipped, /No decision or authorization was given/);
	assert.match(skipped, /specific blocked action and wait for fresh user instructions/);
});
