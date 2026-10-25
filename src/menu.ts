import { keyHint, rawKeyHint, type ExtensionContext, type KeybindingsManager, type Theme } from "@earendil-works/pi-coding-agent";
import { Key, matchesKey, visibleWidth, wrapTextWithAnsi, type Component, type TUI } from "@earendil-works/pi-tui";

export type MenuResult = "back" | "closed" | "done";
export type MenuAction = MenuResult | "stay" | "parent" | void;
export type MenuRow = { label: string; action?: () => MenuAction | Promise<MenuAction>; save?: boolean };
/** A row that starts with INDENT is text set under the row above it: shown, never chosen (the terminal skips it; Emacs does too). */
export const INDENT = "    ";
export const isText = (label: string | undefined) => !!label && label.startsWith(INDENT);
/** A row that ends with TOGGLE is one Tab changes in place: the frontends say "toggle" for it, and Emacs keeps the page on screen while it is reissued. A zero-width space, hidden by Emacs. */
export const TOGGLE = "\u200b";
export const isToggle = (label: string | undefined) => !!label && label.endsWith(TOGGLE);
/** A row that starts with OFF is shown dim and cannot be chosen where the frontend supports it (the Emacs add-on dims it; choosing it anywhere is refused by its action). */
export const OFF = "⊘ ";
export const isOff = (label: string | undefined) => !!label && label.startsWith(OFF);
/** A row that starts [ ] or [x] can be ticked: Enter and Space do the same, and the cursor stays on it. */
export const isTick = (label: string | undefined) => !!label && /^\[[ x]\] /.test(label);
/** The answer that asks for Options over the page: Ctrl+Alt+O in the terminal, or C-c C-o from the Emacs add-on. */
export const OPTIONS = "\x0f";
const BACK = "← Back";

type PageComponent = Component & { focused?: boolean; dispose?(): void };
type MenuFactory<T> = (tui: TUI, theme: Theme, keys: KeybindingsManager, done: (value: T) => void) => PageComponent;
type MenuContext = Pick<ExtensionContext, "ui"> & Partial<Pick<ExtensionContext, "isIdle">>;
export type PagePresentation = { ctx: MenuContext; pages: MenuPages; live: () => boolean };

/** One Pi mount: Options swaps its page, not the editor underneath an unresolved dialog. */
export class MenuPages {
	private push?: <T>(factory: MenuFactory<T>, live: () => boolean, cancel: T, signal?: AbortSignal) => Promise<T>;
	private dismiss?: () => void;
	private overlay = false;

	close() { this.dismiss?.(); }

	custom<T>(ctx: MenuContext, factory: MenuFactory<T>, live: () => boolean, cancel: T, signal?: AbortSignal): Promise<T> {
		if (this.push) return this.push(factory, live, cancel, signal);
		const overlay = this.overlay = ctx.isIdle?.() === false;
		return ctx.ui.custom<T>((tui, theme, keys, done) => {
			type Page = { component: PageComponent; live: () => boolean; cancel: () => void };
			const pages: Page[] = [];
			let focused = false;
			const focus = (component: PageComponent | undefined, value: boolean) => { if (component && "focused" in component) component.focused = value; };
			const push = <U>(build: MenuFactory<U>, valid: () => boolean, resolve: (value: U) => void, blank: U, abort?: AbortSignal) => {
				let closed = false;
				const finish = (value: U) => {
					if (closed) return;
					closed = true;
					abort?.removeEventListener("abort", cancel);
					const index = pages.indexOf(page);
					while (pages.length > index + 1) pages.at(-1)!.cancel();
					focus(page.component, false);
					pages.pop();
					focus(pages.at(-1)?.component, focused);
					if (!pages.length) { this.push = undefined; this.dismiss = undefined; }
					try { page.component.dispose?.(); }
					finally { resolve(value); tui.requestRender(); }
				};
				const cancel = () => finish(blank);
				const page: Page = { component: build(tui, theme, keys, finish), live: valid, cancel };
				focus(pages.at(-1)?.component, false);
				pages.push(page);
				focus(page.component, focused);
				abort?.addEventListener("abort", cancel, { once: true });
				if (abort?.aborted) queueMicrotask(cancel);
				tui.requestRender();
				return page;
			};
			const root = push(factory, live, done, cancel, signal);
			this.push = (build, valid, blank, abort) => new Promise((resolve) => { push(build, valid, resolve, blank, abort); });
			this.dismiss = root.cancel;
			const current = () => {
				while (pages.length && !pages.at(-1)!.live()) pages.at(-1)!.cancel();
				return pages.at(-1);
			};
			return {
				get focused() { return focused; },
				set focused(value) { focused = value; focus(current()?.component, value); },
				invalidate() { for (const page of pages) page.component.invalidate(); },
				handleInput(data) { current()?.component.handleInput?.(data); },
				handleMouse(event) { return current()?.component.handleMouse?.(event); },
				render(width) {
					const component = current()?.component;
					if (!component) return [];
					if (!overlay || width < 3 || tui.terminal.rows < 8) return component.render(width);
					const inner = width - 2, side = theme.fg("border", "│");
					return component.render(inner).map((line, i, lines) => {
						if (i === 0) return theme.fg("border", `╭${"─".repeat(inner)}╮`);
						if (i === lines.length - 1) return theme.fg("border", `╰${"─".repeat(inner)}╯`);
						return side + line + " ".repeat(Math.max(0, inner - visibleWidth(line))) + side;
					});
				},
				dispose() { root.cancel(); },
			};
		}, { overlay: this.overlay, overlayOptions: { width: "100%", margin: 1 } });
	}
}

/** Shared bottom-composer frame; keep the selected body line and rules when space is tight. */
export function pageFrame(width: number, height: number, theme: Theme, heading: string[], body: string[], selected: number, hint: string): string[] {
	if (width < 1) return [];
	height = Math.max(1, height - 5);
	const rule = theme.fg("border", "─".repeat(width));
	if (height < 3) return Array(height).fill(rule);
	const footer = ["", ...wrapTextWithAnsi(hint, width)];
	if (height < footer.length + 3) return [rule, ...body.slice(selected, selected + height - 2), rule];
	const top = heading.slice(0, Math.max(0, height - footer.length - 3));
	const available = height - top.length - footer.length - 2;
	const first = Math.max(0, Math.min(selected - Math.floor(available / 2), body.length - available));
	return [rule, ...top, ...body.slice(first, first + available), ...footer, rule];
}

/** A text row, quieter than the options, wrapping under its own indent. */
function indented(theme: Theme, label: string, width: number): string[] {
	const pad = `  ${/^ */.exec(label)![0]}`;
	const heading = /^\*\*(.+)\*\*$/.exec(label.trim()); // A bold-only line is a heading, as in a brief's Done when.
	const wrapped = wrapTextWithAnsi(heading ? theme.fg("accent", theme.bold(heading[1])) : theme.fg("muted", label.trimStart()), Math.max(1, width - pad.length));
	return wrapped.length ? wrapped.map((line) => pad + line) : [pad];
}

/** Terminal menus own their navigation; plain selects remain the RPC contract. */
function terminalMenu(ctx: MenuContext, title: string, options: string[], selection: { row: number }, live: () => boolean,
	pages: MenuPages, withOptions: boolean, signal?: AbortSignal) {
	return pages.custom<string | undefined>(ctx, (tui, theme, keys, done) => {
		const selectable = options.map((label, index) => ({ label, index })).filter(({ label }) => label !== BACK && !/^─+$/.test(label) && !isOff(label) && !isText(label));
		selection.row = Math.min(selection.row, selectable.length - 1);
		const move = (delta: number) => { selection.row = (selection.row + delta + selectable.length) % selectable.length; tui.requestRender(); };
		return {
			invalidate() {},
			handleInput(data: string) {
				if (keys.matches(data, "tui.select.cancel")) done(undefined);
				else if (withOptions && matchesKey(data, Key.ctrlAlt("o"))) done(OPTIONS);
				else if (matchesKey(data, Key.left) && options.includes(BACK)) done(BACK);
				else if (keys.matches(data, "tui.select.up") || data === "k") move(-1);
				else if (keys.matches(data, "tui.select.down") || data === "j") move(1);
				else if (isToggle(selectable[selection.row]?.label)) { if (matchesKey(data, Key.tab)) done(selectable[selection.row].label); } // Tab changes it; Enter does not.
				else if (keys.matches(data, "tui.select.confirm") || (data === " " && isTick(selectable[selection.row]?.label))) {
					done(selectable[selection.row]?.label);
				}
			},
			handleMouse(event) {
				if (event.type === "wheel") { if (event.wheelDelta) move(event.wheelDelta < 0 ? -1 : 1); return { handled: true }; }
			},
			render(width: number) {
				if (width < 1) return [];
				// The title stands out; what the page says sits apart from it and from the options, quieter.
				const [first, ...text] = title.replace(/^Pair(?= ›|$)/, "Home").split("\n");
				const heading = [...wrapTextWithAnsi(theme.bold(first), width), ...(text.length ? ["", ...text.flatMap((line) => wrapTextWithAnsi(theme.fg("muted", line), width))] : []), ""];
				let selected = 0, bodyOffset = 0;
				const body = options.flatMap((label, index) => {
					if (label === BACK) return [];
					const here = index === selectable[selection.row]?.index;
					label = label.replaceAll(TOGGLE, "");
					const text = /^─+$/.test(label) || isOff(label) ? theme.fg("dim", `  ${label}`)
						: `${here ? theme.fg("accent", "→ ") : "  "}${theme.fg(/ · (Complete|✓)(?: ·|$)/.test(label) ? "success" : "text", label)}`;
					const lines = isText(label) ? indented(theme, label, width) : wrapTextWithAnsi(text, width);
					if (here) selected = bodyOffset;
					bodyOffset += lines.length;
					return lines;
				});
				const cancelLabel = options.includes(BACK) ? "close" : "cancel";
				const cancel = keys.getKeys("tui.select.cancel").includes("escape") ? rawKeyHint("escape", cancelLabel) : keyHint("tui.select.cancel", cancelLabel);
				const hint = `↑/↓ move · ${isToggle(selectable[selection.row]?.label) ? rawKeyHint("tab", "toggle") : keyHint("tui.select.confirm", "confirm")}${options.includes(BACK) ? " · ← back" : ""} · ${cancel}`;
				return pageFrame(width, tui.terminal.rows, theme, heading, body, selected, hint);
			},
		};
	}, live, undefined, signal);
}

/** Menus nest on the call stack: Back resumes the parent, cancellation closes every caller.
 * Rows are rebuilt after actions. Only a model request returns done; its action records the return menu in next.
 * LIVE captures the caller's revision; actions with their own awaits must check it before doing anything. */
export async function menu(ctx: Pick<ExtensionContext, "ui"> & Partial<Pick<ExtensionContext, "mode" | "isIdle">>, crumbs: string[], rows: () => MenuRow[], live: () => boolean,
	detail?: () => string, openOptions?: () => MenuAction | Promise<MenuAction>, pages = new MenuPages()): Promise<MenuResult> {
	const parent = crumbs.length > 1;
	const selection = { row: 0 };
	while (live()) {
		const offered = rows();
		if (!offered.some((row) => !/^─+$/.test(row.label))) return parent ? "back" : "closed";
		const body = detail?.();
		const title = crumbs.join(" › ") + (body ? `\n${body}` : "");
		const options = [...offered.map((row) => row.label), ...(parent ? [BACK] : [])];
		const choice = await (ctx.mode === "tui" && typeof ctx.ui.custom === "function" ? terminalMenu(ctx, title, options, selection, live, pages, !!openOptions) : ctx.ui.select(title, options));
		if (!live() || choice === undefined) return "closed";
		if (parent && choice === BACK) return "back";
		if (/^─+$/.test(choice)) continue; // Plain-select frontends can choose a separator; it does nothing.
		// Emacs answers a tick with the row's label behind U+001E, and C-c C-c with U+0006 for the row that saves.
		// Options over this page is a child like any other: Back comes back here.
		const row = choice === OPTIONS ? openOptions && { label: "", action: openOptions } : choice === "\x06" ? offered.find((row) => row.save) : offered.find((row) => row.label === choice.replace(/^\x1e/, ""));
		if (!row && (choice === "\x06" || choice === OPTIONS)) continue;
		if (!row) return "closed";
		const result = await row.action?.();
		if (!live()) return "closed";
		if (result === "closed" || result === "done") return result;
		if (result === "parent") return "back"; // The action finished here; return to the containing list.
		// A child came back, or an action finished (including a cancelled input): show this menu again.
	}
	return "closed";
}
