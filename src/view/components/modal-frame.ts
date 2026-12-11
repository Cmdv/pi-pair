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
export type FrameTone = "pageBorder" | "controlFocus" | "borderMuted";
/** One quiet inset rule, in the same cells as the action row (width excludes any frame edges). */
export const footerRule = (p: Paint, width: number) => ` ${p.fg("borderMuted", "─".repeat(Math.max(0, width - 2)))}`;
/** `aboveFooter` holds pinned context; `fixed` holds actions. Menus with no actions get only the bottom edge. */
export function modalBox(p: Paint, body: Sheet, width: number, opts: { title?: string; right?: string; tone?: FrameTone } = {}): Sheet {
	const tone = opts.tone ?? "pageBorder", styled = opts.title && !opts.title.includes("\x1b") ? ` ${p.bold(p.fg("pageHeading", opts.title.trim()))} ` : opts.title;
	const sheet = new Sheet(), room = Math.max(0, width - 6), title = styled ? truncateToWidth(styled, room, "…") : undefined;
	const right = W(title ?? "") + W(opts.right ?? "") + 6 <= width ? opts.right : undefined;
	const [top, bottom] = p.box([], width, 2, { title, right, tone });
	const line = (text: string) => p.fg(tone, "│") + fitTo(text, width - 2) + p.fg(tone, "│");
	sheet.edge = tone; sheet.rail = body.rail; sheet.railW = body.railW; sheet.minBodyRows = body.minBodyRows;
	sheet.sticky = [top, ...body.sticky.map(line)];
	sheet.stickyRects = body.stickyRects.map((r) => ({ ...r, x: r.x + 1, y: r.y + 1 }));
	sheet.lines = body.lines.map(line); sheet.take(body, 1, 0, width - 2);
	const foot = sheet.fixed = new Sheet();
	if (body.aboveFooter) { foot.take(body.aboveFooter, 1, 0, width - 2); foot.add(body.aboveFooter.lines.map(line)); }
	if (body.fixed?.lines.length) {
		foot.add([line(footerRule(p, width - 2))]);
		foot.take(body.fixed, 1, foot.lines.length, width - 2); foot.add(body.fixed.lines.map(line));
	}
	foot.add([bottom]);
	return sheet;
}
// Center the first frame, then let only its bottom edge move. A resize starts fresh.
const placements = new WeakMap<object, { width: number; top: number; rows: number; row?: number }>();
export function modalPlacement(owner: object, width: number, top: number, rows: number) {
	rows = Math.max(0, Math.floor(rows));
	const previous = placements.get(owner);
	const frame = previous?.width === width && previous.top === top && previous.rows === rows ? previous : { width, top, rows, row: undefined };
	placements.set(owner, frame);
	return {
		maxHeight: top + rows - (frame.row ?? top),
		row(height: number) { return frame.row ??= top + Math.max(0, Math.floor((rows - height) / 2)); },
	};
}
// A controller keeps its frame when its content shrinks; a resize starts a fresh measurement.
const frameSizes = new WeakMap<object, { width: number; available: number; height: number }>();
export function modalViewport(p: Paint, card: Sheet, width: number, maxHeight: number, state: ViewportState,
	opts: { choice?: number; target?: string; tab?: number; reveal?: boolean; caret?: boolean; bar?: Scrollbar; redraw?: () => void; activity?: boolean; progress?: boolean; minBodyRows?: number; owner?: object; revealOnResize?: boolean } = {}) {
	const available = Math.max(0, Math.floor(maxHeight)), edge = card.edge ?? "pageBorder";
	// At tiny heights retain the outer edges first, then at least one content row.
	const bottomCount = Math.min(card.fixed?.lines.length ?? 0, Math.max(0, available - 2));
	const fixedCut = (card.fixed?.lines.length ?? 0) - bottomCount;
	const fixed = card.fixed?.lines.slice(fixedCut) ?? [];
	const head = card.sticky.slice(0, Math.max(0, available - bottomCount - 1));
	// Reserve height without padding the content itself: blank space is never scrollable.
	let frameHeight = head.length + Math.max(card.lines.length, card.minBodyRows ?? 0, opts.minBodyRows ?? 0) + fixed.length;
	const owner = opts.owner ?? state, previous = frameSizes.get(owner);
	if (previous?.width === width && previous.available === available) frameHeight = Math.max(frameHeight, previous.height);
	frameSizes.set(owner, { width, available, height: Math.min(available, frameHeight) });
	const rows = Math.min(Math.max(0, frameHeight - head.length - fixed.length), Math.max(0, available - head.length - fixed.length));
	if (opts.tab !== state.tab) { state.top = 0; state.choice = undefined; }
	const reveal = opts.reveal || opts.revealOnResize && (!previous || previous.width !== width || previous.available !== available) || state.choice !== undefined && state.choice !== opts.choice;
	const target = card.rects.find((r) => r.id === opts.target);
	const focus = target?.revealFrom !== undefined && target.y + target.h - target.revealFrom <= rows ? { y: target.revealFrom, h: target.y + target.h - target.revealFrom } : target;
	// Strip only the outer edges before scrolling, then restore them around every body row.
	// sliceByColumn preserves styles and wide cells; a body never scrolls its surrounding box.
	const body = contentViewport(p, card.lines.map((line) => sliceByColumn(line, 1, Math.max(0, width - 2), true)), width - 2, rows, state,
		{ focus, reveal, caret: opts.caret, bar: opts.bar, redraw: opts.redraw, activity: opts.activity });
	state.choice = opts.choice; state.tab = opts.tab;
	// The brief reader's progress shares the Close row, never the divider or the button's cells.
	if (opts.progress && fixed.length >= 2) {
		const position = `${state.end ? Math.round((state.top + state.rows) / Math.max(1, card.lines.length) * 100) : 100}%`;
		const status = [state.top ? "↑ more" : "", state.top < state.end ? "↓ more" : "", position].filter(Boolean).join(" · ");
		const i = fixed.length - 2, end = Math.max(1, ...(card.fixed?.rects ?? []).filter(r => r.y === fixedCut + i).map(r => r.x + r.w));
		const text = W(status) <= width - end - 3 ? status : position, start = width - W(text) - 2;
		if (start > end) fixed[i] = sliceByColumn(fixed[i], 0, start, true) + p.fg("dim", text) + " " + p.fg(edge, "│");
	}
	const rects: Rect[] = [...card.stickyRects.filter((r) => r.y + r.h <= head.length)];
	// A section rail stays beside the editor when the editor scrolls. On a short terminal keep the selected section in view.
	if (card.rail) {
		const rail = card.rail, current = rail.rects.find(r => r.current), top = Math.max(0, (current?.y ?? 0) + Math.min(current?.h ?? 1, rows) - rows);
		for (let i = 0; i < rows; i++) body[i] = fitTo(rail.lines[top + i] ?? "", card.railW) + sliceByColumn(body[i], card.railW, width - 2 - card.railW, true);
		for (const r of rail.rects) if (r.y + r.h > top && r.y < top + rows) rects.push({ ...r, x: 1 + r.x,
			y: head.length + Math.max(0, r.y - top), h: Math.min(r.y + r.h, top + rows) - Math.max(top, r.y) });
	}
	const lines = [...head, ...body.map((line) => p.fg(edge, "│") + line + p.fg(edge, "│")), ...fixed].map((line) => p.modal(line, width));
	for (const r of card.rects) if (r.y + r.h > state.top && r.y < state.top + rows) rects.push({ ...r,
		y: Math.max(r.y, state.top) - state.top + head.length, h: Math.min(r.y + r.h, state.top + rows) - Math.max(r.y, state.top) });
	for (const r of card.fixed?.rects ?? []) if (r.y + r.h > fixedCut) rects.push({ ...r,
		y: Math.max(0, r.y - fixedCut) + head.length + rows, h: r.y + r.h - Math.max(fixedCut, r.y) });
	if (state.end && opts.bar?.visible) rects.push({ id: "modal-scroll", x: width - 2, y: head.length, w: 1, h: rows, region: "modal" });
	return { lines, rects, bodyY: head.length, bodyH: rows };
}
