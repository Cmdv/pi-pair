import { readFileSync } from "node:fs";
import type * as VSCode from "vscode";
import { diffHost } from "./vscode-diff.ts";

class EventEmitter<T = void> {
	listeners = new Set<(value: T) => void>();
	event = (listener: (value: T) => void) => { this.listeners.add(listener); return { dispose: () => this.listeners.delete(listener) }; };
	fire(value: T) { for (const listener of this.listeners) listener(value); }
	dispose() { this.listeners.clear(); }
}
class Position {
	line: number; character: number;
	constructor(line: number, character: number) { this.line = line; this.character = character; }
}
class Range {
	start: Position; end: Position;
	constructor(startLine: number, startColumn: number, endLine: number, endColumn: number) {
		this.start = new Position(startLine, startColumn); this.end = new Position(endLine, endColumn);
	}
}

export function presentationHost() {
	const base = diffHost(), docs = base.documents;
	const edits = new EventEmitter<any>(), closed = new EventEmitter<any>(), visible = new EventEmitter<void>(), active = new EventEmitter<void>(), files = new EventEmitter<any>();
	const threads: any[] = [], styles: any[] = [], shown: any[] = [], contexts = new Map<string, unknown>(), editors: any[] = [];
	const state = { failCard: false, failOpen: "", active: undefined as any, async showing() {}, pick: 0 };
	const group = { viewColumn: 1, tabs: base.tabs, activeTab: undefined as any }, groups = [group];
	const uri = (path: string) => ({ scheme: "file", authority: "", fsPath: path, toString: () => `file:${path}` });
	function document(path: string, text: string, dirty = false) {
		const doc = {
			uri: uri(path), text, isDirty: dirty, isClosed: false, version: 1,
			get lineCount() { return doc.text.split("\n").length; },
			getText(range?: Range) { return range ? doc.text.slice(doc.offsetAt(range.start), doc.offsetAt(range.end)) : doc.text; },
			lineAt(line: number) { return { text: doc.text.split(/\r?\n/)[line] }; },
			offsetAt(pos: Position) { const lines = doc.text.split("\n"); return lines.slice(0, pos.line).reduce((n, line) => n + line.length + 1, 0) + pos.character; },
			positionAt(offset: number) { const text = doc.text.slice(0, offset).split("\n"); return new Position(text.length - 1, text.at(-1)!.length); },
		};
		docs.push(doc); return doc;
	}
	const host = {
		...base.host, EventEmitter, Range, Position,
		ThemeColor: class { id: string; constructor(id: string) { this.id = id; } },
		MarkdownString: class { value = ""; isTrusted = false; supportHtml = false; appendText(text: string) { this.value += text.replace(/[\\`*_{}[\]()<>#+.!]/g, "\\$&"); return this; } },
		CommentMode: { Preview: 0 }, CommentThreadCollapsibleState: { Expanded: 1, Collapsed: 0 }, CommentThreadState: { Unresolved: 0, Resolved: 1 },
		DecorationRangeBehavior: { ClosedClosed: 1 }, TextEditorRevealType: { InCenterIfOutsideViewport: 2 },
		Uri: { ...base.host.Uri, file: uri },
		comments: {
			createCommentController() { return {
				createCommentThread(uri: any, range: any, comments: any[]) {
					if (state.failCard) throw new Error("Cannot display card");
					const thread = { uri, range, comments, disposed: false, dispose() { thread.disposed = true; } };
					threads.push(thread); return thread;
				}, dispose() {},
			}; },
		},
		commands: { ...base.host.commands, async executeCommand(name: string, ...args: any[]) {
			if (name === "setContext") { contexts.set(args[0], args[1]); return; }
			return (base.host.commands.executeCommand as any)(name, ...args);
		} },
		workspace: {
			...base.host.workspace,
			get isTrusted() { return base.state.trusted; }, textDocuments: docs,
			async openTextDocument(uri: any) {
				if (uri.fsPath === state.failOpen) throw new Error("Cannot open file");
				const existing = docs.find(doc => !doc.isClosed && doc.uri.toString() === uri.toString());
				if (existing) return existing;
				if (uri.scheme === "file") return document(uri.fsPath, readFileSync(uri.fsPath, "utf8"));
				const doc = document(uri.toString(), base.providers.get(uri.scheme).provideTextDocumentContent(uri));
				doc.uri = uri; return doc;
			},
			onDidChangeTextDocument: edits.event, onDidCloseTextDocument: closed.event,
			createFileSystemWatcher() { return { onDidChange: files.event, onDidCreate: files.event, onDidDelete: files.event, dispose() {} }; },
		},
		window: {
			...base.host.window, visibleTextEditors: editors,
			tabGroups: { ...base.host.window.tabGroups, all: groups, async close(tabs: any[]) {
				await base.host.window.tabGroups.close(tabs, true);
				if (!group.tabs.length) groups.splice(0);
				return true;
			} },
			get activeTextEditor() { return state.active; },
			createTextEditorDecorationType(options: any) { const style = { options, dispose() {} }; styles.push(style); return style; },
			onDidChangeVisibleTextEditors: visible.event, onDidChangeActiveTextEditor: active.event,
			async showTextDocument(doc: any, options: any) {
				shown.push({ doc, options }); await state.showing();
				if (!groups.includes(group)) groups.push(group);
				let tab = group.tabs.find(tab => tab.input instanceof base.host.TabInputText && tab.input.uri.toString() === doc.uri.toString());
				if (!tab) {
					const old = group.tabs.findIndex(tab => tab.isPreview && !tab.isDirty);
					if (options.preview && !doc.isDirty && old >= 0) group.tabs.splice(old, 1);
					tab = { input: new base.host.TabInputText(doc.uri), isPreview: options.preview !== false && !doc.isDirty, get isDirty() { return doc.isDirty; } };
					group.tabs.push(tab);
				} else if (options.preview === false) tab.isPreview = false;
				group.activeTab = tab;
				const editor = { document: doc, viewColumn: options.viewColumn, decorations: new Map(),
					setDecorations(style: unknown, ranges: unknown[]) { editor.decorations.set(style, ranges); }, revealRange() {} };
				editors.splice(0, editors.length, editor); return editor;
			},
			async showQuickPick(items: any[]) { return items[state.pick]; },
		},
	} as unknown as typeof VSCode;
	return { ...base, baseState: base.state, host, docs, document, threads, styles, shown, contexts, editors, group, groups, state, events: { edits, closed, visible, active, files },
		change(doc: ReturnType<typeof document>, offset: number, length: number, text: string) {
			const range = { start: doc.positionAt(offset), end: doc.positionAt(offset + length) };
			doc.text = doc.text.slice(0, offset) + text + doc.text.slice(offset + length); doc.version++; doc.isDirty = true;
			edits.fire({ document: doc, contentChanges: [{ rangeOffset: offset, rangeLength: length, text, range }] });
		},
	};
}
