import { resolve, sep } from "node:path";
import type * as VSCode from "vscode";
import type { BridgeMethod, Owner } from "../../../protocol/bridge.ts";
import { checkBatch, checkClear, checkRange, type Annotation, type Range } from "../../../protocol/presentation.ts";
import { documentRange, projectDocument } from "./documents.ts";
import { checkUpsert, checkStatus, checkRemove } from "../../../protocol/notes.ts";
import { lineCount } from "../../../protocol/lines.ts";

export type Location = {
	source: Range | Annotation;
	uri: VSCode.Uri;
	range: VSCode.Range;
	start: number;
	end: number;
	text: string;
	context: string;
	stale?: string;
	unavailable?: string;
	plan?: string | null;
	kind?: "guidance" | "change";
	warning?: string;
};
export type Presentation = {
	owner: Owner;
	lifetime: AbortController;
	revision: number;
	notes: Map<string, Location>;
	shown: Location[];
	selected?: string;
	column?: VSCode.ViewColumn;
	previews: Set<VSCode.Tab>;
};
export type PresentationHooks = { present?: (owner: string) => Promise<void>; source?: () => Promise<VSCode.ViewColumn | undefined> };

/** Native source highlights and the notes pane share ownership, anchors and selection. */
export function presentationMethods(vscode: typeof VSCode, hooks: PresentationHooks = {}) {
	const states = new Map<string, Presentation>();
	const changed = new vscode.EventEmitter<void>();
	const decoration = (selected = false) => vscode.window.createTextEditorDecorationType({
		isWholeLine: true, backgroundColor: new vscode.ThemeColor("editor.rangeHighlightBackground"),
		border: "1px solid", borderColor: new vscode.ThemeColor(selected ? "editor.findMatchHighlightBorder" : "contrastBorder"),
		rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
	});
	const noteStyle = decoration(), selectedStyle = decoration(true), showStyle = decoration();
	let disposed = false;
	const key = (uri: VSCode.Uri) => uri.toString();
	const context = (doc: VSCode.TextDocument, range: VSCode.Range) => doc.getText(new vscode.Range(
		Math.max(0, range.start.line - 1), 0, Math.min(doc.lineCount - 1, range.end.line + 1),
		doc.lineAt(Math.min(doc.lineCount - 1, range.end.line + 1)).text.length,
	));
	const check = (owner: Owner) => {
		owner.signal.throwIfAborted();
		if (disposed) throw new Error("The Pair presentation viewer is closed.");
		if (!vscode.workspace.isTrusted) throw new Error("Trust this workspace before displaying Pair code.");
	};
	function state(owner: Owner) {
		check(owner);
		let value = states.get(owner.id);
		if (!value) {
			const lifetime = new AbortController();
			value = { owner: { ...owner, signal: lifetime.signal }, lifetime, revision: 0, notes: new Map(), shown: [], previews: new Set() };
			states.set(owner.id, value);
		}
		if (value.owner.root !== owner.root) throw new Error("The presentation owner changed project.");
		return value;
	}
	function paint() {
		if (disposed) return;
		for (const editor of vscode.window.visibleTextEditors) {
			const matches = (entry: Location) => key(entry.uri) === key(editor.document.uri) && !entry.stale && !entry.unavailable;
			const notes: VSCode.Range[] = [], selected: VSCode.Range[] = [], shown: VSCode.Range[] = [];
			for (const value of states.values()) {
				for (const [id, entry] of value.notes) if (matches(entry)) {
					notes.push(entry.range);
					if (value.selected === id) selected.push(entry.range);
				}
				shown.push(...value.shown.filter(matches).map((entry) => entry.range));
			}
			editor.setDecorations(noteStyle, notes); editor.setDecorations(selectedStyle, selected); editor.setDecorations(showStyle, shown);
		}
		const active = vscode.window.activeTextEditor;
		void vscode.commands.executeCommand("setContext", "piPair.hasShow", !!active && [...states.values()].some((value) =>
			value.shown.some((entry) => key(entry.uri) === key(active.document.uri))));
		changed.fire();
	}
	async function prepare(owner: Owner, source: Range | Annotation, approximate = false): Promise<Location> {
		const doc = await projectDocument(vscode, owner, source.path);
		const count = lineCount(doc.getText());
		const start = approximate ? Math.min(source.start_line, count) : source.start_line;
		const end = approximate ? Math.min(source.end_line, count) : source.end_line;
		const range = documentRange(vscode, doc, start, end);
		return { source, uri: doc.uri, range, start: doc.offsetAt(range.start), end: doc.offsetAt(range.end),
			text: doc.getText(range), context: context(doc, range), ...(end !== source.end_line ? { stale: "This note's location may have moved." } : {}) };
	}
	async function validate(owner: Owner, entry: Location) {
		const doc = await projectDocument(vscode, owner, entry.source.path);
		const note = "id" in entry.source;
		const count = lineCount(doc.getText());
		const start = note ? Math.min(entry.source.start_line, count) : entry.source.start_line;
		const end = note ? Math.min(entry.source.end_line, count) : entry.source.end_line;
		const range = documentRange(vscode, doc, start, end);
		if (key(doc.uri) !== key(entry.uri) || doc.getText(range) !== entry.text || context(doc, range) !== entry.context) entry.stale = "The code changed; this note's location may have moved.";
		if (entry.stale && !note) throw new Error(entry.stale);
		entry.uri = doc.uri; entry.range = range; entry.start = doc.offsetAt(range.start); entry.end = doc.offsetAt(range.end);
		entry.unavailable = undefined;
		return doc;
	}
	async function reveal(value: Presentation, entry: Location, owner: Owner, preserveFocus = true) {
		const ownedColumn = await hooks.source?.();
		const doc = await validate(owner, entry);
		const column = ownedColumn ?? value.column ?? vscode.window.visibleTextEditors.find((editor) => editor.document.uri.scheme === "file")?.viewColumn ?? vscode.ViewColumn.One;
		const before = new Set(vscode.window.tabGroups.all.flatMap((group) => group.tabs));
		const editor = await vscode.window.showTextDocument(doc, { preserveFocus, preview: true, viewColumn: column, selection: entry.range });
		const opened = vscode.window.tabGroups.all.flatMap((group) => group.tabs).find((tab) => !before.has(tab) && tab.isPreview
			&& tab.input instanceof vscode.TabInputText && key(tab.input.uri) === key(doc.uri));
		if (opened) value.previews.add(opened);
		else {
			const visiting = vscode.window.tabGroups.all.flatMap((group) => group.tabs).find((tab) => tab.input instanceof vscode.TabInputText && key(tab.input.uri) === key(doc.uri));
			if (visiting) for (const other of states.values()) if (other !== value) other.previews.delete(visiting);
		}
		check(owner);
		if (key(editor.document.uri) !== key(entry.uri)) throw new Error("The source editor did not open the requested location.");
		editor.revealRange(entry.range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
		value.column = editor.viewColumn;
		return editor;
	}
	async function install(args: unknown, owner: Owner, mode: "show" | "annotate" | "present") {
		const value = state(owner), revision = ++value.revision;
		const live = () => { check(owner); if (states.get(owner.id) !== value || value.revision !== revision) throw new Error("This presentation was superseded."); };
		const sources = mode === "show" ? checkBatch(args, "ranges") : mode === "present" ? checkBatch(args, "annotations") : [checkRange(args, true)];
		const prepared: Location[] = [];
		for (const source of sources) { prepared.push(await prepare(owner, source)); live(); }
		const entries = mode === "show" ? prepared : [...new Map(prepared.map((entry) => [(entry.source as Annotation).id, entry])).values()];
		// Do not reveal or replace anything until every file and range has been prepared.
		if (mode !== "annotate") await reveal(value, entries[0], owner);
		for (const entry of entries) { await validate(owner, entry); live(); }
		const oldNotes = value.notes, oldShown = value.shown, oldSelected = value.selected;
		try {
			if (mode === "show") value.shown = entries;
			else {
				value.notes = mode === "present" ? new Map() : new Map(oldNotes);
				// Repeated ids are upserts, just as they are in single-note annotate.
				for (const entry of entries) value.notes.set((entry.source as Annotation).id, entry);
				if (mode === "present" || !value.selected || !value.notes.has(value.selected)) value.selected = (entries[0].source as Annotation).id;
			}
			if (mode === "present") await hooks.present?.(owner.id);
			live(); paint();
		} catch (error) {
			if (states.get(owner.id) === value && value.revision === revision) {
				value.notes = oldNotes; value.shown = oldShown; value.selected = oldSelected;
			}
			paint(); throw error;
		}
	}
	const method = (run: BridgeMethod): BridgeMethod => async (args, owner) => {
		try { check(owner); await run(args, owner); check(owner); return { ok: true }; }
		catch (error) { return { ok: false, error: (error as Error).message }; }
	};
	const methods = {
		note_upsert: method(async (args, owner) => {
			const { plan, note } = checkUpsert(args), value = state(owner), revision = ++value.revision;
			const source: Annotation = { id: note.id, path: note.path, start_line: note.start_line, end_line: note.end_line, note: note.text, kind: "note" };
			const entry = await prepare(owner, source, true);
			check(owner);
			if (states.get(owner.id) !== value || value.revision !== revision) throw new Error("This note update was superseded.");
			const old = value.notes.get(note.id);
			entry.plan = plan; entry.kind = note.kind;
			if (old && old.plan === plan) { Object.assign(old, entry, { stale: entry.stale, unavailable: undefined, warning: undefined }); value.notes.set(note.id, old); }
			else value.notes.set(note.id, entry);
			value.selected ??= note.id;
			paint();
		}),
		note_status: method(async (args, owner) => {
			const status = checkStatus(args), entry = state(owner).notes.get(status.id);
			if (entry?.plan === status.plan) entry.warning = status.warning;
			paint();
		}),
		note_remove: method(async (args, owner) => {
			const { plan, ids } = checkRemove(args), value = state(owner); ++value.revision;
			for (const id of ids) if (value.notes.get(id)?.plan === plan) value.notes.delete(id);
			if (value.selected && !value.notes.has(value.selected)) value.selected = value.notes.keys().next().value;
			paint();
		}),
		notes_show: method(async (args, owner) => {
			if (!args || typeof args !== "object" || Array.isArray(args) || Object.keys(args).length) throw new Error("Invalid Show notes request.");
			const value = state(owner), entry = value.notes.get(value.selected ?? "") ?? value.notes.values().next().value;
			if (!entry) throw new Error("There are no notes to show.");
			await reveal(value, entry, owner);
			await hooks.present?.(owner.id);
		}),
		show: method((args, owner) => install(args, owner, "show")),
		annotate: method((args, owner) => install(args, owner, "annotate")),
		present: method((args, owner) => install(args, owner, "present")),
		clear: method(async (args, owner) => {
			const selection = checkClear(args), value = state(owner); ++value.revision;
			for (const id of value.notes.keys()) if ("all" in selection || selection.ids.includes(id)) value.notes.delete(id);
			if (value.selected && !value.notes.has(value.selected)) value.selected = value.notes.keys().next().value;
			paint();
		}),
	};
	const subscriptions = [
		vscode.workspace.onDidChangeTextDocument((event) => {
			for (const value of states.values()) for (const entry of [...value.notes.values(), ...value.shown]) {
				if (key(entry.uri) !== key(event.document.uri) || !event.contentChanges.length) continue;
				let shift = 0;
				for (const change of event.contentChanges) {
					const end = change.rangeOffset + change.rangeLength;
					if (end < entry.start || (end === entry.start && (change.rangeLength > 0 || change.text.endsWith("\n")))) shift += change.text.length - change.rangeLength;
					else if (change.rangeOffset <= entry.end) entry.stale = "The code was edited; this note's location may have moved.";
				}
				entry.start += shift; entry.end += shift;
				if (!entry.stale) {
					const start = event.document.positionAt(entry.start), end = event.document.positionAt(entry.end);
					entry.source = { ...entry.source, start_line: start.line + 1, end_line: end.line + 1 };
					entry.range = documentRange(vscode, event.document, entry.source.start_line, entry.source.end_line);
					if (event.document.getText(entry.range) !== entry.text) entry.stale = "The lines changed; this note's location may have moved.";
					else entry.context = context(event.document, entry.range);
				}
			}
			paint();
		}),
		vscode.workspace.onDidCloseTextDocument((doc) => {
			for (const value of states.values()) for (const entry of [...value.notes.values(), ...value.shown]) if (key(entry.uri) === key(doc.uri)) {
				entry.unavailable = "Reopen the source to revalidate this location.";
			}
			paint();
		}),
		vscode.window.onDidChangeVisibleTextEditors(() => { void refresh(); }),
		vscode.window.onDidChangeActiveTextEditor(() => paint()),
	];
	async function refresh() {
		for (const value of states.values()) for (const entry of [...value.notes.values(), ...value.shown]) {
			if (!vscode.window.visibleTextEditors.some((editor) => key(editor.document.uri) === key(entry.uri))) continue;
			try { await validate(value.owner, entry); }
			catch (error) { entry.unavailable = (error as Error).message; }
		}
		if (!disposed) paint();
	}
	const watcher = vscode.workspace.createFileSystemWatcher("**/*");
	const fileChanged = (uri: VSCode.Uri) => {
		for (const value of states.values()) for (const entry of [...value.notes.values(), ...value.shown]) {
			const paths = [entry.uri.fsPath, resolve(value.owner.root, entry.source.path)];
			if (!paths.some((path) => path === uri.fsPath || path.startsWith(`${uri.fsPath}${sep}`))) continue;
			entry.unavailable = "The file changed on disk; revalidate before using this note.";
		}
		void refresh(); paint();
	};
	subscriptions.push(watcher, watcher.onDidChange(fileChanged), watcher.onDidDelete(fileChanged), watcher.onDidCreate(fileChanged));
	return {
		methods, states: states as ReadonlyMap<string, Presentation>, onDidChange: changed.event,
		warn(owner: string, id: string, warning: string) { const entry = states.get(owner)?.notes.get(id); if (entry) entry.warning = warning; paint(); },
		async select(ownerId: string, id: string, preserveFocus = true) {
			const value = states.get(ownerId), entry = value?.notes.get(id);
			if (!value || !entry) throw new Error("This Pair note is no longer available.");
			value.selected = id;
			try {
				await reveal(value, entry, value.owner, preserveFocus);
				if (value.notes.get(id) !== entry) throw new Error("This Pair note was replaced while opening.");
				value.selected = id;
			} catch (error) { entry.unavailable = (error as Error).message; throw error; }
			finally { paint(); }
		},
		async capture(ownerId: string, id: string) {
			const value = states.get(ownerId), entry = value?.notes.get(id);
			if (!value || !entry) throw new Error("This Pair note is no longer available.");
			try {
				const doc = await validate(value.owner, entry);
				if (states.get(ownerId) !== value || value.notes.get(id) !== entry) throw new Error("This note was replaced.");
				return { entry, context: { path: entry.source.path, start_line: entry.range.start.line + 1, end_line: entry.range.end.line + 1, text: doc.getText(entry.range), unsaved: doc.isDirty } };
			} catch (error) { entry.unavailable = (error as Error).message; paint(); throw error; }
		},
		async keep(ownerId: string, id: string) {
			const value = states.get(ownerId), entry = value?.notes.get(id);
			if (!value || !entry) throw new Error("This Pair note is no longer available.");
			const doc = await validate(value.owner, entry);
			await vscode.window.showTextDocument(doc, { viewColumn: value.column, preserveFocus: true, preview: false, selection: entry.range });
		},
		async clearLocal(ownerId: string) {
			const value = states.get(ownerId);
			if (!value) return;
			await methods.clear({ all: true }, value.owner);
			value.shown = []; ++value.revision; paint();
			const tabs = vscode.window.tabGroups.all.flatMap((group) => group.tabs).filter((tab) => value.previews.has(tab) && tab.group.viewColumn === value.column && tab.isPreview && !tab.isPinned && !tab.isDirty);
			if (tabs.length) await vscode.window.tabGroups.close(tabs, true);
			value.previews.clear();
		},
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
			if (!value) return;
			value.lifetime.abort();
			states.delete(owner.id); paint();
		},
		dispose() {
			disposed = true;
			for (const value of states.values()) value.lifetime.abort();
			states.clear();
			for (const item of subscriptions) item.dispose();
			noteStyle.dispose(); selectedStyle.dispose(); showStyle.dispose(); changed.dispose();
			void vscode.commands.executeCommand("setContext", "piPair.hasShow", false);
		},
	};
}
