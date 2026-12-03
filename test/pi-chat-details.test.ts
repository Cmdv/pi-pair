import assert from "node:assert/strict";
import test from "node:test";
import { AssistantMessageComponent, CustomMessageComponent, ToolExecutionComponent, UserMessageComponent, initTheme, type SessionEntry } from "@earendil-works/pi-coding-agent";
import { Container, TuiAltScreen, stripTerminalSequences, type Terminal } from "@earendil-works/pi-tui";
import { presentChat } from "../src/integrations/pi/chat.ts";
import { BRIEF, ENTRY } from "../src/app/session.ts";
import { harness, KEY } from "./fixtures/shell.ts";

const plain = (lines: readonly string[]) => lines.map(stripTerminalSequences).join("\n");
const base = { id: "fixture", parentId: null, timestamp: "2026-01-01T00:00:00.000Z" };
const assistant = (id: string) => ({ role: "assistant", timestamp: 1, content: [{ type: "toolCall", id, name: "bash", arguments: { command: id } }] });
function tool(id: string, tui: TuiAltScreen) {
	const node = new ToolExecutionComponent("bash", id, { command: id }, undefined, undefined, tui as unknown as ConstructorParameters<typeof ToolExecutionComponent>[5], process.cwd());
	node.updateResult({ content: [{ type: "text", text: `${id} result` }], isError: false }); return node;
}

test("Pi chat hides only Pair internals; details restore the same native messages and tools", () => {
	initTheme("dark");
	const tui = new TuiAltScreen({ columns: 100, rows: 30, kittyProtocolActive: false } as Terminal), document = new Container(), chat = new Container(); document.addChild(chat);
	const start = new CustomMessageComponent({ role: "custom", customType: ENTRY, content: "Starting a Pair task", details: { run: 7 }, display: true, timestamp: 0 });
	const ownTool = tool("pair-only-tool", tui), nativeTool = tool("native-tool", tui);
	const reply = new AssistantMessageComponent({ role: "assistant", timestamp: 2, content: [{ type: "text", text: "The assistant reply stays visible." }] } as ConstructorParameters<typeof AssistantMessageComponent>[0]);
	const foreign = new CustomMessageComponent({ role: "custom", customType: "other-extension", content: "Other extension stays visible", display: true, timestamp: 3 });
	for (const node of [start, ownTool, reply, new UserMessageComponent("Ordinary Pi prompt"), nativeTool, foreign]) chat.addChild(node);
	// Only fields read by the presentation adapter are needed in these saved-history fixtures.
	const entries = [{ ...base, type: "custom_message", customType: ENTRY, content: "Starting a Pair task", details: { run: 7 }, display: true },
		{ ...base, type: "custom_message", customType: BRIEF, content: "Pair request 7: **Private brief**", details: { run: 7 }, display: false },
		{ ...base, type: "message", message: assistant("pair-only-tool") },
		{ ...base, type: "message", message: { role: "user", content: "Ordinary Pi prompt", timestamp: 3 } },
		{ ...base, type: "message", message: assistant("native-tool") }] as unknown as SessionEntry[];
	const before = structuredClone(entries), children = [...chat.children], original = document.render, toolRender = ownTool.render;
	let shown = false; const restore = presentChat(document, { shown: () => shown, entries: () => entries });
	const hidden = plain(document.render(100));
	assert.match(hidden, /Pair request 7 · details hidden/); assert.doesNotMatch(hidden, /Private brief|pair-only-tool/);
	assert.match(hidden, /native-tool/); assert.match(hidden, /assistant reply stays visible/); assert.match(hidden, /Other extension stays visible/);
	shown = true; const details = plain(document.render(100));
	assert.match(details, /Private brief/); assert.doesNotMatch(details, /\*\*Private brief\*\*/); assert.match(details, /pair-only-tool/);
	shown = false; assert.doesNotMatch(plain(document.render(100)), /Private brief|pair-only-tool/);
	assert.deepEqual(entries, before); assert.deepEqual(chat.children, children);
	restore(); assert.equal(document.render, original); assert.equal(ownTool.render, toolRender);
	assert.match(plain(document.render(100)), /pair-only-tool/);
});

test("Pair chat preserves cached read-only Pi render output across details toggles", () => {
	initTheme("dark");
	const tui = new TuiAltScreen({ columns: 100, rows: 30, kittyProtocolActive: false } as Terminal);
	const document = new Container(), chat = new Container(), ownTool = tool("pair-only-tool", tui);
	const lines = Object.freeze(["Pair tool result"]);
	ownTool.render = () => lines;
	chat.addChild(ownTool); document.addChild(chat);
	const entries = [{ ...base, type: "custom_message", customType: ENTRY, content: "Pair request", display: true },
		{ ...base, type: "message", message: assistant("pair-only-tool") }] as unknown as SessionEntry[];
	let shown = true;
	const original = ownTool.render, restore = presentChat(document, { shown: () => shown, entries: () => entries });
	const visible = document.render(100);
	assert.deepEqual(visible, lines); assert.equal(document.render(100), visible, "unchanged native containers keep their cached array");
	assert.equal(ownTool.render(100), lines, "the adapter preserves the native read-only result");
	shown = false; assert.deepEqual(document.render(100), []);
	shown = true; assert.deepEqual(document.render(100), lines);
	assert.deepEqual(lines, ["Pair tool result"]); assert.equal(Object.isFrozen(lines), true);
	restore(); assert.equal(ownTool.render, original); assert.deepEqual(document.render(100), lines);
});

test("a typed Pair prompt exposes its hidden brief on its original native user message only in details", () => {
	initTheme("dark"); const document = new Container(), time = Date.parse("2026-01-01T01:02:03.000Z");
	const user = new UserMessageComponent("My typed Plan prompt", undefined, undefined, undefined, "user", new Date(time).toISOString()); document.addChild(user);
	const entries = [{ ...base, type: "message", message: { role: "user", content: "My typed Plan prompt", timestamp: time } },
		{ ...base, type: "custom_message", customType: BRIEF, content: "Pair request 8: hidden typed continuation", display: false, details: { run: 8 } }] as unknown as SessionEntry[];
	let shown = false; const render = user.render, restore = presentChat(document, { shown: () => shown, entries: () => entries });
	assert.doesNotMatch(plain(document.render(100)), /hidden typed continuation/);
	shown = true; assert.match(plain(document.render(100)), /hidden typed continuation/);
	restore(); assert.equal(user.render, render); assert.doesNotMatch(plain(document.render(100)), /hidden typed continuation/);
});

test("native Pi shows how to return to Pair, and returning or stopping clears the hint", async (t) => {
	const h = await harness(t, { seed: false }), before = h.session.messages.length;
	h.key(KEY.toggle); assert.equal(h.shown(), false);
	assert.match(h.statuses.get("pair-return") ?? "", /Ctrl\+Alt\+\/ returns to Pair/);
	h.key(KEY.toggle); assert.equal(h.shown(), true); assert.equal(h.statuses.has("pair-return"), false);
	assert.equal(h.session.messages.length, before, "a presentation hint adds no conversation message");
	h.key(KEY.toggle); await h.command("/pair:stop"); assert.equal(h.statuses.has("pair-return"), false);
	assert.deepEqual(h.errors, []);
});
