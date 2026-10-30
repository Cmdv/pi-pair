/** Pi's private layout hooks, isolated here and tested against the pinned Pi version. */
import type { Component, TUI, TuiMouseEvent } from "@earendil-works/pi-tui";
import { VStack, stripTerminalSequences } from "@earendil-works/pi-tui";

const nativeRows = new WeakMap<TUI, string[]>();
export const nativeChatRows = (tui: TUI) => nativeRows.get(tui);

/** Native search and other capturing overlays own input ahead of Pair navigation. */
export function nativeInputFocused(tui: TUI): boolean {
	return (tui as unknown as { isOverlayFocused?: () => boolean }).isOverlayFocused?.() ?? false;
}

/** Keep Pi's actual viewport in the layout: never render a second copy of its components. */
export function boundChat(tui: TUI, header: Component): (() => void) | undefined {
	type Entry = { component: Component };
	type Node = Component & { entries?: Entry[]; children?: Component[] };
	const target = tui as unknown as { mode?: string; getMountedRoots?: () => readonly Component[]; getPrimaryScrollView?: () => Component };
	if (target.mode !== "fullscreen") return;
	const roots = target.getMountedRoots?.() ?? [], viewport = target.getPrimaryScrollView?.();
	const find = (node: Node): { node: Node; entry: Entry } | undefined => {
		const entry = node.entries?.find((entry) => entry.component === viewport || (entry.component as Component & { primary?: boolean }).primary === true);
		if (entry) return { node, entry };
		for (const child of node.children ?? []) { const found = find(child); if (found) return found; }
	};
	for (const root of roots) {
		const found = find(root);
		if (!found) continue;
		const { node, entry } = found, original = entry.component;
		const wrapped = new VStack([
			{ component: header, shrink: 0 },
			{ component: original, basis: 0, grow: 1, shrink: 1, minSize: 1 },
		]);
		entry.component = wrapped;
		const index = node.children?.indexOf(original) ?? -1;
		if (index >= 0) node.children![index] = wrapped;
		return () => {
			if (entry.component === wrapped) entry.component = original;
			if (index >= 0 && node.children?.[index] === wrapped) node.children[index] = original;
		};
	}
}


/** Pi's TUI proxy changes method identity on every read. Keep one dispatcher per
 * renderer (including across reloads), and release its session callback on disposal. */
function watchMethod<Args extends unknown[], Result>(tui: TUI, name: string, run: (next: (...args: Args) => Result, ...args: Args) => Result): () => void {
	type Method = (...args: Args) => Result;
	type Target = { [name: string]: Method | undefined; [key: symbol]: Hook | undefined };
	type Hook = { original: Method; dispatch: Method; owner?: Target; run?: typeof run };
	const target = tui as unknown as Target, key = Symbol.for(`pi-pair.watch.${name}`);
	let hook = target[key];
	if (!hook) {
		const original = target[name];
		if (!original) return () => {};
		const state: Hook = { original, dispatch: function (this: Target, ...args: Args) {
			// The proxy invokes methods with the real renderer as their receiver.
			state.owner = this;
			const next = (...args: Args) => original.apply(this, args);
			return state.run ? state.run(next, ...args) : next(...args);
		} };
		target[key] = hook = state;
	}
	hook.run = run;
	target[name] = hook.dispatch;
	return () => {
		if (hook.run !== run) return;
		hook.run = undefined;
		const owner = hook.owner ?? target;
		if (owner[name] === hook.dispatch) owner[name] = hook.original;
	};
}

// shortcut: private in Pi 1.3, pin Pi; ask Pi for a current-frame layout hook.
export function watchLayout(tui: TUI): () => void {
	return watchMethod<[string[], number, number], string[]>(tui, "compositeOverlays", (next, lines, width, height) => {
		// viewportHeight is already current, but currentLayout still belongs to the previous frame.
		nativeRows.set(tui, lines);
		try { return next(lines, width, height); }
		finally { nativeRows.delete(tui); }
	});
}

/** Pi 1.3/1.4 reserves three editor rows even when render returns two. Restore that minimum on teardown. */
export function allowPromptCollapse(tui: TUI, editor: Component): (() => void) | undefined {
	type Entry = { component: Component; minSize?: number };
	type Node = Component & { children?: Component[]; entries?: Entry[] };
	const roots = (tui as unknown as { getMountedRoots?: () => readonly Component[] }).getMountedRoots?.() ?? [];
	const contains = (component: Component): boolean => component === editor || !!(component as Node).children?.some(contains);
	const find = (component: Component): Entry | undefined => {
		const node = component as Node, own = node.entries?.find((entry) => entry.minSize === 3 && contains(entry.component));
		if (own) return own;
		for (const child of node.children ?? []) { const found = find(child); if (found) return found; }
	};
	for (const root of roots) {
		const entry = find(root);
		if (entry) { entry.minSize = 2; return () => { if (entry.minSize === 2) entry.minSize = 3; }; }
	}
}

// shortcut: private in Pi 1.3, pin Pi; ask Pi for a public hook
function primaryHeight(tui: TUI): number {
	return (tui as unknown as { getPrimaryScrollView?: () => { viewportHeight: number } }).getPrimaryScrollView?.().viewportHeight ?? 0;
}
// shortcut: private in Pi 1.3, pin Pi; ask Pi for a public hook
function includeEmptyDockRows(tui: TUI, height: number): number {
	const lines = nativeRows.get(tui) ?? [];
	while (height && height < lines.length && !stripTerminalSequences(lines[height]).trim()) height++;
	return height;
}
export function scrollNativeChat(tui: TUI, rows: number) {
	(tui as unknown as { getPrimaryScrollView?: () => { scrollBy(rows: number): void } }).getPrimaryScrollView?.().scrollBy(rows);
}
export function chatRows(tui: TUI, draft: string, editorRows?: number, chrome = 0): number {
	const measured = primaryHeight(tui) + chrome;
	if (measured) return includeEmptyDockRows(tui, measured);
	// shortcut: regular mode has no chat viewport; use the prototype's prompt count until Pi exposes its dock height.
	return Math.max(1, tui.terminal.rows - 2 - (editorRows ?? 2 + Math.max(1, draft.split("\n").length)));
}
// shortcut: private in Pi 1.3, pin Pi; ask Pi for a public hook
export function watchPromptMouse(tui: TUI, clicked: (event: TuiMouseEvent) => void): () => void {
	return watchMethod<[TuiMouseEvent], unknown>(tui, "dispatchMouseToLayout", (next, event) => {
		if (event.type === "press" && event.button === "left") clicked(event);
		return next(event);
	});
}
