import { randomUUID } from "node:crypto";
import type * as VSCode from "vscode";
import { sizeSourcePair, usableColumns, type EditorLayout } from "./layout.ts";
import type { Location, Presentation, presentationMethods } from "./presentation.ts";
import type { ReplyInput } from "./reply.ts";

type Store = ReturnType<typeof presentationMethods>;
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

/** Only known owner/note ids cross the webview boundary; never paths, commands, prompts or source writes. */
export type NavigationAction = { action: string; owner: string; id?: string; scroll?: number; group?: number };
export function navigationAction(value: unknown, store: Store): NavigationAction {
	if (!object(value) || typeof value.owner !== "string" || typeof value.action !== "string"
		|| Object.keys(value).some((key) => !["owner", "action", "id", "scroll", "group"].includes(key))) throw new Error("Invalid locations action.");
	const state = store.states.get(value.owner);
	if (!state) throw new Error("This Pair session is no longer connected.");
	if (value.action === "open") {
		if (value.id !== undefined || value.scroll !== undefined || ![...state.notes.values()].some((entry) => (entry.group ?? 0) === value.group)) throw new Error("This request has no notes now.");
	} else if (value.group !== undefined) throw new Error("Invalid locations action.");
	else if (["select", "keep", "dismiss", "reply", "check", "done"].includes(value.action)) {
		if (typeof value.id !== "string" || !state.notes.has(value.id) || value.scroll !== undefined) throw new Error("This note is no longer available.");
	} else if (value.id !== undefined || !["owner", "next", "previous", "clear", "scroll", "requests", "checkRequest"].includes(value.action)) throw new Error("Invalid locations action.");
	if (value.action === "scroll" ? !Number.isFinite(value.scroll) || Number(value.scroll) < 0 : value.scroll !== undefined) throw new Error("Invalid locations scroll position.");
	return value as NavigationAction;
}
const groupOf = (entry?: Location) => entry?.group ?? 0;
/** STATE's requests that left notes, oldest first. */
function requestsOf(store: Store, state: Presentation) {
	const groups = new Map<number, { group: number; prompt: string; notes: number; done: number; checkable: boolean; first: string }>();
	for (const [id, entry] of store.ordered(state)) {
		const group = groups.get(groupOf(entry)) ?? { group: groupOf(entry), prompt: entry.prompt ?? "Notes", notes: 0, done: 0, checkable: false, first: id };
		group.notes++; if (entry.done) group.done++;
		if (entry.kind === "guidance" && !entry.done) group.checkable = true;
		groups.set(group.group, group);
	}
	return [...groups.values()];
}

export type NoteAction = "check" | "check_prompt" | "done" | "undone" | "dismiss";
/** Two screens, like Pair's menus: the requests that left notes, and one request's notes. */
export function createNavigator(vscode: typeof VSCode, extensionUri: VSCode.Uri, store: Store, reply: (owner: string, id: string) => Promise<void>, noteAction: (owner: string, id: string, action: NoteAction) => Promise<void>) {
	let panel: VSCode.WebviewPanel | undefined, sourceGroup: VSCode.TabGroup | undefined, navigatorGroup: VSCode.TabGroup | undefined;
	let owner: string | undefined, disposed = false, opening: Promise<void> | undefined, queue = Promise.resolve();
	let composer: { token: string; owner: string; id: string; entry: Location; input: ReplyInput; change: VSCode.EventEmitter<string>; accept: VSCode.EventEmitter<void> } | undefined;
	const scroll = new Map<string, number>();
	/** Set while the requests list shows, with the request selected there. */
	let listing: { owner: string; group: number } | undefined;
	const report = (error: unknown) => void vscode.window.showErrorMessage(`Pi Pair locations: ${(error as Error).message}`);
	const liveGroup = (group?: VSCode.TabGroup) => !!group && vscode.window.tabGroups.all.includes(group);
	/** The selected note's request's notes, in order. */
	function locations(state?: Presentation) {
		if (!state) return [];
		const group = groupOf(state.notes.get(state.selected ?? "") ?? store.ordered(state)[0]?.[1]);
		return store.ordered(state).filter(([, entry]) => groupOf(entry) === group);
	}
	function render() {
		if (!panel || disposed) return;
		if (composer) owner = composer.owner;
		else if (!owner || !store.states.get(owner)?.notes.size) owner = [...store.states.values()].find((value) => value.notes.size)?.owner.id;
		if (!owner) { panel.dispose(); return; }
		const state = store.states.get(owner), entries = locations(state);
		const requests = state ? requestsOf(store, state) : [], current = requests.find((item) => item.group === groupOf(state?.notes.get(state.selected ?? "") ?? entries[0]?.[1]));
		if (listing && (listing.owner !== owner || composer)) listing = undefined;
		if (listing && !requests.some((item) => item.group === listing!.group)) listing.group = requests.at(-1)?.group ?? 0;
		const selected = composer?.id ?? state?.selected ?? entries[0]?.[0];
		const entry = composer?.entry ?? (selected ? state?.notes.get(selected) : undefined);
		const replaced = !!composer && state?.notes.get(composer.id) !== composer.entry;
		const owners = [...store.states.values()].filter((value) => value.notes.size).map((value, index) => ({ id: value.owner.id, label: `Session ${index + 1}` }));
		if (composer && !owners.some((value) => value.id === owner)) owners.push({ id: owner, label: "Disconnected / cleared session" });
		void panel.webview.postMessage({ type: "locations", owner, selected, scroll: scroll.get(owner) ?? 0, owners,
			screen: listing ? "requests" : "notes", request: current ?? null,
			requests: requests.map(({ first: _first, ...item }) => ({ ...item, selected: item.group === listing?.group })),
			rows: entries.map(([id, entry], index) => ({ id, path: entry.source.path, start: entry.source.start_line, end: entry.source.end_line,
				position: index + 1, preview: entry.text.replace(/\s+/g, " ").slice(0, 160), error: entry.warning || entry.unavailable || entry.stale, unavailable: !!entry.unavailable, guidance: entry.kind === "guidance", done: !!entry.done })),
			note: entry && "note" in entry.source ? { path: entry.source.path, start: entry.source.start_line, end: entry.source.end_line,
				text: entry.source.note, error: entry.warning || entry.unavailable || entry.stale } : null,
			reply: composer ? { token: composer.token, value: composer.input.value, busy: composer.input.busy, enabled: composer.input.enabled,
				canSend: !replaced && !entry?.unavailable, prompt: composer.input.prompt,
				error: (typeof composer.input.validationMessage === "string" ? composer.input.validationMessage : composer.input.validationMessage?.message)
					?? (replaced ? "This note or session changed. Draft retained; cancel and reopen a current note." : undefined) } : null });
	}
	async function source() {
		if (!panel) return liveGroup(sourceGroup) ? sourceGroup!.viewColumn : undefined;
		if (!liveGroup(navigatorGroup) || panel.viewColumn !== navigatorGroup!.viewColumn) throw new Error("The locations group moved. Close it and reopen beside the intended source.");
		if (!liveGroup(sourceGroup)) {
			const terminal = vscode.window.tabGroups.activeTabGroup.activeTab?.input instanceof vscode.TabInputTerminal ? vscode.window.activeTerminal : undefined;
			panel.reveal(navigatorGroup!.viewColumn, false);
			await vscode.commands.executeCommand("workbench.action.newGroupAbove");
			sourceGroup = vscode.window.tabGroups.activeTabGroup;
			if (sourceGroup === navigatorGroup || sourceGroup.tabs.length) throw new Error("Could not safely restore the source group above locations.");
			const layout = await vscode.commands.executeCommand<EditorLayout>("vscode.getEditorLayout");
			usableColumns(layout);
			await vscode.commands.executeCommand("vscode.setEditorLayout", sizeSourcePair(layout, sourceGroup.viewColumn, navigatorGroup!.viewColumn));
			if (terminal && vscode.window.terminals.includes(terminal)) terminal.show();
			else panel.reveal(navigatorGroup!.viewColumn, false);
		} else {
			const layout = await vscode.commands.executeCommand<EditorLayout>("vscode.getEditorLayout");
			usableColumns(layout);
			sizeSourcePair(layout, sourceGroup!.viewColumn, navigatorGroup!.viewColumn); // Validate relationship without resizing existing views.
		}
		return sourceGroup!.viewColumn;
	}
	async function setup(id: string, focus: boolean) {
		if (disposed) throw new Error("Locations are closed.");
		if (composer) { if (focus) panel?.reveal(navigatorGroup!.viewColumn, false); render(); return; }
		const state = store.states.get(id);
		if (!state?.notes.size) throw new Error("This session has no annotated locations.");
		owner = id;
		if (panel) {
			await source();
			if (state.selected) try { await store.select(id, state.selected); } catch (error) { void panel.webview.postMessage({ type: "error", text: (error as Error).message }); }
			panel.reveal(navigatorGroup!.viewColumn, !focus); render(); return;
		}
		const current = vscode.window.tabGroups.activeTabGroup;
		const terminal = current.activeTab?.input instanceof vscode.TabInputTerminal ? vscode.window.activeTerminal : undefined;
		const priorEditor = vscode.window.activeTextEditor;
		const selected = state.notes.get(state.selected ?? "") ?? state.notes.values().next().value!;
		let visible = vscode.window.visibleTextEditors.find((editor) => editor.document.uri.toString() === selected.uri.toString());
		if (!visible && liveGroup(sourceGroup) && state.selected) {
			state.column = sourceGroup!.viewColumn;
			try { await store.select(id, state.selected); } catch { /* Stale locations must still be listable. */ }
			visible = vscode.window.visibleTextEditors.find((editor) => editor.viewColumn === sourceGroup!.viewColumn);
		}
		if (!visible?.viewColumn) throw new Error("Open this note's actual source pane before opening locations.");
		sourceGroup = vscode.window.tabGroups.all.find((group) => group.viewColumn === visible.viewColumn);
		if (!sourceGroup || sourceGroup.activeTab?.input instanceof vscode.TabInputTerminal) throw new Error("The source group is not available for locations.");
		await vscode.window.showTextDocument(visible.document, { viewColumn: sourceGroup.viewColumn, selection: visible.selection, preserveFocus: false, preview: true });
		await vscode.commands.executeCommand("workbench.action.newGroupBelow");
		navigatorGroup = vscode.window.tabGroups.activeTabGroup;
		if (navigatorGroup === sourceGroup || navigatorGroup.tabs.length) throw new Error("Pi Pair could not create an empty locations group without replacing another editor.");
		const media = vscode.Uri.joinPath(extensionUri, "media");
		const created = vscode.window.createWebviewPanel("piPair.locations", "Pi Pair locations", { viewColumn: navigatorGroup.viewColumn, preserveFocus: true },
			{ enableScripts: true, localResourceRoots: [media], retainContextWhenHidden: true });
		panel = created;
		let ready!: (width: number) => void, rejectReady!: (error: Error) => void;
		const rendered = new Promise<number>((resolve, reject) => { ready = resolve; rejectReady = reject; });
		const deadline = setTimeout(() => rejectReady(new Error("The local locations view did not become ready.")), 4000);
		const nonce = randomUUID().replaceAll("-", "");
		const script = created.webview.asWebviewUri(vscode.Uri.joinPath(media, "locations.js"));
		const style = created.webview.asWebviewUri(vscode.Uri.joinPath(media, "locations.css"));
		created.webview.html = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${created.webview.cspSource}; script-src 'nonce-${nonce}';">
<link rel="stylesheet" href="${style}"></head><body>
<header><label id="session-picker" hidden><select id="owners" aria-label="Pi session"></select></label>
<button data-action="requests" data-screen="notes" title="Back to the requests (←)">← Requests</button>
<span id="position" aria-live="polite"></span><nav aria-label="Locations">
<button data-action="previous" title="Previous (↑)">Previous</button><button data-action="next" title="Next (↓)">Next</button>
<button data-action="open" data-screen="requests" title="Open this request's notes (Enter)">Open</button>
<button data-action="reply" data-screen="notes">Reply</button><button data-action="check" data-screen="notes" title="Check my changes against this note (c)">Check</button>
<button data-action="checkRequest" title="Check my changes against this request's open guidance">Check request</button>
<button data-action="done" data-screen="notes" title="Mark done or not done (x)">Done</button><button data-action="dismiss" data-screen="notes">Dismiss</button><button data-action="clear">Close</button></nav></header>
<p id="status" role="status" hidden></p>
<main><div id="locations" role="listbox" aria-label="Annotated code locations" tabindex="0"></div>
<section id="detail" aria-label="Selected note"><div id="note-reader" tabindex="0" role="document" aria-label="Note explanation">
<h2 id="note-location"></h2><p id="note-warning" role="status" hidden></p><div id="note-text"></div></div>
<section id="reply" aria-label="Reply" hidden><label for="reply-text">Reply</label>
<textarea id="reply-text" placeholder="Write a reply…" rows="3"></textarea><p id="reply-error" role="alert" hidden></p>
<div class="reply-actions"><button id="reply-send" title="Send reply and referenced code (Ctrl/Cmd+Enter)">Send</button>
<button id="reply-cancel" title="Cancel and retain draft">Esc</button></div><small id="reply-context"></small></section></section></main>
<footer><span data-screen="notes">↑/↓ preview · Enter keep · r reply · c check · C check request · x done · d dismiss · ← requests · Esc close</span><span data-screen="requests">↑/↓ move · Enter open · c check my changes · Esc close</span></footer>
<script nonce="${nonce}" src="${script}"></script></body></html>`;
		created.onDidDispose(() => { clearTimeout(deadline); rejectReady(new Error("Locations were closed while opening.")); if (panel === created) { panel = undefined; navigatorGroup = undefined; composer?.input.hide(); } });
		created.onDidChangeViewState(() => { if (panel === created && created.visible) render(); });
		created.webview.onDidReceiveMessage((message) => {
			if (panel !== created) return;
			if (object(message) && Object.keys(message).length === 2 && message.action === "ready" && Number.isFinite(message.width) && Number(message.width) > 0) { clearTimeout(deadline); ready(Number(message.width)); render(); return; }
			queue = queue.then(async () => {
				if (panel !== created) return;
				if (object(message) && ["replyChange", "replySend", "replyCancel"].includes(String(message.action))) {
					if (Object.keys(message).some((key) => !["action", "draft", "text"].includes(key)) || typeof message.draft !== "string" || typeof message.text !== "string") throw new Error("Invalid reply action.");
					if (!composer || composer.token !== message.draft || composer.input.busy || (!composer.input.enabled && message.action !== "replyCancel")) return;
					const current = composer;
					current.input.value = message.text; current.change.fire(message.text);
					if (message.action === "replySend") current.accept.fire();
					else if (message.action === "replyCancel") current.input.hide();
					return;
				}
				const action = navigationAction(message, store);
				if (action.action === "scroll") { scroll.set(action.owner, action.scroll!); return; }
				await act(action.action, action.owner, action.id, action.group);
			}).catch((error) => { void created.webview.postMessage({ type: "error", text: (error as Error).message }); });
		});
		try {
			const width = await rendered;
			if (width < 260) throw new Error("Widen the source column to at least 260 px before showing locations. Native minimum-sized groups collapse the source/navigator split; no panel/sidebar substitute was opened.");
			if (disposed || panel !== created || !store.states.has(id)) throw new Error("This presentation ended while locations opened.");
			const layout = await vscode.commands.executeCommand<EditorLayout>("vscode.getEditorLayout");
			usableColumns(layout);
			await vscode.commands.executeCommand("vscode.setEditorLayout", sizeSourcePair(layout, sourceGroup.viewColumn, navigatorGroup!.viewColumn));
			for (const value of store.states.values()) value.column = sourceGroup.viewColumn;
			if (focus) created.reveal(navigatorGroup.viewColumn, false);
			else if (vscode.window.tabGroups.activeTabGroup === navigatorGroup) {
				if (terminal && vscode.window.terminals.includes(terminal)) terminal.show();
				else if (priorEditor && !priorEditor.document.isClosed) await vscode.window.showTextDocument(priorEditor.document, { viewColumn: priorEditor.viewColumn, selection: priorEditor.selection, preserveFocus: false });
			}
			render();
		} catch (error) {
			const ownedFocus = vscode.window.tabGroups.activeTabGroup === navigatorGroup || vscode.window.tabGroups.activeTabGroup === sourceGroup;
			created.dispose();
			if (ownedFocus && terminal && vscode.window.terminals.includes(terminal)) terminal.show();
			else if (ownedFocus && priorEditor && !priorEditor.document.isClosed) await vscode.window.showTextDocument(priorEditor.document, { viewColumn: priorEditor.viewColumn, selection: priorEditor.selection, preserveFocus: false });
			throw error;
		}
	}
	async function reveal(id?: string, focus = true) {
		const chosen = id ?? owner ?? [...store.states.values()].find((state) => state.notes.size)?.owner.id;
		if (!chosen) throw new Error("There are no annotated locations to reopen.");
		listing = undefined; // Shown notes open on their own request's list.
		if (opening) await opening;
		opening = setup(chosen, focus);
		try { await opening; } finally { opening = undefined; }
	}
	async function act(action: string, session = owner, id?: string, group?: number) {
		if (composer) throw new Error("Finish or cancel the current reply before changing notes.");
		const state = session ? store.states.get(session) : undefined;
		if (!state) throw new Error("Choose a connected session with notes.");
		owner = session;
		const requests = requestsOf(store, state), here = groupOf(state.notes.get(state.selected ?? ""));
		if (action === "requests") { listing = { owner: session!, group: here }; render(); return; }
		const list = listing?.owner === session ? listing : undefined;
		if (list && (action === "next" || action === "previous")) {
			const index = requests.findIndex((item) => item.group === list.group);
			list.group = requests[Math.max(0, Math.min(requests.length - 1, index + (action === "next" ? 1 : -1)))]?.group ?? list.group;
			render(); return;
		}
		if (action === "checkRequest") {
			const request = requests.find((item) => item.group === (list ? list.group : here));
			if (!request) throw new Error("This request has no notes now.");
			await noteAction(session!, request.first, "check_prompt"); render(); return;
		}
		if (action === "open") {
			listing = undefined;
			id = requests.find((item) => item.group === group)?.first;
			if (!id) throw new Error("This request has no notes now.");
			action = "select";
		}
		if (action === "owner") {
			if (state.selected) await store.select(session!, state.selected);
			render(); return;
		}
		if (action === "clear") {
			await store.clearLocal(session!); render(); return;
		}
		if (action === "next" || action === "previous") {
			const ids = locations(state).map(([id]) => id), index = ids.indexOf(state.selected ?? "");
			id = ids[(index + (action === "next" ? 1 : -1) + ids.length) % ids.length];
		}
		id ??= state.selected;
		if (!id || !state.notes.has(id)) return;
		if (action === "reply") { await reply(session!, id); return; }
		if (action === "check") { await noteAction(session!, id, "check"); render(); return; }
		if (action === "done") { await noteAction(session!, id, state.notes.get(id)!.done ? "undone" : "done"); render(); return; }
		if (action === "dismiss") {
			const ids = locations(state).map(([key]) => key), next = ids[ids.indexOf(id) + 1] ?? ids[ids.indexOf(id) - 1];
			await noteAction(session!, id, "dismiss");
			// The request's next note; with none left, back to the requests.
			if (next && state.notes.has(next)) await store.select(session!, next);
			else if (state.notes.size) listing = { owner: session!, group: here };
			render(); return;
		}
		if (!liveGroup(sourceGroup)) throw new Error("The source group is unavailable; reopen locations.");
		state.column = sourceGroup!.viewColumn;
		if (action === "keep") await store.keep(session!, id);
		else await store.select(session!, id, true);
		render();
	}
	async function replyInput(session: string, id: string): Promise<ReplyInput> {
		await reveal(session, true);
		await act("select", session, id);
		const created = panel, entry = store.states.get(session)?.notes.get(id);
		if (!created || !entry) throw new Error("The note or reply pane closed before this reply opened.");
		const change = new vscode.EventEmitter<string>(), accept = new vscode.EventEmitter<void>(), hide = new vscode.EventEmitter<void>();
		const token = randomUUID();
		let visible = false, value = "", busy = false, enabled = true, validation: ReplyInput["validationMessage"];
		const update = () => { if (visible) render(); };
		const input: ReplyInput = {
			title: undefined, prompt: undefined, placeholder: undefined, ignoreFocusOut: true,
			onDidChangeValue: change.event, onDidAccept: accept.event, onDidHide: hide.event,
			get value() { return value; }, set value(text) { value = text; update(); },
			get busy() { return busy; }, set busy(state) { busy = state; update(); },
			get enabled() { return enabled; }, set enabled(state) { enabled = state; update(); },
			get validationMessage() { return validation; }, set validationMessage(message) { validation = message; update(); },
			show() {
				if (panel !== created) throw new Error("This reply pane is no longer available.");
				if (composer && composer.input !== input) throw new Error("Finish or cancel the existing reply first.");
				visible = true; composer = { token, owner: session, id, entry, input, change, accept };
				created.reveal(navigatorGroup!.viewColumn, false); render();
			},
			hide() {
				if (!visible) return;
				visible = false;
				if (composer?.input === input) composer = undefined;
				hide.fire(); render();
			},
			dispose() { input.hide(); change.dispose(); accept.dispose(); hide.dispose(); },
		};
		return input;
	}
	const changes = store.onDidChange(render);
	return { reveal, act, source, replyInput, report,
		dispose() { disposed = true; changes.dispose(); panel?.dispose(); scroll.clear(); },
	};
}
