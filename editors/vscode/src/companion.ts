import { realpathSync } from "node:fs";
import type * as VSCode from "vscode";
import { claimProjectHandoff } from "./project-handoff.ts";
import { closeStaleDiffTabs } from "./diff.ts";
import { promptDiffView, promptOptionAsMeta, startPairTerminal } from "./launch.ts";
import { presentationMethods } from "./presentation.ts";

/** The activation boundary is host-injected so tests exercise the actual registrations. */
export function activateCompanion(vscode: typeof VSCode, context: VSCode.ExtensionContext): void {
	const report = (error: unknown) => void vscode.window.showErrorMessage(`Pi Pair: ${(error as Error).message}`);
	void Promise.resolve(closeStaleDiffTabs(vscode)).catch(report);
	const launches = new Map<VSCode.Terminal, VSCode.Disposable>();
	const activeTerminal = () => {
		void vscode.commands.executeCommand("setContext", "piPair.running", launches.size > 0);
		return vscode.commands.executeCommand("setContext", "piPair.terminal", !!vscode.window.activeTerminal && launches.has(vscode.window.activeTerminal));
	};
	void activeTerminal();
	const lifetime = new AbortController(), presentation = presentationMethods(vscode);
	const storage = context.globalStorageUri?.fsPath;
	// This extension is only activated for trusted workspaces. The handoff is claimed once, after trust.
	void (async () => {
		if (!storage || !vscode.workspace.isTrusted || vscode.env.remoteName || vscode.env.uiKind === vscode.UIKind.Web) return;
		const folders = vscode.workspace.workspaceFolders;
		if (folders?.length !== 1 || folders[0].uri.scheme !== "file") return;
		const root = realpathSync.native(folders[0].uri.fsPath);
		if (!claimProjectHandoff(storage, root)) return;
		const open = async (): Promise<void> => {
			try { await startPairTerminal(vscode, launches, lifetime.signal, presentation, root, storage); }
			catch (error) {
				const action = await vscode.window.showErrorMessage(`Pi Pair could not open ${root}: ${(error as Error).message}`, "Retry");
				if (action === "Retry") await open();
			} finally { void activeTerminal(); }
		};
		await open();
	})().catch(report);
	context.subscriptions.push(
		presentation,
		vscode.commands.registerCommand("piPair.dismissShow", () => presentation.dismissShow().catch(report)),
		vscode.window.onDidChangeActiveTerminal(() => { void activeTerminal(); }),
		// The editor half of the edit/check loop: jump back to Pair after saving. It only moves focus; it sends Pair nothing.
		vscode.commands.registerCommand("piPair.focus", () => {
			const terminal = [...launches.keys()].at(-1);
			if (!terminal) return report(new Error("Start Pi Pair first."));
			terminal.show(false);
		}),
		vscode.commands.registerCommand("piPair.start", async () => {
			// Optional settings offers must never delay or abort the actual launch.
			void promptOptionAsMeta(vscode, context.globalState).catch(report);
			void promptDiffView(vscode, context.globalState).catch(report);
			try { await startPairTerminal(vscode, launches, lifetime.signal, presentation, undefined, storage); }
			catch (error) { report(error); }
			finally { void activeTerminal(); }
		}),
		vscode.window.onDidCloseTerminal((terminal) => {
			launches.get(terminal)?.dispose(); launches.delete(terminal); void activeTerminal();
		}),
		{ dispose() {
			lifetime.abort();
			for (const launch of launches.values()) launch.dispose();
			launches.clear(); // Do not close terminals or discard their drafts on reload.
			void activeTerminal();
		} },
	);
}
