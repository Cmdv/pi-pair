/** Headless render-and-key paths, using the real view and Pi lifecycle rather than the replaced menu model. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { backgroundAnsi, stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { paletteFor } from "../src/view/theme/palette.ts";
import { painter } from "../src/view/theme/paint.ts";
import { reviewText } from "../src/view/components/review/text.ts";
import { reviewActions, shellAction } from "./fixtures/ui-completion.ts";
import { WorkspaceStore } from "../src/core/storage/workspace-store.ts";
import { call, harness, KEY, until } from "./fixtures/shell.ts";
import * as store from "../src/app/workspace.ts";
import { findTask, writeTask } from "../src/core/plans/plan.ts";
import { chooseQuestion, questionKey } from "../src/view/components/question-pane.ts";
import type { Ask, Nav, State } from "../src/view/shell/state.ts";
const owner = (h: Awaited<ReturnType<typeof harness>>) => (h.session.sessionManager.getBranch().findLast((entry) => entry.type === "custom" && entry.customType === "pi-pair") as { data?: { subject?: string } } | undefined)?.data?.subject;

test("the native prompt owns focus and destination cues, not the Pair footer", async (t) => {
	const h = await harness(t, { seed: false }); h.key("π");
	for (const [key, cue] of [["i", "Esc Back"], [KEY.esc, "i Write"]]) {
		h.key(key);
		for (const width of [38, 42, 64, 80, 129, 130]) {
			assert.ok(h.text(width).includes(`${cue} · Send to Pi`), "native prompt keeps its focus cue and destination");
			assert.ok(h.draw(width).every((line) => visibleWidth(line) <= width));
			assert.ok(!h.draw(width).join("\n").includes(cue), "Pair does not duplicate prompt hints");
		}
	}
	h.key("h"); assert.match(h.text(), /Plan to decide; Work to start/); assert.match(h.text(), /new Plan.*new Work/);
	h.key("P"); assert.match(h.text(), /create plan/);
	h.key(KEY.esc); h.key("s"); assert.match(h.text(), /Sections/);
	assert.deepEqual(h.errors, []);
});

test("launch starts in Pair; native Chat preserves routing, prompt focus and native scrolling", async (t) => {
	const h = await harness(t, { pairOn: false, startPair: true, editor: true, seed: false });
	await until(() => h.state.focus.at(-1) === true, "startup navigation");
	assert.match(h.text(), /i Write/);
	h.key("i"); assert.match(h.text(), /Esc Back/);
	await until(() => h.state.focus.at(-1) === false, "explicit composer focus");
	assert.equal(h.key("a"), false);
	const blocked = h.block("release"); h.state.script = [blocked.step];
	const running = h.session.prompt("Open Chat from Home");
	try {
		await blocked.entered;
		assert.match(h.text(), /\[π\]/); assert.match(h.text(), /Esc Back/);
		await h.session.prompt("Queued follow-up");
		assert.equal(h.state.focus.at(-1), false);
	} finally { blocked.release(); await running; await h.turn(); }
	await h.say("Markdown", [{ type: "text", text: "**Bold answer**\n\n```ts\nconst answer = 42;\n```" }]);
	assert.match(h.text(), /Bold answer/); assert.doesNotMatch(h.text(), /\*\*Bold answer\*\*/);
	await h.say("Read a missing file", [call("missing", "read", { path: "missing.txt" })]);
	assert.match(h.text(), /missing\.txt/); assert.equal(h.result("missing").isError, true);
	assert.doesNotMatch(h.text(), /⇥ expand|⇥ collapse/);
	await h.say("Long reply", [{ type: "text", text: Array.from({ length: 70 }, (_, i) => `Reply line ${i}`).join("\n\n") }]);
	const header = h.draw().slice(0, 3); h.key(KEY.focus);
	assert.deepEqual(h.draw().slice(0, 3), header, "only the prompt fades, never Pair");
	assert.equal(h.mouse({ type: "wheel", x: 5, y: 8, wheelDelta: -6 }), undefined, "Pi owns the native body wheel");
	const bottom = h.text(); h.screen.getPrimaryScrollView().scrollBy(-10);
	assert.notEqual(h.text(), bottom); h.screen.getPrimaryScrollView().scrollToEnd(); assert.match(h.text(), /Reply line 69/);
	assert.deepEqual(h.errors, []);
});

test("Pi's π key takes priority on the page; Manage Plan previews actions without running them", async (t) => {
	const h = await harness(t, { place: "plan" });
	h.key("π"); assert.match(h.text(), /\[π\]/); assert.notEqual(h.plan().closed, true);
	h.key("p"); h.key("\x1bp"); assert.match(h.text(), /\[π\]/, "Alt+P, and ⌥P where it is Alt, opens the π tab too");
	h.key("p"); h.key("m"); assert.match(h.text(), /Return to Home without closing/); assert.match(h.text(), /esc cancels/);
	h.key("e"); h.key("d"); assert.match(h.text(), /leave plan/); assert.notEqual(h.plan().closed, true);
	h.key(KEY.down); assert.match(h.text(), /Mark this Plan finished/); assert.notEqual(h.plan().closed, true);
	h.key(KEY.right); assert.match(h.text(), /▏finish plan/); h.key(KEY.enter); await h.turn(); assert.equal(h.plan().closed, true);
});

test("clicking π from another Work's task keeps the native prompt and breadcrumb independent of the saved preview", async (t) => {
	const h = await harness(t), plan = h.plan();
	const { value: other } = await h.edit((store) => store.createWork({ title: "Other delivery", plan: { planId: h.planId, revision: plan.revision } }));
	await h.command(`/pair:start ${other.id}`); await h.pick("2  Second");
	assert.match(h.nativeDock(), /Send to Second/);
	const before = h.snapshot(), header = stripTerminalSequences(h.draw()[0]), x = header.indexOf("π"); assert.ok(x >= 0);
	h.mouse({ type: "click", button: "left", x, y: 0 });
	assert.match(h.nativeDock(), /Send to Pi/); h.resize(28);
	assert.match(h.text(90), /\[π\]/); assert.doesNotMatch(h.text(90), /Pair error/);
	h.key("h"); assert.match(h.text(), /\[home\]/); h.key("w"); assert.match(h.nativeDock(), /Send to Second/);
	assert.deepEqual(h.snapshot(), before, "navigation neither selects a different execution context nor edits the preview");
	assert.deepEqual(h.errors, []);
});

test("native tool content has no duplicate Pair expansion controls or body mouse capture", async (t) => {
	const h = await harness(t, { seed: false });
	await h.say("Read the file", [call("clickable", "read", { path: "a.txt" })]);
	assert.match(h.text(), /before/); assert.doesNotMatch(h.text(), /⇥ expand|⇥ collapse/);
	h.key("i"); const y = h.text().split("\n").findIndex((line) => line.includes("a.txt")); assert.ok(y >= 3);
	assert.equal(h.mouse({ type: "click", button: "left", x: 120, y }), undefined);
	assert.equal(h.key(KEY.tab), false, "completion belongs to the native prompt");
	assert.equal(h.key("a"), false, "body clicks do not silently give Pair navigation focus");
	h.key(KEY.esc); assert.equal(h.key("\x0f"), false, "native tool expansion shortcut passes through");
	assert.deepEqual(h.errors, []);
});

test("multiline tool summaries cannot spill into the footer or prompt while scrolling", async (t) => {
	const h = await harness(t, { seed: false });
	await h.say("Run a multiline command", [call("multiline", "bash", { command: "printf\t'first line\\nsecond line\\n'\nprintf 'done\\n'\nfalse" })]);
	assert.equal(h.result("multiline").isError, true);
	const validRows = () => {
		const rows = h.draw();
		assert.ok(rows.every((line) => !/[\t\r\n]/.test(line)), "every returned row is exactly one physical terminal row");
		assert.ok(rows.every((line) => visibleWidth(line) <= 130));
		assert.match(h.text(), /Send to Pi/);
	};
	validRows(); h.key("i"); validRows(); h.key(KEY.focus); validRows();
	h.key(KEY.tab); validRows();
	h.resize(14); h.draw(); h.mouse({ type: "wheel", x: 5, y: 6, wheelDelta: -4 }); validRows();
	h.mouse({ type: "wheel", x: 5, y: 6, wheelDelta: 20 }); validRows();
	assert.deepEqual(h.errors, []);
});

test("i opens the prompt, Esc returns with its draft, and hidden Pair leaves both cancellation keys alone", async (t) => {
	const h = await harness(t, { seed: false });
	h.state.editorText = "my unsent draft";
	assert.equal(h.key("\x1f"), false); // Pi's Ctrl+-/undo is never taken as Ctrl+/.
	h.key("/"); assert.doesNotMatch(h.text(), /Esc Back/, "slash opens the library filter, not the prompt");
	h.key(KEY.esc);
	assert.equal(h.key("i"), true);
	assert.match(h.text(), /Esc Back/); assert.equal(h.state.editorText, "my unsent draft");
	assert.equal(h.key(KEY.esc), true);
	assert.match(h.text(), /i Write/);
	h.key("s"); assert.match(h.text(), /Sections/); h.key(KEY.esc);
	assert.equal(h.key(KEY.esc), true, "Esc on Home stays in Pair");
	assert.equal(h.key(KEY.esc), true, "a second Esc cannot reach Pi's abort or session tree");
	h.key(KEY.focus); assert.doesNotMatch(h.text(), /Esc Back/, "Shift+Esc remains an alias");
	h.key("i"); h.key(KEY.toggle);
	assert.equal(h.shown(), false);
	for (const key of [KEY.esc, "\x03", KEY.focus, "h"]) assert.equal(h.key(key), false);
	h.key(KEY.toggle); assert.equal(h.shown(), true); assert.match(h.text(), /i Write/);
	assert.equal(h.state.editorText, "my unsent draft");
	assert.deepEqual(h.errors, []);
});

test("focus reports follow composing, filters, modals and hidden Chat; sending never changes focus", async (t) => {
	const h = await harness(t, { editor: true, place: "plan" });
	const navigation = async (value: boolean) => until(() => h.state.focus.at(-1) === value, `navigation ${value}`);
	await navigation(true);
	h.state.editorText = "retained draft";
	h.key("i"); await navigation(false);
	for (const escape of [KEY.esc, "\x1b[27u", KEY.focus, "\x1b[27;2;27~", "\x1b[27;2:1u"]) {
		assert.equal(h.key(escape), true); await navigation(true);
		assert.equal(h.state.editorText, "retained draft");
		h.key("i"); await navigation(false);
	}
	h.key(KEY.focus); await navigation(true);
	h.key("h"); h.key("f"); await navigation(false); h.key("i");
	assert.doesNotMatch(h.text(), /Esc Back/, "i remains literal filter input");
	// Esc clears the filter and keeps typing; Esc in the empty filter returns to the list.
	h.key(KEY.esc); await navigation(false); h.key(KEY.esc); await navigation(true); h.key("p");
	h.key("s"); await navigation(false); h.key(KEY.esc); await navigation(true);
	h.key(KEY.toggle); await navigation(false); h.key(KEY.toggle); await navigation(true);
	h.key(KEY.focus); await navigation(true);
	const blocked = h.block("release");
	h.key("i"); h.state.script = [blocked.step];
	const running = h.session.prompt("Discuss the plan");
	try {
		await blocked.entered; await navigation(false);
		assert.match(h.text(), /Esc Back/, "sending stays in the composer");
		await h.session.prompt("Queue another message"); await navigation(false);
		assert.match(h.text(), /Esc Back/, "queueing also stays in the composer");
		h.key(KEY.focus); await navigation(true);
		assert.equal(h.key(KEY.esc), true, "a running model does not receive Escape from Pair navigation");
		assert.equal(h.key(KEY.esc), true, "Escape stays in Pair even after reaching the list");
		h.key("i"); await navigation(false);
		assert.equal(h.key(KEY.esc), true, "Escape in the prompt returns to Pair, not Pi's abort");
		await navigation(true); assert.equal(h.session.isIdle, false, "Escape never stops the model");
		h.key("i"); await navigation(false);
	} finally { blocked.release(); await running; await h.turn(); }
	await navigation(false);
	assert.match(h.text(), /Esc Back/, "finishing does not steal composer focus either");
	assert.deepEqual(h.errors, []);
});

test("the overlay follows Pi's chat rows and empty spacer, survives narrow/short resizes, and leaves status rows visible", async (t) => {
	const h = await harness(t);
	for (const place of ["h", "p", "w", "l", "c", "s"]) {
		h.key(place);
		for (const width of [42, 64, 80, 100, 130]) for (const rows of [8, 16, 30, 48]) {
			h.resize(rows); const lines = h.draw(width);
			assert.ok(lines.length >= rows && lines.length <= rows + 1, `native blank dock spacer: ${place} ${width}×${rows} gave ${lines.length}`);
			assert.ok(lines.every((line) => visibleWidth(line) <= width));
		}
	}
	h.resize(20, [...Array(23).fill(" "), "a status message"]);
	assert.equal(h.draw().length, 23, "Pair takes only the blank rows before the dock's status");
	h.resize(8); assert.match(h.text(), /Pi needs the room/);
});

test("a fresh project's New plan form makes real indexed tasks; filters belong to their lists and Escape clears them", async (t) => {
	const h = await harness(t, { seed: false });
	assert.match(h.text(), /new Plan/); assert.equal(store.entries(h.cwd).length, 0);
	h.state.editorText = "Unsent native draft"; h.click("new Plan");
	for (const ch of "New design") h.key(ch);
	h.key(KEY.tab);
	for (const ch of "Build it from the prototype.") h.key(ch);
	h.key("\x1b[13;2u"); h.key("Preserve the current behaviour."); h.key(KEY.up); h.key(KEY.down);
	assert.match(h.text(), /Build it from the prototype/); assert.match(h.text(), /Preserve the current behaviour/);
	assert.equal(h.state.editorText, "Unsent native draft");
	const save = t.mock.method(WorkspaceStore.prototype, "createPlan", async () => { throw new Error("Storage unavailable"); });
	try {
		h.click("Create plan"); await h.turn();
		assert.match(h.text(), /Which Pi session/); assert.equal(store.entries(h.cwd).length, 0); await h.pick("Keep current session");
		assert.match(h.text(), /Storage unavailable/); assert.match(h.text(), /New design/); assert.match(h.text(), /Preserve the current behaviour/);
		assert.equal(store.entries(h.cwd).length, 0); assert.equal(h.state.editorText, "Unsent native draft");
		h.key(KEY.enter); await h.turn(); // The keyboard path reaches the same guarded save boundary.
		assert.match(h.text(), /Which Pi session/); await h.pick("Keep current session");
		assert.match(h.text(), /Storage unavailable/); assert.deepEqual(h.errors, []);
	} finally { save.mock.restore(); }
	h.state.script = [[]]; await h.pick("Create plan");
	assert.match(h.text(), /Which Pi session/); await h.pick("Keep current session");
	await until(() => h.state.contracts.length === 1, "outline request"); await h.turn();
	assert.match(h.state.contracts[0], /Outline the smallest useful set of tasks/); assert.equal(store.entries(h.cwd).length, 1);
	assert.match(store.entries(h.cwd)[0].id, /^[a-f0-9-]{36}$/);
	assert.equal(store.planRecord(h.cwd, store.entries(h.cwd)[0].id).goal, "Build it from the prototype.\nPreserve the current behaviour.");
	await h.say("Outline the first task", [call("tasks", "pair_plan_write", { kind: "tasks", names: ["Real task"] })], [call("text", "pair_plan_write", { kind: "task", id: "1", text: "Use the actual data.", questions: [{ q: "Keep a question?", options: ["Yes", "No"] }] })]);
	assert.equal(h.result("tasks").isError, false); assert.equal(h.result("text").isError, false);
	assert.match(h.text(), /Real task/);
	h.click("1  Real task"); assert.match(h.text(), /Use the actual data/); assert.match(h.text(), /Keep a question/);
	h.key(KEY.esc); h.key(KEY.esc); h.key("f");
	for (const ch of "missing") h.key(ch);
	assert.match(h.text(), /Nothing matches “missing”/);
	h.key(KEY.esc); assert.match(h.text(), /New design/);
	h.key("h"); assert.doesNotMatch(h.text(), /filter: missing/);
	assert.deepEqual(h.errors, []);
});

test("foreign extension dialogs receive keys and restore the view's focus without replacing or losing the draft", async (t) => {
	const h = await harness(t, { editor: true, extensions: [(pi) => pi.registerCommand("foreign", { description: "A dialog", handler: async (_args, ctx) => { await ctx.ui.custom(() => ({ invalidate() {}, render: () => ["Other extension"] })); } })] });
	h.state.editorText = "retained";
	const dialog = h.session.prompt("/foreign");
	await until(() => h.state.focus.at(-1) === false, "dialog disables Emacs leader");
	for (const key of ["h", KEY.focus, KEY.esc, "\x03"]) assert.equal(h.key(key), false);
	h.finishDialog(); await dialog; await h.turn();
	await until(() => h.state.focus.at(-1) === true, "dialog restores Emacs leader");
	assert.doesNotMatch(h.text(), /Esc Back/);
	assert.equal(h.key("h"), true); assert.equal(h.state.editorText, "retained");
});

test("profile settings show the current Work, preserve the native draft and never send a request", async (t) => {
	const h = await harness(t); h.state.editorText = "keep these words"; const original = structuredClone(h.record());
	await h.command("/pair:settings"); assert.match(h.text(), /This Work/); assert.doesNotMatch(h.text(), /Choose scope|Future Work defaults/);
	const rail = h.draw(); h.key(KEY.right); const firstScope = h.draw(); h.key(KEY.left); assert.deepEqual(h.draw(), rail, "Left returns to Sections without editing");
	h.key(KEY.enter); h.key(KEY.tab); const nextScope = h.draw(); h.key("\x1b[Z"); assert.deepEqual(h.draw(), firstScope);
	h.key(KEY.down); assert.deepEqual(h.draw(), nextScope); assert.match(h.text(), /▌Learning\s+\[/);
	h.key(KEY.up); assert.deepEqual(h.draw(), firstScope); h.key(KEY.enter); assert.match(h.text(), /▌Code writer\s+\[ .*▾ \]/);
	const highlight = backgroundAnsi(paletteFor(h.theme).control.text, h.theme.getColorMode());
	h.key(KEY.up); assert.ok(h.draw().some((line) => stripTerminalSequences(line).includes("○ Human") && line.includes(highlight)), "Up highlights an option without choosing it"); h.key(KEY.esc); assert.deepEqual(h.draw(), firstScope); h.key(KEY.esc);
	assert.equal(h.state.editorText, "keep these words"); assert.deepEqual(h.record(), original); assert.equal(h.state.contracts.length, 0);
	await h.command("/pair:settings"); h.key("2"); h.key(KEY.enter); await h.pick("Tests first (TDD)");
	assert.equal(h.record().profile.create, "tdd"); assert.equal(h.record().profile.run, "handback"); assert.match(h.text(), /Fixed by Tests first/);
	h.key(KEY.down); h.key(KEY.enter); assert.match(h.text(), /Fixed by Tests first/); await h.pick("Close"); assert.equal(h.record().profile.run, "handback"); h.key("2"); h.key(KEY.enter); await h.pick("With changes");
	assert.equal(h.record().profile.run, "handback"); assert.equal(h.state.contracts.length, 0); assert.equal(h.state.editorText, "keep these words");
	h.key(KEY.esc); await h.say("An explicit conceptual request"); assert.equal(h.state.contracts.length, 1); assert.deepEqual(h.errors, []);
});

test("Interval preserves separate frozen comparisons across external saves, with one active editor preview or terminal fallback", async (t) => {
	for (const failed of [false, true]) await t.test(failed ? "failed preview" : "editor preview", async (t) => {
		const review = reviewActions(t), h = await harness(t, { editor: true }); h.write("b.ts", "const b = 1;\n");
		const preview = async (gesture: () => void, localText: string) => {
			// A failed open must retire its editor tab before presenting the terminal fallback.
			await review(failed ? "diff_close" : "diff", gesture);
			if (failed) await until(() => h.text().includes(localText), "local fallback contents");
		};
		await h.say("Replace both", [call("review-read", "read", { path: "a.txt" }), call("review-read-b", "read", { path: "b.ts" })],
			[call("review-write", "write", { path: "a.txt", content: "UNIQUE_REVIEW_AFTER\n" })], [call("review-write-b", "write", { path: "b.ts", content: "const b = 2;\n" })]);
		assert.equal(h.result("review-write-b").isError, false);
		h.write("a.txt", "My intervening edit\n");
		await h.say("Edit my version", [call("second-read", "read", { path: "a.txt" })], [call("second-write", "write", { path: "a.txt", content: "SECOND_MODEL_VERSION\n" })],
			[call("review-card", "pair_card", { path: "a.txt", start_line: 1, text: "A card alongside the Changes list", kind: "change" })]);
		assert.equal(h.result("review-card").isError, false);
		const requests = h.state.contracts.length; h.state.editorText = "Unsent draft";
		if (failed) h.state.bridgeGate = async (method) => { if (method === "diff") throw new Error("Preview unavailable"); };
		assert.doesNotMatch(h.text(), /view changes|review changes/i, "the model-driven Now bar has no duplicate review action");
		// Entering the Interval puts the keys on its first file; nothing opens until Enter or a click.
		await h.changes(); const text = h.text();
		// Returning to the conversation must relinquish panel focus, including after a mouse click.
		h.mouse({ type: "click", button: "left", x: 30, y: 7 }); h.key(KEY.right);
		assert.match(h.text(), /▌~ a\.txt/, "Right returns from the conversation to a keyboard-selectable file, not the pager");
		const outlined = (width = 130) => {
			assert.match(h.text(width), /Interval/); assert.doesNotMatch(h.text(width), /╭─ Review changes|Tab.*details|Tab.*handback/);
		};
		outlined(); assert.match(text, /Changed files[\s\S]*Cards \(1\)/); assert.doesNotMatch(text, /╌╌ Activity/);
		const palette = paletteFor(h.theme), rendered = h.draw();
		assert.ok(rendered.some((line) => /▌~ a\.txt/.test(stripTerminalSequences(line)) && line.includes(backgroundAnsi(palette.focus, h.theme.getColorMode()))), "the focused file row is filled behind the keyboard marker");
		assert.match(text, /A card alongside/, "Cards shows the card's title, clipped to the side panel rather than its request title");
		assert.match(text, /1\/1  <  >/); assert.doesNotMatch(text, /Note reviewed|View here|Diff 1 of 2|a\.txt[^\n]*✓/);
		assert.doesNotMatch(text, /UNIQUE_REVIEW_AFTER|SECOND_MODEL_VERSION/);
		const previews = () => h.state.views.filter(([method]) => method === "diff").map(([, value]) => value as any);
		assert.equal(previews().length, 0, "selection never opens a diff");
		h.key("n"); assert.doesNotMatch(h.text(), /a\.txt[^\n]*✓/, "selection is not a view");
		await preview(() => h.key(KEY.enter), "UNIQUE_REVIEW_AFTER"); assert.equal(previews().length, 1); assert.equal(previews()[0].files.length, 1);
		assert.equal(previews()[0].focus, undefined); assert.equal(previews()[0].files[0].before, "before\n"); assert.equal(previews()[0].files[0].after, "UNIQUE_REVIEW_AFTER\n");
		if (failed) { assert.match(h.text(), /UNIQUE_REVIEW_AFTER/); assert.doesNotMatch(h.text(), /SECOND_MODEL_VERSION|My intervening edit|const b/); outlined(); }
		else { h.key("s"); assert.match(h.text(), /Sections/); h.key(KEY.esc); }
		h.key(" "); h.key(KEY.enter); await h.turn();
		assert.equal(previews().length, 1, "repeated Enter keeps the same editor preview or local reader open");
		if (failed) assert.match(h.text(), /UNIQUE_REVIEW_AFTER/);
		if (failed) h.key(KEY.esc); else await review("diff_close", () => h.key(KEY.esc));
		// The later model edit starts at the externally saved bytes, not the interval's first baseline.
		h.key("]"); await preview(() => h.key(KEY.enter), "SECOND_MODEL_VERSION");
		assert.equal(previews().length, 2); assert.equal(previews()[1].files[0].before, "My intervening edit\n"); assert.equal(previews()[1].files[0].after, "SECOND_MODEL_VERSION\n");
		if (failed) { assert.match(h.text(), /My intervening edit/); assert.doesNotMatch(h.text(), /UNIQUE_REVIEW_AFTER/); h.key(KEY.esc); }
		else await review("diff_close", () => h.key(KEY.esc));
		assert.match(h.text(), /~ a\.txt[^\n]*✓/); assert.doesNotMatch(h.text(), /SECOND_MODEL_VERSION/); assert.equal(h.state.views.at(-1)![0], "diff_close");
		h.key("j"); await h.turn(); assert.match(h.text(), /▌~ b\.ts/); assert.equal(previews().length, 2, "next-file navigation stays closed");
		h.key("/"); h.key("a.txt"); h.key(KEY.enter); await h.turn(); assert.match(h.text(), /▌~ a\.txt[^\n]*✓/);
		h.key("/"); h.key(KEY.esc); h.key("u"); await h.turn(); assert.match(h.text(), /▌~ b\.ts/); assert.doesNotMatch(h.text(), /~ a\.txt/);
		for (const width of [38, 80, 130]) for (const rows of [12, 20, 48]) {
			h.resize(rows); assert.ok(h.draw(width).every((line) => visibleWidth(line) <= width)); if (width >= 80) assert.match(h.text(width), /b.ts/); else assert.match(h.text(width), /Interval/); outlined(width);
		}
		h.resize(48); h.draw(130);
		// The side panel folds automatically at narrow widths; explicitly return to its file.
		await h.changes(); h.key("u"); assert.match(h.text(), /~ a\.txt/); await preview(() => h.click("~ b.ts"), "const b = 2");
		if (!failed) {
			const prior = previews().at(-1); assert.equal(prior.files[0].path, "b.ts");
			h.key(KEY.up); assert.match(h.text(), /▌~ a\.txt[^\n]*✓/); assert.doesNotMatch(h.text(), /Open:/, "the removed banner stays absent when selection leaves the open diff");
			await review("diff", () => h.key(KEY.enter));
			assert.equal(previews().at(-1).files[0].path, "a.txt", "one Enter switches to the newly selected diff");
			const closeAt = h.state.views.findIndex(([method, args]) => method === "diff_close" && args.id === prior.id);
			assert.ok(closeAt >= 0 && closeAt < h.state.views.findIndex(([method, args]) => method === "diff" && args.id === previews().at(-1).id), "the old preview retires before the replacement opens");
			const count = previews().length; h.key(KEY.enter); await h.turn(); assert.equal(previews().length, count);
			await review("diff_close", () => h.key(KEY.esc)); h.key(KEY.down);
		}
		if (failed) {
			assert.match(h.text(), /const b = 2/); h.key(KEY.esc);
			h.key(KEY.toggle); await h.turn(); assert.equal(h.shown(), false);
			h.key(KEY.toggle); assert.doesNotMatch(h.text(), /Review changes/);
			await h.changes(); assert.match(h.text(), /~ b\.ts[^\n]*✓/, "the exact viewed file stays marked in this session");
			await preview(() => h.click("~ b.ts"), "const b = 2"); h.key(KEY.esc);
		}
		h.draw(130); h.key(KEY.down); await shellAction(t, "showRange", () => h.key(KEY.enter));
		assert.match(h.text(), /Cards [─━]+[\s\S]*A card alongside the Changes list/, "Down reaches the interval's cards after its files");
		await shellAction(t, "clearHighlight", () => h.key(KEY.esc));
		assert.ok(h.state.views.some(([method]) => method === "diff_close"));
		assert.equal(h.state.contracts.length, requests); assert.equal(h.state.editorText, "Unsent draft"); assert.deepEqual(h.errors, []);
	});
});

test("terminal reviews and Settings open at the top, page with arrows, and do not snap back during wheel scrolling", async (t) => {
	const h = await harness(t), before = Array.from({ length: 2500 }, (_, i) => `BEFORE ${i}`).join("\n"), after = Array.from({ length: 2500 }, (_, i) => `AFTER ${i}`).join("\n");
	const cache = reviewText(), file = { path: "a.txt", before, after }, c = { t: h.theme, p: painter(h.theme, true), w: 40 };
	assert.match(cache.text(file), /exact full-file replacement/); assert.match(cache.text(file), /No newline at end of file/);
	const lines = cache.lines(file, c, 40); assert.equal(cache.lines(file, c, 40), lines, "repaints reuse wrapped rows");
	assert.notEqual(cache.lines(file, c, 20), lines, "resize invalidates wrapping");
	const narrow = cache.lines(file, c, 20); assert.notEqual(cache.lines(file, { ...c, p: painter(h.theme, false) }, 20), narrow, "inactive palette invalidates colours");
	assert.match(cache.text({ ...file, after: "replacement\n" }), /\+replacement/);
	h.write("a.txt", before);
	await h.say("Replace the file", [call("read", "read", { path: "a.txt" })], [call("write", "write", { path: "a.txt", content: after })]);
	h.resize(20); await h.changes();
	assert.match(h.text(), /Interval/); assert.doesNotMatch(h.text(), /BEFORE 0/);
	h.key(KEY.enter); await h.turn(); const page = h.text(); assert.match(page, /BEFORE 0/); assert.match(page, /Interval/);
	const inspect = t.mock.method(WorkspaceStore.prototype, "inspect");
	for (let i = 0; i < 3; i++) { const n = inspect.mock.callCount(); h.pair!.render(130); assert.equal(inspect.mock.callCount() - n, 1, "one fresh workspace read per render, not one per guard"); }
	inspect.mock.restore();
	h.key("\x1b[6~"); const paged = h.text(); assert.notEqual(paged, page);
	h.mouse({ type: "wheel", x: 110, y: 9, wheelDelta: 4 }); const scrolled = h.text();
	assert.notEqual(scrolled, paged); assert.equal(h.text(), scrolled, "repainting retains the selected comparison's scroll");
	h.key("\x1b[F"); assert.match(h.text(), /AFTER 2499/);
	assert.doesNotMatch(h.text(), /Notes and guidance on your code/, "an empty Cards section reserves no rows beside the local reader");
	h.key(KEY.esc); assert.match(h.text(), /▌~ a\.txt[^\n]*✓/); assert.doesNotMatch(h.text(), /AFTER 2499/, "Esc returns to the viewed file row");
	h.key(KEY.esc); await h.turn(); assert.equal(h.state.views.some(([method]) => method === "diff_close"), false);
	h.key("s"); h.key("3"); assert.match(h.text(), /▌Save to/);
	h.key("\x1b[6~"); assert.doesNotMatch(h.text(), /▌Save to/); assert.match(h.text(), /close/, "Close stays pinned while paging");
	h.key("\x1b[5~"); assert.match(h.text(), /▌Save to/);
	assert.deepEqual(h.errors, []);
});

test("Home's inline Finished section filters and wheel does not wrap", async (t) => {
	const h = await harness(t, { seed: false });
	await h.edit(async (storage) => { for (let i = 0; i < 40; i++) { const work = (await storage.createWork({ title: `Extra ${String(i).padStart(2, "0")}` })).value; await storage.updateWork({ workId: work.id, revision: work.revision }, { status: "finished" }); } });
	h.key("h"); assert.match(h.text(), /Finished/); assert.doesNotMatch(h.text(), /Works\s+40/);
	h.resize(18); h.draw(); h.key(KEY.down); assert.match(h.text(), /▌[^\n]*Extra/);
	h.mouse({ type: "wheel", x: 60, y: 9, wheelDelta: 1000 }); const bottom = h.text(); assert.match(bottom, /Extra 00/, "wheel reaches the oldest finished Work");
	h.mouse({ type: "wheel", x: 60, y: 9, wheelDelta: 1000 }); assert.equal(h.text(), bottom);
	h.key("f"); for (const ch of "extra 17") h.key(ch); h.key(KEY.enter);
	assert.match(h.text(), /Extra 17/); assert.doesNotMatch(h.text(), /Extra 16|Extra 18/);
	h.key(KEY.esc); assert.match(h.text(), /\[home\]/); assert.match(h.text(), /Finished/);
	const home = h.text(); h.key(KEY.esc); assert.equal(h.text(), home);
	assert.deepEqual(h.errors, []);
});

test("a different subject uses a fresh session only by choice; returning restores saved dialogue", async (t) => {
	const h = await harness(t); await h.say("Keep the original conversation"); const first = h.session.sessionFile!, saved = structuredClone(h.record());
	const other = await store.createPlan(h.cwd, "Other", "Only the other plan.");
	h.key("h"); h.click("Other"); assert.equal(h.session.sessionFile, first);
	await h.pick("Edit plan"); assert.doesNotMatch(h.text(), /Which Pi session/); assert.equal(h.session.sessionFile, first);
	await h.say("Discuss the other plan"); assert.match(h.text(), /Which Pi session/); await h.pick("Start new session");
	await until(() => h.session.sessionFile !== first && h.shown(), "explicitly chosen new subject session"); await h.turn();
	h.key(KEY.focus); h.key("p"); assert.match(h.text(), /Only the other plan/);
	await h.command(`/pair:start --session ${JSON.stringify({ id: h.workId })}`); h.key(KEY.focus); h.key("w"); await h.pick("1  First");
	assert.notEqual(h.session.sessionFile, first); assert.equal(h.session.messages.length, 0); assert.match(h.text(), /Keep the original conversation/);
	assert.deepEqual(h.record(), saved); assert.equal(h.snapshot().plans[other.id].title, "Other"); assert.deepEqual(h.errors, []);
});

test("saving an empty Work stays passive; its first request asks and can start separately", async (t) => {
	const h = await harness(t); await h.say("Previous subject"); const first = h.session.sessionFile, calls = h.state.contracts.length;
	h.key("h"); h.click("new Work"); for (const ch of "Work title") h.key(ch);
	h.click("Without a plan"); h.click("Continue to profile"); h.click("Continue to goal"); h.click("Continue to start"); await h.turn();
	assert.equal(h.session.sessionFile, first); assert.equal(h.state.contracts.length, calls);
	assert.match(h.text(), /New work · Start/); await h.pick("Start work");
	assert.equal(h.session.sessionFile, first); assert.equal(owner(h), h.workId); assert.doesNotMatch(h.text(), /Which Pi session/);
	const entry = store.entries(h.cwd).find((item) => item.kind === "work" && item.title === "Work title")!;
	assert.ok(entry, h.text()); assert.equal(entry.title, "Work title"); assert.equal(entry.kind, "work");
	assert.doesNotMatch(h.text(), /╌╌ Next/, "a blank no-Plan, no-Learning conversation needs no prompt reminder");
	assert.equal(h.state.contracts.length, calls);
	await h.say("My actual first request\nKeep this second line too.");
	assert.match(h.text(), /Which Pi session/); assert.equal(h.state.contracts.length, calls);
	await h.pick("Start new session");
	await until(() => h.session.sessionFile !== first, "explicit first request starts separately"); await h.turn();
	assert.equal(h.state.contracts.length, calls + 1); assert.match(h.text(), /Keep this second line too/);
	await until(() => !/╌╌ Next/.test(h.text()), "ordinary standalone replies do not add Next");
	assert.deepEqual(h.errors, []);
});

test("an in-flight saved answer cannot be chosen again before it is recorded; a recorded one can be changed", () => {
	const answer = { answer: "Yes", typed: false };
	const ask: Ask = { kind: "ask", saved: true, title: "Question", home: { key: "task:1", label: "Task 1", place: "task" },
		questions: [{ label: "Q1", question: "Continue?", options: ["Yes", "No"] }], tab: 0, answers: [answer], recorded: [null], done: () => {} };
	const s = { modalSel: 0 } as State, nav = { close() {} } as Nav; let sent = 0; ask.done = () => { sent++; };
	questionKey(s, nav, ask, KEY.right); assert.equal(s.modalSel, 0, "no editing while saving");
	chooseQuestion(s, nav, ask, 2); assert.deepEqual(ask.answers[0], answer);
	ask.answers[0] = null; questionKey(s, nav, ask, KEY.right); assert.equal(s.modalSel, 1, "a failed save can be retried");
	ask.answers[0] = answer; ask.recorded![0] = answer; chooseQuestion(s, nav, ask, 2); assert.equal(ask.answers[0]?.answer, "No");
	chooseQuestion(s, nav, ask, s.modalSel); assert.equal(sent, 0, "await persistence before submitting");
	ask.recorded![0] = ask.answers[0]; chooseQuestion(s, nav, ask, s.modalSel); assert.equal(sent, 0, "no new answers");
	ask.unsent = () => ["Q1"]; chooseQuestion(s, nav, ask, s.modalSel); assert.equal(sent, 1);
	ask.reviewOnly = true; s.modalSel = 0; questionKey(s, nav, ask, KEY.right); assert.equal(s.modalSel, 0);
});

test("failed question saves leave answers open and a useful error, with no unhandled asynchronous rejection", async (t) => {
	const h = await harness(t, { editor: true, place: "plan", approved: [] });
	const plan = h.plan(); await store.savePlan(h.cwd, h.planId, writeTask(plan, "1", { questions: [...plan.tasks[0].questions, { q: "Another decision?", options: ["Yes", "No"] }] }), plan.revision);
	h.click("1  First"); h.key("?");
	h.state.dirty = true; h.click("Yes"); await until(() => /unsaved/.test(h.text()), "save refusal");
	assert.equal(findTask(h.plan(), "1")!.questions.find((q) => q.q === "Another decision?")!.answer, undefined);
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("one Answer walks a task's questions: each pick is kept at once and stays editable, and Submit answers sends one message", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] });
	const plan = h.plan(), asked = (q: string) => findTask(h.plan(), "1")!.questions.find((item) => item.q === q)!.answer;
	await store.savePlan(h.cwd, h.planId, writeTask(plan, "1", { questions: [...plan.tasks[0].questions, { q: "Which colour?", options: ["Red", "Blue"] }, { q: "Which size?", options: ["Small", "Large"] }] }), plan.revision);
	h.click("1  First"); assert.match(h.text(), /2 to answer/);
	assert.match(h.text(), /Which colour\?/); assert.match(h.text(), /1 of 3 answered/);
	assert.doesNotMatch(h.text(), /Questions & answers|Not answered/);
	h.key("?"); assert.match(h.text(), /1 of 3 answered/); assert.match(h.text(), /✓ Which source\?/); assert.match(h.text(), /▌○ Which colour\?/);
	h.key(KEY.up); assert.match(h.text(), /● saved/, "an earlier answer stays chosen while navigating");
	h.key(KEY.down); h.click("Blue"); await until(() => asked("Which colour?") === "Blue", "first answer saved");
	assert.match(h.text(), /Which size\?/);
	h.key(KEY.esc); assert.match(h.text(), /Questions/); assert.match(h.text(), /Which size\?/); assert.match(h.text(), /not submitted yet/);
	assert.equal(h.state.contracts.length, 0, "nothing goes to Pair while a question is open");
	h.key("?"); assert.match(h.text(), /Which size\?/);
	h.key(KEY.up); assert.match(h.text(), /● Blue/);
	h.click("Red"); await until(() => asked("Which colour?") === "Red", "changed answer saved");
	h.click("Large"); await until(() => asked("Which size?") === "Large", "last answer saved");
	assert.match(h.text(), /● Large/); assert.equal(asked("Which colour?"), "Red"); assert.match(h.text(), /2 answers not submitted yet/);
	assert.equal(h.state.contracts.length, 0, "the last answer waits for Submit answers");
	h.state.script = [[]]; h.click("Submit answers", true); await until(() => h.state.contracts.length === 1, "fold request"); await h.turn();
	assert.match(h.state.contracts[0], /Answered 2 questions\n\nQ\d Which colour\?\n→ Red\n\nQ\d Which size\?\n→ Large/);
	assert.match(h.text(), /Answered 2 questions/); assert.match(h.text(200), /show brief\s+accept/);
	assert.doesNotMatch(h.text(), /Question Q\d|Answer question|Questions & answers|not sent/);
	assert.match(h.text(), /All submitted\. Change an answer to submit it again\./, "submitted answers stay open");
	h.click("✓ Which colour?"); h.click("Blue"); await until(() => asked("Which colour?") === "Blue", "sent answer changed");
	assert.match(h.text(), /1 answer not submitted yet/); h.key(KEY.esc);
	assert.match(h.text(), /1 answer not submitted yet/); assert.match(h.text(200), /once you submit 1 answer/, "Accept explains why the unsent answer prevents it");
	h.state.script = [[]]; h.key("?"); h.click("Submit answers", true); await until(() => h.state.contracts.length === 2, "change request"); await h.turn();
	assert.match(h.state.contracts[1], /Changed 1 answer\n\nQ\d Which colour\?\n→ Blue \(was: Red\)/);
	assert.match(h.state.contracts[1], /A changed answer replaces the earlier one/);
	assert.deepEqual(h.errors, []);
});

test("model and saved text cannot put terminal controls into pages, labels or question modals", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] });
	const escape = "\x1b]52;c;Y2xpcGJvYXJk\x07", plan = h.plan();
	await store.savePlan(h.cwd, h.planId, writeTask(plan, "1", { name: `Name\x1b]52;c;QQ\x07`, text: `Paragraph${escape}`, questions: [...plan.tasks[0].questions, { q: `Question${escape}`, options: [`Choice${escape}`, "Other choice"] }] }), plan.revision);
	h.draw(); h.click("1  Name");
	assert.ok(!h.draw().join("\n").includes("]52;"));
	h.key("?"); assert.ok(!h.draw().join("\n").includes("]52;"));
	assert.match(h.text(), /Choice/); assert.deepEqual(h.errors, []);
});
