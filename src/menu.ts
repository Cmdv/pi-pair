import { ExtensionInputComponent, ExtensionSelectorComponent, type ExtensionContext, type ExtensionUIContext } from "@earendil-works/pi-coding-agent";

export type MenuResult = "back" | "closed" | "done";
export type MenuAction = MenuResult | "stay" | "parent" | void;
export type MenuRow = { label: string; action?: () => MenuAction | Promise<MenuAction> };
const BACK = "← Back";

/** Busy command dialogs use Pi's own components as overlays, leaving tool-owned selectors underneath intact. */
export function controlContext(ctx: ExtensionContext): ExtensionContext {
	if (ctx.mode !== "tui" || ctx.isIdle() || typeof ctx.ui.custom !== "function") return ctx;
	const select: ExtensionUIContext["select"] = (title, options, opts) => ctx.ui.custom((tui, _theme, _keys, done) => {
		const finish = (value?: string) => { opts?.signal?.removeEventListener("abort", cancel); component.dispose(); done(value); };
		const cancel = () => finish();
		const component = new ExtensionSelectorComponent(title, options, finish, cancel, { tui, timeout: opts?.timeout });
		opts?.signal?.addEventListener("abort", cancel, { once: true });
		if (opts?.signal?.aborted) queueMicrotask(cancel);
		return component;
	}, { overlay: true });
	const input: ExtensionUIContext["input"] = (title, placeholder, opts) => ctx.ui.custom((tui, _theme, _keys, done) => {
		const finish = (value?: string) => { opts?.signal?.removeEventListener("abort", cancel); component.dispose(); done(value); };
		const cancel = () => finish();
		const component = new ExtensionInputComponent(title, placeholder, finish, cancel, { tui, timeout: opts?.timeout });
		opts?.signal?.addEventListener("abort", cancel, { once: true });
		if (opts?.signal?.aborted) queueMicrotask(cancel);
		return component;
	}, { overlay: true });
	return { ...ctx, ui: { ...ctx.ui, select, input } };
}

/** Menus nest on the call stack: Back resumes the parent, cancellation closes every caller.
 * Rows are rebuilt after actions. Only a model request returns done; its action records the return menu in next.
 * LIVE captures the caller's revision; actions with their own awaits must check it before doing anything. */
export async function menu(ctx: Pick<ExtensionContext, "ui">, crumbs: string[], rows: () => MenuRow[], live: () => boolean,
	detail?: () => string): Promise<MenuResult> {
	const parent = crumbs.length > 1;
	while (live()) {
		const offered = rows();
		if (!offered.some((row) => !/^─+$/.test(row.label))) return parent ? "back" : "closed";
		const body = detail?.();
		const title = crumbs.join(" › ") + (body ? `\n${body}` : "");
		const choice = await ctx.ui.select(title, [...offered.map((row) => row.label), ...(parent ? [BACK] : [])]);
		if (!live() || choice === undefined) return "closed";
		if (parent && choice === BACK) return "back";
		if (/^─+$/.test(choice)) continue; // Plain-select frontends can choose a separator; it does nothing.
		const row = offered.find((row) => row.label === choice);
		if (!row) return "closed";
		const result = await row.action?.();
		if (!live()) return "closed";
		if (result === "closed" || result === "done") return result;
		if (result === "parent") return "back"; // The action finished here; return to the containing list.
		// A child came back, or an action finished (including a cancelled input): show this menu again.
	}
	return "closed";
}
