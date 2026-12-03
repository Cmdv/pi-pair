/** The shared collection reader. Each collection supplies its titles, selection and detail;
 * detail controls (e.g. a lesson's answer options) retain their own hit targets. */
import { Sheet } from "./sheet.ts";
import { questionSplit } from "./question-pane.ts";
import { centreFocused } from "./workspace-layout.ts";
import { scrollKey } from "../shell/navigation.ts";
import type { Ctx } from "../shell/state.ts";
import { fitTo, safeText, W } from "../theme/paint.ts";
import { paletteFor } from "../theme/palette.ts";

type Title = { id: string; n: number; title: string };
export function numberedReader<T extends Title>(c: Ctx, sheet: Sheet, cards: T[], card: T, options: {
	prefix: string; pick(item: T): void; enter(): void; fresh?(item: T): boolean; detail(c: Ctx, sheet: Sheet): void;
}) {
	const { p } = c, { list, detail } = questionSplit(Math.max(24, c.w)), body = new Sheet();
	options.detail({ ...c, w: detail }, body);
	const total = Math.max(body.lines.length, cards.length), from = Math.max(0, Math.min(c.s.scroll[scrollKey(c)] ?? 0, total - cards.length)), offset = sheet.lines.length;
	for (let row = 0; row < total; row++) {
		const item = cards[row - from], here = item?.id === card.id;
		let cell = " ".repeat(list);
		if (item) {
			const number = `${item.n} `, badge = options.fresh?.(item) ? p.fg("notice", " new") : "", title = safeText(item.title);
			cell = fitTo(p.fg(here && centreFocused(c) ? "controlFocus" : "dim", here ? p.bold(number) : number) + fitTo(here ? p.bold(p.fg("text", title)) : p.fg("muted", title), Math.max(1, list - W(number) - W(badge))) + badge, list);
			if (here && p.active) cell = p.surface(cell, list, paletteFor(c.t).focus);
		}
		sheet.add([`${cell} ${p.fg("borderMuted", "│")} ${fitTo(body.lines[row] ?? "", detail)}`]);
		if (item) {
			const pick = () => options.pick(item);
			sheet.place(`${options.prefix}:${item.id}`, offset + row, 0, list, 1, here ? options.enter : pick, pick);
			sheet.rects.at(-1)!.current = here;
		}
	}
	// The divider runs on to the footer when the reader is shorter than its lane, so the panes don't end mid-page.
	const end = sheet.lines.length, divider = `${" ".repeat(list)} ${p.fg("borderMuted", "│")}`;
	sheet.fit = (rows) => { if (sheet.lines.length === end) while (sheet.lines.length < rows) sheet.add([divider]); };
	sheet.cardDetail = { id: card.id, first: offset, rows: body.lines.length };
	sheet.copyColumns = [{ x: 0, w: list }, { x: list + 3, w: detail }];
	sheet.take(body, list + 3, offset, detail);
}
