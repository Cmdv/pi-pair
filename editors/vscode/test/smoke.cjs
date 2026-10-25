const assert = require("node:assert/strict");
const vscode = require("vscode");
const { delimiter, join, relative, isAbsolute } = require("node:path");
const { mkdirSync, writeFileSync, readFileSync } = require("node:fs");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");

// Active editor groups can change without keyboard focus moving; inspect the isolated renderer instead.
async function renderer(expression) {
	const signal = AbortSignal.timeout(5000);
	const port = readFileSync(join(process.env.PI_PAIR_SMOKE_USER, "DevToolsActivePort"), "utf8").split("\n")[0];
	const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal })).json();
	const page = pages.find((page) => page.type === "page" && page.url.includes("workbench"));
	assert.ok(page, "find the isolated test workbench");
	const socket = new WebSocket(page.webSocketDebuggerUrl);
	try {
		await once(socket, "open", { signal });
		const reply = once(socket, "message", { signal });
		socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { returnByValue: true, expression } }));
		const message = JSON.parse((await reply)[0].data);
		assert.equal(message.id, 1); assert.ifError(message.error); assert.ifError(message.result.exceptionDetails);
		return message.result.result.value;
	} finally { socket.close(); }
}
async function assertTerminalFocus(stage, capture = false) {
	assert.deepEqual(await renderer(`(() => {
		${capture ? "globalThis.__piPairSmokeFocus = document.activeElement;" : ""}
		return { terminal: document.activeElement?.matches(".xterm-helper-textarea"),
			sameInput: document.activeElement === globalThis.__piPairSmokeFocus, windowFocused: document.hasFocus() };
	})()`), { terminal: true, sameInput: true, windowFocused: true }, stage);
}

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
	const { documentRange } = require(join(extension.extensionPath, "dist/editors/vscode/src/documents.js"));
	const { presentationMethods } = require(join(extension.extensionPath, "dist/editors/vscode/src/presentation.js"));
	assert.equal(extension.packageJSON.contributes.commands.find((command) => command.command === "piPair.start").title, "Pi Pair: Start");
	assert.ok((await vscode.commands.getCommands()).includes("piPair.start"));
	assert.equal(vscode.workspace.isTrusted, true);
	const root = vscode.workspace.workspaceFolders[0].uri.fsPath;
	const sourcePath = join(root, "example.ts"), specPath = join(root, ".pi/pi-pair/specs/flow.md"), statePath = join(root, ".pi/pi-pair/specs/flow.state.json");
	mkdirSync(join(root, ".pi/pi-pair/specs"), { recursive: true });
	for (const path of [sourcePath, specPath, statePath]) writeFileSync(path, "saved\r\n");
	const source = await vscode.workspace.openTextDocument(vscode.Uri.file(sourcePath));
	const sourceEditor = await vscode.window.showTextDocument(source, { viewColumn: vscode.ViewColumn.One, preview: false });
	await vscode.commands.executeCommand("workbench.action.focusActiveEditorGroup");
	for (let wait = 0; wait < 100 && !await renderer(`document.hasFocus() && !!document.activeElement?.closest('.monaco-editor.focused')`); wait++) await new Promise((resolve) => setTimeout(resolve, 20));
	await vscode.commands.executeCommand("type", { text: "x" });
	assert.equal(source.getText(), "xsaved\r\n", "the typing command changes an ordinary editor");
	await vscode.commands.executeCommand("undo");
	assert.equal(source.getText(), "saved\r\n"); assert.equal(source.isDirty, false);
	const launches = new Map(), terminals = [];
	const window = Object.create(vscode.window);
	Object.defineProperty(window, "createTerminal", { value(options) {
		assert.deepEqual(options.location, { viewColumn: 2 });
		assert.equal(options.strictEnv, true);
		assert.match(options.name, /Pi 0\.87\.1/);
		assert.ok(options.shellPath);
		const terminal = vscode.window.createTerminal(options);
		terminals.push(terminal);
		return terminal; // The runner supplies a credential-free Pi stub for probing and direct launch.
	} });
	const host = { ...vscode, window };
	const presentation = presentationMethods(host);
	const clients = [];
	// VS Code may rebuild PATH from a login shell instead of inheriting the runner's PATH.
	assert.ok(process.env.PI_PAIR_SMOKE_BIN);
	const pathKey = Object.keys(process.env).find((key) => key.toUpperCase() === "PATH") ?? "PATH";
	const previousPath = process.env[pathKey];
	process.env[pathKey] = `${process.env.PI_PAIR_SMOKE_BIN}${delimiter}${previousPath ?? ""}`;
	try {
		for (let i = 0; i < 2; i++) {
			await startPairTerminal(host, launches, undefined, presentation);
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
			assert.deepEqual(await client.send("handshake", { version: 2, coreVersion: "smoke" }), {
				version: 2, editor: `VS Code ${vscode.version}`, capabilities: ["open", "buffer_state", "diff", "diff_close", "note_upsert", "note_status", "note_remove", "notes_show", "show", "annotate", "present", "clear"],
			});
		}
		const spec = await vscode.workspace.openTextDocument(vscode.Uri.file(specPath));
		const state = await vscode.workspace.openTextDocument(vscode.Uri.file(statePath));
		const change = new vscode.WorkspaceEdit();
		for (const doc of [source, spec, state]) change.insert(doc.uri, new vscode.Position(0, 0), "unsaved\r\n");
		assert.equal(await vscode.workspace.applyEdit(change), true);
		assert.ok(!vscode.window.visibleTextEditors.some((editor) => editor.document === spec || editor.document === state));
		const paths = ["example.ts", ".pi/pi-pair/specs/flow.md", ".pi/pi-pair/specs/flow.state.json", "missing/new.ts"];
		const count = vscode.workspace.textDocuments.length;
		assert.deepEqual(await clients[1].send("buffer_state", { paths }), { ok: true, buffers: paths.map((path, i) => ({ path, open: i < 3, modified: i < 3 })) });
		assert.equal(vscode.workspace.textDocuments.length, count, "buffer_state never opens a document");
		terminals[1].show();
		for (let i = 0; i < 100 && !(vscode.window.tabGroups.activeTabGroup.activeTab?.input instanceof vscode.TabInputTerminal); i++) await new Promise((resolve) => setTimeout(resolve, 10));
		await assertTerminalFocus("terminal owns keyboard focus before presentation", true);
		assert.deepEqual(await clients[1].send("open", { path: "example.ts" }), { ok: true });
		await assertTerminalFocus("open preserves terminal keyboard focus");
		assert.equal(source.isDirty, true); assert.equal(source.getText(), "unsaved\r\nsaved\r\n");
		assert.equal(readFileSync(sourcePath, "utf8"), "saved\r\n");
		const reviews = [0, 1].map(() => ({ phase: "review", id: randomUUID(), request: 1, task: "3: Diffs", partial: true,
			files: [{ path: "example.ts", before: "const old = 1;\r\n", after: "const changed = 2;\r\n", requests: [1], changedSince: true }] }));
		const diffTabs = () => vscode.window.tabGroups.all.flatMap((group) => group.tabs).filter((tab) => tab.input instanceof vscode.TabInputTextDiff);
		for (let i = 0; i < 2; i++) {
			assert.deepEqual(await clients[i].send("diff", reviews[i]), { ok: true });
			await assertTerminalFocus(`diff ${i + 1} preserves terminal keyboard focus`);
		}
		assert.equal(diffTabs().length, 2);
		assert.equal(source.isDirty, true); assert.equal(source.getText(), "unsaved\r\nsaved\r\n");
		assert.equal(readFileSync(sourcePath, "utf8"), "saved\r\n");
		for (const tab of diffTabs()) {
			assert.match(tab.label, /REVIEW.*changed since.*unsaved.*partial/);
			const before = await vscode.workspace.openTextDocument(tab.input.original), after = await vscode.workspace.openTextDocument(tab.input.modified);
			assert.equal(before.getText(), reviews[0].files[0].before); assert.equal(after.getText(), reviews[0].files[0].after);
			assert.equal(before.languageId, "typescript"); assert.equal(after.languageId, "typescript");
			assert.ok(before.uri.scheme.startsWith("pi-pair-diff-"));
			await vscode.commands.executeCommand("vscode.diff", tab.input.original, tab.input.modified, tab.label, { viewColumn: sourceEditor.viewColumn, preview: false, preserveFocus: false });
			assert.equal(vscode.window.activeTextEditor?.document.uri.toString(), after.uri.toString(), "typing targets the modified snapshot");
			// WorkspaceEdit can bypass UI read-only state; exercise the normal editor typing path.
			await vscode.commands.executeCommand("type", { text: "must not write" });
			assert.equal(after.getText(), reviews[0].files[0].after, "normal typing cannot change a snapshot");
			assert.equal(before.getText(), reviews[0].files[0].before); assert.equal(after.isDirty, false);
		}
		assert.deepEqual(await clients[1].send("diff_close", { id: reviews[0].id }), { ok: true });
		assert.equal(diffTabs().length, 2, "another connection cannot close a review");
		assert.equal(documentRange(vscode, source, 1, 2).end.line, 1);
		assert.throws(() => documentRange(vscode, source, 1, 3), /Invalid source range/);
		for (const path of ["../escape", sourcePath, "example.ts/child"]) assert.equal((await clients[1].send("open", { path })).ok, false);
		for (const doc of [source, spec, state]) assert.equal(await doc.save(), true);
		assert.ok((await clients[1].send("buffer_state", { paths })).buffers.every((buffer) => !buffer.modified));
		assert.notEqual(terminals[0].creationOptions.env.PI_PAIR_BRIDGE_TOKEN, terminals[1].creationOptions.env.PI_PAIR_BRIDGE_TOKEN);
		[...launches.values()][0].dispose();
		await new Promise((resolve) => setTimeout(resolve, 20));
		await assert.rejects(clients[0].send("clear", { all: true }), /closed/i);
		assert.equal((await clients[1].send("handshake", { version: 2, coreVersion: "smoke" })).version, 2);
		assert.equal(diffTabs().length, 1, "disconnect closes only its owner's diff");
		assert.deepEqual(await clients[1].send("diff_close", { id: reviews[1].id }), { ok: true });
		assert.equal(diffTabs().length, 0);
		terminals[1].show();
		for (let wait = 0; wait < 100 && !await renderer(`document.activeElement?.matches('.xterm-helper-textarea')`); wait++) await new Promise((resolve) => setTimeout(resolve, 20));
		await assertTerminalFocus("terminal focus before notes", true);
		const note = { id: "alpha", path: "example.ts", start_line: 2, end_line: 2, kind: "note",
			note: "Full note alpha\nSecond explanation line\n[run](command:evil.command) <script>not executable</script>" };
		assert.deepEqual(await clients[1].send("present", { annotations: [note, { ...note, id: "beta", path: ".pi/pi-pair/specs/flow.md", note: "Full note beta" }] }), { ok: true });
		const owner = [...presentation.states.values()][0];
		assert.equal(owner.notes.size, 2); assert.equal(owner.selected, "alpha");
		assert.equal(owner.notes.get("alpha").source.note, note.note);
		assert.equal('thread' in owner.notes.get("alpha"), false);
		let cards;
		for (let wait = 0; wait < 100; wait++) {
			cards = await renderer(`Array.from(document.querySelectorAll('.comment-body')).filter(node => node.getBoundingClientRect().height > 0).map(node => ({ text: node.textContent.replace(/\\u00a0/g, ' '), links: Array.from(node.querySelectorAll('a')).map(a => a.getAttribute('href')) }))`);
			if (cards.some((card) => card.text.includes("Full note alpha"))) break;
			await new Promise((resolve) => setTimeout(resolve, 20));
		}
		// The shown note is a native comment: its text literal, never Markdown, links or commands.
		assert.ok(cards.some((card) => card.text.includes("Full note alpha") && card.text.includes("[run](command:evil.command) <script>") && !card.links.length), JSON.stringify(cards));
		assert.equal(vscode.workspace.getConfiguration('comments').get('openView'), 'firstFile', "presentation does not override Comments settings");
		await assertTerminalFocus("native source highlights preserve terminal input");
		const original = owner.notes;
		assert.equal((await clients[1].send("present", { annotations: [note, { ...note, id: "bad", end_line: 99999 }] })).ok, false);
		assert.equal(owner.notes, original, "bad final range retains the old batch");
		await presentation.select(owner.owner.id, "beta");
		assert.equal(owner.selected, "beta");
		assert.equal(owner.notes.get("beta").source.note, "Full note beta");
		await assertTerminalFocus("cross-file selection preserves terminal input");
		assert.deepEqual(await clients[1].send("show", { ranges: [{ path: "example.ts", start_line: 1, end_line: 1 }] }), { ok: true });
		assert.deepEqual(await clients[1].send("clear", { ids: ["beta"] }), { ok: true });
		assert.equal(owner.notes.size, 1); assert.equal(owner.shown.length, 1);
		const above = new vscode.WorkspaceEdit(); above.insert(source.uri, new vscode.Position(0, 0), "inserted\r\n");
		assert.equal(await vscode.workspace.applyEdit(above), true);
		assert.equal(owner.notes.get("alpha").source.start_line, 3, "native change events move anchors above the code");
		const replace = new vscode.WorkspaceEdit(); replace.replace(source.uri, owner.notes.get("alpha").range, "replaced code");
		assert.equal(await vscode.workspace.applyEdit(replace), true);
		assert.match(owner.notes.get("alpha").stale, /edited/);
		assert.equal(readFileSync(sourcePath, "utf8"), "unsaved\r\nsaved\r\n", "notes and anchor tracking never save the source");
		assert.deepEqual(await clients[1].send("clear", { all: true }), { ok: true });
		assert.equal(owner.notes.size, 0); assert.equal(owner.shown.length, 1);
		require("node:fs").writeFileSync(process.env.PI_PAIR_SMOKE_RESULT, JSON.stringify({ vscode: vscode.version, platform: process.platform, installedVSIX: !!process.env.PI_PAIR_SMOKE_EXTENSIONS, terminals: 2, besideSource: true, handshake: true, isolatedCleanup: true, dirtyHiddenBuffers: true, nonDestructiveOpen: true, terminalFocusPreserved: true, rangeValidation: true, readOnlyNativeDiffs: true, exactSnapshots: true, diffOwnerCleanup: true, nativeSourceHighlights: true, noNativeComments: true, atomicNotes: true, movingAndStaleAnchors: true }));
	} finally {
		if (previousPath === undefined) delete process.env[pathKey]; else process.env[pathKey] = previousPath;
		for (const launch of launches.values()) launch.dispose();
		for (const client of clients) client.dispose();
		for (const terminal of terminals) terminal.dispose();
		presentation.dispose();
	}
};
