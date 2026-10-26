/** The three private hooks the prototype needs, isolated to this pinned Pi 1.3.0 adapter. */
import type { TUI, TuiMouseEvent } from "@earendil-works/pi-tui";
import { stripVTControlCharacters } from "node:util";

// shortcut: private in Pi 1.3, pin Pi; ask Pi for a public hook
function primaryHeight(tui: TUI): number {
	return (tui as unknown as { getPrimaryScrollView?: () => { viewportHeight: number } }).getPrimaryScrollView?.().viewportHeight ?? 0;
}
// shortcut: private in Pi 1.3, pin Pi; ask Pi for a public hook
function includeEmptyDockRows(tui: TUI, height: number): number {
	const lines = (tui as unknown as { currentLayout?: { lines: string[] } }).currentLayout?.lines ?? [];
	while (height && height < lines.length && !stripVTControlCharacters(lines[height]).trim()) height++;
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
