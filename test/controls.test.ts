import assert from "node:assert/strict";
import { test } from "node:test";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { CURSOR_MARKER, stripTerminalSequences, visibleWidth, type TUI } from "@earendil-works/pi-tui";
import { theme } from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
import { filledChip } from "../src/view/components/chip.ts";
import { dialogHint, dialogOptions, dialogRow } from "../src/view/components/dialog.ts";
import { dropdownCard, dropdownControl, dropdownField } from "../src/view/components/dropdown.ts";
import { formColumn, formRow } from "../src/view/components/form.ts";
import { modalBox, modalViewport, viewportState } from "../src/view/components/modal-frame.ts";
import { Sheet } from "../src/view/components/sheet.ts";
import { stateMark } from "../src/view/components/status.ts";
import { fieldKey, inputField, textEditor } from "../src/view/components/text-input.ts";
import { painter } from "../src/view/theme/paint.ts";
import type { Ctx, Modal } from "../src/view/shell/state.ts";

const plain = (line: string) => stripTerminalSequences(line), noop = () => {};
const tui = { requestRender() {}, terminal: { rows: 30 } } as unknown as TUI;
function look() { initTheme("dark"); return painter(theme, true); }

// Component contracts are independent of the palette; journeys cover the live controls.
test("buttons retain their labels, selection and disabled state within the available width", () => {
	const p = look(), [normal] = filledChip(p, { label: "Save" }, 40), [focused] = filledChip(p, { label: "Save", focused: true }, 40);
	assert.equal(plain(normal).trim(), "save"); assert.equal(plain(focused).trim(), "▏save");
	assert.equal(visibleWidth(focused), visibleWidth(normal), "focusing does not move the hit target");
	const chosen = filledChip(p, { label: "Model drives", selected: true }, 40).map(plain);
	const other = filledChip(p, { label: "Model drives", selected: false }, 40).map(plain);
	assert.notDeepEqual(chosen, other, "selection is visible without relying on colour");
	const [unavailable] = filledChip(p, { label: "Delete…", disabled: true, focused: true, danger: true, keyAt: 0, prefixKey: "D" }, 40);
	assert.equal(plain(unavailable).trim(), "delete…", "disabled buttons do not advertise a shortcut or focus");
	const wrapped = filledChip(p, { label: "Keep the existing public scope for everyone", selected: false }, 24, 2);
	assert.equal(wrapped.length, 2); assert.ok(wrapped.every(line => visibleWidth(line) <= 24)); assert.match(plain(wrapped[0]), /keep/);
});

test("dialogs show their question and ordered actions with Cancel last", () => {
	const p = look(), c = { p } as unknown as Ctx;
	const labels = dialogOptions([["Cancel", noop], ["Finish", noop], ["Delete…", noop]]).map(([label]) => label);
	assert.deepEqual(labels, ["Finish", "Delete…", "Cancel"]);
	const body = new Sheet(); body.add(["Finish this Plan?"]); body.fixed = dialogRow(c, labels, 0, 40);
	const card = modalBox(p, body, 44, { title: "Manage Plan", right: dialogHint(c) });
	const rows = [...card.sticky, ...card.lines, ...card.fixed!.lines], text = rows.map(plain).join("\n");
	assert.match(text, /Manage Plan/); assert.match(text, /Finish this Plan\?/); assert.match(text, /esc cancels/);
	assert.match(card.fixed!.lines.map(plain).join("\n"), /finish\s+delete…\s+cancel/);
	assert.ok(rows.every(line => visibleWidth(line) <= 44));
});

test("dropdowns show the current value and distinguish chosen from unchosen options", () => {
	const p = look(), field = dropdownField(p, "Open", 8, false), hot = dropdownField(p, "Open", 8, true);
	assert.match(plain(field), /Open/); assert.equal(plain(hot), plain(field), "focus preserves the field's value and width");
	const at = (sel: string) => ({ t: theme, p, s: { place: "work", sel: { work: sel } } }) as unknown as Ctx;
	for (const selected of ["other", "status"]) assert.match(plain(dropdownControl(at(selected), "status", "Status", ["All", "Open"], 1)), /Status.*Open/);
	const menu = (extra: Partial<Extract<Modal, { kind: "choice" }>>) => ({ kind: "choice", title: "", text: "", options: [], ...extra }) as Extract<Modal, { kind: "choice" }>;
	const card = dropdownCard({ p, s: { modalSel: 1 } } as unknown as Ctx, menu({ options: [["All", noop], ["Open", noop], ["Finished", noop]], selected: 0 }), 20);
	assert.match(card.lines.map(plain).join("\n"), /● All[\s\S]*○ Open[\s\S]*○ Finished/);
	const multi = dropdownCard({ p, s: { modalSel: -1 } } as unknown as Ctx, menu({ choices: [{ label: "Plans", selected: true, set: noop }, { label: "Finished", selected: false, set: noop }] }), 20);
	assert.match(multi.lines.map(plain).join("\n"), /● Plans[\s\S]*○ Finished/);
});

test("text fields keep placeholders, clipping and the focused input cursor", () => {
	look(); const input = textEditor(tui, theme);
	const [empty] = inputField(theme, input, 24, false, "Search…"), [focused] = inputField(theme, input, 24, true, "Search…");
	assert.match(plain(empty), /Search…/); assert.equal(visibleWidth(empty), 24); assert.equal(plain(focused), plain(empty));
	assert.ok(!empty.includes(CURSOR_MARKER)); assert.ok(focused.includes(CURSOR_MARKER));
	input.setText("a filter long enough to need an ellipsis");
	const [long] = inputField(theme, input, 24, false, "Search…");
	assert.match(plain(long), /a filter/); assert.equal(visibleWidth(long), 24); assert.ok(!long.includes(CURSOR_MARKER));
	const goal = textEditor(tui, theme), tip = "What should be true when this Work is done?";
	const box = inputField(theme, goal, 30, false, tip, { box: true, minRows: 4, maxRows: 4 }), hot = inputField(theme, goal, 30, true, tip, { box: true, minRows: 4, maxRows: 4 });
	assert.ok(box.every(line => visibleWidth(line) === 30));
	assert.ok(box.map(plain).join(" ").replace(/\s+/g, " ").includes(tip));
	assert.deepEqual(hot.map(plain), box.map(plain), "the placeholder stays visible in focus");
	assert.equal(hot.filter(line => line.includes(CURSOR_MARKER)).length, 1);
});

test("form labels and controls remain reachable side by side or stacked when narrow", () => {
	const p = look(), sheet = new Sheet(), column = formColumn(120, ["Name", "Description"]);
	const name = formRow({ p }, sheet, "Name", true, ["[ field ]"], column);
	const goal = formRow({ p }, sheet, "Description", false, ["first line", "second line"], column);
	assert.match(sheet.lines.map(plain).join("\n"), /Name[\s\S]*Description/);
	assert.equal(plain(sheet.lines[name.y]).slice(name.x).trim(), "[ field ]");
	assert.equal(plain(sheet.lines[goal.y]).slice(goal.x).trim(), "first line");
	const narrow = new Sheet(), at = formRow({ p }, narrow, "Name", true, ["[ field ]"], formColumn(38, ["Name"]));
	assert.match(plain(narrow.lines[0]), /Name/); assert.ok(at.y > 0, "the field stacks below its label");
	assert.equal(plain(narrow.lines[at.y]).slice(at.x).trim(), "[ field ]");
});

test("modal action rows stay below one inset rule, with matching hit cells after scrolling and resizing", () => {
	const p = look(), body = new Sheet(), width = 22;
	body.add(Array.from({ length: 35 }, (_, i) => `Content ${i}`));
	body.aboveFooter = new Sheet(); body.aboveFooter.add(["Pinned context"]);
	body.fixed = dialogRow({ p }, ["Save changes", "Cancel"], 0, width - 2);
	const card = modalBox(p, body, width), view = viewportState();
	for (const h of [10, 7, 5, 4, 10]) {
		view.top = 20;
		const { lines, rects } = modalViewport(p, card, width, h, view), rows = lines.map(plain);
		assert.equal(rows.length, h); assert.ok(rows.some(s => s.includes("Content 20")));
		const cancel = rects.find(r => r.id === "opt:1")!;
		assert.equal(cancel.y, h - 2); assert.match(rows[cancel.y].slice(cancel.x, cancel.x + cancel.w), /cancel/);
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

test("Work and task states retain their readable labels and acceptance guidance", () => {
	for (const word of ["Not started", "Next", "Queued", "Running", "Waiting for you", "Interrupted", "Ready for review", "Done"] as const) {
		assert.equal(stateMark(word).word, word);
	}
	assert.equal(stateMark("Waiting for you", 0, " · needs Accept").word, "Waiting for you · needs Accept");
});
