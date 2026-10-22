import { ExtensionInputComponent, ExtensionSelectorComponent, keyHint, rawKeyHint, type ExtensionContext, type ExtensionUIContext, type KeybindingsManager, type Theme } from "@earendil-works/pi-coding-agent";
import { Input, Key, matchesKey, truncateToWidth, visibleWidth, wrapTextWithAnsi, type Component, type TUI } from "@earendil-works/pi-tui";

export type MenuResult = "back" | "closed" | "done";
export type MenuAction = MenuResult | "stay" | "parent" | void;
export type MenuRow = { label: string; action?: () => MenuAction | Promise<MenuAction>; save?: boolean };
/** A row that starts [ ] or [x] can be ticked: Enter and Space do the same, and the cursor stays on it. */
export const isTick = (label: string | undefined) => !!label && /^\[[ x]\] /.test(label);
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

type PageComponent = Component & { focused?: boolean; dispose?(): void };
type MenuFactory<T> = (tui: TUI, theme: Theme, keys: KeybindingsManager, done: (value: T) => void) => PageComponent;
type MenuContext = Pick<ExtensionContext, "ui"> & Partial<Pick<ExtensionContext, "isIdle">>;
export type PagePresentation = { ctx: MenuContext; pages: MenuPages; live: () => boolean; openOptions?: () => void };

/** One Pi mount: Options swaps its page, not the editor underneath an unresolved dialog. */
export class MenuPages {
	generation = 0;
	private push?: <T>(factory: MenuFactory<T>, live: () => boolean, cancel: T, signal?: AbortSignal, openOptions?: () => void) => Promise<T>;
	private dismiss?: () => void;
	private overlay = false;

	close() { this.dismiss?.(); }
	replace() { this.generation++; this.close(); }
	closeIdle() { if (!this.overlay) this.close(); }

	custom<T>(ctx: MenuContext, factory: MenuFactory<T>, live: () => boolean, cancel: T, signal?: AbortSignal, openOptions?: () => void): Promise<T> {
		if (this.push) return this.push(factory, live, cancel, signal, openOptions);
		const overlay = this.overlay = ctx.isIdle?.() === false;
		return ctx.ui.custom<T>((tui, theme, keys, done) => {
			type Page = { component: PageComponent; live: () => boolean; cancel: () => void; openOptions?: () => void };
			const pages: Page[] = [];
			let focused = false;
			const focus = (component: PageComponent | undefined, value: boolean) => { if (component && "focused" in component) component.focused = value; };
			const push = <U>(build: MenuFactory<U>, valid: () => boolean, resolve: (value: U) => void, blank: U, abort?: AbortSignal, options?: () => void) => {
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
				const page: Page = { component: build(tui, theme, keys, finish), live: valid, cancel, openOptions: options };
				focus(pages.at(-1)?.component, false);
				pages.push(page);
				focus(page.component, focused);
				abort?.addEventListener("abort", cancel, { once: true });
				if (abort?.aborted) queueMicrotask(cancel);
				tui.requestRender();
				return page;
			};
			const root = push(factory, live, done, cancel, signal, openOptions);
			this.push = (build, valid, blank, abort, options) => new Promise((resolve) => { push(build, valid, resolve, blank, abort, options); });
			this.dismiss = root.cancel;
			const current = () => {
				while (pages.length && !pages.at(-1)!.live()) pages.at(-1)!.cancel();
				return pages.at(-1);
			};
			return {
				get focused() { return focused; },
				set focused(value) { focused = value; focus(current()?.component, value); },
				invalidate() { for (const page of pages) page.component.invalidate(); },
				handleInput(data) {
					const page = current();
					if (page?.openOptions && matchesKey(data, Key.ctrlAlt("o"))) page.openOptions();
					else page?.component.handleInput?.(data);
				},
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

/** Only callers owning navigation receive these selects/inputs; tool UI keeps the original context. */
export function pageContext(ctx: ExtensionContext, pages: MenuPages, live: () => boolean, openOptions: () => void): ExtensionContext {
	if (ctx.mode !== "tui" || typeof ctx.ui.custom !== "function") return ctx;
	const select: ExtensionUIContext["select"] = (title, options, opts) => terminalMenu(ctx, title, options, { row: 0 }, live, pages, openOptions, opts?.signal);
	const input: ExtensionUIContext["input"] = (title, placeholder, opts) => pages.custom<string | undefined>(ctx, (tui, theme, keys, done) => {
		const input = new Input();
		input.onSubmit = done;
		input.onEscape = () => done(undefined);
		return {
			get focused() { return input.focused; },
			set focused(value) { input.focused = value; },
			invalidate() { input.invalidate(); },
			handleInput(data) { if (keys.matches(data, "tui.select.cancel")) done(undefined); else input.handleInput(data); tui.requestRender(); },
			render(width) {
				const heading = [theme.bold(title.replace(/^Pair(?= ›|$)/, "Home")), ...(placeholder ? [placeholder] : []), ""]
					.flatMap((line) => wrapTextWithAnsi(line, width));
				return pageFrame(width, tui.terminal.rows, theme, heading, input.render(width), 0, "Enter submit · Esc cancel");
			},
		};
	}, live, undefined, opts?.signal, openOptions);
	return { ...ctx, ui: { ...ctx.ui, select, input } };
}

/** Match the Emacs information hierarchy without changing backend/RPC status data. */
export function contextRows(status: string, width: number, options = true): string[] {
	if (width < 1) return [];
	const parts = status.split(" · ");
	const first = parts.shift()!;
	const activity = first.startsWith("Pairing") ? parts.includes("Learning: on") ? "Learn" : "Pair" : first.startsWith("Spec:") ? "Specs" : first;
	const name = /^(Pairing|Spec):\s*(.*)$/.exec(first)?.[2];
	const context = [activity, ...(name ? [name] : []), ...parts.filter((part) => !/^(Pause|Assistance|Learning):/.test(part)).map((part) =>
		part.startsWith("Driver:") ? `${part.includes("model") ? "model" : "user"} drives` : ["Ready for user review", "Changes awaiting review"].includes(part) ? "User review" : part.replace(/^Task: /, "Task "))];
	const control = "Ctrl+Alt+O Options";
	const full = `${context.join(" · ")}${options ? ` | ${control}` : ""}`;
	if (visibleWidth(full) <= width) return [full];
	const priority = (part: string) => part === "User review" ? 0 : / drives$/.test(part) ? 1 : /^Tasks?[: ]/.test(part) ? 2 : 3;
	const fitted = visibleWidth(context.join(" · ")) <= width ? context : context.toSorted((a, b) => priority(a) - priority(b));
	return [truncateToWidth(fitted.join(" · "), width), ...(options ? [truncateToWidth(control, width)] : [])];
}

/** Terminal menus own their navigation; plain selects remain the RPC contract. */
function terminalMenu(ctx: MenuContext, title: string, options: string[], selection: { row: number }, live: () => boolean,
	pages: MenuPages, openOptions?: () => void, signal?: AbortSignal) {
	return pages.custom<string | undefined>(ctx, (tui, theme, keys, done) => {
		const selectable = options.map((label, index) => ({ label, index })).filter(({ label }) => label !== BACK && !/^─+$/.test(label));
		selection.row = Math.min(selection.row, selectable.length - 1);
		const move = (delta: number) => { selection.row = (selection.row + delta + selectable.length) % selectable.length; tui.requestRender(); };
		return {
			invalidate() {},
			handleInput(data: string) {
				if (keys.matches(data, "tui.select.cancel")) done(undefined);
				else if (matchesKey(data, Key.left) && options.includes(BACK)) done(BACK);
				else if (keys.matches(data, "tui.select.up") || data === "k") move(-1);
				else if (keys.matches(data, "tui.select.down") || data === "j") move(1);
				else if (keys.matches(data, "tui.select.confirm") || (data === " " && isTick(selectable[selection.row]?.label))) {
					done(selectable[selection.row]?.label);
					if (title === "Options" && selectable[selection.row]?.label !== "Profile") pages.replace();
				}
			},
			handleMouse(event) {
				if (event.type === "wheel") { if (event.wheelDelta) move(event.wheelDelta < 0 ? -1 : 1); return { handled: true }; }
			},
			render(width: number) {
				if (width < 1) return [];
				const heading = [...wrapTextWithAnsi(theme.bold(title.replace(/^Pair(?= ›|$)/, "Home")), width), ""];
				let selected = 0, bodyOffset = 0;
				const body = options.flatMap((label, index) => {
					if (label === BACK) return [];
					const here = index === selectable[selection.row]?.index;
					const text = /^─+$/.test(label) ? theme.fg("dim", `  ${label}`)
						: `${here ? theme.fg("accent", "→ ") : "  "}${theme.fg(/ · (approved|done)(?: ·|$)/.test(label) ? "success" : "text", label)}`;
					const lines = wrapTextWithAnsi(text, width);
					if (here) selected = bodyOffset;
					bodyOffset += lines.length;
					return lines;
				});
				const cancelLabel = options.includes(BACK) ? "close" : "cancel";
				const cancel = keys.getKeys("tui.select.cancel").includes("escape") ? rawKeyHint("escape", cancelLabel) : keyHint("tui.select.cancel", cancelLabel);
				const hint = `↑/↓ move · ${keyHint("tui.select.confirm", "confirm")}${options.includes(BACK) ? " · ← back" : ""} · ${cancel}`;
				return pageFrame(width, tui.terminal.rows, theme, heading, body, selected, hint);
			},
		};
	}, live, undefined, signal, openOptions);
}

/** Menus nest on the call stack: Back resumes the parent, cancellation closes every caller.
 * Rows are rebuilt after actions. Only a model request returns done; its action records the return menu in next.
 * LIVE captures the caller's revision; actions with their own awaits must check it before doing anything. */
export async function menu(ctx: Pick<ExtensionContext, "ui"> & Partial<Pick<ExtensionContext, "mode" | "isIdle">>, crumbs: string[], rows: () => MenuRow[], live: () => boolean,
	detail?: () => string, openOptions?: () => void, pages = new MenuPages()): Promise<MenuResult> {
	const parent = crumbs.length > 1;
	const selection = { row: 0 };
	while (live()) {
		const offered = rows();
		if (!offered.some((row) => !/^─+$/.test(row.label))) return parent ? "back" : "closed";
		const body = detail?.();
		const title = crumbs.join(" › ") + (body ? `\n${body}` : "");
		const options = [...offered.map((row) => row.label), ...(parent ? [BACK] : [])];
		const choice = await (ctx.mode === "tui" && typeof ctx.ui.custom === "function" ? terminalMenu(ctx, title, options, selection, live, pages, openOptions) : ctx.ui.select(title, options));
		if (!live() || choice === undefined) return "closed";
		if (parent && choice === BACK) return "back";
		if (/^─+$/.test(choice)) continue; // Plain-select frontends can choose a separator; it does nothing.
		// Emacs answers a tick with the row's label behind U+001E, and C-c C-c with U+0006 for the row that saves.
		const row = choice === "\x06" ? offered.find((row) => row.save) : offered.find((row) => row.label === choice.replace(/^\x1e/, ""));
		if (!row && choice === "\x06") continue;
		if (!row) return "closed";
		const result = await row.action?.();
		if (!live()) return "closed";
		if (result === "closed" || result === "done") return result;
		if (result === "parent") return "back"; // The action finished here; return to the containing list.
		// A child came back, or an action finished (including a cancelled input): show this menu again.
	}
	return "closed";
}
