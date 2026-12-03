import assert from "node:assert/strict";
import test from "node:test";
import { CustomEditor, type ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import { getEditorTheme } from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
import { KeybindingsManager } from "../node_modules/@earendil-works/pi-coding-agent/dist/core/keybindings.js";
import { CompactionStatusIndicator, RetryStatusIndicator, WorkingStatusIndicator } from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/components/status-indicator.js";
import { pairPrompt } from "../src/integrations/pi/prompt.ts";
import { call, harness, until } from "./fixtures/shell.ts";

const spinner = /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/;

test("the prompt retains native working/retry/compaction indicators alongside conversation activity", async (t) => {
	const h = await harness(t);
	let factory: Parameters<ExtensionUIContext["setEditorComponent"]>[0];
	let visible = true;
	const ui = { theme: h.theme, getEditorComponent: () => factory, setEditorComponent: (next: typeof factory) => { factory = next; } } as unknown as ExtensionUIContext;
	const prompt = pairPrompt(ui, () => true, () => visible, () => ({ label: "Work", hint: true }));
	const editor = factory!(h.screen, getEditorTheme(), new KeybindingsManager()) as CustomEditor;
	editor.setText("draft stays intact");
	const working = new WorkingStatusIndicator(h.screen, "NATIVE_WORKING");
	const retry = new RetryStatusIndicator(h.screen, 1, 3, 10_000);
	const compaction = new CompactionStatusIndicator(h.screen, "manual");
	t.after(() => { prompt.dispose(); working.dispose(); retry.dispose(); compaction.dispose(); });
	const render = (width = 130) => editor.render(width).map(stripTerminalSequences).join("\n");
	editor.setWorkingStatusIndicator(working);
	for (const width of [8, 38, 130]) { assert.match(render(width), spinner); if (width > 8) assert.match(render(width), /NATIVE_WORKING/); }
	visible = false; assert.match(render(), /NATIVE_WORKING/, "native dialogs retain their loader too");
	visible = true;
	assert.equal(editor.setWorkingStatusIndicator, CustomEditor.prototype.setWorkingStatusIndicator, "Pair never intercepts native status changes");
	editor.setWorkingStatusIndicator(retry); assert.match(render(), /Retrying/);
	editor.setWorkingStatusIndicator(compaction); assert.match(render(), /Compacting context/);
	editor.setWorkingStatusIndicator(undefined); assert.doesNotMatch(render(), spinner);
	editor.setWorkingStatusIndicator(working); assert.match(render(), /NATIVE_WORKING/);
	prompt.dispose();
	assert.equal(factory, undefined);
	assert.equal(editor.setWorkingStatusIndicator, CustomEditor.prototype.setWorkingStatusIndicator);
	assert.match(render(), /NATIVE_WORKING/); assert.match(render(), spinner);
	assert.equal(editor.getText(), "draft stays intact");
	assert.deepEqual(h.errors, []);
});

test("waiting questions keep an actionable cue and the native loader, then restore the default status", async (t) => {
	const h = await harness(t);
	const running = h.say("Ask me", [call("question", "pair_ask", { questions: [{ label: "Choice", question: "Which direction?", options: ["Left", "Right"] }] })]);
	try {
		await until(() => h.nativeDock().includes("? questions"), "question cue");
		assert.match(h.nativeDock(), spinner); assert.match(h.nativeDock(), /\? questions · Waiting for your answers/);
	} finally { await h.session.abort(); await running; await h.turn(); }
	assert.equal(h.state.workingMessage, undefined); assert.doesNotMatch(h.nativeDock(), /\? questions · Waiting for your answers/);
	assert.deepEqual(h.errors, []);
});

test("typing and held cursor movement behave identically to the native editor", async (t) => {
	const h = await harness(t);
	let factory: Parameters<ExtensionUIContext["setEditorComponent"]>[0];
	const ui = { theme: h.theme, getEditorComponent: () => factory, setEditorComponent: (next: typeof factory) => { factory = next; } } as unknown as ExtensionUIContext;
	const prompt = pairPrompt(ui, () => false, () => true, () => ({ label: "Work", hint: true })); t.after(() => prompt.dispose());
	const editor = factory!(h.screen, getEditorTheme(), new KeybindingsManager()) as CustomEditor;
	const native = new CustomEditor(h.screen, getEditorTheme(), new KeybindingsManager());
	editor.focused = native.focused = true;
	for (const width of [18, 38, 130]) {
		editor.setText(""); native.setText("");
		for (const key of ["Text with 界 and emoji 👋 and more text to wrap.", ...Array(60).fill("\x1b[D"), "A", ...Array(60).fill("\x1b[C"), "Z"]) {
			editor.handleInput(key); native.handleInput(key);
			assert.equal(editor.getText(), native.getText()); assert.deepEqual(editor.getCursor(), native.getCursor());
			assert.deepEqual(editor.render(width).slice(1, -1), native.render(width).slice(1, -1), "Pair changes only the border, not cursor rows or input width");
		}
	}
	assert.deepEqual(h.errors, []);
});
