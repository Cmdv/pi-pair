import assert from "node:assert/strict";
import test from "node:test";
import { AssistantMessageComponent, initTheme, UserMessageComponent, type ExtensionUIContext, type Theme } from "@earendil-works/pi-coding-agent";
import { Container, ScrollView, Text, TuiAltScreen, VStack, stripTerminalSequences, type Component, type Terminal } from "@earendil-works/pi-tui";
import { getThemeByName, setThemeInstance, theme } from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
import { createInteractiveTuiReference } from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/tui-renderer.js";
import { boundChat, chatRows, nativeChatRows, nativeInputFocused, watchLayout } from "../src/integrations/pi/layout.ts";
import { pairTheme } from "../src/view/theme/native.ts";

const flush = () => new Promise((resolve) => setTimeout(resolve, 45));
const plain = (lines: string[]) => lines.map(stripTerminalSequences).join("\n");
function terminal() {
	let writes = 0, input: ((data: string) => void) | undefined;
	return { columns: 80, rows: 22, kittyProtocolActive: false, start(onInput) { input = onInput; }, stop() {}, async drainInput() {},
		write() { writes++; }, moveBy() {}, hideCursor() {}, showCursor() {}, clearLine() {}, clearFromCursor() {}, clearScreen() {}, setTitle() {}, setProgress() {}, setProgramStatus() {},
		get writes() { return writes; }, send(data: string) { input?.(data); },
	} satisfies Terminal & { writes: number; send(data: string): void };
}

test("real fullscreen layout bounds the same live Pi viewport, preserves native dock and restores it", async (t) => {
	initTheme("dark");
	const tty = terminal(), tui = new TuiAltScreen(tty), document = new Container();
	document.addChild(new UserMessageComponent("**Native user**"));
	document.addChild(new AssistantMessageComponent({ role: "assistant", content: [{ type: "text", text: Array.from({ length: 45 }, (_, i) => `Native row ${i}`).join("\n\n") }], timestamp: 0 } as any));
	const viewport = new ScrollView(document, { follow: "end", primary: true, scrollbar: "auto" });
	let drawing = false, watching = true, draws = 0;
	const paint = <T>(draw: () => T): T => {
		assert.equal(drawing, false, "reloads do not stack native-frame callbacks");
		drawing = true; draws++;
		try { return draw(); } finally { drawing = false; }
	};
	const prompt = new Text("NATIVE PROMPT\nSTATUS", 0, 0);
	const dock = new VStack([{ component: { invalidate() { prompt.invalidate(); }, render(width) {
		assert.equal(drawing, watching, "prompt measurement belongs to the whole native frame"); return prompt.render(width);
	} }, shrink: 0 }]);
	const entry = { component: viewport as Component, basis: 0, grow: 1, shrink: 1, minSize: 1 };
	const root = new VStack([entry, { component: dock, shrink: 0 }]);
	tui.setLayoutRoot(root);
	let active = true;
	const header = { invalidate() {}, render: () => {
		assert.equal(drawing, true, "native layout shares the prompt's drawing pass"); return active ? ["PAIR NAV", "PAIR TABS", "PAIR RULE"] : [];
	} };
	const restore = boundChat(tui, header);
	assert.ok(restore, "can bind before the first native layout exists");
	const reference = createInteractiveTuiReference(() => tui);
	let unwatch = watchLayout(reference, undefined, paint);
	t.after(() => { unwatch(); restore(); tui.stop(); });
	tui.start(); await flush();
	let lines = tui.getScreenLines();
	assert.equal(viewport.viewportHeight, 17); assert.equal(chatRows(tui, "", 2, 3), 20);
	assert.match(plain(lines), /Native row 44/); assert.equal(stripTerminalSequences(lines[0]).trimEnd(), "PAIR NAV");
	assert.doesNotMatch(plain(lines), /PAIR FOOTER/);
	assert.match(plain(lines.slice(20)), /NATIVE PROMPT\s+STATUS/);
	const count = (node: Component): number => Number(node === viewport) + ((node as Container).children ?? []).reduce((total, child) => total + count(child), 0);
	assert.equal(count(root), 1, "the original live viewport is mounted once");
	document.addChild(new Text("LIVE TOOL PROGRESS", 0, 0)); tui.requestRender(); await flush();
	assert.match(plain(tui.getScreenLines()), /LIVE TOOL PROGRESS/, "native follow-end remains live");
	assert.match(stripTerminalSequences(tui.getScreenLines()[19]), /LIVE TOOL PROGRESS/, "transcript reaches the dock with no reserved footer gap");
	tui.scrollBy(-8); await flush(); assert.doesNotMatch(plain(tui.getScreenLines()), /LIVE TOOL PROGRESS/);
	tui.scrollToBottom(); await flush(); assert.match(plain(tui.getScreenLines()), /LIVE TOOL PROGRESS/);
	const captured: string[] = [], removeInput = tui.addInputListener((data) => {
		if (nativeInputFocused(tui)) return;
		captured.push(data); return { consume: true };
	});
	tty.send("\x1b[102;6u"); await flush(); assert.equal(nativeInputFocused(tui), true);
	tty.send("w"); await flush(); assert.deepEqual(captured, [], "native search query does not activate Pair navigation");
	tty.send("\x1b"); await flush(); assert.equal(nativeInputFocused(tui), false);
	tty.send("h"); assert.deepEqual(captured, ["h"]); removeInput();
	const overlay = tui.showOverlay({ invalidate() {}, render(width) {
		assert.equal(drawing, true, "overlay composition shares the prompt and native-layout pass");
		const under = nativeChatRows(reference); assert.ok(under);
		const rows = under.slice(0, chatRows(tui, "", 2, 3)); rows[5] = "PAIR MODAL".padEnd(width); return rows;
	} }, { anchor: "top-left", row: 0, col: 0, width: "100%", nonCapturing: true });
	await flush(); assert.match(plain(tui.getScreenLines()), /PAIR MODAL/); assert.match(plain(tui.getScreenLines().slice(20)), /NATIVE PROMPT/);
	overlay.hide(); await flush(); assert.match(plain(tui.getScreenLines()), /LIVE TOOL PROGRESS/);
	active = false; tui.requestRender(); await flush(); assert.equal(viewport.viewportHeight, 20);
	active = true; tty.rows = 16; tui.requestRender(); await flush(); assert.equal(viewport.viewportHeight, 11); assert.match(plain(tui.getScreenLines().slice(14)), /NATIVE PROMPT/);
	restore(); tui.requestRender(); await flush(); assert.equal(root.children[0], viewport); assert.equal(viewport.viewportHeight, 14);
	assert.doesNotMatch(plain(tui.getScreenLines()), /PAIR NAV|PAIR FOOTER/);
	const writes = tty.writes; await flush(); assert.equal(tty.writes, writes, "idle native rendering does not loop");
	const previous = unwatch, before = draws;
	unwatch = watchLayout(reference, undefined, paint); previous();
	tui.requestRender(); await flush(); assert.equal(draws, before + 1, "an old disposer cannot remove the reloaded frame callback");
	unwatch(); watching = false;
	tui.requestRender(); await flush(); assert.equal(draws, before + 1, "disposal restores native rendering without retaining the frame callback");
	lines = tui.getScreenLines(); assert.ok(lines.every((line) => !/[\n\r\t]/.test(line)));
});

test("runtime theme applies once, follows user changes and restores only its own overlay", () => {
	initTheme("dark"); let changes = 0;
	const original = getThemeByName("dark")!; setThemeInstance(original);
	const ui = { get theme() { return theme; }, setTheme(next: Theme) { changes++; setThemeInstance(next); return { success: true }; } } as unknown as ExtensionUIContext;
	const palette = pairTheme(ui);
	palette.refresh(true); const applied = theme.colors; assert.notEqual(applied, original.colors);
	palette.refresh(true); assert.equal(changes, 1, "redraw does not reinstall the palette");
	palette.refresh(false); assert.equal(theme.colors, original.colors);
	palette.refresh(true); const light = getThemeByName("light")!; setThemeInstance(light); palette.refresh(true);
	assert.equal(theme.appearance, "light"); palette.refresh(false); assert.equal(theme.colors, light.colors);
	palette.refresh(true); setThemeInstance(original); palette.refresh(false); assert.equal(theme.colors, original.colors, "a later user theme cannot be overwritten on stop");
});
