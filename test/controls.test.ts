import assert from "node:assert/strict";
import { test } from "node:test";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { backgroundAnsi, CURSOR_MARKER, foregroundAnsi, stripTerminalSequences, visibleWidth, type Color, type TUI } from "@earendil-works/pi-tui";
import { theme } from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
import { filledChip } from "../src/view/components/chip.ts";
import { dialogHint, dialogOptions, dialogRow } from "../src/view/components/dialog.ts";
import { dropdownCard, dropdownControl, dropdownField } from "../src/view/components/dropdown.ts";
import { formColumn, formRow } from "../src/view/components/form.ts";
import { modalBox, modalViewport, viewportState } from "../src/view/components/modal-frame.ts";
import { Sheet } from "../src/view/components/sheet.ts";
import { stateMark } from "../src/view/components/status.ts";
import { fieldKey, inputField, textEditor } from "../src/view/components/text-input.ts";
import { paletteFor } from "../src/view/theme/palette.ts";
import { painter } from "../src/view/theme/paint.ts";
import type { Ctx, Modal } from "../src/view/shell/state.ts";

const plain = (line: string) => stripTerminalSequences(line), noop = () => {};
const tui = { requestRender() {}, terminal: { rows: 30 } } as unknown as TUI;
/** The palette roles each control should paint with, for one appearance. */
function look(appearance: "dark" | "light") {
	initTheme(appearance);
	const mode = theme.getColorMode(), palette = paletteFor(theme);
	return {
		p: painter(theme, true), palette, dim: theme.getFgAnsi("dim"),
		fg: (color: Color) => foregroundAnsi(color, mode), bg: (color: Color) => backgroundAnsi(color, mode),
	};
}

for (const appearance of ["dark", "light"] as const) {
	test(`buttons: normal, focused, chosen, unavailable and destructive match the rulebook's filled chips (${appearance})`, () => {
		const { p, palette, fg, bg, dim } = look(appearance);
		const [normal] = filledChip(p, { label: "Save" }, 40);
		assert.equal(plain(normal), " Save "); assert.equal(visibleWidth(normal), 6, "a focus cell, the label and one cell of fill");
		assert.ok(normal.includes(bg(palette.chip)) && normal.includes(fg(palette.buttonText)), "unfocused labels use the quieter button text");
		assert.ok(!normal.includes(fg(palette.control.focus)));
		const [focused] = filledChip(p, { label: "Save", focused: true }, 40);
		assert.equal(plain(focused), "▏Save "); assert.equal(visibleWidth(focused), 6, "focus never changes a button's width");
		assert.ok(focused.includes(bg(palette.chipFocus)) && focused.includes(fg(palette.control.focus)) && focused.includes(fg(palette.control.text)));
		const [chosen] = filledChip(p, { label: "Model drives", selected: true }, 40), [other] = filledChip(p, { label: "You drive", selected: false }, 40);
		assert.equal(plain(chosen), " ● Model drives "); assert.equal(plain(other), " ○ You drive ");
		assert.ok(chosen.includes(bg(palette.control.selected)) && chosen.includes(fg(palette.control.selection)), "chosen is blue on the blue fill");
		assert.ok(other.includes(bg(palette.chip)) && other.includes(fg(palette.buttonText)));
		const [unavailable] = filledChip(p, { label: "Delete…", disabled: true, focused: true, danger: true, keyAt: 0 }, 40);
		assert.equal(plain(unavailable), " Delete… "); assert.ok(unavailable.includes(bg(palette.chip)) && unavailable.includes(dim), "unavailable keeps its fill with dim text");
		for (const colour of [palette.key, palette.danger, palette.control.focus]) assert.ok(!unavailable.includes(fg(colour)), "no key letter, red text or focus marker");
		const [destructive] = filledChip(p, { label: "Delete…", danger: true }, 40), [keyed] = filledChip(p, { label: "New plan", keyAt: 4 }, 40);
		assert.ok(destructive.includes(fg(palette.danger)) && !destructive.includes(fg(palette.buttonText)));
		assert.ok(keyed.includes(`${fg(palette.key)}p`) && keyed.includes(fg(palette.buttonText)), "only the shortcut letter is red");
		const wrapped = filledChip(p, { label: "Keep the existing public scope for everyone", selected: false }, 24, 2);
		assert.equal(wrapped.length, 2); assert.ok(wrapped.every((line) => visibleWidth(line) === visibleWidth(wrapped[0])));
		assert.match(plain(wrapped[0]), /^ ○ Keep/); assert.match(plain(wrapped[1]), /^ {3}\S/, "a wrapped answer hangs under its first line's text");
	});

	test(`dialogs: page-coloured frame, bold title, dim hint, main action first and focused, Cancel last, destructive red (${appearance})`, () => {
		const { palette, fg, dim } = look(appearance), p = painter(theme, true, "plans"), c = { p } as unknown as Ctx;
		const labels = dialogOptions([["Cancel", noop], ["Finish", noop], ["Delete…", noop]]).map(([label]) => label);
		assert.deepEqual(labels, ["Finish", "Delete…", "Cancel"]);
		const body = new Sheet(); body.add(["Finish this Plan?"]); body.fixed = dialogRow(c, labels, 0, 40);
		const card = modalBox(p, body, 44, { title: "Manage Plan", right: dialogHint(c) }), rows = [...card.sticky, ...card.lines, ...card.fixed!.lines];
		assert.match(plain(rows[0]), /^╭─ Manage Plan ─+ esc cancels ─╮$/); assert.equal(visibleWidth(rows[0]), 44);
		assert.ok(rows[0].includes(fg(palette.pages.plans)) && rows[0].includes(dim), "a page-coloured frame and title, with a dim hint");
		assert.equal(plain(rows.at(-3)!), `│ ${"─".repeat(40)} │`); assert.ok(rows.at(-3)!.includes(theme.getFgAnsi("borderMuted")));
		assert.match(plain(rows.at(-2)!), /^│ ▏Finish {3}Delete… {3}Cancel\s+│$/); assert.match(plain(rows.at(-1)!), /^╰─+╯$/);
		const [finish, remove] = filledChip(p, { label: "Finish", focused: true }, 40).concat(filledChip(p, { label: "Delete…", danger: true }, 40));
		assert.ok(rows.at(-2)!.includes(finish) && rows.at(-2)!.includes(remove), "the focused main action and the red destructive action");
		assert.ok(!rows.at(-2)!.includes(fg(palette.key)), "dialog buttons carry no letter shortcuts");
	});

	test(`dropdowns: closed field, focus mark and open menu with ●/○ and a reversed highlight (${appearance})`, () => {
		const { p, palette, fg, bg } = look(appearance);
		const field = dropdownField(p, "Open", 8, false), hot = dropdownField(p, "Open", 8, true);
		assert.equal(plain(field), "[ Open     ▾ ]"); assert.equal(plain(hot), plain(field), "focus never changes the field's text or width");
		assert.ok(field.includes(fg(palette.control.border)) && field.includes(bg(palette.control.bg)) && !field.includes(fg(palette.control.focus)));
		assert.ok(hot.includes(fg(palette.control.focus)), "focused brackets are amber");
		const at = (sel: string) => ({ t: theme, p, s: { place: "work", sel: { work: sel } } }) as unknown as Ctx;
		const off = dropdownControl(at("other"), "status", "Status", ["All", "Open"], 1), on = dropdownControl(at("status"), "status", "Status", ["All", "Open"], 1);
		assert.equal(plain(off), " Status [ Open ▾ ]"); assert.equal(plain(on), "▌Status [ Open ▾ ]");
		assert.ok(on.startsWith(fg(palette.control.focus)), "the ▌ focus mark is amber, left of the label");
		const menu = (extra: Partial<Extract<Modal, { kind: "choice" }>>) => ({ kind: "choice", title: "", text: "", options: [], ...extra }) as Extract<Modal, { kind: "choice" }>;
		const card = dropdownCard({ p, s: { modalSel: 1 } } as unknown as Ctx, menu({ options: [["All", noop], ["Open", noop], ["Finished", noop]], selected: 0 }), 20);
		const rows = [...card.sticky, ...card.lines, ...card.fixed!.lines];
		assert.deepEqual(rows.map(plain), ["╭──────────────────╮", "│ ● All            │", "│ ○ Open           │", "│ ○ Finished       │", "╰──────────────────╯"]);
		assert.ok(rows[0].includes(fg(palette.control.focus)) && card.lines.every((line) => line.startsWith(fg(palette.control.focus))), "an amber outline");
		assert.ok(card.lines[0].includes(fg(palette.control.selection)) && !card.lines[0].includes(bg(palette.control.text)), "the chosen value is selection blue");
		assert.ok(card.lines[1].includes(bg(palette.control.text)) && card.lines[1].includes(fg(palette.surface)), "the highlighted row is reversed");
		assert.ok(card.lines[2].includes(fg(palette.control.text)) && !card.lines[2].includes(bg(palette.control.text)));
		const multi = dropdownCard({ p, s: { modalSel: -1 } } as unknown as Ctx, menu({ choices: [{ label: "Plans", selected: true, set: noop }, { label: "Finished", selected: false, set: noop }] }), 20);
		assert.deepEqual(multi.lines.map((line) => plain(line).trim()), ["│ ● Plans          │", "│ ○ Finished       │"].map((line) => line.trim()));
	});

	test(`text fields: one-line brackets and multiline rules on the control fill, amber in focus, dim italic tips even in focus (${appearance})`, () => {
		const { palette, fg, bg, dim } = look(appearance), input = textEditor(tui, theme);
		const [empty] = inputField(theme, input, 24, false, "Search…"), [focused] = inputField(theme, input, 24, true, "Search…");
		assert.equal(plain(empty), `[ Search…${" ".repeat(13)} ]`); assert.equal(visibleWidth(empty), 24); assert.equal(plain(focused), plain(empty));
		assert.ok(empty.includes(fg(palette.control.border)) && empty.includes(bg(palette.control.bg)) && !empty.includes(CURSOR_MARKER));
		for (const line of [empty, focused]) assert.ok(line.includes(dim), "the tip is dim");
		assert.ok(focused.includes(fg(palette.control.focus)) && focused.includes(CURSOR_MARKER), "amber brackets, with the cursor waiting before the tip");
		input.setText("a filter long enough to need an ellipsis");
		const [long] = inputField(theme, input, 24, false, "Search…");
		assert.equal(plain(long), "[ a filter long enoug… ]"); assert.ok(long.includes(fg(palette.control.text)) && !long.includes("\x1b_pi:fc"), "unfocused text has no cursor");
		const goal = textEditor(tui, theme), tip = "What should be true when this Work is done?";
		const box = inputField(theme, goal, 30, false, tip, { box: true, minRows: 4, maxRows: 4 }), hot = inputField(theme, goal, 30, true, tip, { box: true, minRows: 4, maxRows: 4 });
		assert.equal(box.length, 6); assert.ok(box.every((line) => visibleWidth(line) === 30));
		assert.deepEqual(box.map(plain), ["──────────────────────────────", "What should be true when this ", "Work is done?                 ", "                              ", "                              ", "──────────────────────────────"]);
		assert.ok(box.every((line) => line.includes(bg(palette.control.bg))) && box[0].includes(fg(palette.control.border)) && !box[0].includes(fg(palette.control.focus)));
		assert.deepEqual(hot.map(plain), box.map(plain), "the tip stays in focus"); assert.ok(hot[0].includes(fg(palette.control.focus)) && hot[1].includes(CURSOR_MARKER));
		for (const line of [box[1], hot[1]]) assert.ok(line.includes(dim));
	});

	test(`form labels sit in a left column with the amber ▌ on the focused row, and stack when narrow (${appearance})`, () => {
		const { p, palette, fg } = look(appearance), sheet = new Sheet(), column = formColumn(120, ["Name", "Description"]);
		assert.equal(column, 14); assert.equal(formColumn(59, ["Name"]), 0);
		const name = formRow({ p }, sheet, "Name", true, ["[ field ]"], column), goal = formRow({ p }, sheet, "Description", false, ["╭──╮", "│  │", "╰──╯"], column);
		assert.deepEqual(sheet.lines.map(plain), ["▌Name         [ field ]", "              ╭──╮", " Description  │  │", "              ╰──╯"]);
		assert.deepEqual([name, goal], [{ x: 14, y: 0 }, { x: 14, y: 1 }]);
		assert.ok(sheet.lines[0].startsWith(fg(palette.control.focus)) && !sheet.lines[2].includes(fg(palette.control.focus)));
		const narrow = new Sheet(); formRow({ p }, narrow, "Name", true, ["[ field ]"], 0);
		assert.deepEqual(narrow.lines.map(plain), ["▌Name", " [ field ]"]);
	});
}

test("modal action rows stay below one inset rule, with matching hit cells after scrolling and resizing", () => {
	const { p } = look("dark"), body = new Sheet(), width = 22;
	body.add(Array.from({ length: 35 }, (_, i) => `Content ${i}`));
	body.aboveFooter = new Sheet(); body.aboveFooter.add(["Pinned context"]);
	body.fixed = dialogRow({ p }, ["Save changes", "Cancel"], 0, width - 2);
	const card = modalBox(p, body, width), view = viewportState();
	for (const h of [10, 7, 5, 4, 10]) {
		view.top = 20;
		const { lines, rects } = modalViewport(p, card, width, h, view), rows = lines.map(plain);
		assert.equal(rows.length, h); assert.ok(rows.some(s => s.includes("Content 20")));
		const cancel = rects.find(r => r.id === "opt:1")!;
		assert.equal(cancel.y, h - 2); assert.match(rows[cancel.y].slice(cancel.x, cancel.x + cancel.w), /Cancel/);
		if (h >= 7) {
			assert.equal(rows[h - 4], `│ ${"─".repeat(width - 4)} │`); assert.ok(rows[h - 5].includes("Pinned context"));
			assert.ok(!rects.some(r => r.y === h - 4), "the divider is never a button");
		}
		for (const r of rects) assert.ok(r.y > 0 && r.y + r.h <= h - 1);
	}
	// A shared controller keeps its frame, but reserved blank rows never become scrollable content.
	const short = new Sheet(); short.add(["Brief"]); short.fixed = body.fixed;
	const smaller = modalBox(p, short, width), owner = {}, stable = viewportState();
	const tall = modalViewport(p, card, width, 15, stable, { owner });
	const held = modalViewport(p, smaller, width, 15, stable, { owner });
	assert.equal(held.lines.length, tall.lines.length); assert.equal(stable.end, 0); assert.equal(stable.top, 0);
	assert.equal(held.rects.find(r => r.id === "opt:1")!.y, tall.rects.find(r => r.id === "opt:1")!.y);
	modalViewport(p, smaller, width, 8, stable, { owner });
	assert.ok(modalViewport(p, smaller, width, 15, stable, { owner }).lines.length < tall.lines.length, "resize clears the old measurement");
});

test("text fields leave typing, the cursor and multi-line keys to Pi's editor", () => {
	initTheme("dark");
	const input = textEditor(tui, theme);
	for (const key of ["k", "e", "y"]) assert.equal(fieldKey(input, key), undefined);
	assert.equal(input.getText(), "key", "k is typed as text, never opens Keys");
	for (const newline of ["\x1b[13;2u", "\x1b\r", "\n"]) fieldKey(input, newline);
	fieldKey(input, "last");
	assert.equal(input.getText(), "key\n\n\nlast", "Shift+Enter, Alt+Enter and Ctrl+J each insert a line");
	const shown = () => inputField(theme, input, 30, true, "", { box: true, maxRows: 3 }).map(plain);
	assert.deepEqual(shown(), ["↑─────────────────────────────", "                              ", "                              ", "last                          ", "──────────────────────────────"], "the field follows the cursor and marks hidden rows");
	assert.equal(fieldKey(input, "\x1b[D"), undefined); assert.equal(input.getCursor().col, 3, "Left moves the editor's cursor");
	for (let i = 0; i < 3; i++) assert.equal(fieldKey(input, "\x1b[A"), undefined);
	assert.equal(shown()[1].trim(), "key", "moving up scrolls the field with the cursor");
	let leave: string | undefined; for (let i = 0; i < 2 && !leave; i++) leave = fieldKey(input, "\x1b[A");
	assert.equal(leave, "up", "only an arrow at the field's edge leaves it");
	const one = textEditor(tui, theme); fieldKey(one, "short");
	assert.equal(plain(inputField(theme, one, 20, true)[0]), "[ short            ]");
});

test("multiline input preserves spaces and wraps long words without losing the cursor", () => {
	initTheme("dark");
	const input = textEditor(tui, theme), render = () => inputField(theme, input, 20, true, "", { box: true, maxRows: 5 });
	for (const key of ["h", "e", "l", "l", "o", " "]) { fieldKey(input, key); render(); }
	let lines = render(), row = lines.find((line) => line.includes(CURSOR_MARKER))!;
	assert.equal(input.getText(), "hello ");
	assert.equal(visibleWidth(row.slice(0, row.indexOf(CURSOR_MARKER))), 6, "cursor follows the space without adding indentation");
	fieldKey(input, " "); render(); fieldKey(input, "x"); render();
	assert.equal(input.getText(), "hello  x", "consecutive spaces are preserved");
	input.setText("x".repeat(50)); lines = render();
	assert.equal(input.getText(), "x".repeat(50));
	assert.ok(lines.every((line) => visibleWidth(line) === 20), "long words stay within the field");
	assert.equal(lines.map(plain).join("").replace(/[^x]/g, "").length, 50, "all characters remain visible when the text fits");
	assert.equal(lines.filter((line) => line.includes(CURSOR_MARKER)).length, 1, "cursor remains visible once after wrapping");
});

test("every Work and task state keeps the rulebook's glyph, word and colour, with Ready for review in amber", () => {
	const table = { "Not started": ["○", "dim"], Next: ["▸", "accent"], Queued: ["◌", "muted"], Running: ["⠸", "workTeal"], "Waiting for you": ["●", "controlFocus"],
		Interrupted: ["!", "error"], "Ready for review": ["◆", "controlFocus"], Done: ["✓", "success"] } as const;
	for (const [word, [glyph, tone]] of Object.entries(table)) assert.deepEqual(stateMark(word as keyof typeof table), { word, glyph, tone });
	assert.notEqual(stateMark("Running", 3).glyph, stateMark("Running", 4).glyph, "Running spins only when animated");
	assert.equal(stateMark("Waiting for you", 0, " · needs Accept").word, "Waiting for you · needs Accept");
});
