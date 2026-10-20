import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { noteReplies, annotationFromBranch } from "../src/note-replies.ts";
import { checkNoteReply } from "../protocol/replies.ts";
import { connectBridge, listenBridge } from "../protocol/bridge.ts";
import { sizeSourcePair, sizeTerminalSplit } from "../editors/vscode/src/layout.ts";
import { navigationAction } from "../editors/vscode/src/navigator.ts";

const annotation = { id: "note", path: "a.ts", start_line: 1, end_line: 1, note: "Explain", kind: "note" as const };
const context = { path: "a.ts", start_line: 2, end_line: 2, text: "unsaved code", unsaved: true };

test("note replies bind scope and note, refuse busy/stale/blank input, attach explicit context and dispatch once", () => {
	let scope = "task-one:model", busy = false, active = true;
	const sent: string[] = [], signal = new AbortController().signal;
	const receive = noteReplies({ scope: () => scope, busy: () => busy, annotation: () => active ? annotation : undefined, send: (text) => sent.push(text) });
	const prepare = () => { const reply = receive({ phase: "prepare", note: "note" }, signal); assert.equal(reply.ok, true); return (reply as { token: string }).token; };
	const token = prepare(), submit = { phase: "submit", token, note: "note", text: "/pair --control approve", context };
	busy = true; assert.equal(receive(submit, signal).ok, false); assert.equal(sent.length, 0);
	busy = false; scope = "task-two:human"; assert.equal(receive(submit, signal).ok, false);
	scope = "task-one:model";
	assert.equal(receive({ ...submit, text: " " }, signal).ok, false);
	assert.equal(receive({ ...submit, context: { ...context, path: "../escape" } }, signal).ok, false);
	assert.equal(receive({ ...submit, context: { ...context, path: "other.ts" } }, signal).ok, false);
	assert.deepEqual(receive(submit, signal), { ok: true }); assert.equal(sent.length, 1);
	assert.match(sent[0], /User reply/); assert.match(sent[0], /UNSAVED/); assert.match(sent[0], /"unsaved code"/);
	assert.deepEqual(receive(submit, signal), { ok: true }); assert.equal(sent.length, 1);
	assert.equal(receive({ ...submit, text: "different" }, signal).ok, false);
	active = false; assert.equal(receive({ phase: "prepare", note: "note" }, signal).ok, false);
	const cancelled = new AbortController(); cancelled.abort(); assert.equal(receive(submit, cancelled.signal).ok, false);
});

test("reply payloads are bounded and backend history follows active-branch annotation clears", () => {
	for (const args of [{ phase: "prepare", note: "note", command: "evil" }, { phase: "submit", note: "note", token: "x", text: "x".repeat(16385), context },
		{ phase: "submit", note: "note", token: "x", text: "ok", context: { ...context, text: "x".repeat(65537) } }]) assert.throws(() => checkNoteReply(args));
	const branch = [{ type: "custom", customType: "pi-pair-annotation", data: annotation }];
	assert.equal(annotationFromBranch(branch, "note")?.id, "note");
	assert.equal(annotationFromBranch([...branch, { type: "custom", customType: "pi-pair-clear", data: { ids: ["note"] } }], "note"), undefined);
});

test("authenticated reverse replies negotiate explicitly, correlate by owner, survive late acknowledgements and fail on disconnect", async (t) => {
	const root = realpathSync.native(mkdtempSync(join(tmpdir(), "pair-note-wire-"))); t.after(() => rmSync(root, { recursive: true, force: true }));
	let owner = "", held: (() => void) | undefined;
	const bridge = await listenBridge({ root, editor: "fixture", noteReplies: true, onConnect: (value) => owner = value.id });
	t.after(() => bridge.dispose());
	const client = await connectBridge({ root, endpoint: bridge.endpoint, token: bridge.token, onNoteReply: async (args) => {
		if (args.note === "hold") await new Promise<void>((resolve) => held = resolve);
		return { ok: true, token: args.note };
	} }); t.after(() => client.dispose());
	assert.equal((await client.send("handshake", { version: 1, coreVersion: "fixture" }) as any).capabilities.includes("reply_enable"), true);
	await assert.rejects(bridge.noteReply(owner, { phase: "prepare", note: "before-negotiation" }), /does not support/);
	assert.deepEqual(await client.send("reply_enable", { version: 1 }), { ok: true });
	assert.deepEqual(await bridge.noteReply(owner, { phase: "prepare", note: "first" }), { ok: true, token: "first" });
	await assert.rejects(bridge.noteReply("another-owner", { phase: "prepare", note: "first" }), /no longer connected/);
	const pending = bridge.noteReply(owner, { phase: "prepare", note: "hold" });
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
	assert.deepEqual(split.groups, [{ size: 700 }, { size: 300 }], "the terminal column takes 30% of the horizontal split");
	assert.throws(() => sizeTerminalSplit({ orientation: 0, groups: [{ size: 500, groups: [{ size: 70 }, { size: 430 }] }, { size: 600 }] }, 1, 2), /terminal column/);
	const store = { states: new Map([["owner", { notes: new Map([["note", {}]]) }]]) } as any;
	assert.deepEqual(navigationAction({ owner: "owner", action: "select", id: "note" }, store), { owner: "owner", action: "select", id: "note" });
	for (const action of [{ owner: "other", action: "clear" }, { owner: "owner", action: "select", id: "missing" }, { owner: "owner", action: "select", id: "note", path: "../escape" },
		{ owner: "owner", action: "executeCommand", id: "note" }, { owner: "owner", action: "scroll", scroll: -1 }]) assert.throws(() => navigationAction(action, store));
});
