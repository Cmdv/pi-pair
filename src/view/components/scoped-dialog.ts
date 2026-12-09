/** Compact scope sheets: descriptive menu rows and explicit, Cancel-first confirmations. */
import type { Ctx, Modal } from "../shell/state.ts";
import { safeText, wrap } from "../theme/paint.ts";
import { dialogRow } from "./dialog.ts";
import { modalBox } from "./modal-frame.ts";
import { Sheet } from "./sheet.ts";

export type ScopedDialog = {
	kind: "menu" | "confirm";
	blocks?: { title?: string; text?: string; items?: string[] }[];
	rows?: { option: number; detail: string; group?: string; separate?: boolean }[];
	positive?: string;
	note?: string;
};
type Choice = Extract<Modal, { kind: "choice" }>;
export function scopedDialog(c: Ctx, m: Choice, width: number): Sheet {
	const { p, s } = c, spec = m.dialog!, sheet = new Sheet(), room = Math.max(1, width - 6);
	const text = (value: string, tone: "text" | "muted" = "muted") => {
		for (const line of safeText(value).split("\n")) sheet.add(wrap(p.fg(tone, line), room).map(part => `  ${part}`));
	};
	sheet.sticky = [""];
	if (m.text) { text(m.text, "text"); sheet.add([""]); }
	for (const block of spec.blocks ?? []) {
		if (block.title) sheet.add(wrap(p.bold(p.fg("text", safeText(block.title))), room).map(line => `  ${line}`));
		if (block.text) text(block.text);
		for (const item of block.items ?? []) text(`• ${item}`);
		sheet.add([""]);
	}
	if (spec.kind === "menu") {
		for (const row of spec.rows ?? []) {
			if (row.separate) sheet.add([""]);
			const start = sheet.lines.length;
			if (row.group) sheet.add(wrap(p.bold(p.fg("text", safeText(row.group))), room).map(line => `  ${line}`));
			text(row.detail);
			const action = dialogRow(c, [m.options[row.option][0]], s.modalSel, width - 4, m.disabled, row.option);
			sheet.take(action, 1, sheet.lines.length, width - 4); sheet.add(action.lines.map(line => ` ${line}`));
			const control = sheet.rects.at(-1);
			if (control?.id === `opt:${row.option}`) { control.revealFrom = start; control.row = `menu:${row.option}`; }
			sheet.add([""]);
		}
		const last = m.options.length - 1;
		sheet.fixed = dialogRow(c, [m.options[last][0]], s.modalSel, width - 2, m.disabled, last);
		for (const control of sheet.fixed.rects) control.row = `menu:${last}`;
	} else {
		if (spec.note) {
			const note = new Sheet(); note.add(wrap(p.fg("dim", safeText(spec.note)), room).map(line => `  ${line}`)); sheet.aboveFooter = note;
		}
		sheet.fixed = dialogRow(c, m.options.map(([label]) => label), s.modalSel, width - 2, m.disabled, 0, spec.positive);
		for (const control of sheet.fixed.rects) control.row = `confirmation:${control.y}`;
	}
	return modalBox(p, sheet, width, { title: ` ${p.bold(p.fg("text", safeText(m.title)))} `, tone: "borderMuted" });
}
