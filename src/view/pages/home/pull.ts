/** A short-lived picture of the visible library, never its entries or their actions. */
import { foregroundAnsi, mixColors, stripTerminalSequences, visibleWidth, type Color } from "@earendil-works/pi-tui";
import type { Ctx, State } from "../../shell/state.ts";
import { paletteFor } from "../../theme/palette.ts";
import { terminalParts } from "../../theme/paint.ts";

export const PULL_SECONDS = 0.5, RING_OVERLAP = 0.10;
// The opening clock reaches zero when the first light from the ring appears.
export const PULL_START = RING_OVERLAP - PULL_SECONDS;
export type LibraryPull = ReturnType<typeof captureLibrary>;
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
// Seed each glyph once: adjacent letters get different flights, but paused frames never shuffle.
function hash(n: number) {
	n = Math.imul(n ^ (n >>> 16), 0x85ebca6b);
	n = Math.imul(n ^ (n >>> 13), 0xc2b2ae35);
	return (n ^ (n >>> 16)) >>> 0;
}
function flight(index: number) {
	const a = hash(index + 1), b = hash(a ^ 0x9e3779b9);
	const byte = (n: number, shift: number) => ((n >>> shift) & 255) / 255;
	const start = byte(a, 0) * 0.40, duration = (1 - start) * (0.28 + 0.72 * byte(a, 8));
	// Low drag takes off quickly; high drag barely drifts at first, then plunges in.
	const drag = 2 ** (4 * byte(b, 16) - 2);
	return { start, rate: 1 / duration, drag, bend: byte(a, 16) * 2 - 1, crumble: 0.18 + byte(a, 24) * 0.30,
		kickX: byte(b, 0) * 2 - 1, kickY: byte(b, 8) * 2 - 1 };
}
type PullColors = { theme: Ctx["t"]; ring: Color; fields: ReadonlyMap<number, number> };
// Key by the actual foreground on screen, including indexed terminals. Compute blends once, not per particle/frame.
function accentRamps({ theme, ring }: PullColors) {
	const p = paletteFor(theme), t = theme.colors, mode = theme.getColorMode();
	const ramps = new Map<string, string[]>();
	for (const color of [p.key, p.paused, p.control.focus, p.pages.plans, p.pages.learning, p.pages.work, t.accent, t.warning, t.error, t.success]) {
		const ink = foregroundAnsi(color, mode);
		ramps.set(ink, [ink, ...[0.25, 0.5, 0.75, 1].map(f => foregroundAnsi(mixColors(color, ring, f, "srgb"), mode))]);
	}
	// Two theme colours can resolve to the same terminal slot. Keep ordinary text quiet in that case.
	for (const color of [t.text, t.dim, t.muted, t.borderMuted]) ramps.delete(foregroundAnsi(color, mode));
	return ramps;
}
// Remember foreground changes by visible-text offset. Never replay captured backgrounds, links or text attributes.
function accentRuns(row: string, ramps: Map<string, string[]>) {
	const runs: { at: number; ramp?: string[] }[] = [];
	let at = 0, ramp: string[] | undefined;
	for (const part of terminalParts(row)) {
		if (!part.startsWith("\x1b")) { at += part.length; continue; }
		if (!part.startsWith("\x1b[") || !part.endsWith("m")) continue;
		const codes = part.slice(2, -1).split(";").map(Number);
		let next = ramp;
		for (let i = 0; i < codes.length; i++) {
			const code = codes[i];
			if (code === 38 || code === 48 || code === 58) {
				const end = i + (codes[i + 1] === 2 ? 5 : 3);
				if (code === 38) next = ramps.get(`\x1b[${codes.slice(i, end).join(";")}m`);
				i = end - 1;
			} else if (code === 0 || code === 39 || code >= 30 && code <= 37 || code >= 90 && code <= 97) next = undefined;
		}
		if (next !== ramp) { ramp = next; runs.push({ at, ramp }); }
	}
	return runs;
}
export function captureLibrary(rows: string[], width: number, height: number, colors?: PullColors) {
	const cells: ({ x: number; y: number; glyph: string; ramp?: string[] } & ReturnType<typeof flight>)[] = [];
	const ramps = colors && accentRamps(colors), muted = colors ? foregroundAnsi(colors.theme.colors.muted, colors.theme.getColorMode()) : "";
	// Sample exceptionally large terminals rather than making one animated particle per cell.
	const stride = Math.max(1, Math.ceil(width * rows.length / 8192));
	for (const [y, row] of rows.entries()) {
		const from = colors?.fields.get(y) ?? Infinity, runs = ramps && from < width ? accentRuns(row, ramps) : [];
		let x = 0, run = -1;
		for (const { segment, index } of graphemes.segment(stripTerminalSequences(row).trimEnd())) {
			while (run + 1 < runs.length && runs[run + 1].at <= index) run++;
			const size = visibleWidth(segment);
			if (size && segment.trim() && (x + y * 3) % stride === 0) {
				const ramp = x >= from && segment !== "█" && segment !== "░" ? runs[run]?.ramp : undefined;
				cells.push({ x, y, glyph: size === 1 ? segment : "·", ramp, ...flight(y * width + x) });
			}
			x += size;
		}
	}
	return { rows, width, height, cells, muted };
}

/** Each letter breaks loose, arcs past a different control point, then falls into the same ring. */
export function pullRows(pull: LibraryPull, seconds: number, targetY: number): string[] {
	if (seconds <= 0) return pull.rows;
	const t = Math.min(1, seconds / PULL_SECONDS), cx = (pull.width - 1) / 2;
	const spreadX = Math.min(16, pull.width / 6), spreadY = Math.min(8, pull.rows.length / 3);
	const rows: { glyph: string; ink: string }[][] = Array.from({ length: pull.rows.length }, () => []);
	for (const cell of pull.cells) {
		const phase = Math.min(1, Math.max(0, (t - cell.start) * cell.rate));
		const u = phase / (phase + (1 - phase) * cell.drag), v = 1 - u;
		// Cubic Bézier weights: a local sideways kick, then a bend much nearer the ring.
		const kick = 3 * u * v * v, turn = 3 * u * u * v, radial = v * v * v + 0.90 * kick + 0.16 * turn;
		const dx = cell.x - cx, dy = cell.y - targetY;
		const px = Math.round(cx + radial * dx + kick * spreadX * cell.kickX - turn * cell.bend * dy);
		const py = Math.round(targetY + radial * dy + kick * spreadY * cell.kickY + turn * cell.bend * Math.sign(dx) * Math.min(Math.abs(dx) / 3, spreadY));
		if (px < 0 || px >= pull.width || !rows[py]) continue;
		const glyph = u < cell.crumble ? cell.glyph : u < 0.75 ? "·" : ".";
		const ink = cell.ramp?.[Math.round(4 * Math.max(0, (u - 0.65) / 0.35))] ?? pull.muted;
		rows[py][px] = { glyph, ink };
	}
	return rows.map(row => {
		let line = "", last = "";
		for (const cell of row) {
			if (!cell) { line += " "; continue; }
			if (last !== cell.ink) { line += cell.ink; last = cell.ink; }
			line += cell.glyph;
		}
		return last ? line + "\x1b[39m" : line;
	});
}

export function enterWelcome(s: State, count: number, pull?: LibraryPull) {
	if (s.homeWelcome || s.place !== "home" || s.modal || s.help || s.error || s.prompt || s.filters.home?.typing) return;
	s.homeWelcome = { selected: s.sel.home, count, pull };
	delete s.scroll["home:welcome"];
	s.sel.home = "a:New plan"; s.homeTree = undefined; s.reveal = false;
	s.rects = []; s.navRects = []; s.textAreas = [];
	s.homeMotion = { time: 2, opening: pull ? PULL_START : 0, visible: false };
}
export function leaveWelcome(s: State) {
	const saved = s.homeWelcome;
	if (!saved) return;
	s.sel.home = saved.selected;
	s.homeWelcome = undefined; s.homeMotion = undefined; s.reveal = false;
	s.rects = []; s.navRects = []; s.textAreas = [];
}
