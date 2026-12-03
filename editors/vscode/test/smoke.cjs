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
	assert.deepEqual((await vscode.commands.getCommands()).filter((command) => command.startsWith("piPair.")).sort(), ["piPair.dismissShow", "piPair.focus", "piPair.start"]);
	assert.deepEqual(extension.packageJSON.activationEvents, ["onStartupFinished"]);
	assert.deepEqual(extension.packageJSON.contributes.commands.map((command) => command.command).sort(), ["piPair.dismissShow", "piPair.focus", "piPair.start"]);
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
		assert.equal(options.env.TERM_PROGRAM, "vscode");
		assert.equal(options.env.COLORTERM, "truecolor");
		assert.match(options.name, /Pi 1\.3\.0/);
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
			assert.deepEqual(await client.send("handshake", { version: 1, coreVersion: "smoke" }), {
				version: 1, editor: `VS Code ${vscode.version}`, capabilities: ["open", "open_location", "buffer_state", "diff", "diff_close", "show", "clear"],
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
			const tab = diffTabs().at(-1);
			assert.ok(tab);
			assert.equal(tab.isPreview, false, "reviews do not reuse a source preview tab");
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
		assert.equal((await clients[1].send("handshake", { version: 1, coreVersion: "smoke" })).version, 1);
		assert.equal(diffTabs().length, 1, "disconnect closes only its owner's diff");
		assert.deepEqual(await clients[1].send("diff_close", { id: reviews[1].id }), { ok: true });
		assert.equal(diffTabs().length, 0);
		// Reproduce Esc out of review when the left group contains only a clean source preview.
		terminals[1].show();
		await assertTerminalFocus("terminal focus before review split cleanup", true);
		// Previously dirty documents stay pinned after saving; use a fresh file to exercise a real preview.
		const priorPath = join(root, "prior.ts"); writeFileSync(priorPath, "prior source\r\n");
		const prior = await vscode.workspace.openTextDocument(vscode.Uri.file(priorPath));
		await vscode.window.showTextDocument(prior, { viewColumn: sourceEditor.viewColumn, preview: true, preserveFocus: true });
		const sourceGroup = () => vscode.window.tabGroups.all.find(group => group.viewColumn === sourceEditor.viewColumn);
		const priorSource = () => sourceGroup()?.tabs.find(tab => tab.input instanceof vscode.TabInputText && tab.input.uri.toString() === prior.uri.toString());
		assert.equal(priorSource()?.isPreview, true);
		await vscode.window.tabGroups.close(sourceGroup().tabs.filter(tab => tab !== priorSource()), true);
		const groupsBeforeReview = vscode.window.tabGroups.all.length;
		for (let i = 0; i < 3; i++) {
			const review = { ...reviews[1], id: randomUUID() };
			assert.deepEqual(await clients[1].send("diff", review), { ok: true });
			assert.ok(priorSource(), "opening a diff keeps the prior source preview");
			assert.deepEqual(await clients[1].send("diff_close", { id: review.id }), { ok: true });
			// The tab-close acknowledgement can arrive before VS Code's visible-editor event.
			for (let wait = 0; wait < 100 && !vscode.window.visibleTextEditors.some(editor => editor.document === prior); wait++) await new Promise(resolve => setTimeout(resolve, 20));
			assert.equal(diffTabs().length, 0);
			assert.equal(vscode.window.tabGroups.all.length, groupsBeforeReview, "closing a diff cannot make Pair full screen");
			assert.equal(sourceGroup().tabs.length, 1);
			assert.equal(priorSource()?.isPreview, true, "the original file remains unpinned");
			assert.ok(vscode.window.visibleTextEditors.some(editor => editor.document === prior));
			await assertTerminalFocus(`review close ${i + 1} preserves terminal input`);
		}
		terminals[1].show();
		for (let wait = 0; wait < 100 && !await renderer(`document.activeElement?.matches('.xterm-helper-textarea')`); wait++) await new Promise((resolve) => setTimeout(resolve, 20));
		await assertTerminalFocus("terminal focus before source highlights", true);
		for (const method of ["annotate", "present", "note_upsert", "note_status", "note_remove", "notes_show", "reply_enable"]) {
			assert.deepEqual(await clients[1].send(method, {}), { ok: false, error: "Unsupported bridge method. Update Pair and your editor integration, then restart Pi from your editor's Pair command." });
		}
		const location = { path: "example.ts", start_line: 2, end_line: 2 };
		assert.deepEqual(await clients[1].send("show", { ranges: [location, { path: ".pi/pi-pair/specs/flow.md", start_line: 1, end_line: 1 }] }), { ok: true });
		const owner = [...presentation.states.values()][0];
		assert.equal(owner.shown.length, 2);
		assert.equal("notes" in owner, false);
		assert.equal(await renderer(`Array.from(document.querySelectorAll('.comment-body')).some(node => node.getBoundingClientRect().height > 0)`), false);
		await assertTerminalFocus("native source highlights preserve terminal input");
		const original = owner.shown;
		assert.equal((await clients[1].send("show", { ranges: [location, { ...location, end_line: 99999 }] })).ok, false);
		assert.equal(owner.shown, original, "bad final range retains the old batch");
		assert.deepEqual(await clients[1].send("open_location", { path: ".pi/pi-pair/specs/flow.md", start_line: 2, end_line: 2 }), { ok: true });
		assert.equal(vscode.window.activeTextEditor.document.uri.toString(), spec.uri.toString());
		for (let wait = 0; wait < 100 && !await renderer(`!!document.activeElement?.closest('.monaco-editor.focused')`); wait++) await new Promise((resolve) => setTimeout(resolve, 20));
		assert.equal(await renderer(`!!document.activeElement?.closest('.monaco-editor.focused')`), true, "explicit source navigation transfers keyboard focus");
		assert.equal(spec.getText(), "unsaved\r\nsaved\r\n");
		const above = new vscode.WorkspaceEdit(); above.insert(source.uri, new vscode.Position(0, 0), "inserted\r\n");
		assert.equal(await vscode.workspace.applyEdit(above), true);
		assert.equal(owner.shown[0].source.start_line, 3, "native change events move anchors above the code");
		const replace = new vscode.WorkspaceEdit(); replace.replace(source.uri, owner.shown[0].range, "replaced code");
		assert.equal(await vscode.workspace.applyEdit(replace), true);
		assert.match(owner.shown[0].stale, /edited/);
		assert.equal(readFileSync(sourcePath, "utf8"), "unsaved\r\nsaved\r\n", "highlights and anchor tracking never save the source");
		assert.equal((await clients[1].send("clear", { ids: ["obsolete-note"] })).ok, false);
		assert.equal(owner.shown.length, 2);
		assert.deepEqual(await clients[1].send("clear", { all: true }), { ok: true });
		assert.equal(owner.shown.length, 0);
		require("node:fs").writeFileSync(process.env.PI_PAIR_SMOKE_RESULT, JSON.stringify({ vscode: vscode.version, platform: process.platform, installedVSIX: !!process.env.PI_PAIR_SMOKE_EXTENSIONS, terminals: 2, besideSource: true, handshake: true, isolatedCleanup: true, dirtyHiddenBuffers: true, nonDestructiveOpen: true, terminalFocusPreserved: true, explicitSourceFocus: true, rangeValidation: true, readOnlyNativeDiffs: true, exactSnapshots: true, diffOwnerCleanup: true, diffClosePreservesSourceSplit: true, nativeSourceHighlights: true, noNativeComments: true, noLegacyFrontendMethods: true, atomicHighlights: true, movingAndStaleAnchors: true }));
	} finally {
		if (previousPath === undefined) delete process.env[pathKey]; else process.env[pathKey] = previousPath;
		for (const launch of launches.values()) launch.dispose();
		for (const client of clients) client.dispose();
		for (const terminal of terminals) terminal.dispose();
		presentation.dispose();
	}
};
