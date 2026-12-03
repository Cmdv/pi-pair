import assert from "node:assert/strict";
import test from "node:test";
import { initTheme, type CustomEditor, type ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import { Container, CURSOR_MARKER, Input, Text, TuiAltScreen, VStack, visibleWidth, type Terminal } from "@earendil-works/pi-tui";
import { getEditorTheme, theme } from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
import { KeybindingsManager } from "../node_modules/@earendil-works/pi-coding-agent/dist/core/keybindings.js";
import { WorkingStatusIndicator } from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/components/status-indicator.js";
import { nativeInputFocused, watchLayout } from "../src/integrations/pi/layout.ts";
import { pairPrompt } from "../src/integrations/pi/prompt.ts";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const hide = "\x1b[?25l", show = "\x1b[?25h";
const cursorMarkers = /\x1b_pi:(?:c|\/?fc)\x07/;

for (const hardware of [true, false]) test(`native redraw keeps one cursor owner through loading, menus and forms (hardware=${hardware})`, async (t) => {
	initTheme("dark");
	const writes: string[] = [];
	const tty = { columns: 80, rows: 22, kittyProtocolActive: false, start() {}, stop() {}, async drainInput() {},
		write(data: string) { writes.push(data); }, hideCursor() { writes.push(hide); }, showCursor() { writes.push(show); },
		moveBy() {}, clearLine() {}, clearFromCursor() {}, clearScreen() {}, setTitle() {}, setProgress() {}, setProgramStatus() {},
	} satisfies Terminal;
	const tui = new TuiAltScreen(tty, hardware);
	let factory: Parameters<ExtensionUIContext["setEditorComponent"]>[0];
	let inactive = false, owner: "pair" | "native" | undefined = "native";
	const ui = { theme, getEditorComponent: () => factory, setEditorComponent: (next: typeof factory) => { factory = next; } } as unknown as ExtensionUIContext;
	const prompt = pairPrompt(ui, () => inactive, () => true, () => ({ label: "Work", hint: true }));
	const editor = factory!(tui, getEditorTheme(), new KeybindingsManager()) as CustomEditor;
	editor.setText("my draft");
	const indicator = new WorkingStatusIndicator(tui, "Reading a.txt");
	editor.setWorkingStatusIndicator(indicator);
	const host = new Container(); host.addChild(editor);
	tui.setLayoutRoot(new VStack([{ component: new Text("Work conversation", 0, 0), basis: 0, grow: 1, minSize: 1 },
		{ component: new VStack([{ component: host, shrink: 0, minSize: 3 }]), shrink: 0 }]));
	tui.setFocus(editor);
	const unwatch = watchLayout(tui, () => owner);
	t.after(() => { indicator.dispose(); prompt.dispose(); unwatch(); tui.stop(); });
	tui.start();
	const render = (textCursor: boolean) => {
		writes.length = 0; tui.renderNow(true);
		const output = writes.join(""), paint = output.search(/\x1b\[\d+;1H/);
		assert.ok(paint >= 0, "the real fullscreen renderer painted rows");
		assert.ok(output.indexOf(hide) >= 0 && output.indexOf(hide) < paint, "cursor is hidden BEFORE drawing rows, even without synchronized output");
		assert.equal([...output.matchAll(/\x1b\[\?25[hl]/g)].at(-1)?.[0], hardware && textCursor ? show : hide);
		assert.equal(tui.getShowHardwareCursor(), hardware, "never changes the user's hardware-cursor preference");
		assert.ok(tui.getScreenLines().every((line) => !cursorMarkers.test(line)), "no competing marker is left in the frame");
		return output;
	};
	for (let i = 0; i < 4; i++) { indicator.setMessage(`Reading file-${i}.txt`); render(true); assert.equal(editor.focused, true); }

	// A non-capturing menu must not inherit the still-focused editor's marker.
	owner = "pair";
	let selection = 0;
	const menu = tui.showOverlay({ invalidate() {}, render: () => ["MENU", ...["First", "Second"].map((text, i) => `${i === selection ? "▏" : " "} ${text}`)] },
		{ anchor: "top-left", row: 3, col: 4, width: 40, nonCapturing: true });
	for (let i = 0; i < 4; i++) { selection = i % 2; indicator.setMessage(`Running command-${i}`); render(false); }
	inactive = true;
	for (let i = 0; i < 3; i++) { assert.doesNotMatch(editor.render(80).join(""), cursorMarkers); render(false); await sleep(40); }
	assert.equal(editor.render(80).length, 2, "collapsed prompt has no text cursor or body");
	menu.hide();

	// Pair's text field gets the cursor; the native editor stays focused only for routing.
	inactive = false;
	const field = new Input(); field.setValue("name"); field.focused = true;
	const form = tui.showOverlay({ invalidate() {}, render: (width) => ["Name", ...field.render(width)] },
		{ anchor: "top-left", row: 3, col: 4, width: 40, nonCapturing: true });
	const inputLine = field.render(40)[0], marker = inputLine.indexOf(CURSOR_MARKER);
	assert.ok(marker >= 0);
	const x = 4 + visibleWidth(inputLine.slice(0, marker)), y = 4;
	await sleep(120);
	const output = render(true);
	if (hardware) assert.ok(output.endsWith(`\x1b[${y + 1};${x + 1}H${show}\x1b[?2026l`), "hardware caret ends at the modal field, never at the underlying prompt/right edge");
	form.hide();

	// A capturing native text overlay retains ownership during ordinary loading redraws.
	owner = "native";
	const native = new Input(); native.setValue("native search");
	const overlay = tui.showOverlay(native, { anchor: "top-left", row: 5, col: 5, width: 40 });
	for (let i = 0; i < 3; i++) { render(true); assert.equal(nativeInputFocused(tui), true); assert.equal(native.focused, true); }
	overlay.hide();

	// Removing Pair restores normal native rendering, not a forced cursor preference.
	unwatch(); prompt.dispose(); indicator.dispose(); tui.renderNow(true);
	assert.equal(tui.getShowHardwareCursor(), hardware);
	assert.equal(factory, undefined);
});

for (const hardware of [true, false]) test(`while Pair owns the screen its animation never moves the hidden cursor: it stays parked on the prompt's row (hardware=${hardware})`, (t) => {
	initTheme("dark");
	const writes: string[] = [];
	const tty = { columns: 60, rows: 12, kittyProtocolActive: false, start() {}, stop() {}, async drainInput() {},
		write(data: string) { writes.push(data); }, hideCursor() { writes.push(hide); }, showCursor() { writes.push(show); },
		moveBy() {}, clearLine() {}, clearFromCursor() {}, clearScreen() {}, setTitle() {}, setProgress() {}, setProgramStatus() {},
	} satisfies Terminal;
	const tui = new TuiAltScreen(tty, hardware);
	const editor = new Input(); editor.setValue("draft"); editor.focused = true;
	tui.setLayoutRoot(new VStack([{ component: new Text("Pi conversation", 0, 0), basis: 0, grow: 1, minSize: 1 }, { component: editor, shrink: 0 }]));
	const unwatch = watchLayout(tui, () => "pair");
	let frame = 0;
	const pair = tui.showOverlay({ invalidate() {}, render: () => ["PAIR", `${"|/-\\"[frame % 4]} Pair is working…`, "Steps"] },
		{ anchor: "top-left", row: 0, col: 0, width: "100%", nonCapturing: true });
	t.after(() => { pair.hide(); unwatch(); tui.stop(); });
	tui.start();
	const ends = new Set<string>();
	for (; frame < 6; frame++) {
		writes.length = 0; tui.renderNow(frame === 0);
		const output = writes.join("");
		ends.add(output.slice(output.lastIndexOf("\x1b[", output.lastIndexOf("\x1b[?25") - 1)));
		assert.equal(tui.getShowHardwareCursor(), hardware, "the user's hardware-cursor preference is untouched");
	}
	assert.deepEqual([...ends], [`\x1b[12;1H${hide}\x1b[?2026l`], "every frame, the first and each spinner redraw, ends with the cursor hidden at the start of the prompt's row");
});
