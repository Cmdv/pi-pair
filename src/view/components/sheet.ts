/** Shared sheets, item cards, buttons and headings. All page modules use these, not their own copies. */
import { sliceByColumn, stripTerminalSequences, truncateToWidth } from "@earendil-works/pi-tui";
import { fitTo, height, spread, W, wrap, safeText, type Status, type Tone } from "../theme/paint.ts";
import { paletteFor } from "../theme/palette.ts";
import { isOn, type Ctx, type Filter, type Nav, type Rect } from "../shell/state.ts";
const RESERVED = ["h", "p", "w", "l", "o", "c", "f", "b", "x", "i", "j", "k"];
/** Conversation text starts after its padding and painted message rail. */
export const CHAT_TEXT_INSET = 3;
const EDGE = "│╎┃║▌▐▏▕", FRAME = /^[\s\u2500-\u259f]*$/u;
/** A painted row as copyable text: styling gone, frame rows blank and the box edges around the text turned into spaces. */
export function copyText(line: string, _row?: number): string {
	const text = stripTerminalSequences(line);
	if (FRAME.test(text)) return "";
	const chars = [...text];
	// Edges come in nested pairs at either end (a box in a box), always beside a space or the line's end.
	for (let pass = 0, from = 0; pass < 3; pass++) {
		while (from < chars.length && chars[from] === " ") from++;
		if (!EDGE.includes(chars[from] ?? "") || chars[from + 1] !== undefined && chars[from + 1] !== " ") break;
		chars[from] = " ";
	}
	for (let pass = 0, to = chars.length - 1; pass < 3; pass++) {
		while (to >= 0 && chars[to] === " ") to--;
		if (!EDGE.includes(chars[to] ?? "") || to > 0 && chars[to - 1] !== " ") break;
		chars[to] = " ";
	}
	return chars.join("").trimEnd();
}
export class Sheet {
	lines: string[] = []; rects: Rect[] = []; side?: Sheet; fixed?: Sheet; split = 0; bottom = false; chat = false;
	/** Work's message geometry and on-demand rows; never flatten into `lines` during paint. */
	virtual?: import("../conversation/window.ts").ConversationWindow;
	/** Maximum height for a separately scrolling lower side section, including its sticky heading. */
	fixedRows?: number;
	/** Pinned content inside the main lane above the action footer; the rail and side lane continue beside it. */
	aboveFooter?: Sheet;
	/** A main-lane activity region, pinned above the task dock and independent of every side pane. */
	activity?: (width: number, maxRows: number) => string[];
	/** A pinned status keeps at least this much room, even when the page head must clip. */
	activityMinRows?: number;
	/** Host-relative controls in the pinned Activity region, projected separately from scrolling content. */
	activityRects?: Rect[];
	/** Heading rows pinned above this lane's scrollable content, and any places on them. */
	sticky: string[] = []; stickyRects: Rect[] = [];
	/** Rows above the main lane and its rail, as wide as both. */
	head?: string[];
	/** A column left of the main lane that scrolls on its own (a step's card list), `railW` wide. */
	rail?: Sheet; railW = 0;
	/** The scroll memory this lane uses when it is not the page's usual main or side lane. */
	area?: string;
	/** Fills the lane once the frame knows how many rows it has (a folded conversation's rail). */
	fit?: (rows: number) => void;
	/** Text-only selection rows, without the conversation inset or UI-only rows. */
	copy = new Map<number, string>();
	add(lines: string[], id?: string, act?: () => void, expand?: () => void) { if (id) this.rects.push({ id, x: 0, y: this.lines.length, w: 999, h: lines.length, region: "page", act, expand }); this.lines.push(...lines); }
	place(id: string, y: number, x: number, w: number, h: number, act?: () => void, expand?: () => void) { this.rects.push({ id, x, y, w, h, region: "page", act, expand }); }
	/** Another sheet's lines and places, drawn at (x, y) of this one and w wide. */
	take(other: Sheet, x: number, y: number, w: number) {
		for (const r of other.rects) this.rects.push({ ...r, x: r.x + x, y: r.y + y, w: Math.min(r.w, w - r.x) });
		for (const [row, text] of other.copy) this.copy.set(row + y, " ".repeat(x) + text);
	}
}
function hotkeys(labels: string[], reserved: string[] = []): Map<string, number> {
	const used = new Set([...RESERVED, ...reserved]), out = new Map<string, number>();
	for (const label of labels) { const at = [...label.toLowerCase()].findIndex((ch) => /[a-z]/.test(ch) && !used.has(ch)); if (at >= 0) { used.add(label[at].toLowerCase()); out.set(label, at); } }
	return out;
}
/** Shared modal rows: settings get one label marker; bordered buttons use only their focus outline. */
export function modalRow(c: Ctx, sheet: Sheet, start: number, id: string, gutter = true, focused?: boolean) {
	if (!c.s.modal || !c.p.active) return;
	const controls = sheet.rects.filter((rect) => rect.y >= start);
	for (const rect of controls) rect.row = id;
	if (gutter && (focused ?? controls.some((rect) => isOn(c, rect.id)))) {
		sheet.lines[start] = c.p.fg("controlFocus", "▌") + sheet.lines[start].slice(1);
	}
}
export const bar = (c: Ctx, id: string) => isOn(c, id) ? c.p.fg("controlFocus", "▌") : " ";
export const hot = (c: Pick<Ctx, "p">, label: string, at: number | undefined, base: Tone = "text") => at === undefined || !c.p.active ? c.p.fg(base, label) : c.p.fg(base, label.slice(0, at)) + c.p.bold(c.p.fg("key", label[at])) + c.p.fg(base, label.slice(at + 1));
/** An action: Graphite by default, plain text for footer navigation. Real shortcuts stay red. */
export const chip = (c: Pick<Ctx, "p">, label: string, on: boolean, at?: number, key?: string, plain = false) => {
	label = safeText(label);
	const k = key ? `${c.p.active ? c.p.bold(c.p.fg("key", key)) : c.p.fg("dim", key)} ` : "";
	const marker = on && c.p.active ? c.p.fg("focus", plain ? "▌" : "▏") : " ";
	const text = `${marker}${k}${hot(c, label, at, plain ? (on ? "text" : "muted") : "buttonText")} `;
	const focused = on ? c.p.bold(text) : text;
	return plain ? focused : c.p.button(focused, on);
};
export const statusText = (c: Ctx, st: Status) => c.p.fg(st.tone, `${st.glyph ? `${st.glyph} ` : ""}${st.word}`);
export const section = (c: Ctx, title: string, info = "") => ` ${c.p.bold(c.p.fg("pageHeading", title))}  ${c.p.fg("muted", info)}`;
export type ListColumn = { text: string; width: number };
/** A compact row: page background, quiet alternating tint, and a distinct keyboard-focus fill. */
export function listRow(c: Ctx, width: number, item: { title: string; detail?: string; right?: string; prefix?: string; columns?: ListColumn[]; alternate?: boolean; focused?: boolean }): string {
	const { p } = c, palette = paletteFor(c.t), focused = !!item.focused && p.active;
	const room = Math.max(0, width - 3), prefix = item.prefix && width >= 48 ? `${item.prefix}  ` : "";
	const right = item.right && W(prefix) + Math.min(8, W(item.title)) + W(item.right) + 2 <= room ? item.right : "";
	const leftWidth = Math.max(0, room - (right ? W(right) + 2 : 0)), contentWidth = Math.max(0, leftWidth - W(prefix));
	// Generic label/detail rows also share a stable metadata start, regardless of title length.
	const nameWidth = Math.min(32, Math.max(12, Math.floor(width / 3))), details = !!item.detail && contentWidth - nameWidth >= 6;
	const left = prefix + fitTo(item.title, details ? nameWidth : contentWidth) + (details ? `  ${fitTo(item.detail!, contentWidth - nameWidth - 2)}` : "");
	const content = item.columns ? item.columns.map((column) => fitTo(column.text, column.width)).join("  ") : `${fitTo(left, leftWidth)}${right ? `  ${right}` : ""}`;
	const text = fitTo(`${focused ? p.fg("controlFocus", "▌") : " "} ${content} `, width);
	return focused || item.alternate ? p.surface(text, width, focused ? palette.focus : palette.list.stripe) : text;
}
/** Shortcut hint and inline text entry, not an arrow-navigation stop. Keep the typing caret visible. */
export function filterText(c: Pick<Ctx, "p">, filter: Filter, width: number): string {
	const label = hot(c, "filter", 0, "muted");
	if (!filter.query && !filter.typing) return label;
	const query = safeText(filter.query).replace(/[\t\r\n]+/g, " "), room = Math.max(0, width - 8 - (filter.typing ? 1 : 0));
	const text = filter.typing && W(query) > room ? sliceByColumn(query, W(query) - room, room, true) : truncateToWidth(query, room, "…");
	return `${label}: ${c.p.fg("text", text)}${filter.typing ? c.p.fg("accent", "█") : ""}`;
}
/** A section rule with room for a right-inset shortcut hint. */
export function listRule(c: Ctx, title: string, width: number, right = ""): string {
	const { p } = c, left = `${p.fg("pageBorder", "──")} ${p.bold(p.fg("pageHeading", title))} `;
	return right ? `${left}${p.fg("pageBorder", "─".repeat(Math.max(0, width - W(left) - W(right) - 4)))} ${right} ${p.fg("pageBorder", "──")}`
		: left + p.fg("pageBorder", "─".repeat(Math.max(0, width - W(left))));
}
/** The same unified diff colours serve reviews and, in the permissions commit, edit asks. */
export const diff = (c: Pick<Ctx, "p" | "w">, text: string, w = c.w) => text.split("\n").flatMap((line) => wrap(c.p.fg(line.startsWith("+") ? "success" : line.startsWith("-") ? "error" : "dim", line), w));
/** Content actions are compact bordered buttons; PLAIN keeps footer navigation flat. */
export function chips(c: Ctx, sheet: Sheet, labels: string[], act: (label: string) => void, opts: { reserved?: string[]; keys?: Record<string, string>; id?: string; chosen?: string; lead?: string; noKeys?: boolean; plain?: boolean; focusable?: boolean; bordered?: boolean; disabled?: readonly string[] } = {}) {
	const start = sheet.lines.length;
	const auto = opts.noKeys ? new Map<string, number>() : hotkeys(labels.filter((l) => !opts.keys?.[l]), [...(opts.reserved ?? []), ...Object.values(opts.keys ?? {})]);
	const focusable = opts.focusable ?? !opts.plain, bordered = opts.bordered ?? !opts.plain, rows = bordered ? 3 : 1;
	const lead = opts.lead ? fitTo(` ${c.p.fg("muted", opts.lead)}`, 12) : " ";
	const padded = W(lead) + labels.reduce((n, label) => n + W(label) + 4, 0) + labels.length - 1;
	const pad = bordered && padded > c.w && padded - 2 * labels.length <= c.w ? "" : " ";
	let x = W(lead), lines = [lead, ...Array(rows - 1).fill(" ".repeat(W(lead)))];
	for (const label of labels) {
		const key = opts.keys?.[label], found = key ? label.toLowerCase().indexOf(key) : auto.get(label) ?? -1, id = `${opts.id ?? "a"}:${label}`;
		const mark = opts.chosen === undefined ? "" : label === opts.chosen ? "● " : "○ ";
		const disabled = opts.disabled?.includes(label), on = !disabled && focusable && isOn(c, id), external = found < 0 && key ? `${c.p.fg("key", key)} ` : "";
		const text = bordered ? `${pad}${external}${mark}${hot(c, label, found >= 0 ? found : undefined, "controlText")}${pad}`
			: chip(c, `${mark}${label}`, on, found >= 0 ? found + mark.length : undefined, found < 0 ? key : undefined, opts.plain);
		const width = Math.min(W(text) + (bordered ? 2 : 0), c.w - W(lead));
		if (x > W(lead) && x + width > c.w) { sheet.add(lines); lines = Array(rows).fill(" ".repeat(W(lead))); x = W(lead); }
		let drawn = bordered ? c.p.control([text], width, opts.chosen === label, on) : [fitTo(text, width)];
		if (disabled) drawn = drawn.map((line) => c.p.fg("dim", stripTerminalSequences(line)));
		else {
			sheet.place(id, sheet.lines.length, x, width, rows, () => act(label));
			sheet.rects.at(-1)!.key = key ?? (found >= 0 ? label[found].toLowerCase() : undefined);
			if (!focusable) sheet.rects.at(-1)!.mouseOnly = true;
		}
		lines = lines.map((line, i) => line + `${drawn[i]} `); x += width + 1;
	}
	sheet.add(lines.map((line) => fitTo(line.trimEnd(), c.w)));
	modalRow(c, sheet, start, `${opts.id ?? "a"}:${labels[0]}`, !bordered);
}
export type ChoiceCard = { id: string; label: string; description?: string; selected?: boolean; focused?: boolean; key?: string; act?: () => void };
/** Responsive choices share selection/focus colours, wrapping and full-card hit targets. */
export function choiceCards(c: Ctx, sheet: Sheet, choices: ChoiceCard[], columns = 3) {
	const cols = Math.min(choices.length, columns, Math.max(1, Math.floor(c.w / 23))), ws = widths(c.w - 1, Math.max(1, cols)), xs = lefts(ws);
	for (let i = 0; i < choices.length; i += cols) {
		const row = choices.slice(i, i + cols), y = sheet.lines.length;
		const content = row.map((choice, j) => {
			const title = `${choice.selected ? "✓" : "○"} ${choice.key ? `${choice.key} ` : ""}${safeText(choice.label)}`, innerW = Math.max(1, ws[j] - 4);
			return [...wrap(c.p.bold(hot(c, title, choice.key ? 2 : undefined, choice.selected ? "selection" : "controlText")), innerW),
				...(choice.description ? ["", ...wrap(c.p.fg("controlDescription", safeText(choice.description)), innerW)] : [])].map((line) => ` ${line}`);
		});
		const rows = Math.max(...content.map((lines) => lines.length));
		const boxes = row.map((choice, j) => {
			sheet.place(choice.id, y, xs[j], ws[j], rows + 2, choice.act); sheet.rects.at(-1)!.key = choice.key;
			if (c.s.modal && c.p.active) sheet.rects.at(-1)!.row = `choices:${row[0].id}`;
			return c.p.control(height(content[j], rows), ws[j], choice.selected, choice.focused ?? isOn(c, choice.id));
		});
		sheet.add(Array.from({ length: rows + 2 }, (_, r) => ` ${boxes.map((box) => box[r]).join(" ")}`));
	}
}
export const back = (c: Ctx, sheet: Sheet, nav: Nav, labels: string[], act: (label: string) => void, reserved: string[] = []) => chips(c, sheet, [...labels, "Back"], (l) => l === "Back" ? nav.back() : act(l), { keys: { Back: c.ctx.isIdle() ? "esc" : "b" }, reserved, plain: true, focusable: true });
/** N widths, one apart, filling TOTAL columns exactly (so a row of boxes ends on the page's right edge). */
export const widths = (total: number, n: number) => Array.from({ length: n }, (_, i) => Math.floor((total - n + 1) / n) + (i < (total - n + 1) % n ? 1 : 0));
export const lefts = (ws: number[]) => ws.map((_, j) => 1 + ws.slice(0, j).reduce((a, b) => a + b + 1, 0));
/** Boxed cards in up to three columns. A card with `note` and no text spends its rows on the title, which wraps under its
 * number, and ends with its status and the note. */
export function cards(c: Ctx, sheet: Sheet, items: { id: string; title: string; status: Status; text: string; note?: string; act: () => void; muted?: boolean; current?: boolean }[], w: number, lines = 2) {
	const cols = w >= 110 ? 3 : w >= 64 ? 2 : 1, ws = widths(w - 1, cols), xs = lefts(ws);
	for (let i = 0; i < items.length; i += cols) {
		const row = items.slice(i, i + cols), y = sheet.lines.length;
		const bodies = row.map((it, j) => {
			const cw = ws[j], title = ` ${it.muted ? c.p.fg("dim", safeText(it.title)) : c.p.fg("text", c.p.bold(safeText(it.title)))}`, st = statusText(c, it.status), text = wrap(c.p.fg(it.muted ? "dim" : "muted", safeText(it.text || "")), cw - 4).map((l) => ` ${l}`);
			if (it.note !== undefined && !it.text) return [...titled(c, it.title, cw - 3, lines), ` ${st}${it.note ? `${c.p.fg("dim", " · ")}${it.note}` : ""}`];
			// The status sits beside the title when both fit, else under it in place of the text's first line.
			return W(title) + W(st) + 2 <= cw - 2 ? [spread(title, `${st} `, cw - 2), ...height(text.slice(0, lines), lines)] : [title, ` ${st}`, ...height(text.slice(0, lines - 1), lines - 1)];
		});
		// Cards in a row share the tallest one's height; a titled card is only as tall as its title needs.
		const ch = Math.max(...bodies.map((body) => body.length)) + 2;
		const boxes = row.map((it, j) => {
			sheet.place(it.id, y, xs[j], ws[j], ch, it.act);
			// Waiting cards are greyed but still selectable; the current one carries the accent border.
			return c.p.box(height(bodies[j], ch - 2), ws[j], ch, { tone: isOn(c, it.id) ? "focus" : it.current ? "accent" : "borderMuted" });
		});
		sheet.add(Array.from({ length: ch }, (_, r) => ` ${boxes.map((b) => b[r]).join(" ")}`));
	}
}
/** A bold card title on up to `lines` rows, wrapped under the text after its number (`1  Name`), the last row cut with … */
function titled(c: Ctx, title: string, w: number, lines: number): string[] {
	const text = safeText(title), lead = /^\S+\s+/.exec(text)?.[0] ?? "", hang = W(lead) < w / 2 ? W(lead) : 0, room = Math.max(4, w - hang);
	const parts = wrap(text.slice(lead.length), room), rows = parts.length > lines ? [...parts.slice(0, lines - 1), truncateToWidth(parts.slice(lines - 1).join(" "), room, "…")] : parts;
	return rows.map((row, i) => ` ${c.p.bold(c.p.fg("text", `${i ? " ".repeat(hang) : lead}${row}`))}`);
}
/** A small titled box whose title's first letter is its key, listing a few lines; the whole box is one place to land. */
export function minibox(c: Ctx, sheet: Sheet, id: string, title: string, key: string, lines: string[], w: number, act: () => void) {
	const at = title.toLowerCase().indexOf(key), y = sheet.lines.length;
	const label = c.p.active ? `${c.p.fg("buttonText", title.slice(0, at))}${c.p.bold(c.p.fg("key", title[at]))}${c.p.fg("buttonText", title.slice(at + 1))}` : c.p.fg("dim", title);
	sheet.add(c.p.box(lines.map((l) => ` ${l}`), w, lines.length + 2, { title: ` ${label} `, tone: isOn(c, id) ? "focus" : "borderMuted" }));
	sheet.place(id, y, 0, w, lines.length + 2, act);
	sheet.rects.at(-1)!.key = key;
}
/** A titled box around another sheet, keeping its places and optional right-hand border text. */
export function panel(c: Pick<Ctx, "p" | "w">, sheet: Sheet, title: string, inner: Sheet, tone: "pageBorder" | "accent" | "borderMuted" = "pageBorder", right?: string) {
	const y = sheet.lines.length, w = c.w - 1;
	sheet.add(c.p.box(inner.lines.map((line) => ` ${line}`), w, inner.lines.length + 2, { title: ` ${c.p.bold(c.p.fg("pageHeading", title))} `, right, tone }).map((line) => ` ${line}`));
	sheet.take(inner, 3, y + 1, w - 4); sheet.add([""]);
}
