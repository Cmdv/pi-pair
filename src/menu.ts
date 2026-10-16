import { ExtensionInputComponent, ExtensionSelectorComponent, keyHint, rawKeyHint, type ExtensionContext, type ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import { Key, matchesKey, wrapTextWithAnsi } from "@earendil-works/pi-tui";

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

/** Terminal menus own their navigation; plain selects remain the RPC contract. */
function terminalMenu(ctx: Pick<ExtensionContext, "ui"> & Partial<Pick<ExtensionContext, "isIdle">>, title: string, options: string[], openOptions?: (close: () => void) => void) {
	return ctx.ui.custom<string | undefined>((tui, theme, keys, done) => {
		const selectable = options.map((label, index) => ({ label, index })).filter(({ label }) => label !== BACK && !/^─+$/.test(label));
		let row = 0;
		const move = (delta: number) => { row = (row + delta + selectable.length) % selectable.length; tui.requestRender(); };
		return {
			invalidate() {},
			handleInput(data: string) {
				if (openOptions && matchesKey(data, Key.ctrlAlt("p"))) openOptions(() => done(undefined));
				else if (keys.matches(data, "tui.select.cancel")) done(undefined);
				else if (matchesKey(data, Key.left) && options.includes(BACK)) done(BACK);
				else if (keys.matches(data, "tui.select.up") || data === "k") move(-1);
				else if (keys.matches(data, "tui.select.down") || data === "j") move(1);
				else if (keys.matches(data, "tui.select.confirm")) done(selectable[row]?.label);
			},
			handleMouse(event) {
				if (event.type === "wheel") { if (event.wheelDelta) move(event.wheelDelta < 0 ? -1 : 1); return { handled: true }; }
			},
			render(width: number) {
				const height = Math.max(1, tui.terminal.rows - 5);
				const heading = [...wrapTextWithAnsi(theme.bold(title.replace(/^Pair(?= ›|$)/, "Home")), width), ""];
				let selected = 0, bodyOffset = 0;
				const body = options.flatMap((label, index) => {
					if (label === BACK) return [];
					const here = index === selectable[row]?.index;
					const text = /^─+$/.test(label) ? theme.fg("dim", `  ${label}`)
						: `${here ? theme.fg("accent", "→ ") : "  "}${theme.fg(/ · (agreed|done)(?: ·|$)/.test(label) ? "success" : "text", label)}`;
					const lines = wrapTextWithAnsi(text, width);
					if (here) selected = bodyOffset;
					bodyOffset += lines.length;
					return lines;
				});
				const cancelLabel = options.includes(BACK) ? "close" : "cancel";
				const cancel = keys.getKeys("tui.select.cancel").includes("escape") ? rawKeyHint("escape", cancelLabel) : keyHint("tui.select.cancel", cancelLabel);
				const hint = `↑/↓ move · ${keyHint("tui.select.confirm", "confirm")}${options.includes(BACK) ? " · ← back" : ""} · ${cancel}`;
				const footer = ["", ...wrapTextWithAnsi(hint, width), theme.fg("border", "─".repeat(width))];
				const top = heading.slice(0, Math.max(0, height - footer.length - 1));
				const available = Math.max(1, height - top.length - footer.length);
				const first = Math.max(0, Math.min(selected - Math.floor(available / 2), body.length - available));
				return [...top, ...body.slice(first, first + available), ...footer].slice(0, height);
			},
		};
	}, { overlay: title === "Options" || ctx.isIdle?.() === false, overlayOptions: { width: "100%", margin: 1 } });
}

/** Menus nest on the call stack: Back resumes the parent, cancellation closes every caller.
 * Rows are rebuilt after actions. Only a model request returns done; its action records the return menu in next.
 * LIVE captures the caller's revision; actions with their own awaits must check it before doing anything. */
export async function menu(ctx: Pick<ExtensionContext, "ui"> & Partial<Pick<ExtensionContext, "mode" | "isIdle">>, crumbs: string[], rows: () => MenuRow[], live: () => boolean,
	detail?: () => string, openOptions?: (close: () => void) => void): Promise<MenuResult> {
	const parent = crumbs.length > 1;
	while (live()) {
		const offered = rows();
		if (!offered.some((row) => !/^─+$/.test(row.label))) return parent ? "back" : "closed";
		const body = detail?.();
		const title = crumbs.join(" › ") + (body ? `\n${body}` : "");
		const options = [...offered.map((row) => row.label), ...(parent ? [BACK] : [])];
		const choice = await (ctx.mode === "tui" && typeof ctx.ui.custom === "function" ? terminalMenu(ctx, title, options, openOptions) : ctx.ui.select(title, options));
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
