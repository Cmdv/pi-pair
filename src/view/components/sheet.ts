/** Shared sheets, item cards, buttons and headings. All page modules use these, not their own copies. */
import { sliceByColumn, stripTerminalSequences, truncateToWidth } from "@earendil-works/pi-tui";
import { fitTo, height, spread, W, wrap, safeText, type Status, type Tone } from "../theme/paint.ts";
import { chipRow, filledChip } from "./chip.ts";
import { NEW_PLAN_CAPTION, NEW_WORK_CAPTION } from "./action-labels.ts";
import { paletteFor } from "../theme/palette.ts";
import { isOn, type Ctx, type Filter, type Rect } from "../shell/state.ts";
export const RESERVED = ["h", "p", "w", "s", "?", "i", "r"];
/** One binding for the creation control and the instructions that lead to it. */
export const NEW_WORK_KEY = "W", NEW_WORK_HINT = `⇧${NEW_WORK_KEY} ${NEW_WORK_CAPTION}`;
/** One cell for the message cursor, then one for padding inside the message. */
export const CHAT_TEXT_INSET = 2;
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
	/** A welcome canvas can reclaim the ordinary lane's right padding and scrollbar gutter. */
	fullWidth = false;
	/** Home-only shortcut beside Help; the frame captures the visible rows when activated. */
	homeLibraryCount?: number;
	/** Last row of Home’s moving snapshot, painted underneath the live Browse/Help controls. No hit targets. */
	homePullFooter?: string;
	/** The side conversation replaces the centre, starting just after the rail (or at column zero). */
	wideTalkLeft?: number;
	/** Work's message geometry and on-demand rows; never flatten into `lines` during paint. */
	virtual?: Pick<import("../conversation/window.ts").ConversationWindow, "length" | "slice" | "align" | "warm" | "copyLines">;
	/** Reserve rows for a separately scrolling lower side section, including its sticky heading. Defaults to fitting its content. */
	fixedRows?: (available: number) => number;
	/** Pinned content inside the main lane above the action footer; the rail and side lane continue beside it. */
	aboveFooter?: Sheet;
	/** Live progress or a compact scoped failure notice, above the task dock and independent of side panes. */
	activity?: (width: number, maxRows: number) => string[];
	/** A failure notice keeps at least this much room, even when the page head must clip. */
	activityMinRows?: number;
	/** Host-relative controls in the pinned Activity region, projected separately from scrolling content. */
	activityRects?: Rect[];
	/** Heading rows pinned above this lane's scrollable content, and any places on them. */
	sticky: string[] = []; stickyRects: Rect[] = [];
	/** Local single-row action: after the text if it fits, otherwise anchored below its viewport. */
	tailAction?: Sheet;
	/** Blank rows before the local action, reduced only to retain a content row on tiny panes. */
	tailGap = 0;
	/** Rows above the main lane and its rail, as wide as both. */
	head?: string[]; headRects?: Rect[];
	/** Card detail rows in this lane; a visible title or a chat overlay is not a detail receipt. */
	cardDetail?: { id: string; first: number; rows: number };
	/** Side-by-side text in one lane still has independent native copy regions. */
	copyColumns?: { x: number; w: number }[];
	/** A column left of the main lane that scrolls on its own (a step's card list), `railW` wide. */
	rail?: Sheet; railW = 0;
	/** The scroll memory this lane uses when it is not the page's usual main or side lane. */
	area?: string;
	/** Share another lane's scroll memory: a folded conversation's rail reads and keeps the open panel's position. */
	scrollAs?: string;
	/** Exact owner-scoped scroll memory for the independent Learning reader panes. */
	scrollKey?: string;
	/** A compact Step list above a separately scrolling reading pane (Learning only). */
	stepReader?: { list: Sheet; text: Sheet };
	/** The Task's saved Lessons, pinned below its brief and scrolled independently. */
	taskLessons?: { list: Sheet; heading: (width: number) => string };
	/** Reserved modal body space, independent of actual content and its scroll range. */
	minBodyRows?: number;
	/** A framed modal's edge colour, redrawn around every scrolled row. */
	edge?: "pageBorder" | "controlFocus" | "borderMuted";
	/** A short dim key hint at the right of the shell's trail row, left out when it doesn't fit (Home only). */
	hint?: string;
	/** Show "↑ more"/"↓ more" on the rows just outside a scrolled list: the sticky's last blank row and `aboveFooter`'s first. */
	more?: boolean;
	/** Fills the lane once the frame knows how many rows it has (a folded conversation's rail). */
	fit?: (rows: number) => void;
	/** Text-only selection rows, without the conversation inset or UI-only rows. */
	copy = new Map<number, string>();
	add(lines: string[], id?: string, act?: () => void, expand?: () => void) { if (id) this.rects.push({ id, x: 0, y: this.lines.length, w: 999, h: lines.length, region: "page", act, expand }); this.lines.push(...lines); }
	place(id: string, y: number, x: number, w: number, h: number, act?: () => void, expand?: () => void) { this.rects.push({ id, x, y, w, h, region: "page", act, expand }); }
	/** Another sheet's lines and places, drawn at (x, y) of this one and w wide. */
	take(other: Sheet, x: number, y: number, w: number) {
		for (const r of other.rects) this.rects.push({ ...r, x: r.x + x, y: r.y + y, w: Math.min(r.w, w - r.x), ...(r.revealFrom === undefined ? {} : { revealFrom: r.revealFrom + y }) });
		for (const [row, text] of other.copy) this.copy.set(row + y, " ".repeat(x) + text);
	}
}
export function hotkeys(labels: string[], reserved: string[] = []): Map<string, number> {
	const used = new Set([...RESERVED, ...reserved]), out = new Map<string, number>();
	for (const label of labels) {
		const key = label[0]?.toLowerCase();
		if (key && /^[a-z]$/.test(key) && !used.has(key)) { used.add(key); out.set(label, 0); }
	}
	return out;
}
export const bar = (c: Ctx, id: string) => isOn(c, id) ? c.p.fg("controlFocus", "▌") : " ";
export const hot = (c: Pick<Ctx, "p">, label: string, at: number | undefined, base: Tone = "text") => at === undefined || !c.p.active ? c.p.fg(base, label) : c.p.fg(base, label.slice(0, at)) + c.p.bold(c.p.fg("key", label[at])) + c.p.fg(base, label.slice(at + 1));
export const statusText = (c: Ctx, st: Status) => c.p.fg(st.tone, `${st.glyph ? `${st.glyph} ` : ""}${st.word}`);
export const section = (c: Ctx, title: string, info = "") => ` ${c.p.bold(c.p.fg("pageHeading", title))}  ${c.p.fg("muted", info)}`;
/** A band heading inside a panel: its title on a full-width fill. */
export function subhead(c: Pick<Ctx, "p" | "t">, title: string, width: number): string {
	const text = fitTo(` ${c.p.bold(title)}`, width);
	return c.p.active ? c.p.surface(text, width, paletteFor(c.t).card) : text;
}
/** A list section's heading: its title in the page colour, a dim count, then a quiet rule to the edge. */
export function sectionRule(c: Pick<Ctx, "p">, title: string, count: number, width: number): string {
	const head = ` ${c.p.bold(c.p.fg("pageHeading", title))}  ${c.p.fg("dim", String(count))} `;
	return fitTo(head + c.p.fg("borderMuted", "─".repeat(Math.max(0, width - W(head)))), width);
}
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
	return `${label}: ${c.p.fg("text", text)}${filter.typing ? c.p.fg("controlFocus", "█") : ""}`;
}
/** A section rule with room for a right-inset shortcut hint. */
export function listRule(c: Ctx, title: string, width: number, right = ""): string {
	const { p } = c, left = `${p.fg("pageBorder", "──")} ${p.bold(p.fg("pageHeading", title))} `;
	return right ? `${left}${p.fg("pageBorder", "─".repeat(Math.max(0, width - W(left) - W(right) - 4)))} ${right} ${p.fg("pageBorder", "──")}`
		: left + p.fg("pageBorder", "─".repeat(Math.max(0, width - W(left))));
}
/** The same unified diff colours serve reviews and, in the permissions commit, edit asks. */
export const diff = (c: Pick<Ctx, "p" | "w">, text: string, w = c.w) => text.split("\n").flatMap((line) => wrap(c.p.fg(line.startsWith("+") ? "success" : line.startsWith("-") ? "error" : "dim", line), w));
/** Maximum pinned page-bar height, leaving at least three rows for the page. */
export const pageBarRoom = (pageRows = Infinity) => Math.max(0, pageRows - 3);
/** Page and card actions share their paint. Footer navigation can still be mouse/shortcut-only. */
export function chips(c: Ctx, sheet: Sheet, labels: string[], act: (label: string) => void, opts: { reserved?: string[]; keys?: Record<string, string>; id?: string; chosen?: string; lead?: string; noKeys?: boolean; plain?: boolean; focusable?: boolean; disabled?: readonly string[]; ready?: string; pageBar?: boolean } = {}) {
	const bound = Object.fromEntries(Object.entries(opts.keys ?? {}).filter(([label]) => labels.includes(label)));
	const auto = opts.noKeys ? new Map<string, number>() : hotkeys(labels.filter((l) => !bound[l]), [...(opts.reserved ?? []), ...Object.values(bound)]);
	const focusable = opts.focusable ?? !opts.plain;
	const items = labels.map((label) => {
		const at = auto.get(label), key = opts.noKeys ? undefined : opts.keys?.[label] ?? (at === undefined ? undefined : label[at]?.toLowerCase());
		const id = `${opts.id ?? "a"}:${label}`;
		// Prefer a word initial; an explicit letter may live inside a word (e.g. Check's k).
		const initial = key && /^[a-z]$/.test(key) ? [...label.matchAll(/\b[a-z]/gi)].find(m => m[0].toLowerCase() === key)?.index
			?? (label.toLowerCase().includes(key) ? label.toLowerCase().indexOf(key) : undefined) : undefined;
		const caption = label === "New plan" ? NEW_PLAN_CAPTION : label === "New work" ? NEW_WORK_CAPTION : label;
		return { id, label: caption, focused: focusable && isOn(c, id), keyAt: initial, prefixKey: initial !== undefined ? undefined : key && /^[A-Z]$/.test(key) ? `⇧${key}` : key,
			key, disabled: opts.disabled?.includes(label), ready: label === opts.ready, selected: opts.chosen === undefined ? undefined : opts.chosen === label };
	});
	const row = chipRow(c.p, items, c.w, opts.lead ? fitTo(` ${c.p.fg("muted", opts.lead)}`, 12) : opts.lead === "" || opts.id === "foot" || opts.id === "reserve" ? "" : " ");
	// Measure the gap with the buttons so wrapping, mouse targets and scrolling all agree.
	// On a short screen keep the actions rather than spending their last row on padding.
	if (opts.pageBar && row.lines.length && sheet.lines.length + row.lines.length < pageBarRoom(c.h)) sheet.add([""]);
	const start = sheet.lines.length;
	sheet.add(row.lines);
	items.forEach((item, i) => {
		if (item.disabled) return;
		const r = row.places[i], action = labels[i]; sheet.place(item.id, start + r.y, r.x, r.w, r.h, () => act(action));
		Object.assign(sheet.rects.at(-1)!, { key: item.key, label: action, mouseOnly: !focusable, row: `${opts.id ?? "a"}:${labels[0]}` });
	});
}
export type ChoiceCard = { id: string; label: string; verbatim?: boolean; description?: string; selected?: boolean; focused?: boolean; disabled?: boolean; key?: string; act?: () => void };
/** Responsive choices share selection/focus colours, wrapping and full-card hit targets. */
export function choiceCards(c: Ctx, sheet: Sheet, choices: ChoiceCard[], columns = 3) {
	const cols = Math.min(choices.length, columns, Math.max(1, Math.floor(c.w / 23))), ws = widths(c.w - 1, Math.max(1, cols)), xs = lefts(ws);
	for (let i = 0; i < choices.length; i += cols) {
		const row = choices.slice(i, i + cols), y = sheet.lines.length;
		const boxes = row.map((choice, j) => {
			const lines = filledChip(c.p, { ...choice, prefixKey: choice.key, selected: !!choice.selected, focused: choice.focused ?? isOn(c, choice.id) }, ws[j], 2);
			if (!choice.disabled) {
				sheet.place(choice.id, y, xs[j], W(lines[0]), lines.length, choice.act);
				Object.assign(sheet.rects.at(-1)!, { key: choice.key, ...(choice.key ? { label: choice.label } : {}), row: `choices:${row[0].id}` });
			}
			return [...lines, ...(choice.description ? wrap(c.p.fg("controlDescription", safeText(choice.description)), ws[j] - 2).map((line) => `  ${line}`) : [])];
		});
		sheet.add(Array.from({ length: Math.max(...boxes.map((box) => box.length)) }, (_, r) => ` ${boxes.map((box, j) => fitTo(box[r] ?? "", ws[j])).join(" ")}`));
	}
}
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
			// Keep the full status and gate readable when the card narrows.
			return W(title) + W(st) + 2 <= cw - 2 ? [spread(title, `${st} `, cw - 2), ...height(text.slice(0, lines), lines)]
				: [title, ...wrap(st, cw - 4).map((line) => ` ${line}`), ...height(text.slice(0, lines - 1), lines - 1)];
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
/** A titled box around another sheet, keeping its places and optional right-hand border text. */
export function panel(c: Pick<Ctx, "p" | "w">, sheet: Sheet, title: string, inner: Sheet, tone: "pageBorder" | "accent" | "borderMuted" = "pageBorder", right?: string) {
	const y = sheet.lines.length, w = c.w - 1;
	sheet.add(c.p.box(inner.lines.map((line) => ` ${line}`), w, inner.lines.length + 2, { title: ` ${c.p.bold(c.p.fg("pageHeading", title))} `, right, tone }).map((line) => ` ${line}`));
	sheet.take(inner, 3, y + 1, w - 4); sheet.add([""]);
}
