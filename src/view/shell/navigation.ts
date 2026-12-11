/** Reading-order control traversal, spatial panel movement and scrolling. Offscreen targets stay in navigation, not mouse hit-testing. */
import { compositeTuiLine, sliceByColumn } from "@earendil-works/pi-tui";
import { filterOf, listy, ownsView, routeOf, type Ctx, type Rect, type State } from "./state.ts";
import { height, fitTo } from "../theme/paint.ts";
import { Scrollbar } from "./scrollbar.ts";
export const scrollbar = (c: Pick<Ctx, "s">, key: string) => c.s.scrollbars[key] ??= new Scrollbar();
export function hideScrollbars(s: State) { for (const bar of Object.values(s.scrollbars)) bar.dispose(); s.scrollbars = {}; }
/** An explicit user scroll. Rendering and follow-end updates deliberately do not use this. */
export function scrollTo(c: Pick<Ctx, "s">, key: string, top: number) {
	const before = c.s.scroll[key] ?? 0;
	c.s.scroll[key] = Math.max(0, Math.min(top, c.s.scroll[`${key}:end`] ?? 0));
	c.s.reveal = false;
	if (c.s.scroll[key] !== before) scrollbar(c, key).activity();
}
export const scrollKey = (c: Ctx, lane = "main") => {
	if (c.s.place === "home" && c.s.homeWelcome && lane === "main") return "home:welcome";
	const route = routeOf(c), identity = !listy(c) && !ownsView(c) && route ? route.kind === "work" ? `:${route.workId}:${route.contextId}` : `:${route.planId}:${c.s.task ?? ""}` : "";
	return `${c.s.place}${listy(c) ? ":list" : identity}:${lane}`;
};
export const hit = (rects: Rect[], x: number, y: number) => [...rects].reverse().find((r) => r.w > 0 && x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h);
export function scrollTop(top: number, chosen: number, rows: number, total: number) {
	return Math.max(0, Math.min(chosen < top ? chosen : chosen >= top + rows ? chosen - rows + 1 : top, total - rows));
}
/** Pi's track/thumb; chat overlays the last cell without reserving a gutter. */
export function scrolling(lines: { length: number; slice(start: number, end: number): string[] }, top: number, rows: number, width: number, thumbStyle: (text: string) => string, trackStyle: (text: string) => string, visible = false, overlay = false) {
	const thumb = Math.max(1, Math.round(rows * rows / Math.max(1, lines.length))), from = Math.round((rows - thumb) * top / Math.max(1, lines.length - rows));
	return height(lines.slice(top, top + rows), rows).map((line, i) => {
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
/** Setting rows are logical groups even when their choices wrap onto several screen lines. */
export function moveRows<T extends { id: string; row?: string }>(controls: T[], current: string | undefined, dir: "up" | "down" | "left" | "right", memory: Record<string, string>, wrap = true): T | undefined {
	const cur = controls.find((r) => r.id === current) ?? controls[0]; if (!cur) return;
	const rows = new Map<string, T[]>();
	for (const r of controls) { const key = r.row ?? r.id; if (!rows.has(key)) rows.set(key, []); rows.get(key)!.push(r); }
	const key = cur.row ?? cur.id, mine = rows.get(key)!; memory[key] = cur.id;
	let next: T;
	if (dir === "up" || dir === "down") {
		const keys = [...rows.keys()], at = keys.indexOf(key) + (dir === "up" ? -1 : 1);
		const to = keys[wrap ? (at + keys.length) % keys.length : Math.max(0, Math.min(keys.length - 1, at))], there = rows.get(to)!;
		next = there.find((r) => r.id === memory[to]) ?? there[0];
	} else next = mine[Math.max(0, Math.min(mine.length - 1, mine.indexOf(cur) + (dir === "left" ? -1 : 1)))];
	memory[next.row ?? next.id] = next.id; return next;
}
export function move(s: State, dir: "up" | "down" | "left" | "right", linear = false) {
	s.reveal = true;
	const items = s.navRects.filter((r) => r.region === "page" && r.w > 0 && !r.mouseOnly), cur = items.find((r) => r.id === s.sel[s.place]) ?? items[0];
	if (!cur) return;
	if (s.place === "home") {
		// Rows move through Home's whole order: a section shows the row it reaches on the next frame.
		const tree = s.homeTree ?? [], roots = tree.filter((row) => !row.parent), bar = items.filter((rect) => rect.id.startsWith("a:")), filter = items.find((rect) => rect.id === "filter")?.id;
		let next: string | undefined;
		if (cur.tree) {
			const row = tree.find((entry) => entry.id === cur.id);
			if (!row) return;
			const root = roots.findIndex((entry) => entry.id === (row.parent ?? row.id)), children = tree.filter((entry) => entry.parent === (row.parent ?? row.id)), at = children.indexOf(row);
			if (dir === "left") next = row.parent;
			else if (dir === "right") next = row.parent ? undefined : children[0]?.id;
			// A Plan's Works lead back to it above their first, and on to the next Plan or Work below their last.
			else if (row.parent) next = dir === "up" ? children[at - 1]?.id ?? row.parent : children[at + 1]?.id ?? roots[root + 1]?.id ?? bar[0]?.id;
			else next = dir === "up" ? roots[root - 1]?.id ?? filter : roots[root + 1]?.id ?? bar[0]?.id;
		} else if (cur.id === "filter" || cur.id === "home:view") {
			if (dir === "down") next = roots[0]?.id ?? bar[0]?.id;
			else if (dir === "up") next = items.find((rect) => rect.id === "project-scope")?.id;
			else if (dir === "left") next = filter;
			else if (dir === "right") next = items.find((rect) => rect.id === "home:view")?.id;
		} else if (bar.includes(cur)) {
			if (dir === "up") next = roots.at(-1)?.id ?? filter;
			else if (dir === "left" || dir === "right") next = bar[Math.max(0, Math.min(bar.length - 1, bar.indexOf(cur) + (dir === "left" ? -1 : 1)))].id;
		} else next = moveRows(items, cur.id, dir, (s.rowSel ??= {}).home ??= {}, false)?.id;
		if (next) s.sel.home = next;
		// Arriving at Filter puts the cursor in it, as f does.
		if (next === "filter") filterOf(s).typing = true;
		return;
	}
	if (/^(ptask:|work-task:)/.test(cur.id) && (dir === "up" || dir === "down")) {
		const tasks = items.filter((r) => /^(ptask:|work-task:)/.test(r.id) && r.scroll === cur.scroll);
		const next = tasks[Math.max(0, Math.min(tasks.length - 1, tasks.indexOf(cur) + (dir === "up" ? -1 : 1)))];
		if (next) s.sel[s.place] = next.id;
		return;
	}
	if (linear && items.some((r) => r.row)) {
		const next = moveRows(items, cur.id, dir, (s.rowSel ??= {})[s.place] ??= {});
		if (next) s.sel[s.place] = next.id;
		return;
	}
	const panel = (r: Rect) => `${r.lane ?? "main"}|${r.scroll ?? ""}`, memory = s.panelSel ??= {}, remember = (r: Rect) => memory[`${s.place}|${panel(r)}`] = r.id;
	remember(cur);
	if (dir === "up" || dir === "down") {
		// Sheets emit controls top-to-bottom, left-to-right. Keep that document order even when
		// scrolling projects offscreen controls past a pinned action row. Up reverses Down.
		const ordered = linear ? items : items.filter((r) => panel(r) === panel(cur));
		const next = ordered[(ordered.indexOf(cur) + (dir === "up" ? ordered.length - 1 : 1)) % ordered.length];
		s.sel[s.place] = next.id; remember(next);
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
	const ahead = others.filter((r) => dir === "left" ? r.x + r.w <= cur.x : r.x >= cur.x + cur.w);
	// Left/right stay spatial: move beside a control, then cross to an independently scrolling panel.
	const mine = ahead.filter((r) => panel(r) === panel(cur));
	let best = nearest(mine.filter(level), false);
	if (!best) {
		// Across to the next panel that way, whatever row it starts on: its open row (the open task or card), else where you
		// were in it last, else its row nearest yours. Past the last panel the arrow stays put; it never wraps round.
		const across = ahead.filter((r) => panel(r) !== panel(cur)), dx = (r: Rect) => gap(cur.x, cur.x + cur.w, r.x, r.x + r.w), dy = (r: Rect) => gap(cur.y, cur.y + cur.h, r.y, r.y + r.h);
		const next = across.sort((a, b) => dx(a) - dx(b) || dy(a) - dy(b))[0];
		if (next) {
			const there = items.filter((r) => panel(r) === panel(next));
			best = there.find((r) => r.current) ?? there.find((r) => r.id === memory[`${s.place}|${panel(next)}`]) ?? nearest(there.filter(level), true) ?? nearest(there, true);
		}
	}
	if (best) { s.sel[s.place] = best.id; remember(best); }
}
