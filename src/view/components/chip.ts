/** The same terminal cells (including the focus gutter) paint every Pair button. */
import { truncateToWidth } from "@earendil-works/pi-tui";
import { fitTo, safeText, W, wrap, type Paint } from "../theme/paint.ts";

export type Chip = { label: string; focused?: boolean; selected?: boolean; selection?: "check"; disabled?: boolean; danger?: boolean; keyAt?: number; prefixKey?: string };
export function filledChip(p: Paint, item: Chip, maxWidth: number, maxLines = 1): string[] {
	const focused = p.active && !!item.focused && !item.disabled, selected = item.selected === true;
	const tone = item.disabled ? "dim" : item.danger ? "danger" : selected ? "selection" : "controlText";
	const label = safeText(item.label).replace(/\s+/g, " "), at = item.disabled ? undefined : item.keyAt;
	const key = (text: string) => p.bold(p.fg("key", text));
	const word = at !== undefined && at >= 0 && at < label.length && p.active ? p.fg(tone, label.slice(0, at)) + key(label[at]) + p.fg(tone, label.slice(at + 1)) : p.fg(tone, label);
	const prefix = (item.selected !== undefined ? p.fg(tone, item.selection === "check" ? selected ? "✓ " : "  " : selected ? "● " : "○ ") : "") + (item.prefixKey && !item.disabled ? `${key(item.prefixKey)} ` : "");
	const content = prefix + word;
	const width = Math.max(1, Math.min(maxWidth, W(content) + 3)), room = Math.max(1, width - 3);
	const lines = maxLines > 1 ? wrap(content, room) : [content];
	return lines.slice(0, maxLines).map((line, i) => {
		const text = truncateToWidth(i === maxLines - 1 && lines.length > maxLines ? lines.slice(i).join(" ") : line, room, "…");
		return p.chipFill(`${focused && !i ? p.fg("controlFocus", "▏") : " "} ${fitTo(focused ? p.bold(text) : text, room)} `, width, focused, selected && !item.disabled);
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
