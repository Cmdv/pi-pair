const assert = require("node:assert/strict");
const vscode = require("vscode");
const { join, relative, isAbsolute } = require("node:path");

exports.run = async () => {
	const extension = vscode.extensions.getExtension("cmdv.pi-pair-vscode");
	assert.ok(extension);
	await extension.activate();
	if (process.env.PI_PAIR_SMOKE_EXTENSIONS) {
		const installed = relative(process.env.PI_PAIR_SMOKE_EXTENSIONS, extension.extensionPath);
		assert.ok(installed && !installed.startsWith("..") && !isAbsolute(installed), "load the installed VSIX, not the checkout");
	}
	const { startPairTerminal } = require(join(extension.extensionPath, "dist/editors/vscode/src/launch.js"));
	const { connectBridge } = require(join(extension.extensionPath, "dist/protocol/bridge.js"));
	assert.equal(extension.packageJSON.contributes.commands.find((command) => command.command === "piPair.start").title, "Pi Pair: Start");
	assert.ok((await vscode.commands.getCommands()).includes("piPair.start"));
	assert.equal(vscode.workspace.isTrusted, true);
	const source = await vscode.workspace.openTextDocument({ content: "const example = 1;\n", language: "typescript" });
	const sourceEditor = await vscode.window.showTextDocument(source, { viewColumn: vscode.ViewColumn.One, preview: false });
	const launches = new Map(), terminals = [];
	const window = Object.create(vscode.window);
	Object.defineProperty(window, "createTerminal", { value(options) {
		assert.deepEqual(options.location, { viewColumn: vscode.ViewColumn.Beside });
		const terminal = vscode.window.createTerminal(options);
		terminals.push(terminal);
		// Exercise native terminal creation, but never launch the user's agent/credentials in this smoke check.
		return new Proxy(terminal, { get(target, key) {
			if (key === "sendText") return (text) => assert.equal(text, "pi");
			const value = target[key];
			return typeof value === "function" ? value.bind(target) : value;
		} });
	} });
	const host = { workspace: vscode.workspace, env: vscode.env, UIKind: vscode.UIKind, ViewColumn: vscode.ViewColumn, version: vscode.version, window };
	const clients = [];
	try {
		for (let i = 0; i < 2; i++) {
			await startPairTerminal(host, launches);
			const editorTerminals = () => vscode.window.tabGroups.all.flatMap((group) => group.tabs
				.filter((tab) => tab.input instanceof vscode.TabInputTerminal)
				.map(() => group.viewColumn));
			for (let wait = 0; wait < 100 && editorTerminals().length < i + 1; wait++) await new Promise((resolve) => setTimeout(resolve, 20));
			assert.equal(editorTerminals().length, i + 1, "Pi opens in an editor tab, not the bottom terminal panel");
			assert.ok(editorTerminals().every((column) => column !== sourceEditor.viewColumn));
			assert.ok(vscode.window.visibleTextEditors.some((editor) => editor.document === source), "source stays visible beside Pi");
			const { env, cwd } = terminals[i].creationOptions;
			assert.equal(typeof cwd, "string");
			const client = await connectBridge({ endpoint: env.PI_PAIR_BRIDGE_ENDPOINT, token: env.PI_PAIR_BRIDGE_TOKEN, root: cwd });
			clients.push(client);
			assert.deepEqual(await client.send("handshake", { version: 1, coreVersion: "smoke" }), {
				version: 1, editor: `VS Code ${vscode.version}`, capabilities: [],
			});
		}
		assert.notEqual(terminals[0].creationOptions.env.PI_PAIR_BRIDGE_TOKEN, terminals[1].creationOptions.env.PI_PAIR_BRIDGE_TOKEN);
		[...launches.values()][0].dispose();
		await new Promise((resolve) => setTimeout(resolve, 20));
		await assert.rejects(clients[0].send("clear", { all: true }), /closed/i);
		assert.equal((await clients[1].send("handshake", { version: 1, coreVersion: "smoke" })).version, 1);
		require("node:fs").writeFileSync(process.env.PI_PAIR_SMOKE_RESULT, JSON.stringify({ vscode: vscode.version, platform: process.platform, installedVSIX: !!process.env.PI_PAIR_SMOKE_EXTENSIONS, terminals: 2, besideSource: true, handshake: true, isolatedCleanup: true }));
	} finally {
		for (const launch of launches.values()) launch.dispose();
		for (const client of clients) client.dispose();
		for (const terminal of terminals) terminal.dispose();
	}
};
