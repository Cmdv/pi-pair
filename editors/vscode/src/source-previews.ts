import type * as VSCode from "vscode";

type ReturnTo = { uri: VSCode.Uri; selection?: VSCode.Range; preview: boolean };
type Preview = { owner: string; group: VSCode.TabGroup; tab: VSCode.Tab; uri: VSCode.Uri; selection: VSCode.Range; back?: ReturnTo };

/** Own only tabs created by automatic source following, never kept tabs or dirty buffers. */
export function sourcePreviews(vscode: typeof VSCode, otherOwner: (owner: string, uri: VSCode.Uri) => string | undefined) {
	const previews = new Map<VSCode.TabGroup, Preview>();
	// Replacing the final preview with an empty, read-only editor keeps the source group alive.
	// Closing that final tab instead can collapse the split and move the Pair terminal left.
	const blank = vscode.Uri.parse("pi-pair-source:/Source preview");
	const provider = vscode.workspace.registerTextDocumentContentProvider(blank.scheme, { provideTextDocumentContent: () => "" });
	let pending = 0, disposed = false;
	const disposeProvider = () => { if (disposed && !pending) provider.dispose(); };
	const same = (a: VSCode.Uri, b: VSCode.Uri) => a.toString() === b.toString();
	const textTab = (tab: VSCode.Tab, uri: VSCode.Uri) => tab.input instanceof vscode.TabInputText && same(tab.input.uri, uri);
	const temporary = (entry: Preview) => entry.group.tabs.includes(entry.tab) && entry.tab.isPreview && !entry.tab.isDirty
		&& !vscode.workspace.textDocuments.some(doc => same(doc.uri, entry.uri) && doc.isDirty);
	function tabAt(column: VSCode.ViewColumn | undefined, uri: VSCode.Uri) {
		const group = vscode.window.tabGroups.all.find(group => group.viewColumn === column);
		const tab = group?.tabs.find(tab => textTab(tab, uri));
		return group && tab ? { group, tab } : undefined;
	}
	function previous(group: VSCode.TabGroup | undefined): ReturnTo | undefined {
		if (!group) return;
		const tab = group.activeTab;
		if (!tab || !(tab.input instanceof vscode.TabInputText)) return;
		const uri = tab.input.uri, editor = vscode.window.visibleTextEditors.find(editor => editor.viewColumn === group.viewColumn && same(editor.document.uri, uri));
		return { uri, selection: editor?.selection, preview: tab.isPreview };
	}
	async function restore(entry: Preview, target: ReturnTo | undefined, live: () => boolean) {
		let doc: VSCode.TextDocument;
		try { doc = await vscode.workspace.openTextDocument(vscode.workspace.isTrusted && target ? target.uri : blank); }
		catch { doc = await vscode.workspace.openTextDocument(blank); target = undefined; }
		if (!live() || !temporary(entry)) return;
		await vscode.window.showTextDocument(doc, { viewColumn: entry.group.viewColumn, preserveFocus: true,
			preview: target?.preview ?? true, selection: target?.selection });
	}
	async function release(entry: Preview) {
		const live = () => previews.get(entry.group) === entry;
		if (!live()) return;
		const shared = otherOwner(entry.owner, entry.uri);
		if (shared) { entry.owner = shared; return; }
		pending++;
		try {
			if (!temporary(entry)) return;
			if (entry.group.activeTab === entry.tab) await restore(entry, entry.back, live);
			// The replacement is already present. Never close a last tab, a pinned tab, or a dirty tab.
			if (live() && temporary(entry) && entry.group.tabs.length > 1) await vscode.window.tabGroups.close([entry.tab], true);
		} finally { if (live()) previews.delete(entry.group); pending--; disposeProvider(); }
	}
	return {
		async show(owner: string, doc: VSCode.TextDocument, column: VSCode.ViewColumn, selection: VSCode.Range, live: () => void) {
			pending++;
			try {
				const group = vscode.window.tabGroups.all.find(group => group.viewColumn === column), old = group && previews.get(group);
				const existing = group?.tabs.find(tab => textTab(tab, doc.uri));
				const back = old && old.group.activeTab === old.tab && temporary(old) ? old.back : previous(group);
				const editor = await vscode.window.showTextDocument(doc, { preserveFocus: true, preview: true, viewColumn: column, selection });
				const at = tabAt(editor.viewColumn, doc.uri), entry = at && (!existing || existing === old?.tab)
					? { ...at, owner, uri: doc.uri, selection, back } : undefined;
				try { live(); }
				catch (error) {
					if (entry && temporary(entry)) {
						const latest = previews.get(entry.group);
						if (latest && latest !== old) {
							// An older reveal resolved after a newer one: restore the newer owner's source, not our baseline.
							await restore(entry, { uri: latest.uri, selection: latest.selection, preview: latest.tab.isPreview }, () => previews.get(entry.group) === latest);
							const restored = tabAt(editor.viewColumn, latest.uri);
							if (restored && previews.get(entry.group) === latest) latest.tab = restored.tab;
						} else { previews.set(entry.group, entry); await release(entry); }
					}
					throw error;
				}
				if (entry && temporary(entry)) previews.set(entry.group, entry);
				return editor;
			} finally { pending--; disposeProvider(); }
		},
		async clear(owner: string) {
			for (const entry of [...previews.values()].filter(entry => entry.owner === owner)) await release(entry);
		},
		dispose() {
			disposed = true;
			void Promise.all([...previews.values()].map(release)).catch(error => console.error("Pi Pair source cleanup:", error)).finally(disposeProvider);
		},
	};
}
