/** Form rows: labels in a left column and controls to the right. Box rules show focus without a second label marker. */
import { fitTo, safeText, W, wrap } from "../theme/paint.ts";
import type { Ctx } from "../shell/state.ts";
import type { Sheet } from "./sheet.ts";
import { focusMark } from "./dropdown.ts";

/** Below this width a label sits on its own row above its control. */
export const FORM_STACK = 60;
/** A label column wide enough for LABELS (plus the focus mark and a gap), at most CAP; 0 stacks labels above their controls. */
export const formColumn = (width: number, labels: readonly string[], cap = 16) => width < FORM_STACK ? 0 : Math.min(cap, Math.max(...labels.map((label) => W(safeText(label)))) + 3);
/** Adds a labelled control and returns where its first line starts. A box's label lines up with its first text row. */
export function formRow(c: Pick<Ctx, "p">, sheet: Sheet, label: string, focused: boolean, control: readonly string[], column: number): { x: number; y: number } {
	const { p } = c, name = (text: string) => p.bold(p.fg("text", text)), mark = focusMark(p, focused && control.length === 1);
	if (!column) {
		sheet.add([`${mark}${name(safeText(label))}`]);
		const y = sheet.lines.length; sheet.add(control.map((line) => ` ${line}`)); return { x: 1, y };
	}
	const lines = wrap(safeText(label), Math.max(1, column - 2)), from = control.length > 1 ? 1 : 0, y = sheet.lines.length;
	sheet.add(Array.from({ length: Math.max(control.length, from + lines.length) }, (_, i) => {
		const text = lines[i - from];
		return `${i === from ? mark : " "}${fitTo(text ? name(text) : "", column - 1)}${control[i] ?? ""}`;
	}));
	return { x: column, y };
}
