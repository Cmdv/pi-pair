import { randomUUID } from "node:crypto";
import { extname } from "node:path";
import type * as VSCode from "vscode";
import type { BridgeMethod, Owner } from "../../../protocol/bridge.ts";
import { checkDiff, checkDiffClose, MAX_PAYLOAD_BYTES } from "../../../protocol/diff.ts";
import { documentMethods } from "./documents.ts";

type View = { left: VSCode.Uri; right: VSCode.Uri; title: string };
type Presentation = { owner: string; views: View[]; opening: boolean };

const DIFF_SCHEME_PREFIX = "pi-pair-diff-";

/** Restored tabs from a previous window reference a dead per-launch provider; close the blank shells at activation. */
export function closeStaleDiffTabs(vscode: typeof VSCode): Thenable<boolean> | undefined {
	const stale = vscode.window.tabGroups.all.flatMap((group) => group.tabs).filter((tab) => {
		const input = tab.input;
		const uris = input instanceof vscode.TabInputTextDiff ? [input.original, input.modified]
			: input instanceof vscode.TabInputText ? [input.uri] : [];
		return uris.some((uri) => uri.scheme.startsWith(DIFF_SCHEME_PREFIX));
	});
	return stale.length ? vscode.window.tabGroups.close(stale, true) : undefined;
}

/** One provider per launch. Its opaque URIs contain neither source paths nor source text. */
export function diffMethods(vscode: typeof VSCode) {
	const scheme = `${DIFF_SCHEME_PREFIX}${randomUUID()}`;
	const contents = new Map<string, string>();
	const presentations = new Map<string, Presentation>();
	const changed = new vscode.EventEmitter<VSCode.Uri>();
	let disposed = false;
	const provider = vscode.workspace.registerTextDocumentContentProvider(scheme, {
		onDidChange: changed.event,
		provideTextDocumentContent(uri) {
			// VS Code may refresh a released document while its tab is still closing.
			return contents.get(uri.toString()) ?? "This Pair snapshot is no longer available.";
		},
	});
	const tabs = () => vscode.window.tabGroups.all.flatMap((group) => group.tabs);
	const belongs = (tab: VSCode.Tab, view: View) => {
		const input = tab.input;
		const uris = input instanceof vscode.TabInputTextDiff ? [input.original, input.modified]
			: input instanceof vscode.TabInputText ? [input.uri] : [];
		return uris.some((uri) => uri.toString() === view.left.toString() || uri.toString() === view.right.toString());
	};
	const release = (view: View) => {
		for (const uri of [view.left, view.right]) { contents.delete(uri.toString()); changed.fire(uri); }
	};
	async function close(id: string, entry: Presentation) {
		if (presentations.get(id) === entry) presentations.delete(id);
		const owned = tabs().filter((tab) => entry.views.some((view) => belongs(tab, view)));
		for (const view of entry.views) release(view);
		if (owned.length && !await vscode.window.tabGroups.close(owned, true)) throw new Error("Some Pair diff tabs could not be closed; their snapshots were released.");
	}
	const changes = vscode.window.tabGroups.onDidChangeTabs(() => {
		for (const [id, entry] of presentations) {
			if (entry.opening) continue;
			entry.views = entry.views.filter((view) => {
				if (tabs().some((tab) => belongs(tab, view))) return true;
				release(view); return false;
			});
			if (!entry.views.length) presentations.delete(id);
		}
	});
	const check = (owner: Owner) => {
		owner.signal.throwIfAborted();
		if (disposed) throw new Error("The Pair diff viewer is closed.");
		if (!vscode.workspace.isTrusted) throw new Error("Trust this workspace before displaying Pair diffs.");
	};
	const methods: Record<"diff" | "diff_close", BridgeMethod> = {
		async diff(args, owner) {
			let entry: Presentation | undefined, id: string | undefined;
			try {
				check(owner);
				const diff = checkDiff(args); id = diff.id;
				if (presentations.has(id)) throw new Error("This diff id is already in use.");
				const paths = [...new Set(diff.files.map((file) => file.path))];
				const state = await documentMethods(vscode).buffer_state({ paths }, owner) as
					{ ok: true; buffers: { path: string; modified: boolean }[] } | { ok: false; error: string };
				if (!state.ok) throw new Error(state.error);
				check(owner);
				if (presentations.has(id)) throw new Error("This diff id is already in use.");
				const dirty = new Set(state.buffers.filter((file) => file.modified).map((file) => file.path));
				const available = diff.files.filter((file) => file.unavailable === undefined);
				const unavailable = diff.files.filter((file) => file.unavailable !== undefined);
				if (!available.length) throw new Error(`No review snapshots can be displayed. ${unavailable.map((file) => `${file.path}: ${file.unavailable}`).join("; ")}`);
				const bytes = [...contents.values()].reduce((sum, text) => sum + Buffer.byteLength(text), 0)
					+ available.reduce((sum, file) => sum + Buffer.byteLength(file.before ?? "") + Buffer.byteLength(file.after!), 0);
				if (presentations.size >= 8 || bytes > 8 * MAX_PAYLOAD_BYTES) throw new Error("Close earlier Pair diff tabs before opening another review (snapshot limit reached).");
				entry = { owner: owner.id, views: [], opening: true };
				presentations.set(id, entry);
				for (const file of available) {
					const extension = /^\.[a-z0-9]{1,16}$/i.test(extname(file.path)) ? extname(file.path) : ".txt";
					const token = randomUUID();
					const left = vscode.Uri.parse(`${scheme}:/${token}/before${extension}`), right = vscode.Uri.parse(`${scheme}:/${token}/after${extension}`);
					const label = `${diff.phase === "proposal" ? "PROPOSED — decide in Pi" : "REVIEW"} — request ${diff.request}${diff.task ? ` — ${diff.task}` : ""}`;
					const flags = [file.before === null && "new file", file.after === "" && "emptied file", file.changedSince && "changed since", dirty.has(file.path) && "source has unsaved changes",
						diff.partial && "partial", file.requests?.length && `requests ${file.requests.join(", ")}`].filter(Boolean);
					entry.views.push({ left, right, title: `${file.path}${file.why ? ` — ${file.why}` : ""} — ${label}${flags.length ? ` (${flags.join("; ")})` : ""}` });
					contents.set(left.toString(), file.before ?? ""); contents.set(right.toString(), file.after!);
				}
				const live = () => { check(owner); if (presentations.get(id!) !== entry) throw new Error("This diff was closed while opening."); };
				const source = vscode.window.visibleTextEditors.find((editor) => editor.document.uri.scheme === "file");
				// Open in reverse so the first record is visible; every record remains available as a native tab.
				for (const view of [...entry.views].reverse()) {
					live();
					// A native preview can replace the only source tab, so closing the review would collapse its group.
					// Keep each comparison separate; diff_close still removes only these owned snapshot tabs.
					await vscode.commands.executeCommand("vscode.diff", view.left, view.right, view.title, {
						preserveFocus: diff.focus !== true, preview: false, viewColumn: source?.viewColumn ?? vscode.ViewColumn.One,
					});
					live();
				}
				entry.opening = false;
				if (unavailable.length) void vscode.window.showWarningMessage(`Pair review omitted snapshots: ${unavailable.map((file) => `${file.path}: ${file.unavailable}`).join("; ")}`);
				return { ok: true };
			} catch (error) {
				if (entry && id) await close(id, entry).catch(() => {});
				return { ok: false, error: (error as Error).message };
			}
		},
		async diff_close(args, owner) {
			try {
				check(owner);
				const { id } = checkDiffClose(args), entry = presentations.get(id);
				if (entry?.owner === owner.id) await close(id, entry);
				check(owner);
				return { ok: true };
			} catch (error) { return { ok: false, error: (error as Error).message }; }
		},
	};
	return {
		methods,
		disconnect(owner: Owner) {
			for (const [id, entry] of presentations) if (entry.owner === owner.id) void close(id, entry).catch(() => {});
		},
		dispose() {
			disposed = true;
			for (const [id, entry] of presentations) void close(id, entry).catch(() => {});
			changes.dispose(); provider.dispose(); changed.dispose(); contents.clear();
		},
	};
}
