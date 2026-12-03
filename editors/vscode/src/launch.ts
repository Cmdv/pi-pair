import { realpathSync, statSync } from "node:fs";
import { basename, isAbsolute, relative, sep } from "node:path";
import type * as VSCode from "vscode";
import { listenBridge, type BridgeMethod } from "../../../protocol/bridge.ts";
import { preflightProjectHandoff, writeProjectHandoff } from "./project-handoff.ts";
import { findPi, INSTALL_GUIDE, launchEnvironment, piInvocation, probePi } from "./executable.ts";
import { documentMethods } from "./documents.ts";
import { sizeTerminalSplit, type EditorLayout } from "./layout.ts";
import { diffMethods } from "./diff.ts";
import { presentationMethods } from "./presentation.ts";

const OPTION_META_DECLINED = "piPair.macOptionIsMetaDeclined";

/** macOS integrated terminals need Option-as-Meta for Pi's Alt shortcuts; offer the setting once, never change it silently. */
export async function promptOptionAsMeta(vscode: typeof VSCode, memento: VSCode.Memento, platform: NodeJS.Platform = process.platform): Promise<void> {
	if (platform !== "darwin") return;
	const terminal = vscode.workspace.getConfiguration("terminal.integrated");
	if (terminal.get("macOptionIsMeta") === true || memento.get(OPTION_META_DECLINED) === true) return;
	const choice = await vscode.window.showInformationMessage(
		"Pi's Alt shortcuts (including Pair's ⌥P tab) need the integrated terminal to send Option as Meta. Enable \"terminal.integrated.macOptionIsMeta\"?",
		"Enable", "Don't ask again");
	if (choice === "Enable") await terminal.update("macOptionIsMeta", true, vscode.ConfigurationTarget.Global);
	else if (choice === "Don't ask again") await memento.update(OPTION_META_DECLINED, true);
}

const DIFF_VIEW_DECLINED = "piPair.diffViewDeclined";

/** Pair diffs read best side by side and wrapped; VS Code falls back to inline when narrow. Offer the settings once, never change them silently. */
export async function promptDiffView(vscode: typeof VSCode, memento: VSCode.Memento): Promise<void> {
	const diff = vscode.workspace.getConfiguration("diffEditor");
	if ((diff.get("useInlineViewWhenSpaceIsLimited") === false && diff.get("wordWrap") === "on") || memento.get(DIFF_VIEW_DECLINED) === true) return;
	const choice = await vscode.window.showInformationMessage(
		"Keep Pair diffs side by side and wrapped? Sets diffEditor.useInlineViewWhenSpaceIsLimited off and diffEditor.wordWrap on.",
		"Enable", "Don't ask again");
	if (choice === "Enable") {
		await diff.update("useInlineViewWhenSpaceIsLimited", false, vscode.ConfigurationTarget.Global);
		await diff.update("wordWrap", "on", vscode.ConfigurationTarget.Global);
	} else if (choice === "Don't ask again") await memento.update(DIFF_VIEW_DECLINED, true);
}

export async function startPairTerminal(vscode: typeof VSCode, launches: Map<VSCode.Terminal, VSCode.Disposable>, signal?: AbortSignal, sharedPresentation?: ReturnType<typeof presentationMethods>, destination?: string, storage?: string): Promise<void> {
	const checkLaunch = () => {
		signal?.throwIfAborted();
		if (!vscode.workspace.isTrusted) throw new Error("Trust this workspace before starting Pi Pair.");
	};
	checkLaunch();
	if (vscode.env.remoteName || vscode.env.uiKind === vscode.UIKind.Web) throw new Error("Pi Pair currently supports local desktop VS Code only (macOS, Linux and Windows).");
	const folders = vscode.workspace.workspaceFolders;
	if (!folders?.length) throw new Error("Open a local workspace folder before starting Pi Pair.");
	const inside = (parent: string, child: string) => { const path = relative(parent, child); return path === "" || (path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path)); };
	const folder = destination ? folders.find((item) => item.uri.scheme === "file" && inside(realpathSync.native(item.uri.fsPath), destination)) : folders.length === 1 ? folders[0] : (await vscode.window.showQuickPick(
		folders.map((folder) => ({ label: folder.name, description: folder.uri.fsPath, folder })),
		{ title: "Pi Pair: Choose launch folder", placeHolder: "Pi will start in this workspace folder" },
	))?.folder;
	if (!folder) { if (destination) throw new Error("The destination is not in this trusted workspace."); return; }
	checkLaunch();
	if (folder.uri.scheme !== "file") throw new Error("Pi Pair requires a local file workspace folder.");
	const root = realpathSync.native(destination ?? folder.uri.fsPath);
	if (destination && root !== destination) throw new Error("The destination directory changed.");
	const env = launchEnvironment();
	let executable = findPi(env), version: string;
	for (;;) {
		checkLaunch();
		let problem = "Pi was not found on VS Code's PATH. Install Pi or select its executable.";
		if (executable) {
			try { version = await probePi(executable, root, env); break; }
			catch (error) { problem = (error as Error).message; }
		}
		checkLaunch();
		const action = await vscode.window.showErrorMessage(`Pi Pair: ${problem}`, "Select executable…", "Retry", "Installation guide");
		checkLaunch();
		if (action === "Installation guide") { await vscode.env.openExternal(vscode.Uri.parse(INSTALL_GUIDE)); continue; }
		if (action === "Retry") { executable = executable ?? findPi(env); continue; }
		if (action !== "Select executable…") return;
		const selected = await vscode.window.showOpenDialog({ title: "Select the installed Pi executable", canSelectMany: false, canSelectFolders: false, openLabel: "Select Pi" });
		if (!selected?.length) return;
		checkLaunch();
		if (selected[0].scheme !== "file") throw new Error("Choose a local Pi executable.");
		executable = selected[0].fsPath;
	}
	checkLaunch();
	const command = piInvocation(executable!, env);
	let timer: ReturnType<typeof setTimeout> | undefined, disposed = false, connected = false;
	const diffs = diffMethods(vscode), presentation = sharedPresentation ?? presentationMethods(vscode);
	let terminal: VSCode.Terminal | undefined, handoff: { id: string; root: string; expires: number } | undefined;
	const retry = async (target: string, action: () => Promise<void>) => {
		try { await action(); }
		catch (error) {
			const choice = await vscode.window.showErrorMessage(`Pi Pair could not open ${target}: ${(error as Error).message}`, "Retry");
			if (choice === "Retry") await retry(target, action);
		}
	};
	const handoffMethods: Record<string, BridgeMethod> = storage ? {
		project_prepare: async (args, owner) => {
			try {
				if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error("Invalid project handoff.");
				const item = args as Record<string, unknown>;
				if (Object.keys(item).length !== 2 || typeof item.id !== "string" || !/^[a-f0-9-]{36}$/.test(item.id) || typeof item.directory !== "string" || !isAbsolute(item.directory) || /[\u0000-\u001f\u007f]/.test(item.directory)) throw new Error("Invalid project handoff.");
				const target = realpathSync.native(item.directory);
				if (target !== item.directory || !statSync(target).isDirectory() || target === root) throw new Error("Project directory is unavailable or changed.");
				checkLaunch();
				await probePi(executable!, target, env);
				const local = vscode.workspace.workspaceFolders?.some((folder) => folder.uri.scheme === "file" && inside(realpathSync.native(folder.uri.fsPath), target));
				if (!local) {
					preflightProjectHandoff(storage, target);
					if (!(await vscode.commands.getCommands(true)).includes("vscode.openFolder")) throw new Error("Opening a new VS Code window is unavailable.");
				}
				owner.signal.throwIfAborted(); checkLaunch();
				if (!terminal || disposed) throw new Error("The originating terminal is unavailable.");
				handoff = { id: item.id, root: target, expires: Date.now() + 60000 };
				return { ok: true };
			} catch (error) {
				owner.signal.throwIfAborted();
				return { ok: false, error: error instanceof Error ? error.message : "Could not prepare the project handoff." };
			}
		},
		project_cancel: async (args) => {
			if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error("Invalid project cancellation.");
			const item = args as Record<string, unknown>;
			if (Object.keys(item).length !== 1 || typeof item.id !== "string") throw new Error("Invalid project cancellation.");
			if (handoff?.id === item.id) handoff = undefined;
			return { ok: true };
		},
	} : {};
	const bridge = await listenBridge({ root, editor: `VS Code ${vscode.version}`, methods: { ...documentMethods(vscode), ...diffs.methods, ...presentation.methods, ...handoffMethods },
		onDisconnect: (owner) => { diffs.disconnect(owner); presentation.disconnect(owner); }, onHandshake: () => {
			connected = true;
			clearTimeout(timer);
		},
	}).catch((error) => { diffs.dispose(); if (!sharedPresentation) presentation.dispose(); throw error; });
	const dispose = () => { disposed = true; clearTimeout(timer); signal?.removeEventListener("abort", dispose); bridge.dispose(); diffs.dispose(); if (!sharedPresentation) presentation.dispose(); };
	signal?.addEventListener("abort", dispose, { once: true });
	try {
		checkLaunch();
		// Activate the actual source group, not a terminal that currently has focus.
		const source = vscode.window.activeTextEditor ?? vscode.window.visibleTextEditors[0];
		if (source) await vscode.window.showTextDocument(source.document, { viewColumn: source.viewColumn, selection: source.selection });
		await vscode.commands.executeCommand("workbench.action.newGroupRight");
		try { // The Pi terminal column takes ~35% of the fresh split; sizing is cosmetic and never blocks the launch.
			const column = vscode.window.tabGroups.activeTabGroup.viewColumn;
			const layout = await vscode.commands.executeCommand<EditorLayout>("vscode.getEditorLayout");
			await vscode.commands.executeCommand("vscode.setEditorLayout", sizeTerminalSplit(layout, column - 1, column));
		} catch { /* An unusual layout keeps the native split. */ }
		checkLaunch();
		if (disposed) throw new Error("Pi Pair startup was cancelled before launch.");
		terminal = vscode.window.createTerminal({
			name: `Pi Pair: ${destination ? basename(root) : folder.name} (Pi ${version})`, cwd: root, isTransient: true,
			shellPath: command.file, shellArgs: command.windowsVerbatimArguments ? command.args.join(" ") : command.args,
			location: { viewColumn: vscode.window.tabGroups.activeTabGroup.viewColumn }, strictEnv: true,
			env: { ...env, PI_PAIR_BRIDGE_ENDPOINT: bridge.endpoint, PI_PAIR_BRIDGE_TOKEN: bridge.token },
		});
		const ownerTerminal = terminal;
		const onExit = storage ? vscode.window.onDidCloseTerminal((closed) => {
			if (closed !== ownerTerminal) return;
			onExit?.dispose();
			const pending = handoff; handoff = undefined;
			if (!pending || !storage) return;
			if (pending.expires < Date.now()) { void vscode.window.showWarningMessage(`The project handoff expired. Open Pi Pair in ${pending.root} manually.`); return; }
			void retry(pending.root, async () => {
				const local = vscode.workspace.workspaceFolders?.some((item) => item.uri.scheme === "file" && inside(realpathSync.native(item.uri.fsPath), pending.root));
				if (local) await startPairTerminal(vscode, launches, signal, sharedPresentation, pending.root, storage);
				else {
					writeProjectHandoff(storage, pending.root);
					await retry(pending.root, async () => { await vscode.commands.executeCommand("vscode.openFolder", vscode.Uri.file(pending.root), { forceNewWindow: true }); });
				}
			});
		}) : undefined;
		signal?.addEventListener("abort", () => onExit?.dispose(), { once: true });
		launches.set(terminal, { dispose });
		terminal.show(false);
		timer = setTimeout(() => {
			void Promise.resolve(vscode.window.showWarningMessage(`Pi ${version} was verified, but the Pair backend has not connected. Check that the current Pair backend is installed/enabled in Pi. Retry opens a fresh terminal and leaves the existing session alone.`, "Retry"))
				.then((action) => {
					if (action === "Retry" && !disposed && !connected) return startPairTerminal(vscode, launches, signal, sharedPresentation, destination, storage);
				}).catch((error) => { if (!disposed) void vscode.window.showErrorMessage(`Pi Pair: ${(error as Error).message}`); });
		}, 15000);
		// The editor tab can appear before its terminal input exists. Focus again once
		// the process is ready, but never revive a closed or cancelled launch.
		await terminal.processId;
		checkLaunch();
		if (!disposed && launches.has(terminal)) terminal.show(false);
	} catch (error) { dispose(); throw error; }
}
