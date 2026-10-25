const assert = require('node:assert/strict');
const vscode = require('vscode');
const { writeFileSync, readFileSync, realpathSync } = require('node:fs');
const { join } = require('node:path');
const { renderer, rectangles } = require('./placement.cjs');
const wait = async predicate => { for (let i = 0; i < 100; i++) { if (await predicate()) return; await new Promise(resolve => setTimeout(resolve, 20)); } assert.fail(`native navigator state did not become ready: ${JSON.stringify(await renderer(`({ focus: document.hasFocus(), tag: document.activeElement?.tagName, class: document.activeElement?.className })`))}`); };

exports.run = async () => {
	const extension = vscode.extensions.getExtension('cmdv.pi-pair-vscode'); await extension.activate();
	const { presentationMethods } = require(join(extension.extensionPath, 'dist/editors/vscode/src/presentation.js'));
	const { createNavigator } = require(join(extension.extensionPath, 'dist/editors/vscode/src/navigator.js'));
	const { replyInputs } = require(join(extension.extensionPath, 'dist/editors/vscode/src/reply.js'));
	const dom = expression => renderer(expression, true);
	const root = realpathSync.native(vscode.workspace.workspaceFolders[0].uri.fsPath);
	for (const name of ['a.ts', 'b.ts', 'c.ts']) writeFileSync(join(root, name), `header\nconst ${name[0]} = true;\nfooter\n`);
	const doc = await vscode.workspace.openTextDocument(join(root, 'a.ts'));
	const source = await vscode.window.showTextDocument(doc, { viewColumn: 1, preview: false });
	await vscode.commands.executeCommand('workbench.action.newGroupRight');
	const terminal = vscode.window.createTerminal({ name: 'Pi navigator fixture', shellPath: process.env.PI_PAIR_SMOKE_BIN + '/pi', location: { viewColumn: vscode.window.tabGroups.activeTabGroup.viewColumn } });
	terminal.show();
	await wait(() => vscode.window.tabGroups.all.some(group => group.tabs.some(tab => tab.input instanceof vscode.TabInputTerminal)));
	assert.ok(await terminal.processId, `terminal startup failed: ${JSON.stringify(terminal.exitStatus)}`);
	terminal.show();
	await vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup');
	await wait(() => renderer(`!!document.activeElement?.matches('.xterm-helper-textarea')`));
	await renderer(`globalThis.__pairNavigatorInput = document.activeElement; true`);
	const panels = [], window = Object.create(vscode.window);
	Object.defineProperty(window, 'createWebviewPanel', { value(...args) {
		const real = vscode.window.createWebviewPanel(...args);
		const panel = {
			real, ready: false, messages: [], receive: undefined,
			get viewColumn() { return real.viewColumn; }, get visible() { return real.visible; },
			reveal: (...args) => real.reveal(...args), dispose: () => real.dispose(),
			onDidDispose: listener => real.onDidDispose(listener), onDidChangeViewState: listener => real.onDidChangeViewState(listener),
			webview: {
				get cspSource() { return real.webview.cspSource; }, asWebviewUri: uri => real.webview.asWebviewUri(uri),
				get html() { return real.webview.html; }, set html(value) { real.webview.html = value; },
				postMessage(value) { panel.messages.push(value); return real.webview.postMessage(value); },
				onDidReceiveMessage(listener) { panel.receive = listener; return real.webview.onDidReceiveMessage(value => { if (value.action === 'ready') panel.ready = true; if (value.action === 'scroll') panel.lastScroll = value.scroll; listener(value); }); },
			},
		}; real.onDidDispose(() => { panel.disposed = true; }); panels.push(panel); return panel;
	} });
	const commands = { ...vscode.commands, async executeCommand(name, ...args) {
		const result = await vscode.commands.executeCommand(name, ...args);
		if (name.includes('EditorLayout')) console.log('Navigator layout command', name, JSON.stringify(args), JSON.stringify(result));
		return result;
	} };
	const host = { ...vscode, window, commands }, hooks = {}, store = presentationMethods(host, hooks);
	const navigator = createNavigator(host, extension.extensionUri, store, (owner, id) => replies.compose(owner, id), (owner, id, action) => replies.action(owner, id, action));
	const replies = replyInputs(host, store, (owner, id) => navigator.replyInput(owner, id));
	hooks.present = owner => navigator.reveal(owner, false); hooks.source = () => navigator.source();
	const owner = { id: 'owner-one', root, signal: new AbortController().signal }, other = { ...owner, id: 'owner-two' };
	const requests = []; let failReply = true;
	replies.connect(owner, async args => { requests.push(args); return args.phase === 'prepare' ? { ok: true, token: 'fixture-token' } : failReply ? { ok: false, error: 'Busy fixture; reply retained' } : { ok: true }; });
	const note = (id, path) => ({ id, path, start_line: 2, end_line: 2, kind: 'note', note: `Full note ${id}\n${'Wrapped explanation text '.repeat(30)}\n[not a command](command:evil) <b>plain text</b>` });
	try {
		const annotations = [note('first', 'a.ts'), note('second', 'b.ts'), note('third', 'c.ts')];
		let first = await store.methods.present({ annotations }, owner);
		const narrowRejected = !first.ok;
		if (narrowRejected) {
			assert.match(first.error, /at least 260 px/);
			assert.equal(store.states.get(owner.id).notes.size, 0, 'unsupported placement is an atomic failure');
			assert.ok((await vscode.commands.getCommands()).includes('workbench.action.closeSidebar'));
			await vscode.commands.executeCommand('workbench.action.closeSidebar');
			await wait(async () => (await rectangles()).some(group => group.terminal && group.width > 260));
			panels.length = 0; terminal.show();
			first = await store.methods.present({ annotations }, owner);
		}
		assert.deepEqual(first, { ok: true });
		await wait(() => panels[0]?.ready);
		await wait(() => renderer(`document.activeElement === globalThis.__pairNavigatorInput`));
		let groups = await rectangles();
		const upper = groups.find(g => g.text.includes('a.ts')), lower = groups.find(g => g.text.includes('Pi Pair locations')), pi = groups.find(g => g.terminal);
		assert.ok(upper && lower && pi, JSON.stringify(groups));
		assert.ok(Math.abs(upper.x - lower.x) < 2 && lower.y >= upper.bottom - 2 && pi.x >= lower.right - 2 && pi.bottom >= lower.bottom - 2);
		assert.ok(upper.height > 150 && lower.height > 100, JSON.stringify({ upper, lower, pi, layout: await vscode.commands.executeCommand('vscode.getEditorLayout') }));
		assert.match(panels[0].webview.html, /default-src 'none'/); assert.match(panels[0].webview.html, /nonce-/);
		await wait(() => dom(`document.querySelectorAll('.location').length === 3`));
		assert.deepEqual(await dom(`(() => { const note = document.getElementById('note-text'), preview = document.querySelector('.preview'); return { text: note.textContent, markup: note.querySelectorAll('a, b, script').length, wraps: document.defaultView.getComputedStyle(note).whiteSpace, fits: note.scrollWidth <= note.clientWidth, oneLine: document.defaultView.getComputedStyle(preview).whiteSpace, repeatedNotes: document.querySelectorAll('.location p').length }; })()`),
			{ text: annotations[0].note, markup: 0, wraps: 'pre-wrap', fits: true, oneLine: 'nowrap', repeatedNotes: 0 });
		assert.equal(vscode.workspace.getConfiguration('comments').get('openView'), 'firstFile');
		assert.equal(requests.length, 0, 'navigation never prepares or submits a reply automatically');
		const state = store.states.get(owner.id);
		const upsert = annotation => store.methods.note_upsert({ plan: 'flow', note: { id: annotation.id, kind: 'guidance', path: annotation.path,
			start_line: annotation.start_line, end_line: annotation.end_line, text: annotation.note, group: 1, prompt: 'Guide me', done: false } }, owner);
		for (const annotation of annotations) assert.deepEqual(await upsert(annotation), { ok: true });
		const send = async action => {
			panels.at(-1).receive({ owner: owner.id, ...action });
			await new Promise(resolve => setTimeout(resolve, 100));
		};
		await send({ action: 'next' }); await wait(() => state.selected === 'second');
		assert.equal(vscode.window.visibleTextEditors.find(editor => editor.viewColumn === source.viewColumn).document.uri.fsPath, join(root, 'b.ts'));
		await wait(() => dom(`document.getElementById('note-text').textContent.startsWith('Full note second')`));
		assert.equal('thread' in state.notes.get('second'), false);
		await wait(() => dom(`!document.querySelector('[data-action="check"]').disabled`));
		await dom(`(() => { document.querySelector('[data-action="check"]').click(); return true; })()`);
		await wait(() => dom(`document.getElementById('note-warning').textContent.includes('Busy fixture')`));
		assert.equal(requests.at(-1).phase, 'check'); assert.equal(requests.at(-1).plan, 'flow');
		await navigator.act('reply', owner.id, 'second');
		await wait(() => dom(`!document.getElementById('reply').hidden`));
		assert.equal(await dom(`['reply-send', 'reply-cancel'].every(id => { const r = document.getElementById(id).getBoundingClientRect(); return r.height > 0 && r.top >= 0 && r.bottom <= document.defaultView.innerHeight; })`), true, 'reply controls fit inside the short notes pane');
		await dom(`(() => { const text = document.getElementById('reply-text'); text.value = 'Native reply'; text.dispatchEvent(new document.defaultView.Event('input')); document.getElementById('reply-send').click(); return true; })()`);
		await wait(() => dom(`document.getElementById('reply-error').textContent.includes('Busy fixture')`));
		assert.equal(await dom(`document.getElementById('reply-text').value`), 'Native reply');
		const b = state.notes.get('second'), a = state.notes.get('first'), cNote = state.notes.get('third');
		assert.deepEqual(await upsert({ ...annotations[1], note: 'Updated B in place' }), { ok: true });
		assert.equal(state.notes.get('second'), b); assert.equal(state.notes.get('first'), a); assert.equal(state.notes.get('third'), cNote);
		await wait(() => dom(`document.getElementById('note-text').textContent === 'Updated B in place' && document.getElementById('reply-text').value === 'Native reply'`));
		const bDoc = await vscode.workspace.openTextDocument(join(root, 'b.ts'));
		const changeB = new vscode.WorkspaceEdit(); changeB.replace(bDoc.uri, new vscode.Range(1, 0, 1, bDoc.lineAt(1).text.length), 'const b = false;');
		assert.equal(await vscode.workspace.applyEdit(changeB), true);
		await wait(() => dom(`document.getElementById('note-warning').textContent.includes('may have moved') && !document.getElementById('reply-send').disabled`));
		const retiredDraft = panels.at(-1).messages.findLast(message => message.reply)?.reply.token;
		await dom(`(() => { document.getElementById('reply-text').dispatchEvent(new document.defaultView.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true; })()`);
		await wait(() => dom(`document.getElementById('reply').hidden`));
		await navigator.act('reply', owner.id, 'second');
		await wait(() => dom(`document.getElementById('reply-text').value === 'Native reply' && !document.getElementById('reply').hidden`));
		const sent = requests.length;
		panels.at(-1).receive({ action: 'replySend', draft: retiredDraft, text: 'must not redirect an old draft' });
		await new Promise(resolve => setTimeout(resolve, 50)); assert.equal(requests.length, sent);
		failReply = false;
		await dom(`(() => { document.getElementById('reply-send').click(); return true; })()`);
		await wait(() => dom(`document.getElementById('reply').hidden`));
		assert.equal(requests.at(-1).text, 'Native reply');
		assert.equal(requests.at(-1).context.unsaved, true); assert.match(requests.at(-1).context.text, /const b = false/);
		await navigator.act('keep', owner.id, 'second');
		const kept = vscode.window.tabGroups.all.flatMap(group => group.tabs).find(tab => tab.input instanceof vscode.TabInputText && tab.input.uri.fsPath === join(root, 'b.ts'));
		assert.equal(kept.isPreview, false);
		await navigator.act('next', owner.id);
		const c = await vscode.workspace.openTextDocument(join(root, 'c.ts'));
		const edit = new vscode.WorkspaceEdit(); edit.insert(c.uri, new vscode.Position(0, 0), 'unsaved\n'); assert.equal(await vscode.workspace.applyEdit(edit), true);
		assert.equal(c.isDirty, true);
		await new Promise(resolve => setTimeout(resolve, 200));
		const savedScroll = panels[0].lastScroll ?? 0;
		panels[0].dispose(); await navigator.reveal(owner.id, false);
		await wait(() => panels[1]?.ready);
		assert.equal(state.selected, 'third');
		assert.equal(panels[1].messages.findLast(message => message.type === 'locations').scroll, savedScroll);
		await navigator.act('previous', owner.id); assert.equal(state.selected, 'second');
		assert.equal(vscode.window.tabGroups.all.length, 3, 'navigation/reopen does not accumulate splits');
		await store.methods.present({ annotations: [note('other', 'a.ts')] }, other);
		assert.equal(store.states.get(other.id).notes.size, 1);
		await navigator.act('clear', owner.id);
		assert.equal(state.notes.size, 0); assert.equal(store.states.get(other.id).notes.size, 1);
		assert.ok(vscode.window.tabGroups.all.flatMap(group => group.tabs).includes(kept), 'kept tabs survive owner clear');
		assert.equal(c.isDirty, true); assert.equal(c.getText().startsWith('unsaved\n'), true);
		assert.equal(readFileSync(join(root, 'c.ts'), 'utf8'), 'header\nconst c = true;\nfooter\n');
		await vscode.workspace.getConfiguration('workbench.editor').update('enablePreview', false, vscode.ConfigurationTarget.Global);
		await store.methods.present({ annotations: [note('new', 'b.ts')] }, owner);
		await navigator.act('clear', owner.id);
		assert.ok(vscode.window.tabGroups.all.flatMap(group => group.tabs).includes(kept));
		await navigator.act('clear', other.id);
		await wait(() => panels.at(-1).disposed);
		// Two screens and native comments: only the note being looked at has its comment open.
		for (const [id, line, group, done] of [['one', 1, 1, false], ['two', 3, 2, false], ['three', 2, 2, true]]) {
			assert.deepEqual(await store.methods.note_upsert({ plan: 'flow', note: { id, kind: 'guidance', path: 'a.ts', start_line: line, end_line: line, text: `Note ${id}`, group, prompt: `Request ${group}`, done } }, owner), { ok: true });
		}
		assert.deepEqual(await store.methods.notes_show({}, owner), { ok: true });
		await wait(() => panels.at(-1)?.ready && !panels.at(-1).disposed);
		const latest = store.states.get(owner.id);
		assert.equal(latest.selected, 'three', "the latest request's first note");
		await wait(() => dom(`document.querySelectorAll('.location').length === 2 && document.querySelectorAll('.location.done').length === 1`));
		const openComments = () => renderer(`Array.from(document.querySelectorAll('.review-widget')).filter(node => node.getBoundingClientRect().height > 0).map(node => node.innerText).join('\\n')`);
		await wait(async () => { const text = await openComments(); return text.includes('Note three') && !text.includes('Note two') && !text.includes('Note one'); });
		await send({ action: 'next' }); await wait(() => latest.selected === 'two');
		await wait(async () => { const text = await openComments(); return text.includes('Note two') && !text.includes('Note three'); });
		await send({ action: 'requests' });
		await wait(() => dom(`document.body.classList.contains('requests') && document.querySelectorAll('.request').length === 2 && document.querySelectorAll('.request.done').length === 0`));
		await send({ action: 'previous' }); await send({ action: 'open', group: 1 }); await wait(() => latest.selected === 'one');
		await wait(() => dom(`!document.body.classList.contains('requests') && document.querySelectorAll('.location').length === 1`));
		await wait(async () => { const text = await openComments(); return text.includes('Note one') && !text.includes('Note two'); });
		await navigator.act('clear', owner.id);
		await wait(async () => !(await openComments()).includes('Note'));
		writeFileSync(process.env.PI_PAIR_SMOKE_RESULT, JSON.stringify({ requestScreens: true, nativeComments: true, vscode: vscode.version, platform: process.platform, threeAreaLayout: true, localScriptReady: true, terminalFocusPreserved: true, crossFileNotes: true, v2NoteIdentity: true, editedNoteReply: true, inlineCheckWarning: true, wrappedInertNote: true, oneLineLocations: true, replyDraftRetained: true, replyControlsVisible: true, emptyPaneClosed: true, noSplitAccumulation: true, pinnedDirtyPreexistingTabsPreserved: true, hideReopenSelectionAndScroll: true, previewDisabledRespected: true, ownerOnlyClear: true, narrowRejected }));
	} finally { replies.dispose(); navigator.dispose(); store.dispose(); terminal.dispose(); }
};
