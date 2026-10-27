/** Shared sheets, item cards, buttons and headings. All page modules use these, not their own copies. */
import { fitTo, height, spread, W, wrap, safeText, type Status, type Tone } from "./paint.ts";
import { isOn, type Ctx, type Nav, type Rect } from "./state.ts";
const RESERVED = ["h", "p", "w", "l", "o", "t", "f", "b", "x", "i", "j", "k"];
export class Sheet {
	lines: string[] = []; rects: Rect[] = []; side?: Sheet; split = 0; bottom = false;
	add(lines: string[], id?: string, act?: () => void, expand?: () => void) { if (id) this.rects.push({ id, x: 0, y: this.lines.length, w: 999, h: lines.length, region: "page", act, expand }); this.lines.push(...lines); }
	place(id: string, y: number, x: number, w: number, h: number, act?: () => void, expand?: () => void) { this.rects.push({ id, x, y, w, h, region: "page", act, expand }); }
	/** Another sheet's lines and places, drawn at (x, y) of this one and w wide. */
	take(other: Sheet, x: number, y: number, w: number) { for (const r of other.rects) this.rects.push({ ...r, x: r.x + x, y: r.y + y, w: Math.min(r.w, w - r.x) }); }
}
function hotkeys(labels: string[], reserved: string[] = []): Map<string, number> {
	const used = new Set([...RESERVED, ...reserved]), out = new Map<string, number>();
	for (const label of labels) { const at = [...label.toLowerCase()].findIndex((ch) => /[a-z]/.test(ch) && !used.has(ch)); if (at >= 0) { used.add(label[at].toLowerCase()); out.set(label, at); } }
	return out;
}
export const bar = (c: Ctx, id: string) => isOn(c, id) ? c.p.fg("accent", "▌") : " ";
export const hot = (c: Ctx, label: string, at: number | undefined, base: Tone = "text") => at === undefined || !c.p.active ? c.p.fg(base, label) : c.p.fg(base, label.slice(0, at)) + c.p.bold(c.p.fg("error", label[at])) + c.p.fg(base, label.slice(at + 1));
/** A button. Its key is a red letter in it, or (when the key is not a letter of it, as esc) a red word before it. */
export const chip = (c: Ctx, label: string, on: boolean, at?: number, key?: string) => {
	label = safeText(label);
	const k = key ? `${c.p.active ? c.p.bold(c.p.fg("error", key)) : c.p.fg("dim", key)} ` : "";
	return on ? c.p.bg("selectedBg", c.p.bold(` ${k}${hot(c, label, at, "accent")} `)) : c.p.bg("customMessageBg", ` ${k}${hot(c, label, at, "muted")} `);
};
export const statusText = (c: Ctx, st: Status) => c.p.fg(st.tone, `${st.glyph ? `${st.glyph} ` : ""}${st.word}`);
export const section = (c: Ctx, title: string, info = "") => ` ${c.p.bold(c.p.fg("accent", title))}  ${c.p.fg("muted", info)}`;
/** The same unified diff colours serve reviews and, in the permissions commit, edit asks. */
export const diff = (c: Pick<Ctx, "p" | "w">, text: string, w = c.w) => text.split("\n").flatMap((line) => wrap(c.p.fg(line.startsWith("+") ? "success" : line.startsWith("-") ? "error" : "dim", line), w));
/** A row of buttons, each a key and a place the arrows and the mouse land on. CHOSEN marks one as a radio (● ○); LEAD labels the row. */
export function chips(c: Ctx, sheet: Sheet, labels: string[], act: (label: string) => void, opts: { reserved?: string[]; keys?: Record<string, string>; id?: string; chosen?: string; lead?: string; noKeys?: boolean } = {}) {
	const auto = opts.noKeys ? new Map<string, number>() : hotkeys(labels.filter((l) => !opts.keys?.[l]), [...(opts.reserved ?? []), ...Object.values(opts.keys ?? {})]);
	const lead = opts.lead ? fitTo(` ${c.p.fg("muted", opts.lead)}`, 12) : " ";
	let x = W(lead), line = lead;
	for (const label of labels) {
		const key = opts.keys?.[label], found = key ? label.toLowerCase().indexOf(key) : auto.get(label) ?? -1, id = `${opts.id ?? "a"}:${label}`;
		const mark = opts.chosen === undefined ? "" : label === opts.chosen ? "● " : "○ ";
		const text = chip(c, `${mark}${label}`, isOn(c, id), found >= 0 ? found + mark.length : undefined, found < 0 ? key : undefined);
		const width = Math.min(W(text), c.w - W(lead));
		if (x > W(lead) && x + width > c.w) { sheet.add([line]); line = " ".repeat(W(lead)); x = W(lead); }
		sheet.place(id, sheet.lines.length, x, Math.min(W(text), width), 1, () => act(label));
		sheet.rects.at(-1)!.key = key ?? (found >= 0 ? label[found].toLowerCase() : undefined);
		line += `${fitTo(text, width)} `; x += width + 1;
	}
	sheet.add([line]);
}
export const back = (c: Ctx, sheet: Sheet, nav: Nav, labels: string[], act: (label: string) => void, reserved: string[] = []) => chips(c, sheet, [...labels, "Back"], (l) => l === "Back" ? nav.back() : act(l), { keys: { Back: c.ctx.isIdle() ? "esc" : "b" }, reserved });
/** N widths, one apart, filling TOTAL columns exactly (so a row of boxes ends on the page's right edge). */
export const widths = (total: number, n: number) => Array.from({ length: n }, (_, i) => Math.floor((total - n + 1) / n) + (i < (total - n + 1) % n ? 1 : 0));
export const lefts = (ws: number[]) => ws.map((_, j) => 1 + ws.slice(0, j).reduce((a, b) => a + b + 1, 0));
export function cards(c: Ctx, sheet: Sheet, items: { id: string; title: string; status: Status; text: string; act: () => void }[], w: number, lines = 2) {
	const cols = w >= 110 ? 3 : w >= 64 ? 2 : 1, ws = widths(w - 1, cols), xs = lefts(ws), ch = lines + 3;
	for (let i = 0; i < items.length; i += cols) {
		const row = items.slice(i, i + cols), y = sheet.lines.length;
		const boxes = row.map((it, j) => {
			const cw = ws[j], title = ` ${c.p.fg("text", c.p.bold(safeText(it.title)))}`, st = statusText(c, it.status), text = wrap(c.p.fg("muted", safeText(it.text || "")), cw - 4).map((l) => ` ${l}`);
			// The status sits beside the title when both fit, else under it in place of the text's first line.
			const body = W(title) + W(st) + 2 <= cw - 2 ? [spread(title, `${st} `, cw - 2), ...height(text.slice(0, lines), lines)] : [title, ` ${st}`, ...height(text.slice(0, lines - 1), lines - 1)];
			sheet.place(it.id, y, xs[j], cw, ch, it.act);
			return c.p.box(body, cw, ch, { tone: isOn(c, it.id) ? "accent" : "borderMuted" });
		});
		sheet.add(Array.from({ length: ch }, (_, r) => ` ${boxes.map((b) => b[r]).join(" ")}`));
	}
}
/** A small titled box whose title's first letter is its key, listing a few lines; the whole box is one place to land. */
export function minibox(c: Ctx, sheet: Sheet, id: string, title: string, key: string, lines: string[], w: number, act: () => void) {
	const at = title.toLowerCase().indexOf(key), y = sheet.lines.length;
	const label = c.p.active ? `${c.p.fg("accent", title.slice(0, at))}${c.p.bold(c.p.fg("error", title[at]))}${c.p.fg("accent", title.slice(at + 1))}` : c.p.fg("dim", title);
	sheet.add(c.p.box(lines.map((l) => ` ${l}`), w, lines.length + 2, { title: ` ${label} `, tone: isOn(c, id) ? "accent" : "borderMuted" }));
	sheet.place(id, y, 0, w, lines.length + 2, act);
	sheet.rects.at(-1)!.key = key;
}
