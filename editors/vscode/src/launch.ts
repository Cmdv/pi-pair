import { realpathSync } from "node:fs";
import type * as VSCode from "vscode";
import { listenBridge } from "../../../protocol/bridge.ts";

export async function startPairTerminal(vscode: typeof VSCode, launches: Map<VSCode.Terminal, VSCode.Disposable>): Promise<void> {
	if (!vscode.workspace.isTrusted) throw new Error("Trust this workspace before starting Pi Pair.");
	if (vscode.env.remoteName || vscode.env.uiKind === vscode.UIKind.Web) throw new Error("Pi Pair currently supports local desktop VS Code only (macOS, Linux and Windows).");
	const folders = vscode.workspace.workspaceFolders;
	if (!folders?.length) throw new Error("Open a local workspace folder before starting Pi Pair.");
	const folder = folders.length === 1 ? folders[0] : (await vscode.window.showQuickPick(
		folders.map((folder) => ({ label: folder.name, description: folder.uri.fsPath, folder })),
		{ title: "Pi Pair: Choose launch folder", placeHolder: "Pi will start in this workspace folder" },
	))?.folder;
	if (!folder) return;
	if (!vscode.workspace.isTrusted) throw new Error("Workspace trust changed; Pi Pair was not started.");
	if (folder.uri.scheme !== "file") throw new Error("Pi Pair requires a local file workspace folder.");
	const root = realpathSync.native(folder.uri.fsPath);
	let timer: ReturnType<typeof setTimeout> | undefined;
	const bridge = await listenBridge({ root, editor: `VS Code ${vscode.version}`, onConnect: () => clearTimeout(timer) });
	const dispose = () => { clearTimeout(timer); bridge.dispose(); };
	try {
		// Trust may change while the listener is being created. No agent runs before this recheck.
		if (!vscode.workspace.isTrusted) throw new Error("Workspace trust changed; Pi Pair was not started.");
		timer = setTimeout(() => {
			void vscode.window.showWarningMessage("Pi Pair has not connected. Check that pi is available on the terminal's PATH and the Pair backend is installed/enabled. Restart using Pi Pair: Start after fixing setup.");
		}, 15000);
		const terminal = vscode.window.createTerminal({
			name: `Pi Pair: ${folder.name}`, cwd: root, isTransient: true,
			location: { viewColumn: vscode.ViewColumn.Beside },
			env: { PI_PAIR_BRIDGE_ENDPOINT: bridge.endpoint, PI_PAIR_BRIDGE_TOKEN: bridge.token, PI_PAIR_EDITOR: null },
		});
		launches.set(terminal, { dispose });
		terminal.show();
		terminal.sendText("pi", true); // Only bootstrap a fresh terminal; never type replies or controls into a live draft.
	} catch (error) { dispose(); throw error; }
}
