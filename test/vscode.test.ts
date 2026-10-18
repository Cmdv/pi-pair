import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { startPairTerminal } from "../editors/vscode/src/launch.ts";
import { connectBridge } from "../protocol/bridge.ts";
import { handshake } from "../src/adapter.ts";

test("VS Code launch requires trust/local files, asks for a multi-root folder and scopes env to one fresh terminal", async (t) => {
	const root = realpathSync.native(mkdtempSync(join(tmpdir(), "pair-vscode-launch-")));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const terminals: any[] = [], choices: any[] = [];
	let selected = 1, trusted = true, remote: string | undefined, web = false;
	let folders = ["one", "two"].map((name) => ({ name, uri: { scheme: "file", fsPath: root } }));
	const vscode = {
		version: "fixture", UIKind: { Web: 2 }, ViewColumn: { Beside: -2 },
		env: { get remoteName() { return remote; }, get uiKind() { return web ? 2 : 1; } },
		workspace: { get isTrusted() { return trusted; }, get workspaceFolders() { return folders; } },
		window: {
			showQuickPick: async (items: any[]) => { choices.push(items); return items[selected]; },
			showWarningMessage() {},
			createTerminal(options: any) {
				const terminal = { options, sent: [] as unknown[], show() {}, sendText(...args: unknown[]) { this.sent.push(args); } };
				terminals.push(terminal); return terminal;
			},
		},
	} as unknown as Parameters<typeof startPairTerminal>[0];
	const launches = new Map<any, { dispose(): void }>();
	t.after(() => { for (const launch of launches.values()) launch.dispose(); });
	trusted = false;
	await assert.rejects(startPairTerminal(vscode, launches), /trust/i);
	trusted = true; remote = "ssh-remote";
	await assert.rejects(startPairTerminal(vscode, launches), /local desktop/i);
	remote = undefined; web = true;
	await assert.rejects(startPairTerminal(vscode, launches), /local desktop/i);
	web = false;
	assert.equal(terminals.length, 0);
	selected = -1;
	await startPairTerminal(vscode, launches);
	assert.equal(terminals.length, 0); // Cancel never creates a listener/terminal.
	selected = 1;
	await startPairTerminal(vscode, launches);
	const terminal = terminals[0], env = terminal.options.env;
	assert.equal(choices.at(-1)[1].folder.name, "two");
	assert.equal(terminal.options.cwd, root);
	assert.equal(terminal.options.isTransient, true);
	assert.deepEqual(terminal.options.location, { viewColumn: vscode.ViewColumn.Beside });
	assert.deepEqual(terminal.sent, [["pi", true]]); // The backend opens Pair after connecting; no startup text can fall through to a model.
	assert.deepEqual(Object.keys(env).sort(), ["PI_PAIR_BRIDGE_ENDPOINT", "PI_PAIR_BRIDGE_TOKEN", "PI_PAIR_EDITOR"]);
	assert.equal(env.PI_PAIR_EDITOR, null); // Do not inherit an RPC editor into this launch.
	assert.equal(process.env.PI_PAIR_BRIDGE_TOKEN, undefined);
	const client = await connectBridge({ endpoint: env.PI_PAIR_BRIDGE_ENDPOINT, token: env.PI_PAIR_BRIDGE_TOKEN, root });
	t.after(() => client.dispose());
	assert.deepEqual(await handshake(client.send, "test"), { capabilities: new Set(), showWhenOff: false });
	launches.get(terminal)!.dispose();
	await new Promise((resolve) => setTimeout(resolve, 10));
	await assert.rejects(client.send("clear", { all: true }), /closed/i);
	folders = [];
	await assert.rejects(startPairTerminal(vscode, launches), /workspace folder/i);
});
