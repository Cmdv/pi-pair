import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

export type MenuResult = "back" | "closed" | "done";
export type MenuAction = MenuResult | "stay" | "parent" | void;
export type MenuRow = { label: string; action?: () => MenuAction | Promise<MenuAction> };
const BACK = "← Back";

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
		if (result === "parent") return "back"; // The action removed this menu's subject (Delete, Mark spec as done, Restore).
		// A child came back, or an action finished (including a cancelled input): show this menu again.
	}
	return "closed";
}
