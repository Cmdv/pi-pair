/** The /pair command: `/pair` opens Home, `/pair <name>` opens a spec, and the controls the editors bind keys to. Work starts from the menus. */
import type { ExtensionAPI, ExtensionCommandContext, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Key } from "@earendil-works/pi-tui";
import { Value } from "typebox/value";
import { clear } from "./adapter.ts";
import { settingsSchema } from "./core/settings.ts";
import { menus } from "./menus.ts";
import type { Shell } from "./shell.ts";

export function registerCommand(pi: ExtensionAPI, shell: Shell, sync: (ctx: ExtensionContext) => void) {
	const menu = menus(shell, sync);
	const options = async (ctx: ExtensionContext) => {
		if (!ctx.hasUI) return ctx.ui.notify(shell.status(ctx.cwd) ?? "Pair is off.", "info");
		if (await menu.options(ctx) === undefined) ctx.ui.notify("A Pair menu is already open.", "info");
	};

	const controls: Record<string, (rest: string, ctx: ExtensionCommandContext) => Promise<unknown> | void> = {
		menu: (_rest, ctx) => options(ctx),
		exit: (_rest, ctx) => menu.exit(ctx),
		/** Dismiss every note: in the editor, and from the spec's work file. */
		async clear(rest, ctx) {
			if (rest !== "all") throw new Error("Use: /pair --control clear all");
			const connected = await shell.editor.connection;
			if (connected?.capabilities.has("clear")) await clear(connected.send, { all: true }, connected.signal);
			shell.saveWork(ctx.cwd, { ...shell.work(ctx.cwd), notes: {} });
		},
		// shortcut: settings are text until stage 5 gives them their menu.
		set(rest, ctx) {
			const [key, value] = rest.split(/\s+/);
			if (!Object.hasOwn(settingsSchema.properties, key ?? "")) throw new Error(`Settings: ${Object.keys(settingsSchema.properties).join(", ")}.`);
			const work = shell.work(ctx.cwd), next = { ...work.settings, [key]: value };
			if (!Value.Check(settingsSchema, next)) throw new Error(`${value} is not a choice for ${key}.`);
			shell.saveWork(ctx.cwd, { ...work, settings: next });
			sync(ctx); shell.show(ctx);
		},
	};

	pi.registerShortcut?.(Key.ctrlAlt("o"), { description: "Open Pair options", handler: (ctx) => { void options(ctx).catch((error) => ctx.ui.notify((error as Error).message, "error")); } });
	pi.registerCommand("pair:options", {
		description: "Open Pair options: the current spec's view, or Home",
		handler: async (_args, ctx) => { await options(ctx); },
	});
	pi.registerCommand("pair", {
		description: "Pair: /pair opens Home, /pair <name> opens or creates a spec",
		handler: async (args, ctx) => {
			try {
				const input = args.trim();
				const control = /^--control\s+(\S+)\s*([\s\S]*)$/.exec(input);
				if (control) {
					if (!Object.hasOwn(controls, control[1])) throw new Error(`Unknown control. Choose one of: ${Object.keys(controls).join(", ")}.`);
					await controls[control[1]](control[2].trim(), ctx);
					return;
				}
				if (input) shell.open(ctx, input);
				else { shell.on = true; shell.persist(); shell.show(ctx); }
				sync(ctx);
				if (!ctx.hasUI) ctx.ui.notify(shell.status(ctx.cwd)!, "info");
				else if (await (input ? menu.options(ctx) : menu.home(ctx)) === undefined) ctx.ui.notify("A Pair menu is already open.", "info");
			} catch (error) { ctx.ui.notify((error as Error).message, "error"); }
		},
	});
	return menu;
}
