import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createReadToolDefinition, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import pair from "../src/index.ts";
import { lineCount, withLineCount } from "../src/lines.ts";

process.env.PI_PAIR_EDITOR = "test";

const numbered = (count: number, width = 0) => Array.from({ length: count }, (_, i) => `line ${i + 1}`.padEnd(width, "x")).join("\n");
const dir = (t: { after: (fn: () => void) => void }) => {
	const cwd = mkdtempSync(join(tmpdir(), "pi-pair-lines-"));
	t.after(() => rmSync(cwd, { recursive: true, force: true }));
	return cwd;
};
const text = (content: { type: string; text?: string }[]) => content.map((block) => block.text).join("\n");
/** What the model is sent: Pi's real read tool, then the line count Pair adds. */
async function read(cwd: string, file: string, params: { offset?: number; limit?: number } = {}) {
	const pi = await createReadToolDefinition(cwd).execute("call", { path: file, ...params }, undefined, undefined, undefined as never);
	return { pi: pi.content, sent: (await withLineCount(join(cwd, file), pi.content))! };
}

test("lines are counted as the editor counts them: a final newline ends a line, a blank line is one", () => {
	const cases: [string, string, number][] = [
		["empty file", "", 0],
		["no final newline", "a\nb", 2],
		["one line, no newline", "a", 1],
		["final newline", "a\nb\n", 2],
		["a lone newline is one blank line", "\n", 1],
		["genuine blank line at the end", "a\n\n", 2],
		["blank lines in the middle and at the end", "a\n\nb\n\n", 4],
		["only blank lines", "\n\n\n", 3],
		["CRLF with a final newline", "a\r\nb\r\n", 2],
		["CRLF without a final newline", "a\r\nb", 2],
		["a lone CRLF", "\r\n", 1],
		["CRLF blank line", "a\r\n\r\n", 2],
	];
	for (const [name, content, lines] of cases) assert.equal(lineCount(content), lines, name);
});

test("a 159-line file with a final newline is 159 lines, though Pi's own reader counts 160", async (t) => {
	const cwd = dir(t);
	const body = `${numbered(159)}\n`;
	writeFileSync(join(cwd, "delay.rs"), body);
	assert.equal(body.split("\n").length, 160); // Pi's convention, and the editor rejected line 160.
	const whole = await read(cwd, "delay.rs");
	assert.deepEqual(whole.sent, [...whole.pi, { type: "text", text: "[159 lines total]" }]);
	// Pi says 60 more after 100 lines; 100 + 60 is its 160. If Pi corrects this, this one assertion is the one to drop.
	const partial = await read(cwd, "delay.rs", { offset: 1, limit: 100 });
	assert.match(text(partial.pi), /\[60 more lines in file\. Use offset=101 to continue\.\]/);
	assert.equal(text(partial.sent.slice(-1)), "[159 lines total]");
});

test("every text file gets its count after Pi's own text, which is left exactly as Pi wrote it", async (t) => {
	const cwd = dir(t);
	for (const [content, total] of [["", "[0 lines total]"], ["a", "[1 line total]"], ["a\n\n", "[2 lines total]"], ["a\r\nb\r\n", "[2 lines total]"], ["a\nb", "[2 lines total]"]]) {
		writeFileSync(join(cwd, "f.txt"), content);
		const { pi, sent } = await read(cwd, "f.txt");
		assert.deepEqual(sent, [...pi, { type: "text", text: total }], JSON.stringify(content));
		assert.equal(text(sent.slice(0, -1)), text(pi));
	}
});

test("a partial read reports the whole file's lines, not the excerpt's, and keeps Pi's continuation", async (t) => {
	const cwd = dir(t);
	writeFileSync(join(cwd, "f.txt"), `${numbered(50)}\n`);
	const { pi, sent } = await read(cwd, "f.txt", { offset: 10, limit: 5 });
	assert.match(text(pi), /^line 10\nline 11\nline 12\nline 13\nline 14\n\n\[\d+ more lines in file\. Use offset=15 to continue\.\]$/);
	assert.deepEqual(sent, [...pi, { type: "text", text: "[50 lines total]" }]);
	const tail = await read(cwd, "f.txt", { offset: 50 });
	assert.deepEqual(tail.sent, [...tail.pi, { type: "text", text: "[50 lines total]" }]);
});

test("a truncated read keeps Pi's notice and offset and reports the whole file's lines", async (t) => {
	const cwd = dir(t);
	for (const [name, body, notice, total] of [
		["by lines", `${numbered(2500)}\n`, /\[Showing lines 1-2000 of \d+\. Use offset=2001 to continue\.\]$/, "[2500 lines total]"],
		["by bytes", `${numbered(1000, 100)}`, /\[Showing lines 1-\d+ of 1000 \(50\.0KB limit\)\. Use offset=\d+ to continue\.\]$/, "[1000 lines total]"],
	] as const) {
		writeFileSync(join(cwd, "big.txt"), body);
		const { pi, sent } = await read(cwd, "big.txt");
		assert.match(text(pi), notice, name);
		assert.deepEqual(sent, [...pi, { type: "text", text: total }], name);
	}
});

test("images, binary and unreadable files are left alone", async (t) => {
	const cwd = dir(t);
	writeFileSync(join(cwd, "pic.bin"), Buffer.from([0x89, 0x50, 0x00, 0x0a, 0x00]));
	const note = [{ type: "text" as const, text: "Read image file [image/png]" }];
	assert.equal(await withLineCount(join(cwd, "pic.bin"), [...note, { type: "image", data: "", mimeType: "image/png" }]), undefined);
	assert.equal(await withLineCount(join(cwd, "pic.bin"), note), undefined); // An image Pi could not attach.
	assert.equal(await withLineCount(join(cwd, "missing.txt"), note), undefined);
	assert.equal(await withLineCount(cwd, note), undefined);
});

/** Pair loaded as Pi loads it, in RPC mode with an editor that reports CAPABILITIES; PAIR is whether Pair is on. */
async function extension(t: { after: (fn: () => void) => void }, capabilities: string[], on = true) {
	const cwd = dir(t);
	const handlers = new Map<string, any>();
	pair({
		// As in Pi, handlers of one event compose: each sees the content the one before it returned.
		on: (name: string, handler: any) => { const first = handlers.get(name); handlers.set(name, !first ? handler : async (event: any, ctx: any) => {
			const before = await first(event, ctx);
			return (await handler(before?.content ? { ...event, content: before.content } : event, ctx)) ?? before;
		}); },
		events: { on: () => () => {} },
		registerCommand() {}, registerTool() {}, registerMessageRenderer() {}, getActiveTools: () => [], setActiveTools() {}, getAllTools: () => [],
	} as unknown as ExtensionAPI);
	const entries = on ? [{ type: "custom", customType: "pi-pair", data: { pair: true, activity: "home" } }] : [];
	const ctx = { cwd, mode: "rpc", hasUI: true,
		ui: { setStatus() {}, setWidget() {}, notify() {},
			input: async (title: string) => title === "pi-pair:v1:handshake" ? JSON.stringify({ version: 1, editor: "test", capabilities }) : undefined },
		sessionManager: { getBranch: () => entries, getLeafId: () => null, getSessionId: () => "test", getSessionFile: () => "/sessions/s.jsonl" } };
	handlers.get("session_start")({}, ctx);
	await new Promise((resolve) => setTimeout(resolve, 10)); // The handshake settles.
	return { cwd, result: (event: object) => handlers.get("tool_result")({ toolName: "read", toolCallId: "call", isError: false, ...event }, ctx) };
}

test("Pair adds the count to a read exactly when pair_show_code could be given a range", async (t) => {
	const content = [{ type: "text", text: "a\nb\n" }];
	const open = await extension(t, ["show"]);
	writeFileSync(join(open.cwd, "f.txt"), "a\nb\n");
	assert.deepEqual(await open.result({ input: { path: "f.txt" }, content }), { content: [...content, { type: "text", text: "[2 lines total]" }] });
	assert.equal(await open.result({ input: { path: "f.txt" }, content, isError: true }), undefined);
	assert.equal(await open.result({ input: { path: "missing.txt" }, content }), undefined);
	assert.equal(await open.result({ toolName: "grep", input: { path: "f.txt" }, content }), undefined); // Only read output is a file's text.
	for (const [name, editor] of [["no show or present", await extension(t, ["buffer_state"])], ["Pair off", await extension(t, ["show"], false)]] as const) {
		writeFileSync(join(editor.cwd, "f.txt"), "a\nb\n");
		assert.equal(await editor.result({ input: { path: "f.txt" }, content }), undefined, name);
	}
});
