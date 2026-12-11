/** Approved foreground-only Home scene. No terminal queries, backgrounds or private timer. */
import { foregroundAnsi, rgbColor, stripTerminalSequences, type Color } from "@earendil-works/pi-tui";
import { art, THEMES, releaseArt } from "./gargantua.mjs";
import type { Ctx, State } from "../../shell/state.ts";
import { RING_OVERLAP } from "./pull.ts";

const RAMP = " .:-=+*#%@", BRAILLE = Array.from(" ⠂⠒⠲⠶⠷⠿⡿⣷⣿");
const film = THEMES.find(theme => theme.id === "gargantua")!;
const scene = { ...film, id: "home-mixed-symbols", shape: { ...film.shape, rOut: 26, fray: 0.22, falloff: 1.9, sparks: 0, haze: 0.08, glow: 0.25, veil: 0 } };
const WARM_PALETTE = ([[139, 44, 15], [183, 62, 20], [220, 88, 26], [246, 126, 38], [255, 173, 63], [255, 224, 130]] as const).map(([r, g, b]) => rgbColor(r, g, b));
// Widely separated brightness steps: deep teal, vivid teal, then white-hot highlights.
const TEAL_PALETTE = ([[16, 84, 96], [15, 128, 144], [20, 187, 192], [76, 225, 218], [154, 246, 233], [245, 255, 253]] as const).map(([r, g, b]) => rgbColor(r, g, b));
export const homePalette = (theme: Ctx["t"]) => theme.appearance === "light" ? WARM_PALETTE : TEAL_PALETTE;
export const OPENING_SECONDS = 0.45;
const SETTLED_SECONDS = OPENING_SECONDS + 1;
type Motion = NonNullable<State["homeMotion"]>;
type Particle = { x: number; y: number; offset: number; reveal: number; glyph: string; shade: number; until: number };
type Geometry = { key: string; cols: number; rows: number; row: number; left: number; right: number; cx: number; cy: number; covered(x: number, y: number): boolean; particles: Particle[] };
const ease = (value: number) => { const x = Math.max(0, Math.min(1, value)); return x * x * (3 - 2 * x); };
const random = (index: number, salt: number) => {
	let n = Math.imul(index + 1, 0x9e3779b1) ^ Math.imul(salt, 0x85ebca6b);
	n = Math.imul(n ^ (n >>> 16), 0x85ebca6b);
	n = Math.imul(n ^ (n >>> 13), 0xc2b2ae35);
	return ((n ^ (n >>> 16)) >>> 0) / 0x100000000;
};

// One bounded size-specific silhouette and field, independent of moving highlights.
let geometry: Geometry | undefined;
function mixedBand(cols: number, rows: number): Geometry {
	const key = `${cols}:${rows}`;
	if (geometry?.key === key) return geometry;
	const sample = art(scene, cols, rows, 2, true, true).map(stripTerminalSequences);
	let best = -1, band = 0;
	sample.forEach((line, row) => {
		let score = 0;
		for (let x = 0; x < cols; x++) score += Math.max(0, RAMP.indexOf(line[x]) - 2) * ((x + 0.5) / cols - 0.5) ** 2;
		if (score > best) { best = score; band = row; }
	});
	const line = sample[band], left = line.search(/\S/), right = line.trimEnd().length - 1;
	const walls = sample.map(line => {
		const solid = Array.from(line, (char, x) => RAMP.indexOf(char) >= 3 ? x : -1).filter(x => x >= 0);
		return solid.length ? [solid[0], solid.at(-1)!] : [-1, -1];
	});
	if (left >= 0) walls[band] = [left, right];
	const cx = cols / 2, cy = (band + 0.5) * 2;
	const covered = (x: number, y: number) => y >= 0 && y < rows && walls[y][0] >= 0 && x >= walls[y][0] && x <= walls[y][1];
	const corner = Math.hypot(cols / 2, Math.max(cy, rows * 2 - cy)), particles: Particle[] = [];
	for (let i = 0, count = Math.max(1, Math.round(cols * rows / 32)); i < count; i++) {
		const size = random(i, 77);
		if (size < 0.8 && random(i, 80) < 0.65) continue;
		const angle = random(i, 71) * Math.PI * 2, from = corner * (1.05 + 0.45 * random(i, 72));
		const glyph = size < 0.8 ? (random(i, 78) < 0.5 ? "." : "·") : size < 0.96 ? "∙" : "•";
		const particle = { x: Math.cos(angle) * from, y: Math.sin(angle) * from, offset: random(i, 73), reveal: random(i, 79), glyph, shade: size < 0.8 ? 2 + Math.floor(random(i, 74) * 2) : size < 0.96 ? 4 : 5, until: 1 };
		for (let step = 0; step < 256; step++) {
			const t = step / 256, radius = (1 - t) ** (2 / 3);
			if (covered(Math.floor(cx + particle.x * radius), Math.floor((cy - particle.y * radius) / 2))) { particle.until = t; break; }
		}
		particles.push(particle);
	}
	return geometry = { key, cols, rows, row: band, left, right, cx, cy, covered, particles };
}

/** The same projected disc row the opening paints, including the canvas size caps. */
export function homeRingRow(width: number, rows: number): number {
	return mixedBand(Math.min(160, width), Math.min(32, rows)).row;
}

function particleCells(layout: Geometry, time: number, visibility: number) {
	const turns = time / film.shape.loop, phase = Math.round((turns - Math.floor(turns)) * 8192) % 8192 / 8192;
	const cells = new Map<number, { glyph: string; shade: number }>();
	for (const particle of layout.particles) {
		if (particle.reveal >= visibility) continue;
		const fallen = (phase + particle.offset) % 1;
		if (fallen >= particle.until) continue;
		const radius = (1 - fallen) ** (2 / 3), x = layout.cx + particle.x * radius - 0.5, y = (layout.cy - particle.y * radius) / 2 - 0.5;
		const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
		const samples = [[x0, y0, (1 - fx) * (1 - fy)], [x0 + 1, y0, fx * (1 - fy)], [x0, y0 + 1, (1 - fx) * fy], [x0 + 1, y0 + 1, fx * fy]].sort((a, b) => b[2] - a[2]).slice(0, 2);
		const total = samples[0][2] + samples[1][2];
		for (const [px, py, weight] of samples) {
			if (weight < 0.05 || px < 0 || px >= layout.cols || py < 0 || py >= layout.rows || layout.covered(px, py)) continue;
			const shade = Math.max(0, Math.floor(particle.shade * (0.25 + 0.75 * weight / total))), at = py * layout.cols + px;
			if (!cells.has(at) || cells.get(at)!.shade < shade) cells.set(at, { glyph: particle.glyph, shade });
		}
	}
	return cells;
}

/** Approved Mixed geometry and reveal; warm by default, with an optional six-shade foreground palette. */
export function mixedArt(width: number, rows: number, time = 2, opening = SETTLED_SECONDS, plain = false, palette: readonly Color[] = WARM_PALETTE): string[] {
	const cols = Math.min(160, width), height = Math.min(32, rows);
	if (cols < 1 || height < 1) return [];
	const colors = plain ? [] : palette.map(color => foregroundAnsi(color, "truecolor"));
	const band = mixedBand(cols, height), visibility = ease((opening - OPENING_SECONDS - 0.4) / 0.6);
	const particles = visibility > 0 ? particleCells(band, time, visibility) : undefined;
	const ring = ease(opening / (OPENING_SECONDS * 0.4)), disc = ease((opening - OPENING_SECONDS * 0.175) / (OPENING_SECONDS * 0.825));
	return art(scene, cols, height, time, true, true).map((line, row) => {
		const chars = stripTerminalSequences(line);
		let text = "", last = -1;
		for (let x = 0; x < chars.length; x++) {
			const inBand = band.left >= 0 && row === band.row && x >= band.left && x <= band.right;
			let level = RAMP.indexOf(chars[x]);
			if (inBand) {
				level = Math.max(level, Math.min(4, x - band.left + 1, band.right - x + 1));
				if (ring <= 0 || Math.abs(x - (band.left + band.right) / 2) > (band.right - band.left + 1) / 2 * ring) level = 0;
			} else if (disc < 1) level = Math.floor(level * disc + 0.2 + 0.6 * random(row * cols + x, 82));
			const particle = particles?.get(row * cols + x);
			if (level <= 0 && !particle) { text += " "; continue; }
			const shade = particle ? particle.shade : Math.min(palette.length - 1, Math.floor((level - 1) * palette.length / (RAMP.length - 1)));
			if (!plain && shade !== last) { text += colors[shade]; last = shade; }
			text += particle ? particle.glyph : inBand ? level < 6 ? "-" : "=" : level < 3 ? level === 1 ? "·" : "." : BRAILLE[level];
		}
		return text + (plain ? "" : "\x1b[0m");
	});
}

/** Reuse the existing view clock, without a second quantized scene-time clock. */
export const homeFrameMs = (s: State) => (s.homeMotion?.opening ?? 0) < OPENING_SECONDS ? 25 : 50;
export function advanceHomeMotion(s: State, elapsed: number, foreground: boolean): boolean {
	const motion = s.homeMotion;
	if (!motion?.visible || s.place !== "home" || !foreground || s.prompt || s.modal || s.error || s.help || s.previewProject) return false;
	const seconds = Math.min(200, Math.max(0, elapsed)) / 1000;
	motion.time = (motion.time + seconds) % film.shape.loop;
	motion.opening = Math.min(SETTLED_SECONDS, motion.opening + seconds);
	if (s.homeWelcome?.pull && motion.opening >= RING_OVERLAP) s.homeWelcome.pull = undefined;
	return true;
}

const frames = new WeakMap<Motion, { key: string; lines: string[] }>();
export function homeArt(c: Ctx, width: number, rows: number): string[] {
	const motion = c.s.homeMotion ??= { time: 2, opening: 0, visible: false };
	motion.visible = rows >= 3 && c.visibleFrame !== false;
	if (rows < 3) return [];
	const cols = Math.min(160, width), height = Math.min(32, rows), mode = c.t.getColorMode();
	const palette = homePalette(c.t);
	const key = `${cols}:${height}:${motion.time}:${motion.opening}:${mode}:${c.t.appearance}`;
	let saved = frames.get(motion);
	if (saved?.key !== key) {
		let lines = mixedArt(cols, height, motion.time, motion.opening, false, palette);
		if (mode !== "truecolor") lines = lines.map(line => line.replace(/\x1b\[38;2;(\d+);(\d+);(\d+)m/g,
			(_code, r: string, g: string, b: string) => foregroundAnsi(rgbColor(+r, +g, +b), mode)));
		frames.set(motion, saved = { key, lines });
	}
	const left = Math.floor((width - cols) / 2);
	return saved.lines.map(line => `${" ".repeat(left)}${line}${" ".repeat(width - cols - left)}`);
}

export function releaseHomeArt(): void { geometry = undefined; releaseArt(); }
