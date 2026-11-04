import { resolve, sep } from "node:path";
import type * as VSCode from "vscode";
import type { BridgeMethod, Owner } from "../../../protocol/bridge.ts";
import { checkBatch, checkClear, type Range } from "../../../protocol/presentation.ts";
import { documentRange, projectDocument } from "./documents.ts";

type Location = {
	source: Range; uri: VSCode.Uri; range: VSCode.Range; start: number; end: number;
	text: string; context: string; stale?: string; unavailable?: string;
};
type Presentation = {
	owner: Owner; lifetime: AbortController; revision: number; shown: Location[]; column?: VSCode.ViewColumn;
	/** A tab Pair opened only for this highlight, and the document version it was opened at. */
	temporary?: { uri: VSCode.Uri; version: number };
};

/** Session-owned source highlights only. Notes, discussion and learning belong to Pi. */
export function presentationMethods(vscode: typeof VSCode) {
	const states = new Map<string, Presentation>();
	const style = vscode.window.createTextEditorDecorationType({
		isWholeLine: true, backgroundColor: new vscode.ThemeColor("editor.rangeHighlightBackground"),
		border: "1px solid", borderColor: new vscode.ThemeColor("contrastBorder"),
		rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
	});
	let disposed = false;
	const key = (uri: VSCode.Uri) => uri.toString();
	const context = (doc: VSCode.TextDocument, range: VSCode.Range) => doc.getText(new vscode.Range(
		Math.max(0, range.start.line - 1), 0, Math.min(doc.lineCount - 1, range.end.line + 1),
		doc.lineAt(Math.min(doc.lineCount - 1, range.end.line + 1)).text.length,
	));
	const check = (owner: Owner) => {
		owner.signal.throwIfAborted();
		if (disposed) throw new Error("The Pair source viewer is closed.");
		if (!vscode.workspace.isTrusted) throw new Error("Trust this workspace before displaying Pair code.");
	};
	function state(owner: Owner) {
		check(owner);
		let value = states.get(owner.id);
		if (!value) {
			const lifetime = new AbortController();
			value = { owner: { ...owner, signal: lifetime.signal }, lifetime, revision: 0, shown: [] };
			states.set(owner.id, value);
		}
		if (value.owner.root !== owner.root) throw new Error("The presentation owner changed project.");
		return value;
	}
	function paint() {
		if (disposed) return;
		for (const editor of vscode.window.visibleTextEditors) {
			const ranges = vscode.workspace.isTrusted ? [...states.values()].flatMap((value) => value.shown
				.filter((entry) => key(entry.uri) === key(editor.document.uri) && !entry.stale && !entry.unavailable).map((entry) => entry.range)) : [];
			editor.setDecorations(style, ranges);
		}
		const active = vscode.window.activeTextEditor;
		void vscode.commands.executeCommand("setContext", "piPair.hasShow", vscode.workspace.isTrusted && !!active && [...states.values()].some((value) =>
			value.shown.some((entry) => key(entry.uri) === key(active.document.uri))));
	}
	const tabsOf = (uri: VSCode.Uri) => (vscode.window.tabGroups?.all ?? []).flatMap((group) => group.tabs)
		.filter((tab) => tab.input instanceof vscode.TabInputText && key(tab.input.uri) === key(uri));
	/** Highlights borrow a preview tab. It closes when the highlight moves on, unless the user kept it, edited it or pinned it (Edit file pins). */
	async function release(value: Presentation, keep?: VSCode.Uri) {
		const temporary = value.temporary; if (!temporary || keep && key(keep) === key(temporary.uri)) return;
		value.temporary = undefined;
		const doc = vscode.workspace.textDocuments.find((item) => key(item.uri) === key(temporary.uri));
		if (doc && (doc.isDirty || doc.version !== temporary.version)) return;
		const tabs = tabsOf(temporary.uri);
		if (tabs.length && tabs.every((tab) => tab.isPreview && !tab.isDirty)) await vscode.window.tabGroups.close(tabs, true);
	}
	async function prepare(owner: Owner, source: Range): Promise<Location> {
		const doc = await projectDocument(vscode, owner, source.path);
		const range = documentRange(vscode, doc, source.start_line, source.end_line);
		return { source, uri: doc.uri, range, start: doc.offsetAt(range.start), end: doc.offsetAt(range.end),
			text: doc.getText(range), context: context(doc, range) };
	}
	async function validate(owner: Owner, entry: Location) {
		const doc = await projectDocument(vscode, owner, entry.source.path);
		const range = documentRange(vscode, doc, entry.source.start_line, entry.source.end_line);
		if (key(doc.uri) !== key(entry.uri) || doc.getText(range) !== entry.text || context(doc, range) !== entry.context) {
			entry.stale = "The code changed; request a new source highlight.";
		}
		if (entry.stale) throw new Error(entry.stale);
		entry.range = range; entry.start = doc.offsetAt(range.start); entry.end = doc.offsetAt(range.end); entry.unavailable = undefined;
		return doc;
	}
	async function show(args: unknown, owner: Owner) {
		const sources = checkBatch(args), value = state(owner), revision = ++value.revision;
		const live = () => {
			check(owner);
			if (states.get(owner.id) !== value || value.revision !== revision) throw new Error("This source presentation was superseded.");
		};
		const entries: Location[] = [];
		for (const source of sources) { entries.push(await prepare(owner, source)); live(); }
		// Validate the whole batch before revealing anything. Never focus, pin or save source tabs; only a tab opened for a highlight closes again.
		const first = entries[0], doc = await validate(owner, first); live();
		const column = value.column ?? vscode.window.visibleTextEditors.find((editor) => editor.document.uri.scheme === "file")?.viewColumn ?? vscode.ViewColumn.One;
		const opened = !tabsOf(doc.uri).length;
		await release(value, doc.uri);
		const editor = await vscode.window.showTextDocument(doc, { preserveFocus: true, preview: true, viewColumn: column, selection: first.range });
		if (opened) value.temporary = { uri: doc.uri, version: doc.version };
		live();
		if (key(editor.document.uri) !== key(first.uri)) throw new Error("The source editor did not open the requested location.");
		for (const entry of entries) { await validate(owner, entry); live(); }
		editor.revealRange(first.range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
		const previous = value.shown;
		try { value.shown = entries; value.column = editor.viewColumn; paint(); }
		catch (error) { if (states.get(owner.id) === value && value.revision === revision) value.shown = previous; paint(); throw error; }
	}
	const method = (run: BridgeMethod): BridgeMethod => async (args, owner) => {
		try { check(owner); await run(args, owner); check(owner); return { ok: true }; }
		catch (error) { paint(); return { ok: false, error: (error as Error).message }; }
	};
	const methods = {
		show: method(show),
		clear: method(async (args, owner) => {
			checkClear(args);
			const value = state(owner); ++value.revision; value.shown = []; paint(); await release(value);
		}),
	};
	const subscriptions = [
		vscode.workspace.onDidChangeTextDocument((event) => {
			for (const value of states.values()) for (const entry of value.shown) {
				if (key(entry.uri) !== key(event.document.uri) || !event.contentChanges.length) continue;
				let shift = 0;
				for (const change of event.contentChanges) {
					const end = change.rangeOffset + change.rangeLength;
					if (end < entry.start || (end === entry.start && (change.rangeLength > 0 || change.text.endsWith("\n")))) shift += change.text.length - change.rangeLength;
					else if (change.rangeOffset <= entry.end) entry.stale = "The code was edited; request a new source highlight.";
				}
				entry.start += shift; entry.end += shift;
				if (!entry.stale) {
					const start = event.document.positionAt(entry.start), end = event.document.positionAt(entry.end);
					entry.source = { ...entry.source, start_line: start.line + 1, end_line: end.line + 1 };
					entry.range = documentRange(vscode, event.document, entry.source.start_line, entry.source.end_line);
					if (event.document.getText(entry.range) !== entry.text) entry.stale = "The lines changed; request a new source highlight.";
					else entry.context = context(event.document, entry.range);
				}
			}
			paint();
		}),
		vscode.workspace.onDidCloseTextDocument((doc) => {
			for (const value of states.values()) for (const entry of value.shown) if (key(entry.uri) === key(doc.uri)) entry.unavailable = "Reopen the source to revalidate this location.";
			paint();
		}),
		vscode.window.onDidChangeVisibleTextEditors(() => { void refresh(); }),
		vscode.window.onDidChangeActiveTextEditor(paint),
	];
	async function refresh() {
		for (const value of states.values()) for (const entry of value.shown) {
			if (!vscode.window.visibleTextEditors.some((editor) => key(editor.document.uri) === key(entry.uri))) continue;
			try { await validate(value.owner, entry); }
			catch (error) { entry.unavailable = (error as Error).message; }
		}
		paint();
	}
	const watcher = vscode.workspace.createFileSystemWatcher("**/*");
	const fileChanged = (uri: VSCode.Uri) => {
		for (const value of states.values()) for (const entry of value.shown) {
			const paths = [entry.uri.fsPath, resolve(value.owner.root, entry.source.path)];
			if (paths.some((path) => path === uri.fsPath || path.startsWith(`${uri.fsPath}${sep}`))) entry.unavailable = "The file changed on disk; revalidate before using this highlight.";
		}
		void refresh(); paint();
	};
	subscriptions.push(watcher, watcher.onDidChange(fileChanged), watcher.onDidDelete(fileChanged), watcher.onDidCreate(fileChanged));
	return {
		methods, states: states as ReadonlyMap<string, Presentation>,
		async dismissShow() {
			const active = vscode.window.activeTextEditor;
			if (!active) return;
			const owners = [...states.values()].filter((value) => value.shown.some((entry) => key(entry.uri) === key(active.document.uri)));
			const chosen = owners.length === 1 ? owners[0] : (await vscode.window.showQuickPick(owners.map((value) => ({
				label: `Pi Pair ${value.owner.id.slice(0, 8)}`, description: value.owner.root, value,
			})), { title: "Dismiss temporary highlights for which session?" }))?.value;
			if (chosen && states.get(chosen.owner.id) === chosen) { ++chosen.revision; chosen.shown = []; paint(); }
		},
		disconnect(owner: Owner) {
			const value = states.get(owner.id);
			if (!value || value.owner.root !== owner.root) return;
			value.lifetime.abort(); states.delete(owner.id); paint();
		},
		dispose() {
			if (disposed) return;
			disposed = true;
			for (const value of states.values()) value.lifetime.abort();
			states.clear(); for (const item of subscriptions) item.dispose(); style.dispose();
			void vscode.commands.executeCommand("setContext", "piPair.hasShow", false);
		},
	};
}
