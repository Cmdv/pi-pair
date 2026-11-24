/** Compact filter fields and their anchored option menus. Highlighting never applies a value. */
import { fitTo, painter, safeText, W } from "../theme/paint.ts";
import { paletteFor } from "../theme/palette.ts";
import { isOn, type Ctx, type Modal, type Rect } from "../shell/state.ts";
import { Sheet } from "./sheet.ts";
import { filledChip } from "./chip.ts";
import { modalBox } from "./modal-frame.ts";

type Menu = Extract<Modal, { kind: "choice" }>;
export function dropdownControl(c: Ctx, id: string, label: string, options: readonly string[], selected: number): string {
	const open = c.openDropdown === id || c.s.modal?.kind === "choice" && c.s.modal.anchor === id, focused = open || c.controlFocus === id || isOn(c, id);
	const p = open ? painter(c.t, true) : c.p, palette = paletteFor(c.t);
	const prefix = label ? `${safeText(label)}: ` : "";
	const width = Math.max(0, ...options.map((option) => W(safeText(option))));
	const edge = (text: string) => p.fg(focused ? "controlFocus" : "controlBorder", text);
	const value = fitTo(p.fg("controlText", safeText(options[selected] ?? "")), width);
	const field = `${edge("[")} ${value} ${edge(open ? "▴" : "▾")} ${edge("]")}`;
	return `${p.fg("muted", prefix)}${edge(focused ? "▌" : " ")} ${p.surface(field, width + 6, palette.control.bg)}`;
}
export function dropdownCard(c: Ctx, menu: Menu, width: number): Sheet {
	const { p } = c, body = new Sheet();
	const labels = [...(menu.choices?.map((choice) => choice.label) ?? []), ...menu.options.map(([label]) => label)];
	for (const [index, label] of labels.entries()) {
		const focused = index === c.s.modalSel;
		body.add(filledChip(p, { label, focused, selected: menu.choices?.[index]?.selected ?? index === menu.selected, selection: menu.choices?.[index] ? "check" : undefined }, width - 2));
		body.place(`opt:${index}`, index, 0, width - 2, 1);
	}
	return modalBox(p, body, width);
}
/** Keep the menu under its field, flipping above it when the terminal's lower edge is closer. */
export function dropdownBounds(anchor: Pick<Rect, "x" | "y" | "w" | "h">, options: readonly string[], width: number, height: number, top: number, bottom = 1) {
	const w = Math.min(width - 2, Math.max(anchor.w - 2, ...options.map((label) => W(safeText(label)) + 7)));
	const below = Math.max(0, height - bottom - anchor.y - anchor.h), above = Math.max(0, anchor.y - top);
	const desired = options.length + 2, flipped = below < desired && above > below, h = Math.min(desired, Math.max(3, flipped ? above : below));
	return { w, h, x: Math.max(1, Math.min(anchor.x + 2, width - w - 1)), y: Math.max(top, Math.min(flipped ? anchor.y - h : anchor.y + anchor.h, height - bottom - h)) };
}
