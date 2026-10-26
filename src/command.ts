/** /pair opens Home (or an existing named plan); the view's session choices use the same command-only Pi APIs. */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { PairView } from "./view/view.ts";
export function registerCommand(pi: ExtensionAPI, view: PairView) {
	pi.registerCommand("pair", {
		description: "Open Pair; /pair <name> opens an existing plan",
		handler: async (args, ctx) => {
			try {
				if (ctx.mode !== "tui") { ctx.ui.notify("Pair's view needs Pi's terminal UI. The editor connects through the bridge.", "info"); return; }
				await view.command(ctx, args.trim());
			} catch (error) { ctx.ui.notify((error as Error).message, "error"); }
		},
	});
}
