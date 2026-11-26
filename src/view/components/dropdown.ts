/** Compact choice fields and their anchored option menus. Highlighting never applies a value. */
import { fitTo, painter, safeText, W, type Paint } from "../theme/paint.ts";
import { isOn, type Ctx, type Modal, type Rect } from "../shell/state.ts";
import { Sheet } from "./sheet.ts";
import { modalBox } from "./modal-frame.ts";

type Menu = Extract<Modal, { kind: "choice" }>;
/** A dropdown is focused while it has the keys or its menu is open. */
export function dropdownState(c: Ctx, id: string) {
	const open = c.openDropdown === id || c.s.modal?.kind === "choice" && c.s.modal.anchor === id;
	return { open, focused: open || c.controlFocus === id || isOn(c, id) };
}
/** `[ value ▾ ]`: the value sits on the control fill; the brackets turn amber and bold while the field is focused. */
export function dropdownField(p: Paint, value: string, width: number, focused: boolean): string {
	const edge = (text: string) => focused ? p.bold(p.fg("controlFocus", text)) : p.fg("controlBorder", text);
	const inner = ` ${fitTo(safeText(value), width)} ▾ `;
	return `${edge("[")}${p.controlFill(p.fg("controlText", focused ? p.bold(inner) : inner), width + 4)}${edge("]")}`;
}
/** The amber ▌ that marks a focused control, left of its label. */
export const focusMark = (p: Paint, focused: boolean) => focused ? p.fg("controlFocus", "▌") : " ";
/** A labelled dropdown as one row: `▌Label [ value ▾ ]`. Every option fits, so the field never changes width. */
export function dropdownControl(c: Ctx, id: string, label: string, options: readonly string[], selected: number): string {
	const { open, focused } = dropdownState(c, id), p = open ? painter(c.t, true) : c.p;
	const width = Math.max(0, ...options.map((option) => W(safeText(option))));
	const name = label ? `${focused ? p.bold(p.fg("text", safeText(label))) : p.fg("muted", safeText(label))} ` : "";
	return `${focusMark(p, focused)}${name}${dropdownField(p, options[selected] ?? "", width, focused)}`;
}
/** An open menu: amber outline, ● for chosen and ○ for the rest, the highlighted row reversed. Multi-select toggles in place. */
export function dropdownCard(c: Ctx, menu: Menu, width: number): Sheet {
	const { p } = c, body = new Sheet(), room = Math.max(1, width - 2);
	const items = [...(menu.choices?.map((choice) => ({ label: choice.label, chosen: !!choice.selected })) ?? []),
		...menu.options.map(([label], i) => ({ label, chosen: i === menu.selected, disabled: menu.disabled?.includes(label) }))];
	for (const [index, item] of items.entries()) {
		const text = fitTo(` ${item.chosen ? "●" : "○"} ${safeText(item.label)}`, room);
		body.add([index === c.s.modalSel && !("disabled" in item && item.disabled) ? p.highlight(text, room)
			: p.fg("disabled" in item && item.disabled ? "dim" : item.chosen ? "selection" : "controlText", text)]);
		body.place(`opt:${index}`, index, 0, room, 1);
	}
	return modalBox(p, body, width, { tone: "controlFocus" });
}
/** Keep the menu under its field, flipping above it when the terminal's lower edge is closer. */
export function dropdownBounds(anchor: Pick<Rect, "x" | "y" | "w" | "h">, options: readonly string[], width: number, height: number, top: number, bottom = 1) {
	const w = Math.min(width - 2, Math.max(anchor.w + 2, ...options.map((label) => W(safeText(label)) + 6)));
	const below = Math.max(0, height - bottom - anchor.y - anchor.h), above = Math.max(0, anchor.y - top);
	const desired = options.length + 2, flipped = below < desired && above > below, h = Math.min(desired, Math.max(3, flipped ? above : below));
	return { w, h, x: Math.max(1, Math.min(anchor.x, width - w - 1)), y: Math.max(top, Math.min(flipped ? anchor.y - h : anchor.y + anchor.h, height - bottom - h)) };
}
