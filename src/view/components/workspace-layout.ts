/** Shared Plan/Work geometry. Folding never replaces the centre with a different page. */
import { fitTo, safeText, wrap } from "../theme/paint.ts";
import { Sheet } from "./sheet.ts";
import { isOn, type Ctx, type Nav } from "../shell/state.ts";

export type Columns = { list: "open" | "rail"; listW: number; side: boolean; sideW: number; centre: number; split: number; compact: boolean };
export function workspaceColumns(c: Pick<Ctx, "w" | "s">, wantSide = true, sideOpen = true, fold = c.s.foldTasks): Columns {
	const compact = c.w < 52, list = !(fold ?? c.w < 96) && !compact ? "open" : "rail";
	const listW = compact ? 0 : list === "open" ? Math.min(28, Math.max(22, Math.floor(c.w * .22))) : 5;
	const sideW = Math.min(44, Math.max(30, Math.floor(c.w * .28)));
	const side = wantSide && sideOpen && c.w - listW - (listW ? 3 : 0) - sideW - 2 >= 34;
	const usedSide = compact || !wantSide ? 0 : side ? sideW : 8;
	const split = c.w - (usedSide ? usedSide + 2 : 0);
	return { list, listW, side, sideW: usedSide, centre: Math.max(1, split - (listW ? listW + 3 : 0)), split, compact };
}
/** A folded panel always names itself; the label is also its click target. */
export function foldedPanel(c: Ctx, nav: Nav, title: string): Sheet {
	const sheet = new Sheet(); sheet.area = "talkrail";
	sheet.sticky = [`${c.p.fg("muted", title)} ${c.p.bold(c.p.fg("key", "]"))}`];
	sheet.stickyRects = [{ id: "fold:talk", x: 0, y: 0, w: 8, h: 1, region: "page", mouseOnly: true, act: () => nav.fold("talk") }];
	return sheet;
}
export type ListRow = { id: string; name: string; glyph: string; status: string; current?: boolean; act(): void };
export function workspaceList(c: Ctx, nav: Nav, rows: ListRow[], folded: boolean, title = "Tasks"): Sheet {
	const sheet = new Sheet(), { p, w } = c;
	sheet.sticky = [folded ? p.fg("muted", title) : `${fitTo(p.bold(p.fg("pageHeading", title)), w - 2)}${p.bold(p.fg("key", "["))}`, ...(folded ? [p.fg("key", " [")] : []), ""];
	sheet.stickyRects = [{ id: "fold:cards", x: 0, y: 0, w, h: folded ? 2 : 1, region: "page", mouseOnly: true, act: () => nav.fold("cards") }];
	for (const row of rows) {
		const mark = isOn(c, row.id) ? p.fg("controlFocus", "▌") : row.current ? p.fg("muted", "▌") : " ";
		const label = row.id === "work-setup" ? "" : row.name.split(" ", 1)[0];
		const lines = folded ? [`${mark}${row.glyph}${label ? ` ${label}` : ""}`] : wrap(safeText(row.name), Math.max(1, w - 4)).slice(0, 2).map((line, i) => `${mark}${i ? "  " : `${row.glyph} `}${p.fg(row.current ? "text" : "muted", line)}`);
		sheet.add([...lines, ...(!folded && row.status ? [` ${p.fg("dim", fitTo(safeText(row.status), w - 1))}`] : []), ""], row.id, row.act);
		sheet.rects.at(-1)!.current = row.current;
	}
	return sheet;
}
