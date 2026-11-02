/** Shared movement by position and scroll calculations. Offscreen targets stay in navigation, not mouse hit-testing. */
import { compositeTuiLine, sliceByColumn } from "@earendil-works/pi-tui";
import { listy, ownsView, routeOf, type Ctx, type Rect, type State } from "./state.ts";
import { height, fitTo } from "./paint.ts";
import { Scrollbar } from "./scrollbar.ts";
export const scrollbar = (c: Pick<Ctx, "s">, key: string) => c.s.scrollbars[key] ??= new Scrollbar();
export function hideScrollbars(s: State) { for (const bar of Object.values(s.scrollbars)) bar.dispose(); s.scrollbars = {}; }
/** An explicit user scroll. Rendering and follow-end updates deliberately do not use this. */
export function scrollTo(c: Ctx, key: string, top: number) {
	const before = c.s.scroll[key] ?? 0;
	c.s.scroll[key] = Math.max(0, Math.min(top, c.s.scroll[`${key}:end`] ?? 0));
	c.s.reveal = false;
	if (c.s.scroll[key] !== before) scrollbar(c, key).activity();
}
export const scrollKey = (c: Ctx, lane = "main") => {
	const route = routeOf(c), identity = !listy(c) && !ownsView(c) && route ? route.kind === "work" ? `:${route.workId}:${route.contextId}` : `:${route.planId}:${c.s.task ?? ""}` : "";
	return `${c.s.place}${listy(c) ? ":list" : identity}:${lane}`;
};
export const hit = (rects: Rect[], x: number, y: number) => [...rects].reverse().find((r) => r.w > 0 && x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h);
export function scrollTop(top: number, chosen: number, rows: number, total: number) {
	return Math.max(0, Math.min(chosen < top ? chosen : chosen >= top + rows ? chosen - rows + 1 : top, total - rows));
}
/** Pi's track/thumb; chat overlays the last cell without reserving a gutter. */
export function scrolling(lines: string[], top: number, rows: number, width: number, thumbStyle: (text: string) => string, trackStyle: (text: string) => string, visible = false, overlay = false) {
	const thumb = Math.max(1, Math.round(rows * rows / Math.max(1, lines.length))), from = Math.round((rows - thumb) * top / Math.max(1, lines.length - rows));
	return height(lines.slice(top), rows).map((line, i) => {
		const content = fitTo(line, Math.max(0, width - (overlay ? 0 : 1)));
		if (!visible || lines.length <= rows || width < 1) return overlay ? content : content + " ";
		const marker = i >= from && i < from + thumb ? thumbStyle("┃") : trackStyle("│");
		if (!overlay) return content + marker;
		// Keep the cell's background, but never leave the scrollbar inside an OSC link.
		const cell = sliceByColumn(content, width - 1, 1, true);
		const style = cell.match(/^(?:\x1b\[[\x30-\x3f]*[\x20-\x2f]*[\x40-\x7e]|\x1b\][\s\S]*?(?:\x07|\x1b\\))*/)?.[0] ?? "";
		return compositeTuiLine(content, `${style}\x1b]8;;\x07${marker}`, width - 1, 1, width);
	});
}
export function move(s: State, dir: "up" | "down" | "left" | "right", linear = false) {
	s.reveal = true;
	const items = s.navRects.filter((r) => r.region === "page" && r.w > 0 && !r.mouseOnly), cur = items.find((r) => r.id === s.sel[s.place]) ?? items[0];
	if (!cur) return;
	// Collection rows follow document order, including offscreen rows before the fixed footer.
	if (linear && (dir === "up" || dir === "down")) {
		const next = (items.indexOf(cur) + (dir === "up" ? items.length - 1 : 1)) % items.length;
		s.sel[s.place] = items[next].id;
		return;
	}
	const cx = cur.x + cur.w / 2, cy = cur.y + cur.h / 2, others = items.filter((r) => r !== cur);
	const level = (r: Rect) => r.y < cur.y + cur.h && r.y + r.h > cur.y;
	// Distance between the edges, not the centres: a full-width row is right under a card above it.
	const gap = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, b0 - a1, a0 - b1);
	const nearest = (list: Rect[], vertical: boolean) => list.map((r) => {
		const dx = gap(cur.x, cur.x + cur.w, r.x, r.x + r.w), dy = gap(cur.y, cur.y + cur.h, r.y, r.y + r.h), tie = Math.abs(r.x + r.w / 2 - cx) * 0.01 + Math.abs(r.y + r.h / 2 - cy) * 0.01;
		return { r, score: (vertical ? dy + dx * 0.5 : dx + dy * 4) + tie };
	}).sort((a, b) => a.score - b.score)[0]?.r;
	const ahead = others.filter((r) => dir === "up" ? r.y + r.h <= cur.y : dir === "down" ? r.y >= cur.y + cur.h : dir === "left" ? r.x + r.w <= cur.x : r.x >= cur.x + cur.w);
	// Up and down keep to the column when there is one (a board's cells), else the nearest.
	const column = (r: Rect) => r.x < cur.x + cur.w && r.x + r.w > cur.x, mine = ahead.filter((r) => r.lane === cur.lane);
	let best = dir === "up" || dir === "down" ? nearest(mine.filter(column), true) ?? nearest(mine, true) ?? nearest(ahead, true) : nearest(ahead.filter(level), false) ?? nearest(ahead.filter((r) => r.lane !== cur.lane), false);
	if (!best) {
		const lane = others.filter((r) => r.lane === cur.lane), line = others.filter(level);
		if (dir === "down") best = nearest(lane.filter((r) => r.y === Math.min(...lane.map((x) => x.y))), true);
		if (dir === "up") best = nearest(lane.filter((r) => r.y === Math.max(...lane.map((x) => x.y))), true);
		if (dir === "right") best = line.sort((a, b) => a.x - b.x)[0];
		if (dir === "left") best = line.sort((a, b) => b.x - a.x)[0];
	}
	if (best) s.sel[s.place] = best.id;
}
