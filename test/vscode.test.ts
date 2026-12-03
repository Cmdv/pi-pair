import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { promptOptionAsMeta, startPairTerminal } from "../editors/vscode/src/launch.ts";
import { launchEnvironment } from "../editors/vscode/src/executable.ts";
import { connectBridge } from "../protocol/bridge.ts";
import { handshake } from "../src/integrations/editor/adapter.ts";
import { piExecutable } from "./fixtures/pi-executable.ts";
import { presentationHost } from "./fixtures/vscode-presentation.ts";

test("VS Code sends distinct Shift+Esc only to Pair terminals, leaving plain Escape alone", () => {
	const manifest = JSON.parse(readFileSync(new URL("../editors/vscode/package.json", import.meta.url), "utf8"));
	const key = manifest.contributes.keybindings.find((binding: any) => binding.key === "shift+escape");
	assert.equal(key.command, "workbench.action.terminal.sendSequence");
	assert.equal(key.args.text, "\x1b[27;2u");
	assert.equal(key.when, "terminalFocus && piPair.terminal && !terminalFindVisible");
	assert.ok(!manifest.contributes.keybindings.some((binding: any) => binding.key === "escape" && binding.when.includes("terminalFocus") && !binding.when.includes("!terminalFocus")));
});

function fixture(t: TestContext) {
	const root = realpathSync.native(mkdtempSync(join(tmpdir(), "pair-vscode-launch-")));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const original = { ...process.env };
	for (const key of Object.keys(process.env)) if (/^(PATH|COLORTERM|TERM_PROGRAM|PI_PAIR_EDITOR|PI_PAIR_BRIDGE_ENDPOINT|PI_PAIR_BRIDGE_TOKEN)$/i.test(key)) delete process.env[key];
	process.env.PATH = root;
	t.after(() => { for (const key of Object.keys(process.env)) delete process.env[key]; Object.assign(process.env, original); });
	const terminals: any[] = [], choices: any[] = [], errors: string[] = [], warnings: string[] = [], shown: any[] = [], commands: string[] = [], links: unknown[] = [];
	const source = { document: { uri: { scheme: "file", fsPath: join(root, "source.ts") } }, viewColumn: 2, selection: {} };
	const state = {
		selected: 1, trusted: true, remote: undefined as string | undefined, web: false, column: 4,
		folders: ["one", "two"].map((name) => ({ name, uri: { scheme: "file", fsPath: root } })),
		actions: [] as (string | undefined)[], warningActions: [] as (string | undefined)[], selectedExecutable: undefined as string | undefined,
		onError() {}, onPick() {}, onGroup() {},
	};
	const base = presentationHost().host;
	const layouts: unknown[] = [];
	const host = {
		...base,
		version: "fixture", UIKind: { Web: 2 }, Uri: { parse: (value: string) => value },
		env: { get remoteName() { return state.remote; }, get uiKind() { return state.web ? 2 : 1; }, async openExternal(uri: unknown) { links.push(uri); return true; } },
		workspace: { ...base.workspace, get isTrusted() { return state.trusted; }, get workspaceFolders() { return state.folders; } },
		commands: { async executeCommand(command: string, ...args: unknown[]) {
			commands.push(command);
			if (command === "workbench.action.newGroupRight") { state.column++; state.onGroup(); }
			if (command === "vscode.getEditorLayout") return { orientation: 0, groups: [{ size: 100 }, { size: 600 }, { size: 400 }] };
			if (command === "vscode.setEditorLayout") layouts.push(args[0]);
		} },
		window: {
			...base.window,
			activeTextEditor: undefined, visibleTextEditors: [source],
			tabGroups: { ...base.window.tabGroups, get activeTabGroup() { return { viewColumn: state.column }; } },
			async showTextDocument(document: unknown, options: any) { shown.push({ document, options }); state.column = options.viewColumn; },
			showQuickPick: async (items: any[]) => { choices.push(items); return items[state.selected]; },
			async showErrorMessage(message: string) { errors.push(message); state.onError(); return state.actions.shift(); },
			async showOpenDialog() { state.onPick(); return state.selectedExecutable ? [{ scheme: "file", fsPath: state.selectedExecutable }] : undefined; },
			async showWarningMessage(message: string) { warnings.push(message); return state.warningActions.shift(); },
			createTerminal(options: any) {
				const terminal = { options, show() {}, sendText() { assert.fail("never inject terminal input"); } };
				terminals.push(terminal); return terminal;
			},
		},
	} as unknown as Parameters<typeof startPairTerminal>[0];
	const launches = new Map<any, { dispose(): void }>();
	t.after(() => { for (const launch of launches.values()) launch.dispose(); });
	return { root, host, launches, terminals, choices, errors, warnings, shown, commands, layouts, links, state };
}

test("VS Code launch requires trust/local files, probes Pi and scopes a direct editor-terminal launch", async (t) => {
	const f = fixture(t), { state, host, launches, terminals } = f;
	const executable = piExecutable(f.root);
	state.trusted = false;
	await assert.rejects(startPairTerminal(host, launches), /trust/i);
	state.trusted = true; state.remote = "ssh-remote";
	await assert.rejects(startPairTerminal(host, launches), /local desktop/i);
	state.remote = undefined; state.web = true;
	await assert.rejects(startPairTerminal(host, launches), /local desktop/i);
	state.web = false;
	assert.equal(terminals.length, 0);
	state.selected = -1;
	await startPairTerminal(host, launches);
	assert.equal(terminals.length, 0);
	state.selected = 1;
	process.env.PI_PAIR_EDITOR = "inherited-rpc";
	process.env.PI_PAIR_BRIDGE_TOKEN = "inherited-token";
	await startPairTerminal(host, launches);
	const terminal = terminals[0], { env } = terminal.options;
	assert.equal(f.choices.at(-1)[1].folder.name, "two");
	assert.equal(terminal.options.cwd, f.root);
	assert.equal(terminal.options.isTransient, true);
	assert.match(terminal.options.name, /Pi 0\.87\.1/);
	assert.equal(terminal.options.strictEnv, true);
	assert.deepEqual(terminal.options.location, { viewColumn: 3 }, "opens right of the source, not beside active terminal group 4");
	assert.equal(f.shown.length, 1);
	assert.deepEqual(f.commands, ["workbench.action.newGroupRight", "vscode.getEditorLayout", "vscode.setEditorLayout"]);
	assert.deepEqual(f.layouts, [{ orientation: 0, groups: [{ size: 100 }, { size: 650 }, { size: 350 }] }], "the fresh terminal column takes 35% of its split");
	assert.ok(terminal.options.shellPath);
	if (process.platform !== "win32") {
		assert.equal(terminal.options.shellPath, executable);
		assert.deepEqual(terminal.options.shellArgs, ["--pair"]);
	}
	assert.equal(env.PATH, f.root);
	assert.equal(env.TERM_PROGRAM, "vscode", "strictEnv must identify the actual terminal without shell startup files");
	assert.equal(env.COLORTERM, "truecolor", "header gradients must not be quantized to a few 256-colour bands");
	assert.equal(env.PI_PAIR_EDITOR, undefined);
	assert.notEqual(env.PI_PAIR_BRIDGE_TOKEN, "inherited-token");
	assert.equal(process.env.PI_PAIR_BRIDGE_TOKEN, "inherited-token");
	const client = await connectBridge({ endpoint: env.PI_PAIR_BRIDGE_ENDPOINT, token: env.PI_PAIR_BRIDGE_TOKEN, root: f.root });
	t.after(() => client.dispose());
	assert.deepEqual(await handshake(client.send, "test"), { editor: "VS Code fixture", capabilities: new Set(["open", "open_location", "buffer_state", "diff", "diff_close", "show", "clear"]) });
	launches.get(terminal)!.dispose();
	await new Promise((resolve) => setTimeout(resolve, 10));
	await assert.rejects(client.send("clear", { all: true }), /closed/i);
	state.folders = [];
	await assert.rejects(startPairTerminal(host, launches), /workspace folder/i);
});

test("VS Code launch replaces outer-terminal hints but preserves explicit Pi capability overrides", (t) => {
	fixture(t);
	process.env.TERM_PROGRAM = "Apple_Terminal";
	process.env.COLORTERM = "8bit";
	process.env.PI_TRUE_COLOR = "0";
	const env = launchEnvironment();
	assert.equal(env.TERM_PROGRAM, "vscode");
	assert.equal(env.COLORTERM, "truecolor");
	assert.equal(env.PI_TRUE_COLOR, "0");
	assert.equal(process.env.TERM_PROGRAM, "Apple_Terminal", "do not mutate the extension host's environment");
	assert.equal(process.env.COLORTERM, "8bit");
});

test("VS Code missing Pi offers official guidance, executable selection and Retry without opening a broken terminal", async (t) => {
	const f = fixture(t);
	f.state.actions = ["Installation guide", "Retry", "Select executable…"];
	const installed = join(f.root, "selected installation"); mkdirSync(installed);
	f.state.selectedExecutable = piExecutable(installed);
	await startPairTerminal(f.host, f.launches);
	assert.equal(f.errors.length, 3);
	assert.ok(f.errors.every((error) => /not found.*PATH/i.test(error)));
	assert.deepEqual(f.links, ["https://pi.dev/docs/latest/quickstart"]);
	assert.equal(f.terminals.length, 1);
	assert.equal(f.commands.filter((command) => command === "workbench.action.newGroupRight").length, 1, "setup dialogs never rearrange editor groups");
});

test("VS Code Pi execution failure is distinct from missing Pi and can be retried after repair", async (t) => {
	const f = fixture(t);
	piExecutable(f.root, "process.exit(1);");
	f.state.actions = ["Retry"];
	f.state.onError = () => { assert.equal(f.terminals.length, 0); piExecutable(f.root); };
	await startPairTerminal(f.host, f.launches);
	assert.match(f.errors[0], /Pi\/interpreter execution failed/i);
	assert.equal(f.terminals.length, 1);
});

test("VS Code missing-backend Retry opens a fresh terminal, but a late warning never replaces a connected or disposed session", async (t) => {
	const f = fixture(t);
	piExecutable(f.root);
	const callbacks: (() => void)[] = [];
	const schedule = globalThis.setTimeout;
	t.mock.method(globalThis, "setTimeout", (callback: () => void, delay?: number, ...args: unknown[]) => {
		if (delay === 15000) { callbacks.push(callback); return schedule(() => {}, 60000); }
		return schedule(callback, delay, ...args);
	});
	await startPairTerminal(f.host, f.launches);
	f.state.warningActions.push("Retry");
	callbacks[0]();
	for (let i = 0; i < 100 && f.terminals.length < 2; i++) await new Promise((resolve) => schedule(resolve, 10));
	assert.equal(f.terminals.length, 2);
	assert.match(f.warnings[0], /verified.*backend has not connected/i);
	assert.notEqual(f.terminals[0].options.env.PI_PAIR_BRIDGE_TOKEN, f.terminals[1].options.env.PI_PAIR_BRIDGE_TOKEN);
	const { env } = f.terminals[1].options;
	const client = await connectBridge({ endpoint: env.PI_PAIR_BRIDGE_ENDPOINT, token: env.PI_PAIR_BRIDGE_TOKEN, root: f.root });
	t.after(() => client.dispose());
	await handshake(client.send, "test");
	f.state.warningActions.push("Retry");
	callbacks[1]();
	await new Promise((resolve) => schedule(resolve, 10));
	assert.equal(f.terminals.length, 2, "a successful handshake takes precedence over a stale Retry");
	f.launches.get(f.terminals[0])!.dispose();
	f.state.warningActions.push("Retry");
	callbacks[0]();
	await new Promise((resolve) => schedule(resolve, 10));
	assert.equal(f.terminals.length, 2, "a disposed launch cannot be resurrected by a late Retry");
});

test("VS Code cancelled setup and late trust/disposal changes never launch an agent", async (t) => {
	for (const mode of ["cancel", "trust", "dispose", "group-dispose"] as const) await t.test(mode, async (t) => {
		const f = fixture(t), lifetime = new AbortController();
		f.state.actions = ["Select executable…"];
		if (mode === "trust") f.state.onPick = () => { f.state.trusted = false; };
		if (mode === "dispose") f.state.onPick = () => lifetime.abort();
		if (mode === "group-dispose") { piExecutable(f.root); f.state.onGroup = () => lifetime.abort(); }
		else {
			const installed = join(f.root, "installed"); mkdirSync(installed);
			if (mode !== "cancel") f.state.selectedExecutable = piExecutable(installed);
		}
		const launch = startPairTerminal(f.host, f.launches, lifetime.signal);
		if (mode === "cancel") await launch;
		else await assert.rejects(launch, /trust|abort/i);
		assert.equal(f.terminals.length, 0);
		assert.equal(f.launches.size, 0);
	});
});

test("macOS Option-as-Meta is offered at start and applied only on explicit consent", async () => {
	const infos: string[] = [], updates: unknown[][] = [], saved = new Map<string, unknown>();
	let setting: unknown, answer: string | undefined;
	const host = {
		ConfigurationTarget: { Global: 1 },
		workspace: { getConfiguration: (section: string) => ({
			get: (key: string) => { assert.equal(`${section}.${key}`, "terminal.integrated.macOptionIsMeta"); return setting; },
			update: async (key: string, value: unknown, target: unknown) => { updates.push([key, value, target]); },
		}) },
		window: { showInformationMessage: async (message: string) => { infos.push(message); return answer; } },
	} as unknown as Parameters<typeof promptOptionAsMeta>[0];
	const memento = { get: (key: string) => saved.get(key), update: async (key: string, value: unknown) => { saved.set(key, value); } } as unknown as Parameters<typeof promptOptionAsMeta>[1];
	await promptOptionAsMeta(host, memento, "linux"); // Other platforms have real Alt keys; never prompt.
	setting = true; answer = "Enable";
	await promptOptionAsMeta(host, memento, "darwin"); // Already configured: silent.
	assert.deepEqual([infos, updates, [...saved]], [[], [], []]);
	setting = false; answer = undefined;
	await promptOptionAsMeta(host, memento, "darwin"); // Dismissed toast: no change, may ask again later.
	assert.equal(infos.length, 1); assert.deepEqual(updates, []); assert.equal(saved.size, 0);
	answer = "Don't ask again";
	await promptOptionAsMeta(host, memento, "darwin");
	assert.equal(infos.length, 2); assert.deepEqual(updates, []); assert.equal(saved.size, 1);
	answer = "Enable";
	await promptOptionAsMeta(host, memento, "darwin"); // The refusal sticks across starts.
	assert.equal(infos.length, 2);
	saved.clear();
	await promptOptionAsMeta(host, memento, "darwin");
	assert.match(infos[2], /Option as Meta/);
	assert.deepEqual(updates, [["macOptionIsMeta", true, 1]]); assert.equal(saved.size, 0);
});
