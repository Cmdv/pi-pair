import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type * as VSCode from "vscode";
import { activateCompanion } from "../editors/vscode/src/companion.ts";
import { connectBridge } from "../protocol/bridge.ts";
import { piExecutable } from "./fixtures/pi-executable.ts";
import { presentationHost } from "./fixtures/vscode-presentation.ts";

const capabilities = ["open", "open_location", "buffer_state", "diff", "diff_close", "show", "clear"];

function fixture(t: TestContext) {
	const root = realpathSync.native(mkdtempSync(join(tmpdir(), "pair-vscode-activation-")));
	const prior = { ...process.env };
	process.env.PATH = root; piExecutable(root); writeFileSync(join(root, "a.ts"), "source\n");
	const f = presentationHost(), commands = new Map<string, (...args: any[]) => any>(), subscriptions: VSCode.Disposable[] = [];
	const terminals: any[] = [], errors: string[] = [], active = new Set<() => void>(), closed = new Set<(terminal: any) => void>();
	const state = { terminal: undefined as any, column: 1 };
	const subscribe = <T>(listeners: Set<T>, listener: T) => { listeners.add(listener); return { dispose: () => { listeners.delete(listener); } }; };
	const forbidden = () => { assert.fail("the companion must not construct a second Pair frontend"); };
	const host = {
		...f.host, version: "fixture", UIKind: { Web: 2 }, env: { uiKind: 1 },
		comments: { createCommentController: forbidden },
		commands: {
			registerCommand(id: string, action: (...args: any[]) => any) { assert.equal(commands.has(id), false); commands.set(id, action); return { dispose: () => { commands.delete(id); } }; },
			async executeCommand(name: string, ...args: any[]) {
				if (name === "workbench.action.newGroupRight") { state.column++; return; }
				if (name === "vscode.getEditorLayout") return { orientation: 0, groups: [{ size: 700 }, { size: 300 }] };
				if (name === "vscode.setEditorLayout") return;
				return f.host.commands.executeCommand(name, ...args);
			},
		},
		workspace: { ...f.host.workspace, workspaceFolders: [{ name: "fixture", uri: f.host.Uri.file(root) }],
			getConfiguration: () => ({ get: (key: string) => key === "useInlineViewWhenSpaceIsLimited" ? false : key === "wordWrap" ? "on" : true }),
		},
		window: {
			...f.host.window, get activeTerminal() { return state.terminal; },
			createWebviewPanel: forbidden, registerWebviewPanelSerializer: forbidden, createInputBox: forbidden,
			tabGroups: { ...f.host.window.tabGroups, get activeTabGroup() { return { viewColumn: state.column }; } },
			onDidChangeActiveTerminal: (listener: () => void) => subscribe(active, listener),
			onDidCloseTerminal: (listener: (terminal: any) => void) => subscribe(closed, listener),
			async showErrorMessage(message: string) { errors.push(message); },
			createTerminal(options: any) {
				const terminal = { options, draft: "keep my draft", show() { state.terminal = terminal; for (const listener of active) listener(); },
					sendText: forbidden, dispose: forbidden };
				terminals.push(terminal); return terminal;
			},
		},
	} as unknown as typeof VSCode;
	const context = { subscriptions, globalState: { get() {}, async update() {} } } as unknown as VSCode.ExtensionContext;
	t.after(() => {
		for (const item of subscriptions) item.dispose();
		for (const key of Object.keys(process.env)) delete process.env[key]; Object.assign(process.env, prior);
		rmSync(root, { recursive: true, force: true });
	});
	return { ...f, root, host, context, commands, subscriptions, terminals, errors, active, closed, activationState: state };
}

test("VS Code activation and manifest expose launch/highlight dismissal, never locations, comments or reply input", (t) => {
	const f = fixture(t); activateCompanion(f.host, f.context);
	assert.deepEqual([...f.commands.keys()].sort(), ["piPair.dismissShow", "piPair.focus", "piPair.start"]);
	const manifest = JSON.parse(readFileSync(new URL("../editors/vscode/package.json", import.meta.url), "utf8"));
	assert.deepEqual(manifest.activationEvents, ["onStartupFinished"]);
	assert.deepEqual(manifest.contributes.commands.map((command: any) => command.command).sort(), [...f.commands.keys()].sort());
	assert.doesNotMatch(JSON.stringify(manifest.contributes), /locations|comment|reply|webview/i);
	assert.equal(f.threads.length, 0); assert.deepEqual(f.errors, []);
	for (const item of f.subscriptions) item.dispose();
	assert.equal(f.commands.size, 0); assert.equal(f.active.size, 0); assert.equal(f.closed.size, 0);
});

test("actual VS Code activation launches owned bridges; terminal closure and reload never touch other sessions or drafts", { timeout: 10000 }, async (t) => {
	const f = fixture(t); activateCompanion(f.host, f.context);
	const clients: Awaited<ReturnType<typeof connectBridge>>[] = [];
	t.after(() => { for (const client of clients) client.dispose(); });
	for (let i = 0; i < 2; i++) {
		await f.commands.get("piPair.start")!();
		assert.equal(f.terminals.length, i + 1); assert.deepEqual(f.errors, []);
		const { env } = f.terminals[i].options;
		const client = await connectBridge({ endpoint: env.PI_PAIR_BRIDGE_ENDPOINT, token: env.PI_PAIR_BRIDGE_TOKEN, root: f.root }); clients.push(client);
		assert.deepEqual((await client.send("handshake", { version: 1, coreVersion: "test" }) as any).capabilities, capabilities);
	}
	assert.equal(f.contexts.get("piPair.terminal"), true); assert.equal(f.contexts.get("piPair.running"), true);
	// Focus Pair only moves focus back to the newest Pair terminal; it sends Pair nothing.
	f.activationState.terminal = undefined; f.commands.get("piPair.focus")!(); assert.equal(f.activationState.terminal, f.terminals[1]); assert.deepEqual(f.errors, []);
	for (const method of ["annotate", "present", "note_upsert", "notes_show", "reply_enable"]) {
		assert.deepEqual(await clients[1].send(method, {}), { ok: false, error: "Unsupported bridge method. Update Pair and your editor integration, then restart Pi from your editor's Pair command." });
	}
	for (const listener of f.closed) listener(f.terminals[0]);
	await assert.rejects(clients[0].send("clear", { all: true }), /closed/);
	assert.deepEqual(await clients[1].send("clear", { all: true }), { ok: true });
	f.activationState.terminal = { unrelated: true }; for (const listener of f.active) listener();
	assert.equal(f.contexts.get("piPair.terminal"), false);
	for (const item of f.subscriptions) item.dispose();
	await assert.rejects(clients[1].send("clear", { all: true }), /closed/);
	assert.deepEqual(f.terminals.map((terminal) => terminal.draft), ["keep my draft", "keep my draft"]);
});
