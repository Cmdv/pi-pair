/** The same terminal cells (including the focus gutter) paint every Pair button. */
import { truncateToWidth } from "@earendil-works/pi-tui";
import { fitTo, safeText, W, wrap, type Paint } from "../theme/paint.ts";

/** WIDTH widens a chip so a list of choices lines up; ALT gives it the list's alternate fill. */
export type Chip = { label: string; verbatim?: boolean; focused?: boolean; selected?: boolean; disabled?: boolean; danger?: boolean; ready?: boolean; keyAt?: number; prefixKey?: string; width?: number; alt?: boolean };
/** The rulebook's filled chip: a focus cell (an amber ▏ while focused), the label and one more cell of fill.
 * Unfocused labels use the quieter button text; focus adds the lighter fill and bold control text. Chosen is the blue
 * fill with blue bold text, unavailable keeps the fill with dim text and no key, and destructive text is red.
 * Ready highlights an available next action in green and underlines its mnemonic.
 * Setting `selected` adds the ●/○ choice mark. A wrapped label hangs under its first line's text. */
export function filledChip(p: Paint, item: Chip, maxWidth: number, maxLines = 1): string[] {
	const focused = p.active && !!item.focused && !item.disabled, selected = item.selected === true, chosen = selected && !item.disabled;
	const ready = p.active && item.ready && !item.disabled && !item.danger && item.selected === undefined;
	const tone = item.disabled ? "dim" : item.danger ? "danger" : selected ? "selection" : ready ? "readyText" : focused ? "controlText" : "buttonText";
	const ink = (text: string) => text ? p.fg(tone, focused || chosen ? p.bold(text) : text) : "";
	// Casing is paint only: shortcuts, action identity and case-sensitive content stay intact.
	const text = safeText(item.label).replace(/\s+/g, " ");
	const label = item.verbatim || item.prefixKey?.startsWith("⇧") ? text : text.toLowerCase(), at = item.disabled ? undefined : item.keyAt;
	const key = (text: string) => ready ? p.fg("readyKey", text) : p.bold(p.fg("key", text));
	const word = at !== undefined && at >= 0 && at < label.length && p.active ? ink(label.slice(0, at)) + key(label[at]) + ink(label.slice(at + 1)) : ink(label);
	const prefix = (item.selected !== undefined ? ink(selected ? "● " : "○ ") : "") + (item.prefixKey && !item.disabled ? `${key(item.prefixKey)} ` : "");
	const width = Math.max(1, Math.min(maxWidth, Math.max(item.width ?? 0, W(prefix) + W(word) + 2))), room = Math.max(1, width - 2), hang = W(prefix) < room / 2 ? W(prefix) : 0;
	const parts = maxLines > 1 && W(prefix) + W(word) > room ? wrap(word, Math.max(1, room - W(prefix))) : [word];
	const lines = parts.length > maxLines ? [...parts.slice(0, maxLines - 1), parts.slice(maxLines - 1).join(" ")] : parts;
	return lines.map((line, i) => {
		const text = truncateToWidth(`${i ? " ".repeat(hang) : prefix}${line}`, room, "…");
		const lineWithGutter = `${focused && !i ? p.bold(p.fg("controlFocus", "▏")) : " "}${fitTo(text, room)} `;
		return ready ? p.readyChipFill(lineWithGutter, width) : p.chipFill(lineWithGutter, width, focused, chosen, !!item.alt);
	});
}
/** Wrap the button row as a unit and return its actual cell bounds for navigation and mouse hit tests. */
export function chipRow(p: Paint, items: Chip[], width: number, lead = " ") {
	const inset = W(lead), room = Math.max(1, width - inset), lines: string[] = [], places: { x: number; y: number; w: number; h: number }[] = [];
	let line = lead, x = inset;
	for (const item of items) {
		const [button] = filledChip(p, item, room), w = W(button);
		if (x > inset && x + 1 + w > width) { lines.push(line); line = " ".repeat(inset); x = inset; }
		if (x > inset) { line += " "; x++; }
		places.push({ x, y: lines.length, w, h: 1 }); line += button; x += w;
	}
	if (items.length) lines.push(line);
	return { lines, places };
}
