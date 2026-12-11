/** Shared Plan/Work geometry. Folding never replaces the centre with a different page. */
import { truncateToWidth } from "@earendil-works/pi-tui";
import { MAX_TASK_TITLE } from "../../core/plans/plan.ts";
import { fitTo, safeText, W, type Tone } from "../theme/paint.ts";
import { paletteFor } from "../theme/palette.ts";
import { Sheet } from "./sheet.ts";
import { isOn, type Ctx, type Nav, type TalkPanel } from "../shell/state.ts";

/** The open list fits the cursor, glyph, a two-digit task number, spaces and a full compact title. */
export const LIST_W = MAX_TASK_TITLE + 6, LIST_RAIL_W = 4, SIDE_RAIL_W = 1, MIN_CENTRE = 34, COMPACT_W = 52, WIDE_W = 96;
/** The right panel takes about 28% of the screen, never narrower than 26 or wider than 38 columns. */
export const sideWidth = (w: number) => Math.min(38, Math.max(26, Math.round(w * .28)));
export type Columns = { list: "open" | "rail" | "none"; listW: number; side: boolean; sideW: number; centre: number; split: number; compact: boolean };
/** On a Plan, fold chat before hiding task names; explicit folding still wins. */
export const tasksFoldedByDefault = (c: Pick<Ctx, "w" | "s">) => c.w < (["plan", "task"].includes(c.s.place) ? LIST_W + 3 + MIN_CENTRE + SIDE_RAIL_W + 2 : WIDE_W);
/** A page without a list (a goal-led Build Work) gets no list lane, rail, control or focus stop. */
export function workspaceColumns(c: Pick<Ctx, "w" | "s">, wantSide = true, sideOpen = true, fold = c.s.foldTasks, listed = true): Columns {
	const compact = c.w < COMPACT_W, list = !listed ? "none" : !(fold ?? tasksFoldedByDefault(c)) && !compact ? "open" : "rail";
	const listW = compact || list === "none" ? 0 : list === "open" ? LIST_W : LIST_RAIL_W;
	const sideW = sideWidth(c.w);
	// The right panel folds before the centre drops below its minimum reading width.
	const side = wantSide && sideOpen && c.w - listW - (listW ? 3 : 0) - sideW - 2 >= MIN_CENTRE;
	const usedSide = compact || !wantSide ? 0 : side ? sideW : SIDE_RAIL_W;
	const split = c.w - (usedSide ? usedSide + 2 : 0);
	return { list, listW, side, sideW: usedSide, centre: Math.max(1, split - (listW ? listW + 3 : 0)), split, compact };
}
/** A wider chat keeps the rail and uses the space of both the centre and the conversation. */
export function wideTalkLeft(c: Pick<Ctx, "s">, cols: Columns, panel: TalkPanel): number | undefined {
	return cols.side && c.s.wideTalk?.[panel] ? cols.listW ? cols.listW + 2 : 0 : undefined;
}
/** A lane's heading runs a rule from its title to its key: heavy and bright while the lane has keyboard focus. */
export function laneHeading(c: Pick<Ctx, "p">, title: string, width: number, focused: boolean, key = "", mark = " ", colour?: Tone): string {
	// The rule runs right up to the fold key; MARK (an unread dot) sits just before the key only when shown.
	const { p } = c, text = safeText(title), name = p.bold(p.fg(colour ?? (focused ? "text" : "muted"), text)), dot = mark.trim() ? `${mark} ` : "";
	const end = `${dot}${key ? p.bold(p.fg("key", key)) : ""}`, rule = width - W(text) - 1 - W(dot) - W(key);
	if (rule < 1) return `${fitTo(name, Math.max(0, width - W(dot) - W(key)))}${end}`;
	return `${name} ${focused ? p.fg("border", "━".repeat(rule)) : p.fg("borderMuted", "─".repeat(rule))}${end}`;
}
/** The centre lane has the keys when neither side lane, a panel nor a dialog does. */
export const centreFocused = (c: Pick<Ctx, "s">) => !c.s.modal && !c.s.listFocus && c.s.chatFocus !== "side" && !c.s.inPanel;
/** The centre lane's heading: the item's name in the page colour, the rule, and its state word at the right. */
export function centreHeading(c: Pick<Ctx, "p">, title: string, width: number, focused: boolean, status = ""): string {
	const room = Math.max(1, width - (status ? W(status) + 1 : 0));
	return `${laneHeading(c, title, room, focused, "", " ", "pageHeading")}${status ? ` ${status}` : ""}`;
}
/** A section heading within a page: a short rule, the title in the page colour, then the rule to the edge or to RIGHT (dim).
 * Heavy and bright while the section has the keys; thin and muted otherwise. */
export function ruledHeading(c: Pick<Ctx, "p">, title: string, width: number, right = "", active = false): string {
	const { p } = c, stroke = active ? "━" : "─", ink = (text: string) => p.fg(active ? "border" : "borderMuted", text);
	const head = `${ink(stroke.repeat(2))} ${p.bold(p.fg("pageHeading", safeText(title)))} `, tail = right && W(head) + W(right) + 3 <= width ? ` ${p.fg("dim", safeText(right))} ` : "";
	return fitTo(`${head}${ink(stroke.repeat(Math.max(1, width - W(head) - W(tail))))}${tail}`, width);
}
const BACKGROUND = /\x1b\[48;(?:2;\d+;\d+;\d+|5;\d+)m/;
/** The reopen key is the only text on a folded panel. A folded Plan chat still mirrors message heights and colours. */
export function foldedPanel(c: Ctx, nav: Nav, open?: Sheet): Sheet {
	const sheet = new Sheet(), width = SIDE_RAIL_W; sheet.area = "talkrail";
	sheet.sticky = [c.p.bold(c.p.fg("key", "]"))];
	sheet.stickyRects = [{ id: "fold:talk", x: 0, y: 0, w: width, h: 1, region: "page", mouseOnly: true, act: () => nav.fold("talk") }];
	if (!open) return sheet;
	const strip = (line: string) => { const bg = BACKGROUND.exec(line)?.[0]; return bg ? `${bg}${" ".repeat(width)}\x1b[49m` : ""; };
	sheet.sticky.push(...open.sticky.slice(1).map(() => ""));
	const rows = open.virtual;
	if (rows) sheet.virtual = { get length() { return rows.length; }, slice: (start, end) => rows.slice(start, end).map(strip), align: (top, following) => rows.align(top, following), warm: (top, count) => rows.warm(top, count), copyLines: () => Array.from({ length: rows.length }, () => "") };
	else sheet.lines = open.lines.map(strip);
	sheet.bottom = open.bottom; sheet.scrollAs = open.area ?? "side";
	return sheet;
}
/** Old saved titles keep their original text and approval. Fit their labels at a word boundary if possible. */
export function shortTaskName(name: string): string {
	const text = safeText(name).replace(/\s+/g, " ").trim();
	if (W(text) <= MAX_TASK_TITLE) return text;
	const cut = safeText(truncateToWidth(text, MAX_TASK_TITLE, ""));
	return (text[cut.length] === " " ? cut : cut.replace(/\s+\S*$/, "")).trimEnd();
}
/** TONE colours the row's glyph and status word, from the rulebook's state table. */
export type ListRow = { id: string; name: string; glyph: string; status: string; tone?: Tone; current?: boolean; act(): void };
/** The selected row is filled across the lane, including its status; the amber cursor shows only while the list has the keys. */
export function workspaceList(c: Ctx, nav: Nav, rows: ListRow[], folded: boolean, title = "Tasks"): Sheet {
	const sheet = new Sheet(), { p, w, s } = c, focused = !!s.listFocus && !s.modal, fill = paletteFor(c.t).focus;
	sheet.sticky = [folded ? ` ${p.bold(p.fg("key", "["))}` : ` ${laneHeading(c, title, w, focused, "[")}`, ""];
	sheet.stickyRects = [{ id: "fold:cards", x: folded ? 1 : w, y: 0, w: 1, h: 1, region: "page", mouseOnly: true, act: () => nav.fold("cards") }];
	for (const row of rows) {
		const mark = isOn(c, row.id) ? p.fg("controlFocus", "▌") : " ", done = row.status === "Done" || row.status === "Accepted";
		const tone = done ? "taskGreen" : row.tone, label = row.name.split(" ", 1)[0], glyph = p.bold(p.fg(tone ?? "muted", row.glyph));
		const name = (text: string) => row.current ? p.bold(p.fg(done ? "muted" : "text", text)) : p.fg(done ? "muted" : "text", text);
		// One line per task, truncated; its state word sits beneath it in the state's colour.
		const gap = W(label) + 2 < w ? " " : ""; // Keep both digits in the four-cell rail.
		const lines = folded ? [`${mark}${glyph}${label ? `${gap}${row.current ? p.bold(p.fg("text", label)) : p.fg("muted", label)}` : ""}`] : [`${mark}${glyph} ${name(fitTo(safeText(row.name), Math.max(1, w - 3)))}`];
		const shown = [...lines, ...(!folded && row.status ? [`${mark}  ${p.fg(tone ?? "dim", fitTo(safeText(row.status), w - 3))}`] : [])];
		sheet.add([...shown.map((line) => row.current && p.active ? p.surface(fitTo(line, w), w, fill) : line), ""], row.id, row.act);
		sheet.rects.at(-1)!.current = row.current;
	}
	return sheet;
}
