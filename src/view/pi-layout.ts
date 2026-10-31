/** Pi's private layout hooks, isolated here and tested against the pinned Pi version. */
import type { Component, TUI, TuiMouseEvent } from "@earendil-works/pi-tui";
import { CURSOR_MARKER, ScrollView, VStack, stripTerminalSequences } from "@earendil-works/pi-tui";
import { CHAT_TEXT_INSET } from "./shared.ts";
import type { ChatSelection } from "./state.ts";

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
export function watchLayout(tui: TUI, cursorOwner?: () => "pair" | "native" | undefined): () => void {
	return watchMethod<[string[], number, number], string[]>(tui, "compositeOverlays", (next, lines, width, height) => {
		const owner = cursorOwner?.();
		// Pi positions/shows the owning text cursor AFTER painting. Hide it first so
		// terminals without synchronized output cannot show it travelling through rows.
		if (owner) tui.terminal.hideCursor();
		// Pair forms may add their own marker in the overlay; the native editor beneath
		// them must not compete, even while its closing animation is still in flight.
		const under = owner === "pair" ? lines.map((line) => line.replaceAll(CURSOR_MARKER, "")) : lines;
		// viewportHeight is already current, but currentLayout still belongs to the previous frame.
		nativeRows.set(tui, under);
		try { return next(under, width, height); }
		finally { nativeRows.delete(tui); }
	});
}

/** Give Pi's selection engine a geometry/text source for Pair's virtual conversation.
 * No second renderer or clipboard path: Pi still owns dragging, word/line selection,
 * highlighting, copy-on-select, cancellation and its 50ms edge-scroll timer. */
export function boundSelection(tui: TUI, source: () => ChatSelection | undefined, scroll: (source: ChatSelection, top: number) => void) {
	type BoxRect = { x: number; y: number; width: number; height: number };
	type Box = { component: Component; rect: BoxRect; clip: BoxRect; children: Box[]; layer: number; scrollView?: ScrollView; scrollContentLines?: readonly string[] };
	type Layout = { root: Box };
	type Mouse = { x: number; y: number };
	type Point = { row: number; col: number; scrollView?: ScrollView };
	const target = tui as unknown as { mode?: string; selectionAnchor?: Point; resetTextSelection?: () => void };
	let current: ChatSelection | undefined, layout: Layout | undefined, syncing = false;
	const view = new ScrollView({ invalidate() {}, render: () => current?.lines ?? [] }, { scrollbar: "hidden", overscroll: "contain" });
	const removeBox = (frame?: Layout) => { if (frame) frame.root.children = frame.root.children.filter((box) => box.component !== view); };
	const reset = () => {
		if (target.selectionAnchor?.scrollView === view) target.resetTextSelection?.();
		removeBox(layout); layout = undefined; current = undefined;
	};
	if (target.mode !== "fullscreen") return { reset, dispose: reset };
	const stopLayout = watchMethod<[string[], Layout], string[]>(tui, "applySelection", (next, lines, frame) => {
		const nextSource = source();
		if (!nextSource || nextSource.w <= CHAT_TEXT_INSET || nextSource.h <= 0) reset();
		else {
			if (current && (nextSource.key !== current.key || nextSource.w !== current.w)) reset();
			current = nextSource;
			syncing = true;
			try {
				view.updateLayout(current.lines.length, current.h, () => {
					if (syncing) return;
					const visible = source();
					if (!current || !visible || visible.key !== current.key) { reset(); return; }
					scroll(visible, view.scrollTop); tui.requestRender();
				});
				view.scrollTo(current.top);
			} finally { syncing = false; }
			removeBox(layout); removeBox(frame);
			const rect = { x: current.x + CHAT_TEXT_INSET, y: current.y, width: current.w - CHAT_TEXT_INSET, height: current.h };
			// Attached after painting, before native selection: this box supplies metadata only.
			frame.root.children.push({ component: view, scrollView: view, scrollContentLines: current.lines, rect, clip: rect, children: [], layer: 1 });
			layout = frame;
		}
		return next(lines, frame);
	});
	const stopPoint = watchMethod<[Mouse, ScrollView?], Point>(tui, "getSelectionPoint", (next, event, scrollView) => {
		const visible = source();
		if (!scrollView && current && visible?.key === current.key && event.x >= current.x && event.x < current.x + current.w && event.y >= current.y && event.y < current.y + current.h) {
			return next(event, view);
		}
		return next(event, scrollView);
	});
	return { reset, dispose() { reset(); stopPoint(); stopLayout(); } };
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
