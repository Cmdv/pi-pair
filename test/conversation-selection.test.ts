import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { Input, ScrollView, Text, TuiAltScreen, VStack, stripTerminalSequences, visibleWidth, type Terminal } from "@earendil-works/pi-tui";
import { theme } from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
import { Conversation } from "../src/app/conversation.ts";
import { pane } from "../src/view/conversation/conversation.ts";
import { CHAT_TEXT_INSET } from "../src/view/components/sheet.ts";
import { painter } from "../src/view/theme/paint.ts";
import { boundSelection, nativeInputFocused } from "../src/integrations/pi/layout.ts";
import { Queue, type Home } from "../src/app/requests/routing.ts";
import { textArea, type TextArea, type Ctx, type Nav } from "../src/view/shell/state.ts";
import { harness, KEY } from "./fixtures/shell.ts";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check: () => boolean) { for (let i = 0; i < 100; i++) { if (check()) return; await sleep(10); } assert.fail("native selection did not scroll"); }

function fixture(t: TestContext, { side = 0, copyOnSelect = true, width = 80 } = {}) {
	initTheme("dark");
	let input: (data: string) => void = () => {}, top = 0, enabled = true, source: TextArea | undefined;
	const copied: string[] = [];
	const tty = { columns: width, rows: 24, kittyProtocolActive: false, start(onInput: (data: string) => void) { input = onInput; }, stop() {}, async drainInput() {},
		write() {}, hideCursor() {}, showCursor() {}, moveBy() {}, clearLine() {}, clearFromCursor() {}, clearScreen() {}, setTitle() {}, setProgress() {}, setProgramStatus() {},
	} satisfies Terminal;
	const renderer = new TuiAltScreen(tty, false, undefined, { copyOnSelect, copySelection: async (text) => { copied.push(text); return true; } });
	// Pi also exposes a proxy that rebinds methods on every read. Exercise both paths.
	const tui = side ? new Proxy(renderer, { get(target, key) { const value = Reflect.get(target, key); return typeof value === "function" ? value.bind(target) : value; } }) : renderer;
	const native = new ScrollView(new Text(Array.from({ length: 60 }, (_, i) => `Native message ${i}`).join("\n"), 0, 0), { primary: true, follow: "none", scrollbar: "hidden" });
	tui.setLayoutRoot(new VStack([{ component: native, basis: 0, grow: 1, minSize: 1 }, { component: new Text("PROMPT composer\nnative editor\nprompt bottom", 0, 0), shrink: 0 }]));
	const home: Home = { key: side ? "plan" : "work", label: "Conversation", place: side ? "plan" : "work" };
	const log = new Conversation();
	log.items.push({ id: "long", who: "Model", home, kind: "said", time: 0, text: Array.from({ length: 65 }, (_, i) => `Line ${String(i).padStart(3, "0")} | literal pipe 界`).join("\n") });
	const c = { p: painter(theme, true), t: theme, ctx: { cwd: "." }, s: { place: home.place, open: new Set(), sel: {}, listing: {}, frame: 0 }, shell: {
		subject: "flow", work: () => ({ history: [] }), selectedTask: () => undefined, entry: () => ({ kind: "work", onPlan: true }), page: (_cwd: string, key: string) => log.page(key), conversation: log, runs: { pending: [] }, queue: new Queue(),
	} } as unknown as Ctx;
	const nav = {} as Nav;
	const adapter = boundSelection(tui, () => enabled && !nativeInputFocused(tui) && source ? [source] : undefined, (_source, next) => { top = next; });
	const overlay = tui.showOverlay({ invalidate() {}, render(w) {
		if (!enabled) { source = undefined; return []; }
		const h = native.viewportHeight, rows = h - 4, sheet = pane(c, nav, home.key, w - side), lines = sheet.lines;
		top = Math.max(0, Math.min(top, lines.length - rows));
		source = textArea({ key: home.key, scroll: "chat", x: side, y: 3, w: w - side, h: rows, top, inset: CHAT_TEXT_INSET }, lines, (_, i) => sheet.copy.get(i) ?? "");
		return ["HEADER", "TABS", "STATUS", ...Array.from({ length: rows }, (_, i) => (side ? "PLAN CONTROLS".padEnd(side) : "") + (lines[top + i] ?? "")), "FIXED FOOTER"];
	} }, { anchor: "top-left", row: 0, col: 0, width: "100%", nonCapturing: true });
	tui.start();
	const render = () => tui.renderNow(true);
	const mouse = (button: number, x: number, y: number, release = false) => { input(`\x1b[<${button};${x + 1};${y + 1}${release ? "m" : "M"}`); render(); };
	t.after(() => { adapter.dispose(); overlay.hide(); tui.stop(); });
	render();
	return { tui, tty, copied, adapter, native, input: (data: string) => input(data), render, mouse, c, log,
		get source() { return source!; }, get top() { return top; }, set top(value: number) { top = value; },
		set enabled(value: boolean) { enabled = value; overlay.setHidden(!value); },
		row(text: string) { const row = tui.getScreenLines().findIndex((line) => stripTerminalSequences(line).includes(text)); assert.ok(row >= 3, `missing ${text}`); return row; },
	};
}

for (const place of ["work", "plan", "task", "learn"]) test(`real Pair ${place} exposes the scrolled conversation as its own part, not fixed UI, to native selection`, async (t) => {
	const h = await harness(t, { place: place === "task" ? "plan" : place === "learn" ? "work" : place });
	if (place === "task") h.click("1  First");
	if (place === "learn") { await h.setSettings({ learning: "explain" }); h.click("1  First"); }
	await h.say("Discuss the task", [{ type: "text", text: Array.from({ length: 65 }, (_, i) => `Paragraph ${i} | keep this text`).join("\n") }]);
	h.resize(24);
	const snapshot = (width = 130) => {
		const frame = { root: { children: [] as { rect: { x: number; y: number; width: number; height: number }; scrollView: ScrollView; scrollContentLines: string[] }[] } };
		const lines = h.draw(width); h.screen.applySelection(lines, frame);
		// Every lane is a part of its own; the conversation is the one holding the model's paragraphs.
		const boxes = frame.root.children;
		return { box: boxes.find((item) => /Paragraph 0/.test(item.scrollContentLines.join("\n")))!, boxes, lines };
	};
	for (const composing of [false, true]) {
		if (composing) h.key("i");
		for (const width of [42, 80, 130]) {
			const { box, lines } = snapshot(width);
			if (!box && ["plan", "task", "learn"].includes(place) && width < 96) { assert.doesNotMatch(lines.map(stripTerminalSequences).join("\n"), /Paragraph \d+/, "an automatically folded chat has no hidden selectable content"); continue; }
			assert.ok(box, "the actual Pair frame has a selectable conversation");
			assert.ok(box.rect.y >= 3, "selection starts below Pair's header and any pinned heading"); assert.ok(box.rect.y + box.rect.height < lines.length, "selection ends before the fixed footer");
			assert.match(box.scrollContentLines.join("\n"), /Paragraph 0[\s\S]*\|/);
			assert.doesNotMatch(box.scrollContentLines.join("\n"), /▐|Choose task|View plan|Send answers/);
			for (let row = 0; row < box.rect.height; row++) {
				const text = box.scrollContentLines[box.scrollView.scrollTop + row];
				if (text) assert.ok(stripTerminalSequences(lines[box.rect.y + row]).includes(text), "copy rows align with the rendered conversation after composition");
			}
			// A narrow stacked Plan opens at its controls, not at the dialogue tail.
			// Move the native viewport explicitly before testing its edge-scroll bridge.
			if (box.scrollView.scrollTop < 5) box.scrollView.scrollBy(10);
			const previous = snapshot(width).box.scrollView.scrollTop; assert.ok(previous >= 5);
			box.scrollView.scrollBy(-5);
			assert.equal(snapshot(width).box.scrollView.scrollTop, previous - 5, "native edge scrolling changes Pair's real scroll position");
		}
	}
	h.key(KEY.esc);
	const { box, lines } = snapshot();
	h.screen.hasActiveSelection = () => true;
	const y = lines.findIndex((line, row) => row >= box.rect.y && row < box.rect.y + box.rect.height && stripTerminalSequences(line).includes("Paragraph"));
	assert.equal(h.mouse({ type: "click", button: "left", x: box.rect.x + 2, y }), undefined, "word selection release never invokes a message action");
	h.screen.hasActiveSelection = () => false;
	h.key("s");
	const dialog = snapshot().boxes;
	assert.equal(dialog.length, 1, "an open dialog is the only selectable part");
	assert.doesNotMatch(dialog[0].scrollContentLines.join("\n"), /Paragraph|[│╭╮╰╯]/, "the dialog copies its own text, without its frame");
	h.key(KEY.esc); h.key("π"); assert.deepEqual(snapshot().boxes, [], "native Chat keeps its own selection source");
	assert.deepEqual(h.errors, []);
});

for (const side of [0, 26]) test(`native mouse selection copies clean text and scrolls below/above the conversation (side=${side})`, async (t) => {
	const h = fixture(t, { side }), y = h.row("Line 000"), x = side;
	const before = h.tui.getScreenLines(), firstBelowViewport = h.source.lines[h.top + h.source.h];
	h.mouse(0, x, y); // Even a drag beginning on the painted rail is a text selection.
	h.mouse(32, h.tty.columns - 1, h.tty.rows - 1);
	assert.equal(h.tui.hasActiveSelection(), true);
	assert.deepEqual(h.tui.getScreenLines().slice(0, 3), before.slice(0, 3));
	assert.deepEqual(h.tui.getScreenLines().slice(3 + h.source.h), before.slice(3 + h.source.h), "footer and prompt are never highlighted");
	for (const line of h.tui.getScreenLines()) {
		const marker = line.indexOf("\x1b[7m");
		if (marker >= 0) assert.ok(visibleWidth(line.slice(0, marker)) >= side + CHAT_TEXT_INSET, "selection excludes rails and Plan controls");
	}
	await until(() => h.top >= 4);
	h.mouse(0, h.tty.columns - 1, h.tty.rows - 1, true);
	assert.ok(h.copied.at(-1)?.startsWith("Line 000 | literal pipe 界"));
	assert.ok(h.copied.at(-1)!.includes(firstBelowViewport), "copy includes text below the original viewport");
	assert.doesNotMatch(h.copied.at(-1)!, /▐|HEADER|TABS|FIXED FOOTER|PROMPT|PLAN CONTROLS/);
	const stopped = h.top; await sleep(80); assert.equal(h.top, stopped, "release stops Pi's edge-scroll timer");

	h.tui.resetTextSelection(); h.top = 15; h.render();
	const anchor = h.source.lines[h.top + 2];
	h.mouse(0, h.tty.columns - 1, 5); h.mouse(32, side + CHAT_TEXT_INSET, 0);
	await until(() => h.top <= 11);
	const first = h.source.lines[h.top];
	h.mouse(0, side + CHAT_TEXT_INSET, 0, true);
	assert.ok(h.copied.at(-1)!.includes(first)); assert.ok(h.copied.at(-1)!.includes(anchor));
	assert.doesNotMatch(h.copied.at(-1)!, /▐|HEADER|PROMPT|PLAN CONTROLS/);
});

test("native word/line selection, manual copy, Unicode and copy-on-select preference are retained", async (t) => {
	const h = fixture(t, { copyOnSelect: false }), y = h.row("Line 000");
	const at = CHAT_TEXT_INSET + 2; // inside "Line"
	for (let i = 0; i < 2; i++) { h.mouse(0, at, y); h.mouse(0, at, y, true); }
	assert.equal(h.copied.length, 0);
	assert.equal(await h.tui.copyActiveSelectionToClipboard(), true);
	assert.equal(h.copied.at(-1), "Line");
	h.mouse(0, at, y); h.mouse(0, at, y, true);
	assert.equal(await h.tui.copyActiveSelectionToClipboard(), true);
	assert.equal(h.copied.at(-1), "Line 000 | literal pipe 界");
	h.tui.resetTextSelection();
	const wide = CHAT_TEXT_INSET + 24; // the second cell of 界
	h.mouse(0, wide, y); h.mouse(32, wide + 1, y); h.mouse(0, wide + 1, y, true);
	assert.equal(await h.tui.copyActiveSelectionToClipboard(), true);
	assert.equal(h.copied.at(-1), "界", "wide graphemes are not split");
});

test("focus-out, native dialogs, navigation, resize and disposal stop Pair selection without owning native Chat", async (t) => {
	const h = fixture(t), y = h.row("Line 000");
	const drag = () => { h.mouse(0, 3, y); h.mouse(32, 70, 23); };
	drag(); h.input("\x1b[O");
	assert.equal(h.tui.hasActiveSelection(), false);
	const stopped = h.top; await sleep(80); assert.equal(h.top, stopped);

	drag();
	const dialog = new Input(); dialog.setValue("native dialog");
	const handle = h.tui.showOverlay(dialog, { anchor: "top-left", row: 4, col: 4, width: 30 });
	h.render(); assert.equal(h.tui.hasActiveSelection(), false); assert.equal(dialog.focused, true);
	handle.hide(); h.render();

	drag(); h.tty.columns = 60; h.render(); assert.equal(h.tui.hasActiveSelection(), false, "reflow invalidates old selection coordinates");
	h.tty.columns = 80; h.render();
	drag(); h.enabled = false; h.render(); assert.equal(h.tui.hasActiveSelection(), false);
	const hiddenTop = h.top; await sleep(80); assert.equal(h.top, hiddenTop);

	// Pair's disabled adapter does not intercept the real native primary ScrollView.
	h.mouse(0, 0, 0); h.mouse(32, 15, 2); h.mouse(0, 15, 2, true);
	assert.match(h.copied.at(-1)!, /^Native message 0/);
	assert.doesNotMatch(h.copied.at(-1)!, /Line 0|▐/);
	h.adapter.dispose();
	assert.equal(h.tui.hasActiveSelection(), true, "cleanup never clears somebody else's selection");
});
