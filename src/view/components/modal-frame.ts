/** One bounded modal frame. Only its body scrolls; borders, headings and footer stay put. */
import { CURSOR_MARKER, Key, matchesKey, sliceByColumn, truncateToWidth } from "@earendil-works/pi-tui";
import { fitTo, height, W, type Paint } from "../theme/paint.ts";
import { scrolling } from "../shell/navigation.ts";
import { Sheet } from "./sheet.ts";
import type { Rect } from "../shell/state.ts";
import type { Scrollbar } from "../shell/scrollbar.ts";

export type ViewportState = { top: number; end: number; rows: number; choice?: number; tab?: number };
export const viewportState = (): ViewportState => ({ top: 0, end: 0, rows: 0 });
export function scrollViewport(state: ViewportState, by: number, bar?: Scrollbar) {
	const before = state.top; state.top = Math.max(0, Math.min(state.end, state.top + by));
	if (before !== state.top) bar?.activity();
}
/** Paging is shared; editors and question tabs get first refusal for their own keys. */
export function viewportKey(state: ViewportState, data: string, bar?: Scrollbar): boolean {
	if (!matchesKey(data, Key.pageUp) && !matchesKey(data, Key.pageDown)) return false;
	scrollViewport(state, (matchesKey(data, Key.pageUp) ? -1 : 1) * Math.max(1, state.rows - 1), bar); return true;
}
/** Shared clipping, focus/caret reveal, resize clamping and inside-content scrollbar. */
export function contentViewport(p: Paint, lines: string[], width: number, rows: number, state: ViewportState,
	opts: { focus?: Pick<Rect, "y" | "h">; reveal?: boolean; caret?: boolean; bar?: Scrollbar; redraw?: () => void; activity?: boolean } = {}) {
	state.rows = Math.max(0, rows); state.end = Math.max(0, lines.length - state.rows);
	const before = state.top, focus = opts.focus;
	if (opts.reveal && focus && rows > 0) {
		if (focus.y < state.top || focus.y >= state.top + rows) state.top = focus.y;
		if (focus.h <= rows && focus.y + focus.h > state.top + rows) state.top = focus.y + focus.h - rows;
	}
	if (opts.caret && rows > 0) {
		const cursor = lines.findIndex((line) => line.includes(CURSOR_MARKER));
		if (cursor >= 0) { if (cursor < state.top) state.top = cursor; else if (cursor >= state.top + rows) state.top = cursor - rows + 1; }
	}
	state.top = Math.max(0, Math.min(state.top, state.end));
	opts.bar?.update(lines.length, state.rows, opts.redraw ?? (() => {}));
	if (opts.activity && state.top !== before) opts.bar?.activity();
	return state.end ? scrolling(lines, state.top, state.rows, width, (text) => p.fg("accent", text), (text) => p.fg("borderMuted", text), opts.bar?.visible, true)
		: height(lines, state.rows).map((line) => fitTo(line, width));
}
/** A dialog's frame is page-coloured with a bold title on the left and a dim hint on the right; an open menu's frame is amber. */
export type FrameTone = "pageBorder" | "controlFocus";
/** Callers supply unframed content and optional pinned rows, never their own outer scroll logic. A plain title is styled here. */
export function modalBox(p: Paint, body: Sheet, width: number, opts: { title?: string; right?: string; tone?: FrameTone } = {}): Sheet {
	const tone = opts.tone ?? "pageBorder", styled = opts.title && !opts.title.includes("\x1b") ? ` ${p.bold(p.fg("pageHeading", opts.title.trim()))} ` : opts.title;
	const sheet = new Sheet(), room = Math.max(0, width - 6), title = styled ? truncateToWidth(styled, room, "…") : undefined;
	const right = W(title ?? "") + W(opts.right ?? "") + 6 <= width ? opts.right : undefined;
	const [top, bottom] = p.box([], width, 2, { title, right, tone });
	const line = (text: string) => p.fg(tone, "│") + fitTo(text, width - 2) + p.fg(tone, "│");
	sheet.edge = tone;
	sheet.sticky = [top, ...body.sticky.map(line)];
	sheet.stickyRects = body.stickyRects.map((r) => ({ ...r, x: r.x + 1, y: r.y + 1 }));
	sheet.lines = body.lines.map(line); sheet.take(body, 1, 0, width - 2);
	sheet.fixed = new Sheet(); sheet.fixed.lines = [...(body.fixed?.lines ?? []).map(line), bottom];
	if (body.fixed) sheet.fixed.take(body.fixed, 1, 0, width - 2);
	return sheet;
}
export function modalViewport(p: Paint, card: Sheet, width: number, maxHeight: number, state: ViewportState,
	opts: { choice?: number; target?: string; tab?: number; reveal?: boolean; caret?: boolean; bar?: Scrollbar; redraw?: () => void; activity?: boolean; progress?: boolean } = {}) {
	const available = Math.max(0, Math.floor(maxHeight)), edge = card.edge ?? "pageBorder";
	// At tiny heights retain the outer edges first, then at least one content row.
	const bottomCount = Math.min(card.fixed?.lines.length ?? 0, Math.max(0, available - 2));
	const fixedCut = (card.fixed?.lines.length ?? 0) - bottomCount;
	const fixed = card.fixed?.lines.slice(fixedCut) ?? [];
	const head = card.sticky.slice(0, Math.max(0, available - bottomCount - 1));
	const rows = Math.min(card.lines.length, Math.max(0, available - head.length - fixed.length));
	if (opts.tab !== state.tab) { state.top = 0; state.choice = undefined; }
	const reveal = opts.reveal || state.choice !== undefined && state.choice !== opts.choice;
	const focus = card.rects.find((r) => r.id === opts.target);
	// Strip only the outer edges before scrolling, then restore them around every body row.
	// sliceByColumn preserves styles and wide cells; a body never scrolls its surrounding box.
	const body = contentViewport(p, card.lines.map((line) => sliceByColumn(line, 1, Math.max(0, width - 2), true)), width - 2, rows, state,
		{ focus, reveal, caret: opts.caret, bar: opts.bar, redraw: opts.redraw, activity: opts.activity });
	state.choice = opts.choice; state.tab = opts.tab;
	// Readers reserve a footer row before the bottom edge; position is based on this exact viewport, including after resize.
	if (opts.progress && fixed.length >= 2) {
		const position = `${state.end ? Math.round((state.top + state.rows) / Math.max(1, card.lines.length) * 100) : 100}%`;
		const status = [state.top ? "↑ more" : "", state.top < state.end ? "↓ more" : "", position].filter(Boolean).join(" · ");
		fixed[fixed.length - 2] = p.fg(edge, "│") + fitTo(` ${p.fg("dim", status)}`, width - 2) + p.fg(edge, "│");
	}
	const lines = [...head, ...body.map((line) => p.fg(edge, "│") + line + p.fg(edge, "│")), ...fixed].map((line) => p.modal(line, width));
	const rects: Rect[] = [...card.stickyRects.filter((r) => r.y + r.h <= head.length)];
	for (const r of card.rects) if (r.y + r.h > state.top && r.y < state.top + rows) rects.push({ ...r,
		y: Math.max(r.y, state.top) - state.top + head.length, h: Math.min(r.y + r.h, state.top + rows) - Math.max(r.y, state.top) });
	for (const r of card.fixed?.rects ?? []) if (r.y + r.h > fixedCut) rects.push({ ...r, y: r.y - fixedCut + head.length + rows });
	if (state.end && opts.bar?.visible) rects.push({ id: "modal-scroll", x: width - 2, y: head.length, w: 1, h: rows, region: "modal" });
	return { lines, rects, bodyY: head.length, bodyH: rows };
}
