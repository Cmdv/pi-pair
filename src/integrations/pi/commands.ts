/** Discoverable Pair commands; named plans and session choices remain arguments to /pair:start. */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { PairView } from "../../view/shell/view.ts";
export function registerCommand(pi: ExtensionAPI, view: PairView, stop: (ctx: ExtensionContext) => void | Promise<void>) {
	pi.registerCommand("pair:start", {
		description: "Start Pair",
		handler: async (args, ctx) => {
			try {
				if (ctx.mode !== "tui") { ctx.ui.notify("Pair's view needs Pi's terminal UI. The editor connects through the bridge.", "info"); return; }
				await view.command(ctx, args.trim());
			} catch (error) { view.error(error); }
		},
	});
	pi.registerCommand("pair:settings", {
		description: "Open Pair settings",
		handler: async (_args, ctx) => {
			try {
				if (ctx.mode !== "tui") { ctx.ui.notify("Pair's settings need Pi's terminal UI.", "info"); return; }
				await view.settings(ctx);
			} catch (error) { view.error(error); }
		},
	});
	pi.registerCommand("pair:stop", {
		description: "Stop Pair and return to normal Pi",
		handler: async (_args, ctx) => {
			try {
				await stop(ctx); ctx.ui.notify("Pair stopped. Use /pair:start to turn it on again.", "info");
			} catch (error) { view.error(error); }
		},
	});
}
