import type * as VSCode from "vscode";

class EventEmitter<T> {
	listeners = new Set<(value: T) => void>();
	event = (listener: (value: T) => void) => { this.listeners.add(listener); return { dispose: () => this.listeners.delete(listener) }; };
	fire(value: T) { for (const listener of this.listeners) listener(value); }
	dispose() { this.listeners.clear(); }
}
class TabInputTextDiff {
	original: any; modified: any;
	constructor(original: any, modified: any) { this.original = original; this.modified = modified; }
}
class TabInputText { uri: any; constructor(uri: any) { this.uri = uri; } }

export function diffHost() {
	const tabChanges = new EventEmitter<void>(), providers = new Map<string, any>();
	const tabs: any[] = [], documents: any[] = [], opened: any[] = [], warnings: string[] = [];
	const uri = (value: string) => ({ scheme: value.split(":")[0], toString: () => value });
	const state = { trusted: true, async opening() {}, closed: 0 };
	const host = {
		EventEmitter, TabInputTextDiff, TabInputText,
		Uri: { parse: uri }, ViewColumn: { One: 1 },
		workspace: {
			get isTrusted() { return state.trusted; }, textDocuments: documents,
			registerTextDocumentContentProvider(scheme: string, provider: unknown) { providers.set(scheme, provider); return { dispose: () => providers.delete(scheme) }; },
		},
		window: {
			visibleTextEditors: [{ document: { uri: { scheme: "file" } }, viewColumn: 3 }],
			tabGroups: {
				all: [{ tabs }], onDidChangeTabs: tabChanges.event,
				async close(selected: any[]) { for (const tab of selected) { const i = tabs.indexOf(tab); if (i !== -1) tabs.splice(i, 1); } state.closed += selected.length; tabChanges.fire(); return true; },
			},
			async showWarningMessage(message: string) { warnings.push(message); },
		},
		commands: {
			async executeCommand(name: string, left: any, right: any, title: string, options: any) {
				if (name !== "vscode.diff") throw new Error("Only the native diff command belongs here.");
				const read = (uri: any) => providers.get(uri.scheme).provideTextDocumentContent(uri);
				opened.push({ left, right, before: read(left), after: read(right), title, options });
				await state.opening();
				tabs.push({ input: new TabInputTextDiff(left, right) }); tabChanges.fire();
			},
		},
	} as unknown as typeof VSCode;
	return { host, providers, tabs, documents, opened, warnings, state, tabChanges, uri };
}
