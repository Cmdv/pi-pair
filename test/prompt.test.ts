import assert from "node:assert/strict";
import { test } from "node:test";
import { CustomEditor, initTheme, type ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import { CURSOR_MARKER, stripTerminalSequences, type TUI } from "@earendil-works/pi-tui";
import { getEditorTheme, theme } from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
import { KeybindingsManager } from "../node_modules/@earendil-works/pi-coding-agent/dist/core/keybindings.js";
import { mutePrompt } from "../src/view/prompt.ts";

initTheme("dark");
test("muting preserves prompt geometry, Unicode, cursor and undo, and removes both cursor styles", () => {
	const tui = { terminal: { rows: 40 }, requestRender() {}, getShowHardwareCursor: () => false } as unknown as TUI;
	const keys = new KeybindingsManager();
	const editor = new CustomEditor(tui, getEditorTheme(), keys);
	editor.focused = true;
	editor.setText("π and 界 with a long draft that wraps at small widths\nsecond line");
	editor.handleInput("\x1b[D"); editor.handleInput("!");
	const cursor = editor.getCursor(), draft = editor.getText();
	const previous = () => editor;
	let factory: Parameters<ExtensionUIContext["setEditorComponent"]>[0] = previous, inactive = false;
	const ui = { theme, getEditorComponent: () => factory, setEditorComponent(next: typeof factory) { factory = next; } } as ExtensionUIContext;
	const restore = mutePrompt(ui, () => inactive);
	assert.equal(factory!(tui, getEditorTheme(), keys), editor, "reuse an installed custom editor");
	for (const width of [20, 80]) {
		inactive = false; const active = editor.render(width);
		assert.ok(active.join("").includes(CURSOR_MARKER));
		inactive = true; const muted = editor.render(width);
		assert.deepEqual(muted.map(stripTerminalSequences), active.map(stripTerminalSequences));
		assert.ok(!muted.join("").includes(CURSOR_MARKER));
		assert.ok(!muted.join("").includes("\x1b[7m"));
		assert.equal(editor.getText(), draft); assert.deepEqual(editor.getCursor(), cursor);
		inactive = false; assert.deepEqual(editor.render(width), active);
	}
	editor.handleInput("\x1f"); assert.ok(!editor.getText().includes("!"), "focus changes must not reset undo");
	restore(); assert.equal(factory, previous);
});
