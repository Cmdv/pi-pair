import assert from "node:assert/strict";
import { test } from "node:test";
import { CustomEditor, initTheme, type ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import { Container, Spacer, Text, TuiAltScreen, stripTerminalSequences, type Terminal } from "@earendil-works/pi-tui";
import { createChatViewport } from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/chat-viewport.js";
import { getEditorTheme, theme } from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
import { KeybindingsManager } from "../node_modules/@earendil-works/pi-coding-agent/dist/core/keybindings.js";
import { chatRows, watchLayout } from "../src/view/pi-layout.ts";
import { mutePrompt } from "../src/view/prompt.ts";

initTheme("dark");
test("Pair uses this frame's dock boundary on the first render, resize and changing editor/status height", (t) => {
	const terminal: Terminal = {
		rows: 30, columns: 70, kittyProtocolActive: false,
		start() {}, stop() {}, async drainInput() {}, write() {}, hideCursor() {}, showCursor() {}, moveBy() {},
		clearLine() {}, clearFromCursor() {}, clearScreen() {}, setTitle() {}, setProgress() {}, setProgramStatus() {},
	};
	const tui = new TuiAltScreen(terminal);
	const editor = new CustomEditor(tui, getEditorTheme(), new KeybindingsManager());
	editor.focused = true;
	let inactive = false, factory: Parameters<ExtensionUIContext["setEditorComponent"]>[0] = () => editor;
	const restorePrompt = mutePrompt({ theme, getEditorComponent: () => factory, setEditorComponent(next) { factory = next; } } as ExtensionUIContext, () => inactive);
	factory!(tui, getEditorTheme(), new KeybindingsManager());
	const document = new Text("Transcript", 0, 0), status = new Container(), widgets = new Container();
	widgets.addChild(new Spacer(1));
	const viewport = createChatViewport({ document, pendingMessages: new Container(), status, widgetsAbove: widgets, editor, footer: new Text("footer\nmodel", 0, 0) });
	tui.setLayoutRoot(viewport.root);
	const restore = watchLayout(tui);
	tui.showOverlay({ render() {
		const rows = chatRows(tui, editor.getText());
		return Array.from({ length: rows }, (_, i) => i === rows - 1 ? "PAIR BAND" : "Pair content");
	}, invalidate() {} }, { anchor: "top-left", row: 0, col: 0, width: "100%", nonCapturing: true });
	tui.start();
	t.after(() => { restorePrompt(); restore(); tui.stop(); });
	const render = () => {
		// One frame only: a later repaint must not be needed to repair the boundary.
		(tui as unknown as { doRender(): void }).doRender();
		return (tui as unknown as { previousScreen: string[] }).previousScreen.map((line) => stripTerminalSequences(line).trimEnd());
	};
	for (const [columns, rows, draft] of [[70, 30, ""], [30, 18, "a long draft that wraps across several rows\nand another line"], [70, 30, "short"], [40, 12, ""]] as const) {
		Object.assign(terminal, { columns, rows }); editor.setText(draft);
		const screen = render();
		const top = screen.indexOf(stripTerminalSequences(editor.render(columns)[0]));
		assert.ok(top > 0, `prompt border is visible: ${screen.join("\n")}`);
		assert.equal(screen[top - 1], "PAIR BAND", "no stale spacer row above the prompt");
		for (const muted of [true, false, true]) {
			inactive = muted;
			const switched = render(), border = switched.indexOf(stripTerminalSequences(editor.render(columns)[0]));
			assert.equal(border, top, "focus changes do not move the prompt border");
			assert.equal(switched[border - 1], "PAIR BAND", "focus changes leave no spacer gap");
		}
		assert.ok(screen.includes("footer"), "native footer is not covered");
		status.addChild(new Text("NATIVE STATUS", 0, 0));
		const busy = render(), at = busy.indexOf("NATIVE STATUS");
		assert.ok(at > 0); assert.equal(busy[at - 1], "PAIR BAND", "native status is not covered");
		status.clear();
		const idle = render(), idleTop = idle.indexOf(stripTerminalSequences(editor.render(columns)[0]));
		assert.equal(idle[idleTop - 1], "PAIR BAND", "removing status leaves no old-frame gap");
	}
});
