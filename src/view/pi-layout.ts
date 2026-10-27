/** Pi's private layout hooks, isolated to this pinned Pi 1.3.0 adapter. */
import type { TUI, TuiMouseEvent } from "@earendil-works/pi-tui";
import { stripTerminalSequences } from "@earendil-works/pi-tui";

const nativeRows = new WeakMap<TUI, string[]>();

// shortcut: private in Pi 1.3, pin Pi; ask Pi for a current-frame layout hook.
export function watchLayout(tui: TUI): () => void {
	const target = tui as unknown as { compositeOverlays?: (lines: string[], width: number, height: number) => string[] }, original = target.compositeOverlays;
	if (!original) return () => {};
	const watched = (lines: string[], width: number, height: number) => {
		// viewportHeight is already current, but currentLayout still belongs to the previous frame.
		nativeRows.set(tui, lines);
		try { return original.call(tui, lines, width, height); }
		finally { nativeRows.delete(tui); }
	};
	target.compositeOverlays = watched;
	return () => { if (target.compositeOverlays === watched) target.compositeOverlays = original; };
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
export function chatRows(tui: TUI, draft: string): number {
	const measured = primaryHeight(tui);
	if (measured) return includeEmptyDockRows(tui, measured);
	// shortcut: regular mode has no chat viewport; use the prototype's prompt count until Pi exposes its dock height.
	return Math.max(1, tui.terminal.rows - 4 - Math.max(1, draft.split("\n").length));
}
// shortcut: private in Pi 1.3, pin Pi; ask Pi for a public hook
export function watchPromptMouse(tui: TUI, clicked: () => void): () => void {
	const target = tui as unknown as { dispatchMouseToLayout?: (event: TuiMouseEvent) => unknown }, original = target.dispatchMouseToLayout;
	if (!original) return () => {};
	const watched = (event: TuiMouseEvent) => { if (event.type === "press" && event.button === "left") clicked(); return original.call(tui, event); };
	target.dispatchMouseToLayout = watched;
	return () => { if (target.dispatchMouseToLayout === watched) target.dispatchMouseToLayout = original; };
}
