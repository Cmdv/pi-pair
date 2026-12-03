import assert from "node:assert/strict";
import { readFile, stat, unlink } from "node:fs/promises";
import { test } from "node:test";
import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { type Component, type TUI } from "@earendil-works/pi-tui";
import { KeybindingsManager } from "../node_modules/@earendil-works/pi-coding-agent/dist/core/keybindings.js";
import { theme } from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
import { clipboard, readClipboardPaste, type ClipboardSource } from "../src/integrations/pi/clipboard.ts";
import { textDialog, textEditor } from "../src/view/components/text-input.ts";
import { harness, KEY } from "./fixtures/shell.ts";

const ctrlV = "\x16", tick = () => new Promise<void>((resolve) => setImmediate(resolve));
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6R0sAAAAASUVORK5CYII=", "base64");
const source = (overrides: Partial<ClipboardSource> = {}): ClipboardSource => ({
	readClipboardFilePaths: async () => null,
	readClipboardImage: async () => null,
	readClipboardText: async () => null,
	...overrides,
});
function screen() {
	let renders = 0;
	const tui = { requestRender() { renders++; }, terminal: { columns: 100, rows: 40 }, getShowHardwareCursor: () => false } as unknown as TUI;
	return { tui, renders: () => renders };
}

test("clipboard images become private, unique temporary files with the correct extension", async (t) => {
	const paths = new Set<string>();
	for (const [mimeType, ext] of [["image/png", "png"], ["image/jpeg", "jpg"], ["image/webp", "webp"], ["image/gif", "gif"]]) {
		const path = await readClipboardPaste(source({ readClipboardImage: async () => ({ bytes: png, mimeType }), readClipboardText: async () => { throw new Error("image wins over text"); } }));
		assert.ok(path); t.after(() => unlink(path));
		assert.match(path, new RegExp(`pi-pair-clipboard-[\\da-f-]+\\.${ext}$`));
		assert.equal(paths.has(path), false); paths.add(path);
		assert.deepEqual(await readFile(path), png);
		if (process.platform !== "win32") assert.equal((await stat(path)).mode & 0o777, 0o600);
	}
});

test("clipboard paths take priority, plain text falls back, and an empty clipboard is a no-op", async () => {
	assert.equal(await readClipboardPaste(source({ readClipboardFilePaths: async () => ["/tmp/one image.png", "/tmp/two.png"], readClipboardImage: async () => { throw new Error("paths win over images"); } })), "/tmp/one image.png\n/tmp/two.png");
	assert.equal(await readClipboardPaste(source({ readClipboardText: async () => "pasted\ntext" })), "pasted\ntext");
	assert.equal(await readClipboardPaste(source()), undefined);
	await assert.rejects(readClipboardPaste(source({ readClipboardFilePaths: async () => ["/tmp/unsafe\x1b.png"] })), /Clipboard file path contains control characters/);
	await assert.rejects(readClipboardPaste(source({ readClipboardImage: async () => ({ bytes: png, mimeType: "image/unknown" }) })), /Unsupported clipboard image type: image\/unknown/);
});

test("shared fields paste at the cursor and request a render without submitting", async () => {
	const s = screen(); let submitted = false, changed = 0;
	const editor = textEditor(s.tui, theme, { paste: async () => "/tmp/image.png", onPaste() { changed++; } });
	editor.onSubmit = () => { submitted = true; };
	editor.setText("before after"); for (let i = 0; i < 5; i++) editor.handleInput(KEY.left);
	editor.handleInput(ctrlV); await tick();
	assert.equal(editor.getExpandedText(), "before /tmp/image.pngafter");
	assert.equal(submitted, false); assert.equal(changed, 1); assert.ok(s.renders() > 0);
});

test("shared fields respect remapped and disabled Pi clipboard bindings", async () => {
	for (const enabled of [true, false]) {
		let calls = 0;
		const editor = textEditor(screen().tui, theme, { keybindings: () => new KeybindingsManager({ "app.clipboard.pasteImage": enabled ? "ctrl+y" : [] }), paste: async () => { calls++; return "/tmp/image.png"; } });
		editor.handleInput(ctrlV); await tick(); assert.equal(calls, 0);
		editor.handleInput("\x19"); await tick(); assert.equal(calls, enabled ? 1 : 0);
	}
});

test("bracketed text paste, including split packets, never triggers image paste", async () => {
	let calls = 0;
	const editor = textEditor(screen().tui, theme, { paste: async () => { calls++; return "/tmp/image.png"; } });
	editor.handleInput("\x1b[200~plain\ntext\x1b[201~");
	assert.equal(editor.getExpandedText(), "plain\ntext");
	editor.handleInput("\x1b[200~"); editor.handleInput(ctrlV); editor.handleInput("\x1b[201~"); await tick();
	assert.equal(calls, 0);
	editor.handleInput(ctrlV); await tick(); assert.equal(calls, 1);
});

test("pending pastes are deduplicated and ignored after focus loss or disposal", async () => {
	for (const retire of ["focus", "dispose"] as const) {
		let active = true, calls = 0, resolve!: (text: string) => void;
		const editor = textEditor(screen().tui, theme, { isActive: () => active, paste: () => { calls++; return new Promise((done) => { resolve = done; }); } });
		editor.handleInput(ctrlV); editor.handleInput(ctrlV); assert.equal(calls, 1);
		if (retire === "dispose") editor.dispose(); else active = false;
		resolve("/tmp/late.png"); await tick(); assert.equal(editor.getText(), "");
		editor.handleInput(ctrlV); assert.equal(calls, 1);
	}
});

test("clipboard errors preserve the field and report a useful error", async () => {
	const errors: string[] = [];
	const editor = textEditor(screen().tui, theme, { paste: async () => { throw new Error("Clipboard unavailable"); }, onError: (message) => errors.push(message) });
	editor.setText("keep this"); editor.handleInput(ctrlV); await tick();
	assert.equal(editor.getText(), "keep this"); assert.deepEqual(errors, ["Failed to paste from clipboard: Clipboard unavailable"]);
});

test("New task's multiline description accepts Ctrl+V without changing Pi's draft", async (t) => {
	t.mock.method(clipboard, "read", async () => "/tmp/pi-pair-image.png");
	const h = await harness(t, { place: "plan" }); h.state.editorText = "Unsent Pi draft";
	h.click("New task", true); h.key("Screenshot"); h.key(KEY.enter); h.key(ctrlV); await tick();
	assert.match(h.text(), /\/tmp\/pi-pair-image\.png/); assert.equal(h.state.editorText, "Unsent Pi draft"); assert.equal(h.state.contracts.length, 0);
	h.key(KEY.esc); assert.deepEqual(h.errors, []);
});

test("Work setup's Goal supports image paste without touching the native draft", async (t) => {
	t.mock.method(clipboard, "read", async () => "/tmp/goal-image.png");
	const h = await harness(t, { seed: false }); h.state.editorText = "Keep my Pi draft";
	h.click("New work");
	const rows = h.text().split("\n"), y = rows.findIndex((row) => row.includes("Work name"));
	h.mouse({ type: "click", button: "left", y, x: rows[y].indexOf("[") + 1 }); h.key("Screenshots");
	h.click("Continue to profile"); h.click("Continue to goal"); h.click("Describe what you want to work on or learn"); h.key(ctrlV); await tick();
	assert.match(h.text(), /\/tmp\/goal-image\.png/); assert.equal(h.state.editorText, "Keep my Pi draft"); assert.equal(h.state.contracts.length, 0);
	h.key(KEY.esc); assert.deepEqual(h.errors, []);
});

test("closing a Pair form discards a delayed clipboard result", async (t) => {
	let resolve!: (text: string) => void;
	t.mock.method(clipboard, "read", () => new Promise<string>((done) => { resolve = done; }));
	const h = await harness(t, { place: "plan" }); h.state.editorText = "Keep native draft";
	h.click("New task", true); h.key("Screenshot"); h.key(KEY.enter); h.key(ctrlV); h.key(KEY.esc);
	resolve("/tmp/late.png"); await tick(); h.click("New task", true);
	assert.doesNotMatch(h.text(), /late\.png/); assert.equal(h.state.editorText, "Keep native draft"); assert.deepEqual(h.errors, []);
});

test("standalone multiline dialogs submit a pasted image path, and cancel safely while reading", async (t) => {
	const s = screen(); let component!: Component & { dispose?(): void };
	const ctx = { mode: "tui", ui: { custom(factory: (tui: TUI, theme: Theme, keys: KeybindingsManager, done: (value?: string) => void) => Component) { return new Promise<string | undefined>((done) => { component = factory(s.tui, theme, new KeybindingsManager(), done); }); }, notify() {} } } as unknown as ExtensionContext;
	const stub = t.mock.method(clipboard, "read", async () => "/tmp/image.png");
	const first = textDialog(ctx, "Multiline answer", new AbortController().signal);
	component.handleInput!(ctrlV); await tick(); component.handleInput!(KEY.tab); component.handleInput!(KEY.enter);
	assert.equal(await first, "/tmp/image.png");
	const long = "long pasted text\n".repeat(100); stub.mock.mockImplementation(async () => long);
	const expanded = textDialog(ctx, "Multiline answer", new AbortController().signal);
	component.handleInput!(ctrlV); await tick(); component.handleInput!(KEY.tab); component.handleInput!(KEY.enter);
	assert.equal(await expanded, long);
	let resolve!: (text: string) => void;
	stub.mock.mockImplementation(() => new Promise<string>((done) => { resolve = done; }));
	const abort = new AbortController(), second = textDialog(ctx, "Multiline answer", abort.signal);
	component.handleInput!(ctrlV); abort.abort(); resolve("/tmp/late.png"); await tick();
	assert.equal(await second, undefined); component.dispose?.();
});
