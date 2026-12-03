/** Exercise real Pi mouse dispatch (the lifecycle harness intentionally stubs this private path). */
import assert from "node:assert/strict";
import test from "node:test";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { ScrollView, Text, TuiAltScreen, VStack, stripTerminalSequences, type Terminal } from "@earendil-works/pi-tui";
import { theme } from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
import { boundChat, boundSelection, watchPromptMouse } from "../src/integrations/pi/layout.ts";
import { helpFrame, helpKey, helpMouse, openHelp } from "../src/view/help/reader.ts";
import type { State } from "../src/view/shell/state.ts";

test("real Pi dispatch shields the prompt and retains native selection/scroll through Help mouse gestures", async t => {
	initTheme("dark");
	let input = (_data: string) => {}, promptClicks = 0;
	const tty = { columns: 80, rows: 24, kittyProtocolActive: false, start(onInput: (data: string) => void) { input = onInput; }, stop() {}, async drainInput() {},
		write() {}, hideCursor() {}, showCursor() {}, moveBy() {}, clearLine() {}, clearFromCursor() {}, clearScreen() {}, setTitle() {}, setProgress() {}, setProgramStatus() {},
	} satisfies Terminal;
	const copied: string[] = [], tui = new TuiAltScreen(tty, false, undefined, { copyOnSelect: false, copySelection: async text => { copied.push(text); return true; } });
	const chat = new ScrollView(new Text(Array.from({ length: 60 }, (_, i) => `Native message ${i}`).join("\n"), 0, 0), { primary: true, follow: "none", scrollbar: "hidden" });
	tui.setLayoutRoot(new VStack([{ component: chat, basis: 0, grow: 1, minSize: 1 }, { component: {
		invalidate() {}, render: () => ["NATIVE PROMPT", "unsent draft", "STATUS"], handleMouse: () => { promptClicks++; return { handled: true }; },
	}, shrink: 0 }]));
	const s = {} as State, reading = () => !!s.help;
	const restore = boundChat(tui, { invalidate() {}, render: () => ["PAIR", "TABS", "Pi chat"] }, reading, undefined, { invalidate() {}, render: () => ["F1 Help"] });
	const selection = boundSelection(tui, () => undefined, () => {}, reading);
	const unwatch = watchPromptMouse(tui, () => { promptClicks++; }, reading);
	const overlay = tui.showOverlay({ invalidate() {}, render: width => s.help ? helpFrame({ s, t: theme, w: width }, 21) : [], handleMouse(event) {
		if (!s.help) return undefined;
		if (helpMouse(s.help, event)) s.help = undefined;
		return { handled: true };
	} }, { anchor: "top-left", row: 0, col: 0, width: "100%", nonCapturing: true });
	const remove = tui.addInputListener(data => {
		if (s.help) { if (helpKey(s.help, data)) s.help = undefined; return { consume: true }; }
		if (data === "\x1bOP") { s.help = openHelp({ topic: "page:talk", page: "talk", label: "Pi chat", project: { root: "." }, preview: false }, tui.getScreenLines()); return { consume: true }; }
	});
	t.after(() => { remove(); unwatch(); selection.dispose(); restore?.(); overlay.hide(); tui.stop(); });
	tui.start(); tui.renderNow(true);
	const mouse = (button: number, x: number, y: number, release = false) => { input(`\x1b[<${button};${x + 1};${y + 1}${release ? "m" : "M"}`); tui.renderNow(true); };
	assert.equal(chat.viewportHeight, 17); assert.match(stripTerminalSequences(tui.getScreenLines()[20]), /F1 Help/);
	assert.match(stripTerminalSequences(tui.getScreenLines()[21]), /NATIVE PROMPT/);
	mouse(0, 0, 4); mouse(32, 15, 4); mouse(0, 15, 4, true);
	assert.equal(tui.hasActiveSelection(), true); assert.equal(await tui.copyActiveSelectionToClipboard(), true);
	const selected = copied.at(-1), top = chat.scrollTop, clicksBefore = promptClicks;
	input("\x1bOP"); tui.renderNow(true); assert.ok(s.help);
	// A Help section click and a click below the reader must not touch the covered selection or native prompt.
	mouse(0, 10, 4); mouse(0, 10, 4, true);
	assert.doesNotThrow(() => { mouse(0, 10, 22); mouse(0, 10, 22, true); });
	assert.equal(promptClicks, clicksBefore); assert.equal(chat.scrollTop, top);
	assert.equal(tui.hasActiveSelection(), true);
	input("\x1b"); tui.renderNow(true); assert.equal(s.help, undefined);
	assert.equal(await tui.copyActiveSelectionToClipboard(), true); assert.equal(copied.at(-1), selected);
	mouse(0, 10, 22); mouse(0, 10, 22, true); assert.ok(promptClicks > clicksBefore, "native mouse handling resumes after Close");
});
