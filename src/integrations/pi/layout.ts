/** Pi's private layout hooks, isolated here and tested against the pinned Pi version. */
import type { Component, TUI, TuiMouseEvent } from "@earendil-works/pi-tui";
import { CURSOR_MARKER, ScrollView, VStack, stripTerminalSequences } from "@earendil-works/pi-tui";
import type { TextArea } from "../../view/shell/state.ts";
import { presentChat, type ChatDetails } from "./chat.ts";

const nativeRows = new WeakMap<TUI, string[]>();
export const nativeChatRows = (tui: TUI) => nativeRows.get(tui);

/** Native search, settings pages, completion and other capturing UI own input
 * ahead of Pair navigation. Mirror Pi's own `shouldDeferViewportInput`: a focused
 * component that captures viewport input (e.g. the `/options` settings page) must
 * receive Escape and every other key itself, not have Pair treat it as navigation. */
export function nativeInputFocused(tui: TUI): boolean {
	const t = tui as unknown as {
		isOverlayFocused?: () => boolean;
		getFocusedComponent?: () => { capturesViewportInput?: boolean } | undefined;
	};
	if (t.isOverlayFocused?.()) return true;
	return t.getFocusedComponent?.()?.capturesViewportInput === true;
}

/** Pi 1.5's scroll layout can keep its viewport/dock geometry without walking a
 * covered transcript. Leave its content, scroll position and follow state intact;
 * the next visible frame lays out the live document, including intervening updates.
 * Unknown layouts keep the normal renderer rather than risk hiding native UI. */
function coveredChat(view: Component, covered: () => boolean): (() => void) | undefined {
	// These two fields are private in Pi; keep their compatibility boundary here.
	if (!(view instanceof ScrollView) || !Object.hasOwn(view, "child") || !Object.hasOwn(view, "currentViewportHeight")) return;
	const target = view as unknown as { child: Component; currentViewportHeight: number; updateLayout: ScrollView["updateLayout"] };
	const child = target.child, update = target.updateLayout;
	const layout = Symbol.for("@earendil-works/pi-tui/layout-node");
	// A leaf renderer can be gated without bypassing a child's own layout protocol.
	if (!child || typeof child.render !== "function" || layout in child || typeof target.currentViewportHeight !== "number") return;
	const render = child.render;
	const gated: Component["render"] = (width) => covered() ? [] : render.call(child, width);
	const resize: ScrollView["updateLayout"] = (contentHeight, viewportHeight, requestRender) => {
		if (covered()) target.currentViewportHeight = Math.max(0, Math.floor(viewportHeight));
		else update.call(view, contentHeight, viewportHeight, requestRender);
	};
	// Gate drawing, not the component: Pi's layout must retain the native document
	// and its mouse handlers, focus and capture targets for message interactions.
	child.render = gated; target.updateLayout = resize;
	return () => {
		if (child.render === gated) child.render = render;
		if (target.updateLayout === resize) target.updateLayout = update;
	};
}

/** Keep Pi's actual viewport in the layout: never render a second copy of its components. */
export function boundChat(tui: TUI, header: Component, covered?: () => boolean, details?: ChatDetails, footer?: Component): (() => void) | undefined {
	type Entry = { component: Component };
	type Node = Component & { entries?: Entry[]; children?: Component[] };
	const target = tui as unknown as { mode?: string; getMountedRoots?: () => readonly Component[]; getPrimaryScrollView?: () => Component };
	if (target.mode !== "fullscreen") return undefined;
	const roots = target.getMountedRoots?.() ?? [], viewport = target.getPrimaryScrollView?.();
	const find = (node: Node): { node: Node; entry: Entry } | undefined => {
		const entry = node.entries?.find((entry) => entry.component === viewport || (entry.component as Component & { primary?: boolean }).primary === true);
		if (entry) return { node, entry };
		for (const child of node.children ?? []) { const found = find(child); if (found) return found; }
		return undefined;
	};
	for (const root of roots) {
		const found = find(root);
		if (!found) continue;
		const { node, entry } = found, original = entry.component;
		const child = original instanceof ScrollView ? (original as unknown as { child?: Component }).child : undefined;
		const unpresent = child && details ? presentChat(child, details) : undefined;
		const uncover = covered ? coveredChat(original, () => target.mode === "fullscreen" && covered()) : undefined;
		const wrapped = new VStack([
			{ component: header, shrink: 0 },
			{ component: original, basis: 0, grow: 1, shrink: 1, minSize: 1 },
			...(footer ? [{ component: footer, shrink: 0 }] : []),
		]);
		entry.component = wrapped;
		const index = node.children?.indexOf(original) ?? -1;
		if (index >= 0) node.children![index] = wrapped;
		return () => {
			uncover?.(); unpresent?.();
			if (entry.component === wrapped) entry.component = original;
			if (index >= 0 && node.children?.[index] === wrapped) node.children[index] = original;
		};
	}
	return undefined;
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

// shortcut: private in Pi, pin Pi; ask Pi for a current-frame layout hook.
export function watchLayout(tui: TUI, cursorOwner?: () => "pair" | "native" | undefined, paint?: <T>(draw: () => T) => T): () => void {
	// Prompt measurement, native layout and Pair's overlay belong to the same synchronous
	// frame. Starting at compositeOverlays is too late to share their presentation reads.
	const render = paint ? watchMethod<[], void>(tui, "doRender", (next) => paint(next)) : () => {};
	// True from Pair parking the cursor until Pi has written that frame (one synchronous render).
	let parked = false;
	const layout = watchMethod<[string[], number, number], string[]>(tui, "compositeOverlays", (next, lines, width, height) => {
		const owner = cursorOwner?.();
		// Pi positions/shows the owning text cursor AFTER painting. Hide it first so
		// terminals without synchronized output cannot show it travelling through rows.
		if (owner) tui.terminal.hideCursor();
		const prompt = owner === "pair" ? lines.findLastIndex((line) => line.includes(CURSOR_MARKER)) : -1;
		// Pair forms may add their own marker in the overlay; the native editor beneath
		// them must not compete, even while its closing animation is still in flight.
		const under = owner === "pair" ? lines.map((line) => line.replaceAll(CURSOR_MARKER, "")) : lines;
		// viewportHeight is already current, but currentLayout still belongs to the previous frame.
		nativeRows.set(tui, under);
		try {
			const screen = next(under, width, height);
			if (owner !== "pair" || screen.some((line) => line.includes(CURSOR_MARKER))) return screen;
			// With no marker Pi leaves the hidden cursor where its last changed row ended, so every
			// animation frame moved it between rows (Emacs' point and line number followed it). Park it,
			// hidden, at the start of the prompt's row instead, the bottom row without one.
			const top = Math.max(0, screen.length - height), row = prompt >= top && prompt < screen.length ? prompt : screen.length - 1;
			if (row < 0) return screen;
			const parkedScreen = screen.slice();
			parkedScreen[row] = CURSOR_MARKER + parkedScreen[row];
			parked = true;
			queueMicrotask(() => { parked = false; });
			return parkedScreen;
		}
		finally { nativeRows.delete(tui); }
	});
	// A parked cursor stays hidden even where Pi is set to show its hardware cursor: Pi asks once, as it
	// writes that frame; every other caller still gets the user's own setting.
	const shown = watchMethod<[], boolean>(tui, "getShowHardwareCursor", (next) => {
		if (!parked) return next();
		parked = false;
		return false;
	});
	return () => { render(); layout(); shown(); };
}

/** Give Pi's selection engine a geometry/text source for each selectable part of Pair's screen: its lanes
 * (conversation, card, card list, Plan…) or the open dialog. A selection stays inside the part it started in.
 * No second renderer or clipboard path: Pi still owns dragging, word/line selection,
 * highlighting, copy-on-select, cancellation and its 50ms edge-scroll timer. */
export function boundSelection(tui: TUI, source: () => TextArea[] | undefined, scroll: (source: TextArea, top: number) => void, suspended?: () => boolean) {
	type BoxRect = { x: number; y: number; width: number; height: number };
	type Box = { component: Component; rect: BoxRect; clip: BoxRect; children: Box[]; layer: number; scrollView?: ScrollView; scrollContentLines?: readonly string[] };
	type Layout = { root: Box };
	type Mouse = { x: number; y: number };
	type Point = { row: number; col: number; scrollView?: ScrollView };
	type Part = { area: TextArea; view: ScrollView; syncing: boolean };
	const target = tui as unknown as { mode?: string; selectionAnchor?: Point; resetTextSelection?: () => void; stopSelectionAutoScroll?: () => void };
	const parts = new Map<string, Part>();
	let layout: Layout | undefined;
	const ours = (component: Component) => [...parts.values()].some((part) => part.view === component);
	const removeBoxes = (frame?: Layout) => { if (frame) frame.root.children = frame.root.children.filter((box) => !ours(box.component)); };
	const drop = (part: Part) => {
		if (target.selectionAnchor?.scrollView === part.view) target.resetTextSelection?.();
		parts.delete(part.area.key);
	};
	const reset = () => { removeBoxes(layout); layout = undefined; for (const part of [...parts.values()]) drop(part); };
	if (target.mode !== "fullscreen") return { reset, dispose: reset };
	const visible = (area: TextArea) => area.w > area.inset && area.h > 0;
	// Pi clears selection after handled mouse presses; reader gestures must not clear the covered selection.
	const stopClear = watchMethod<[], void>(tui, "clearTextSelection", (next) => { if (!suspended?.()) next(); });
	const stopLayout = watchMethod<[string[], Layout], string[]>(tui, "applySelection", (next, lines, frame) => {
		// A passive reader hides the highlight without discarding the underlying text selection.
		if (suspended?.()) { target.stopSelectionAutoScroll?.(); removeBoxes(layout); removeBoxes(frame); return lines; }
		const areas = (source() ?? []).filter(visible), keys = new Set(areas.map((area) => area.key));
		removeBoxes(layout); removeBoxes(frame);
		// A part that went away or changed width loses its selection; its old coordinates mean nothing now.
		for (const part of [...parts.values()]) {
			const area = areas.find((item) => item.key === part.area.key);
			if (!keys.has(part.area.key) || area && area.w !== part.area.w) drop(part);
		}
		for (const area of areas) {
			let part = parts.get(area.key);
			if (!part) {
				const made: Part = { area, syncing: false, view: undefined as unknown as ScrollView };
				made.view = new ScrollView({ invalidate() {}, render: () => made.area.lines }, { scrollbar: "hidden", overscroll: "contain" });
				parts.set(area.key, part = made);
			}
			const own = part;
			own.area = area; own.syncing = true;
			try {
				own.view.updateLayout(area.count, area.h, () => {
					if (own.syncing || suspended?.()) return;
					const now = source()?.find((item) => item.key === own.area.key);
					if (!now || parts.get(now.key) !== own) { drop(own); return; }
					scroll(now, own.view.scrollTop); tui.requestRender();
				});
				own.view.scrollTo(area.top);
			} finally { own.syncing = false; }
			const rect = { x: area.x + area.inset, y: area.y, width: area.w - area.inset, height: area.h };
			// Attached after painting, before native selection: these boxes supply metadata only.
			frame.root.children.push({ component: own.view, scrollView: own.view, get scrollContentLines() { return own.area.lines; }, rect, clip: rect, children: [], layer: 1 });
		}
		layout = areas.length ? frame : undefined;
		return next(lines, frame);
	});
	const stopPoint = watchMethod<[Mouse, ScrollView?], Point>(tui, "getSelectionPoint", (next, event, scrollView) => {
		if (!scrollView) {
			const now = source() ?? [];
			const part = [...parts.values()].find(({ area }) => now.some((item) => item.key === area.key)
				&& event.x >= area.x && event.x < area.x + area.w && event.y >= area.y && event.y < area.y + area.h);
			if (part) return next(event, part.view);
		}
		return next(event, scrollView);
	});
	return { reset, dispose() { stopClear(); reset(); stopPoint(); stopLayout(); } };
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
		return undefined;
	};
	for (const root of roots) {
		const entry = find(root);
		if (entry) { entry.minSize = 2; return () => { if (entry.minSize === 2) entry.minSize = 3; }; }
	}
	return undefined;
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
export function watchPromptMouse(tui: TUI, clicked: (event: TuiMouseEvent) => void, covered?: () => boolean): () => void {
	const shield: Component = { invalidate() {}, render: () => [], handleMouse: () => ({ handled: true, render: false }) };
	return watchMethod<[TuiMouseEvent], unknown>(tui, "dispatchMouseToLayout", (next, event) => {
		// This private method returns a dispatch result, including a concrete target for subsequent release/click events.
		if (covered?.()) return { handled: true, render: false, target: { component: shield, originX: event.screenX - event.x, originY: event.screenY - event.y, width: event.width, height: event.height } };
		if (event.type === "press" && event.button === "left") clicked(event);
		return next(event);
	});
}
