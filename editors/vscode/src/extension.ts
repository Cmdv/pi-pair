import * as vscode from "vscode";
import { closeStaleDiffTabs } from "./diff.ts";
import { promptDiffView, promptOptionAsMeta, startPairTerminal } from "./launch.ts";
import { presentationMethods, type PresentationHooks } from "./presentation.ts";
import { createNavigator } from "./navigator.ts";
import { replyInputs } from "./reply.ts";

export function activate(context: vscode.ExtensionContext) {
	// Pair's panes show live-session content only; restored shells from a previous window are closed, never revived stale.
	void closeStaleDiffTabs(vscode);
	context.subscriptions.push(vscode.window.registerWebviewPanelSerializer("piPair.locations", {
		async deserializeWebviewPanel(panel) { panel.dispose(); },
	}));
	const launches = new Map<vscode.Terminal, vscode.Disposable>();
	const activeTerminal = () => vscode.commands.executeCommand("setContext", "piPair.terminal", !!vscode.window.activeTerminal && launches.has(vscode.window.activeTerminal));
	void activeTerminal();
	const lifetime = new AbortController(), hooks: PresentationHooks = {}, presentation = presentationMethods(vscode, hooks);
	const navigator = createNavigator(vscode, context.extensionUri, presentation, (owner, id) => replies.compose(owner, id), (owner, id, action) => replies.action(owner, id, action));
	const replies = replyInputs(vscode, presentation, (owner, id) => navigator.replyInput(owner, id));
	hooks.present = (owner) => navigator.reveal(owner, false);
	hooks.source = () => navigator.source();
	const run = (action: () => Promise<void>) => action().catch(navigator.report);
	context.subscriptions.push(
		presentation, navigator, replies,
		vscode.commands.registerCommand("piPair.openLocations", () => run(() => navigator.reveal())),
		vscode.commands.registerCommand("piPair.nextNote", () => run(() => navigator.act("next"))),
		vscode.commands.registerCommand("piPair.previousNote", () => run(() => navigator.act("previous"))),
		vscode.commands.registerCommand("piPair.replyNote", () => run(() => navigator.act("reply"))),
		vscode.commands.registerCommand("piPair.checkChanges", () => run(() => navigator.act("check"))),
		vscode.commands.registerCommand("piPair.dismissNote", () => run(() => navigator.act("dismiss"))),
		vscode.commands.registerCommand("piPair.dismissShow", () => presentation.dismissShow()),
		// A note's comment acts on its own note, wherever the notes pane is.
		...([["commentReply", "reply"], ["commentCheck", "check"], ["commentDone", "done"], ["commentUndone", "done"], ["commentDismiss", "dismiss"]] as const).map(([name, action]) =>
			vscode.commands.registerCommand(`piPair.${name}`, (thread: vscode.CommentThread) => run(async () => {
				const note = presentation.noteOf(thread);
				if (!note) throw new Error("This comment is not a current Pair note.");
				await navigator.act(action, note.owner, note.id);
			}))),
		vscode.window.onDidChangeActiveTerminal(() => { void activeTerminal(); }),
		vscode.commands.registerCommand("piPair.start", async () => {
			// Non-blocking: the offer must never delay or abort the actual launch.
			void promptOptionAsMeta(vscode, context.globalState).catch((error) => void vscode.window.showErrorMessage(`Pi Pair: ${(error as Error).message}`));
			void promptDiffView(vscode, context.globalState).catch((error) => void vscode.window.showErrorMessage(`Pi Pair: ${(error as Error).message}`));
			try { await startPairTerminal(vscode, launches, lifetime.signal, presentation, replies); }
			catch (error) { void vscode.window.showErrorMessage(`Pi Pair: ${(error as Error).message}`); }
			finally { void activeTerminal(); }
		}),
		vscode.window.onDidCloseTerminal((terminal) => {
			launches.get(terminal)?.dispose();
			launches.delete(terminal);
			void activeTerminal();
		}),
		{ dispose() {
			lifetime.abort();
			for (const launch of launches.values()) launch.dispose();
			launches.clear(); // Leave live terminals/drafts alone; a reload requires deliberate relaunch.
			void activeTerminal();
		} },
	);
}
