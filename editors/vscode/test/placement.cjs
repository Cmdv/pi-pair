const assert = require('node:assert/strict');
const vscode = require('vscode');
const { writeFileSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const { once, on } = require('node:events');

async function renderer(expression, webview = false) {
	const signal = AbortSignal.timeout(5000);
	const port = readFileSync(join(process.env.PI_PAIR_SMOKE_USER, 'DevToolsActivePort'), 'utf8').split('\n')[0];
	const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal })).json();
	const page = pages.find(page => page.type === 'page' && page.url.includes('workbench'));
	const socket = new WebSocket(page.webSocketDebuggerUrl);
	try {
		await once(socket, 'open', { signal });
		let command = 0;
		const call = async (method, params = {}, sessionId) => {
			const id = ++command, messages = on(socket, 'message', { signal });
			try {
				socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
				for await (const [event] of messages) {
					const reply = JSON.parse(event.data);
					if (reply.id !== id) continue;
					assert.ifError(reply.error); return reply.result;
				}
			} finally { await messages.return(); }
		};
		let sessionId;
		if (webview) {
			const { targetInfos } = await call('Target.getTargets');
			const target = targetInfos.find(target => target.type === 'iframe' && target.url.includes('vscode-webview'));
			assert.ok(target, `find the isolated notes webview: ${JSON.stringify(targetInfos)}`);
			({ sessionId } = await call('Target.attachToTarget', { targetId: target.targetId, flatten: true }));
			expression = `(function(document) { return (${expression}); })(document.getElementById('active-frame')?.contentDocument ?? document)`;
		}
		const result = await call('Runtime.evaluate', { returnByValue: true, expression }, sessionId);
		assert.ifError(result.exceptionDetails);
		return result.result.value;
	} finally { socket.close(); }
}

const rectangles = () => renderer(`Array.from(document.querySelectorAll('.editor-group-container')).map(node => { const r = node.getBoundingClientRect(); return { terminal: !!node.querySelector('.terminal-wrapper, .xterm'), text: Array.from(node.querySelectorAll('.tab')).map(tab => tab.getAttribute('aria-label') || tab.textContent).join(' | '), x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom }; }).filter(r => r.width > 0 && r.height > 0)`);
exports.renderer = renderer;
exports.rectangles = rectangles;

exports.run = async () => {
	const root = vscode.workspace.workspaceFolders[0].uri.fsPath;
	const path = join(root, 'placement-source.ts'); writeFileSync(path, 'const placement = true;\n');
	const doc = await vscode.workspace.openTextDocument(path);
	const source = await vscode.window.showTextDocument(doc, { viewColumn: 1, preview: false });
	await vscode.commands.executeCommand('workbench.action.newGroupRight');
	const terminal = vscode.window.createTerminal({ name: 'Pi placement terminal', shellPath: process.env.PI_PAIR_SMOKE_BIN + '/pi', location: { viewColumn: vscode.window.tabGroups.activeTabGroup.viewColumn } });
	terminal.show();
	let panel;
	try {
		await vscode.window.showTextDocument(doc, { viewColumn: source.viewColumn, preserveFocus: false });
		await vscode.commands.executeCommand('workbench.action.newGroupBelow');
		panel = vscode.window.createWebviewPanel('piPair.placement', 'Pair locations prototype', { viewColumn: vscode.window.tabGroups.activeTabGroup.viewColumn, preserveFocus: true }, { enableScripts: false });
		panel.webview.html = '<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'none\'"><h1>Locations prototype</h1><p>placement-source.ts · 1–1</p>';
		const layout = await vscode.commands.executeCommand('vscode.getEditorLayout');
		const pair = layout.groups[0].groups;
		assert.equal(pair.length, 2);
		const height = pair[0].size + pair[1].size;
		pair[0].size = height * 0.65; pair[1].size = height * 0.35;
		await vscode.commands.executeCommand('vscode.setEditorLayout', layout);
		terminal.show();
		let groups;
		for (let i = 0; i < 100; i++) {
			groups = await rectangles();
			if (groups.length === 3 && groups.some(g => g.terminal) && groups.some(g => g.text.includes('Pair locations prototype'))) break;
			await new Promise(resolve => setTimeout(resolve, 20));
		}
		const upper = groups.find(g => g.text.includes('placement-source.ts'));
		const lower = groups.find(g => g.text.includes('Pair locations prototype'));
		const pi = groups.find(g => g.terminal);
		assert.ok(upper && lower && pi, JSON.stringify(groups));
		assert.ok(Math.abs(upper.x - lower.x) < 2 && Math.abs(upper.width - lower.width) < 2, 'navigator is confined to the source column');
		assert.ok(upper.height >= 150 && lower.height >= 150, 'both source and navigator are usable');
		assert.ok(lower.y >= upper.bottom - 2, 'navigator is below the actual source');
		assert.ok(pi.x >= lower.right - 2 && pi.y <= upper.y + 2 && pi.bottom >= lower.bottom - 2, 'Pi remains the full-height right column');
		writeFileSync(process.env.PI_PAIR_SMOKE_RESULT, JSON.stringify({ vscode: vscode.version, platform: process.platform, widget: 'extension-local webview editor', layout: { source: upper, navigator: lower, pi } }));
	} finally { panel?.dispose(); terminal.dispose(); }
};
