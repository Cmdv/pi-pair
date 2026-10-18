import * as vscode from "vscode";
import { startPairTerminal } from "./launch.ts";

export function activate(context: vscode.ExtensionContext) {
	const launches = new Map<vscode.Terminal, vscode.Disposable>();
	context.subscriptions.push(
		vscode.commands.registerCommand("piPair.start", async () => {
			try { await startPairTerminal(vscode, launches); }
			catch (error) { void vscode.window.showErrorMessage(`Pi Pair: ${(error as Error).message}`); }
		}),
		vscode.window.onDidCloseTerminal((terminal) => {
			launches.get(terminal)?.dispose();
			launches.delete(terminal);
		}),
		{ dispose() {
			for (const launch of launches.values()) launch.dispose();
			launches.clear(); // Leave live terminals/drafts alone; a reload requires deliberate relaunch.
		} },
	);
}
