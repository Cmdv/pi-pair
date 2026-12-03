import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { listenBridge } from "../protocol/bridge.ts";
import { Editor } from "../src/integrations/editor/connection.ts";
import { editorName, editorProblem, reconnectEditor } from "../src/integrations/editor/messages.ts";
import { busyMessage, changedMessage, userMessage } from "../src/core/messages.ts";
import { until } from "./fixtures/shell.ts";

async function connected(t: TestContext, name: string) {
	const cwd = realpathSync(mkdtempSync(join(tmpdir(), "pair-editor-copy-"))), keys = ["PI_PAIR_BRIDGE_ENDPOINT", "PI_PAIR_BRIDGE_TOKEN", "PI_PAIR_EDITOR"], previous = keys.map((key) => process.env[key]);
	writeFileSync(join(cwd, "a.txt"), "saved\n");
	const state = { dirty: false, malformed: false }, notices: string[] = [], editor = new Editor();
	const bridge = await listenBridge({ root: cwd, editor: name, methods: { buffer_state: async (args: any) => state.malformed ? { buffers: [] } : { ok: true, buffers: args.paths.map((path: string) => ({ path, open: true, modified: state.dirty })) } } });
	Object.assign(process.env, { PI_PAIR_BRIDGE_ENDPOINT: bridge.endpoint, PI_PAIR_BRIDGE_TOKEN: bridge.token, PI_PAIR_EDITOR: "untrusted launcher hint" });
	t.after(() => { editor.reset(); bridge.dispose(); keys.forEach((key, i) => { if (previous[i] === undefined) delete process.env[key]; else process.env[key] = previous[i]; }); rmSync(cwd, { recursive: true, force: true }); });
	editor.connect({ cwd, isIdle: () => true } as ExtensionContext, { version: "test", disconnected: () => notices.push(editor.disconnected()), problem: (message) => notices.push(message) });
	const connection = await editor.connection; assert.ok(connection); assert.equal(connection.editor, name);
	return { editor, bridge, state, notices, connection };
}

for (const [reported, display, next] of [["VS Code 1.140.0", "VS Code", 'Run "Pi Pair: Start"'], ["emacs", "Emacs", "Run M-x pi-pair"], ["fixture", "Your editor", "Restart Pi from your editor's Pair command"]]) {
	test(`${display}: authenticated identity survives errors and disconnect, with a next step and no write fallback`, async (t) => {
		const { editor, bridge, state, notices, connection } = await connected(t, reported);
		assert.equal(editorName(reported), display === "Your editor" ? "your editor" : display);
		assert.deepEqual(await editor.modified(["a.txt"]), { "a.txt": false });
		state.dirty = true;
		await assert.rejects(editor.requireSaved(["a.txt"], "This file"), (error: Error) => error.message.includes(display.toLowerCase() === "your editor" ? "your editor" : display) && /Save those files, then try again/.test(error.message));
		state.dirty = false; state.malformed = true;
		await assert.rejects(editor.modified(["a.txt"]), (error: Error) => error.message.startsWith(`${display}:`) && error.message.includes(next) && error.message.split(next).length === 2);
		await assert.rejects(editor.modified(["\u0000"]), (error: Error) => error.message.includes(display === "Your editor" ? "your editor" : display) && /Open the project and save the file/.test(error.message));
		connection.capabilities.clear();
		await assert.rejects(editor.modified(["a.txt"]), (error: Error) => error.message.startsWith(`${display}:`) && error.message.includes(next) && /Update/.test(error.message));
		bridge.dispose(); await until(() => notices.length > 0, "named disconnect");
		assert.equal(editor.editor, reported); assert.equal(connection.signal.aborted, true); assert.equal(editor.expected, true);
		assert.ok(notices[0].startsWith(`${display}:`)); assert.ok(notices[0].includes(next));
		await assert.rejects(editor.require("open_location"), (error: Error) => error.message.startsWith(`${display}:`) && error.message.includes(next));
		await assert.rejects(editor.modified(["a.txt"]), (error: Error) => error.message.startsWith(`${display}:`) && error.message.includes(next));
		assert.equal(editorProblem(reported, notices[0]), notices[0], "formatting an already actionable editor error is idempotent");
		assert.equal(userMessage(notices[0]), notices[0], "the generic changed-message mapper keeps editor recovery instructions");
	});
}

test("before handshake, launcher hints never choose an editor name", async (t) => {
	const { editor } = await connected(t, "emacs");
	process.env.PI_PAIR_BRIDGE_ENDPOINT = "127.0.0.1:0"; process.env.PI_PAIR_EDITOR = "VS Code 1.140";
	const problems: string[] = [];
	editor.connect({ cwd: process.cwd(), isIdle: () => true } as ExtensionContext, { version: "test", disconnected: () => {}, problem: (message) => problems.push(message) });
	assert.equal(await editor.connection, undefined); assert.equal(editor.editor, undefined);
	assert.match(problems[0], /^Your editor:/); assert.match(problems[0], /Restart Pi from your editor's Pair command/); assert.doesNotMatch(problems[0], /VS Code|Emacs|Pi Pair: Start|M-x/);
	assert.equal(editorName("composed VS Code fixture"), "your editor");
	assert.equal(reconnectEditor("unknown"), reconnectEditor());
});

test("stale and busy failures share actionable user copy without changing diagnostic errors", () => {
	for (const message of ["The Work changed; make a fresh choice.", "Plan revision changed while accepting.", "The task changed while the draft was saving."]) {
		const error = new Error(message); assert.equal(userMessage(error), changedMessage()); assert.equal(error.message, message);
	}
	for (const message of ["Finish or stop the current Pi turn before changing Work.", "Wait for Pi to finish changing this item."]) assert.equal(userMessage(message), busyMessage());
	assert.match(changedMessage(), /review it and try again/); assert.match(busyMessage(), /Wait.*Ctrl\+C.*try again/);
	assert.equal(userMessage("The selected Work no longer exists."), "This was deleted or moved. Choose it again from Home.");
	const named = editorProblem("emacs", "The connection changed."); assert.equal(userMessage(named), named);
});
