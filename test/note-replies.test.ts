import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { noteReplies } from "../src/note-replies.ts";
import type { Note } from "../src/core/notes.ts";
import { checkNoteReply } from "../protocol/replies.ts";
import { connectBridge, listenBridge } from "../protocol/bridge.ts";
import { sizeSourcePair, sizeTerminalSplit } from "../editors/vscode/src/layout.ts";
import { navigationAction } from "../editors/vscode/src/navigator.ts";

const note: Note = { id: "note", path: "a.ts", start_line: 1, end_line: 1, text: "Explain", kind: "guidance", code: { path: "a.ts", start_line: 1, end_line: 1, text: "original code" } };
const context = { path: "a.ts", start_line: 2, end_line: 2, text: "unsaved code", unsaved: true };

test("note actions bind the plan and id; busy actions send nothing, replies attach current text and retry only once", async () => {
	let scope = "session-one:flow", plan = "flow", busy = false, active = true, current = note;
	const sent: string[] = [], checked: string[] = [], dismissed: string[] = [], done: string[] = [], signal = new AbortController().signal;
	const receive = noteReplies({ scope: () => scope, plan: () => plan, busy: () => busy, note: () => active ? current : undefined,
		send: (text) => { sent.push(text); }, check: async (id, prompt) => { checked.push(prompt ? `prompt:${id}` : id); },
		done: async (id, value) => { done.push(`${value}:${id}`); }, dismiss: async (id) => { dismissed.push(id); } });
	const token = await receive({ phase: "prepare", plan, note: "note" }, signal);
	assert.ok(token.ok && token.token);
	const submit = { phase: "submit", plan, token: token.token, note: "note", text: "/pair:stop", context };
	busy = true;
	for (const args of [submit, { phase: "check", plan, note: "note" }, { phase: "done", plan, note: "note" }, { phase: "dismiss", plan, note: "note" }]) assert.equal((await receive(args, signal)).ok, false);
	assert.deepEqual([sent, checked, done, dismissed], [[], [], [], []]);
	busy = false; plan = "another";
	for (const args of [submit, { phase: "check", plan: "flow", note: "note" }, { phase: "dismiss", plan: "flow", note: "note" }]) assert.equal((await receive(args, signal)).ok, false);
	plan = "flow"; scope = "session-two:flow"; assert.equal((await receive(submit, signal)).ok, false);
	scope = "session-one:flow";
	current = { ...note, path: "other.ts" };
	assert.equal((await receive({ ...submit, context: { ...context, path: "other.ts" } }, signal)).ok, false, "an in-place update cannot silently redirect a retained draft to another file");
	current = note;
	for (const args of [{ ...submit, text: " " }, { ...submit, context: { ...context, path: "../escape" } }, { ...submit, context: { ...context, path: "other.ts" } }]) assert.equal((await receive(args, signal)).ok, false);
	assert.deepEqual(await receive(submit, signal), { ok: true });
	assert.deepEqual(await receive(submit, signal), { ok: true }); assert.equal(sent.length, 1);
	assert.match(sent[0], /UNSAVED/); assert.match(sent[0], /"unsaved code"/); assert.match(sent[0], /Explain/);
	assert.equal((await receive({ ...submit, text: "different" }, signal)).ok, false);
	for (const phase of ["check", "check_prompt", "done", "undone", "dismiss"]) assert.deepEqual(await receive({ phase, plan, note: "note" }, signal), { ok: true });
	assert.deepEqual([checked, done, dismissed], [["note", "prompt:note"], ["true:note", "false:note"], ["note"]]);
	active = false; assert.equal((await receive({ phase: "prepare", plan, note: "note" }, signal)).ok, false);
	const cancelled = new AbortController(); cancelled.abort(); assert.equal((await receive(submit, cancelled.signal)).ok, false);
});

test("note actions reject extra authority, invalid ownership and oversized reply context", () => {
	for (const args of [{ phase: "prepare", plan: "flow", note: "note", command: "evil" }, { phase: "check", note: "note" },
		{ phase: "dismiss", plan: "../escape", note: "note" }, { phase: "submit", plan: null, note: "note", token: "x", text: "x".repeat(16385), context },
		{ phase: "submit", plan: null, note: "note", token: "x", text: "ok", context: { ...context, text: "x".repeat(65537) } }]) assert.throws(() => checkNoteReply(args));
});

test("authenticated note actions negotiate explicitly, correlate by owner and fail on disconnect", async (t) => {
	const root = realpathSync.native(mkdtempSync(join(tmpdir(), "pair-note-wire-"))); t.after(() => rmSync(root, { recursive: true, force: true }));
	let owner = "", held: (() => void) | undefined;
	const bridge = await listenBridge({ root, editor: "fixture", noteReplies: true, onConnect: (value) => owner = value.id });
	t.after(() => bridge.dispose());
	const client = await connectBridge({ root, endpoint: bridge.endpoint, token: bridge.token, onNoteReply: async (args) => {
		if (args.note === "hold") await new Promise<void>((resolve) => held = resolve);
		return { ok: true, token: args.note };
	} }); t.after(() => client.dispose());
	assert.equal((await client.send("handshake", { version: 2, coreVersion: "fixture" }) as any).capabilities.includes("reply_enable"), true);
	await assert.rejects(bridge.noteReply(owner, { phase: "prepare", plan: null, note: "before-negotiation" }), /does not support/);
	assert.deepEqual(await client.send("reply_enable", { version: 2 }), { ok: true });
	assert.deepEqual(await bridge.noteReply(owner, { phase: "check", plan: null, note: "first" }), { ok: true, token: "first" });
	await assert.rejects(bridge.noteReply("another-owner", { phase: "prepare", plan: null, note: "first" }), /no longer connected/);
	const pending = bridge.noteReply(owner, { phase: "prepare", plan: null, note: "hold" });
	while (!held) await new Promise((resolve) => setTimeout(resolve, 5));
	client.dispose(); await assert.rejects(pending, /disconnected/); held();
});

test("placement sizing changes only the new source siblings, and typed navigation rejects paths, commands and unknown ids", () => {
	const layout = { orientation: 0, groups: [{ size: 500, groups: [{ size: 70 }, { size: 430 }, { size: 100 }] }, { size: 600 }] };
	sizeSourcePair(layout, 1, 2);
	assert.deepEqual(layout.groups, [{ size: 500, groups: [{ size: 325 }, { size: 175 }, { size: 100 }] }, { size: 600 }]);
	assert.throws(() => sizeSourcePair(layout, 1, 4));
	const split = { orientation: 0, groups: [{ size: 600 }, { size: 400 }] };
	sizeTerminalSplit(split, 1, 2);
	assert.deepEqual(split.groups, [{ size: 700 }, { size: 300 }]);
	const store = { states: new Map([["owner", { notes: new Map([["note", {}]]) }]]) } as any;
	for (const action of ["select", "check", "dismiss"]) assert.deepEqual(navigationAction({ owner: "owner", action, id: "note" }, store), { owner: "owner", action, id: "note" });
	for (const action of [{ owner: "other", action: "clear" }, { owner: "owner", action: "select", id: "missing" }, { owner: "owner", action: "check", id: "note", path: "../escape" },
		{ owner: "owner", action: "executeCommand", id: "note" }, { owner: "owner", action: "scroll", scroll: -1 }]) assert.throws(() => navigationAction(action, store));
});
