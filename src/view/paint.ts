/** Shared drawing primitives from the design prototype. Theme colours stay live; every width is terminal columns. */
import { stripVTControlCharacters } from "node:util";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { foregroundAnsi, backgroundAnsi, mixColors, rgbColor, truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
export type Tone = "success" | "accent" | "warning" | "muted" | "dim" | "error" | "text" | "notice";
export type Status = { glyph: string; word: string; tone: Tone };
export const SPIN = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏";
export const W = visibleWidth;
export const safeText = (text: string) => stripVTControlCharacters(text).replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "");
export const fitTo = (text: string, width: number) => { const cut = truncateToWidth(text.replace(/[\t\r\n]+/g, " "), Math.max(0, width)); return cut + " ".repeat(Math.max(0, width - W(cut))); };
export const spread = (left: string, right: string, width: number) => W(left) + W(right) + 1 <= width ? left + " ".repeat(width - W(left) - W(right)) + right : fitTo(left, width);
export const height = (lines: string[], rows: number) => [...lines.slice(0, rows), ...Array(Math.max(0, rows - lines.length)).fill("")];
export const wrap = (text: string, width: number) => text ? wrapTextWithAnsi(text, Math.max(1, width)) : [""];
export const LOGO = ["█▀█ ▄▀█ █ █▀█", "█▀  █▀█ █ █▀▄"];
const ORANGE = rgbColor(232, 151, 64);

export type Paint = ReturnType<typeof painter>;
export function painter(theme: Theme, active: boolean) {
	const mode = theme.getColorMode();
	const fg = (tone: Tone | "border" | "borderAccent" | "borderMuted", text: string) => !active ? theme.fg("dim", text) : tone === "notice" ? foregroundAnsi(ORANGE, mode) + text + "\x1b[39m" : theme.fg(tone, text);
	const mix = (from: Parameters<Theme["fg"]>[0] | "selectedBg" | "customMessageBg" | "toolPendingBg" | "toolSuccessBg" | "toolErrorBg" | "userMessageBg",
		to: typeof from, amount: number) => mixColors(theme.colors[from], theme.colors[to], amount);
	return {
		active, fg, bold: (text: string) => theme.bold(text),
		notice: (text: string) => foregroundAnsi(rgbColor(24, 24, 24), mode) + backgroundAnsi(ORANGE, mode) + theme.bold(text.replace(/[a-z]/i, (letter) => foregroundAnsi(rgbColor(255, 255, 255), mode) + letter + foregroundAnsi(rgbColor(24, 24, 24), mode))) + "\x1b[39;49m",
		bg: (tone: "selectedBg" | "customMessageBg" | "toolPendingBg" | "toolSuccessBg" | "toolErrorBg" | "userMessageBg", text: string) => active ? theme.bg(tone, text) : text,
		/** btop's trick: the key that goes there is the word's first letter, in its own colour. */
		hot: (word: string, base: Tone = "text") => active ? theme.bold(theme.fg("error", word[0])) + fg(base, word.slice(1)) : theme.fg("dim", word),
		/** A word whose letters run from one colour to another. */
		grad: (text: string, from: Parameters<Theme["fg"]>[0], to: Parameters<Theme["fg"]>[0]) => {
			text = safeText(text);
			if (!active) return theme.fg("dim", text);
			const chars = [...text];
			return chars.map((ch, i) => foregroundAnsi(mix(from, to, chars.length > 1 ? i / (chars.length - 1) : 0), mode) + ch).join("") + "\x1b[39m";
		},
		/** A band of WIDTH columns whose background fades from one colour to another, with TEXT written over it. */
		band: (text: string, width: number, from: Parameters<typeof mix>[0], to: Parameters<typeof mix>[0]) => {
			const cut = fitTo(text, width);
			if (!active) return cut;
			let out = "", column = 0, childBg = false;
			// Walk the visible characters, keeping escape sequences where they are.
			for (const part of cut.split(/(\x1b\[[0-9;]*m)/)) {
				if (part.startsWith("\x1b[")) {
					const codes = part.slice(2, -1).split(";").map(Number);
					for (let i = 0; i < codes.length; i++) {
						const code = codes[i];
						if (code === 48 || code === 38) { if (code === 48) childBg = true; i += codes[i + 1] === 2 ? 4 : 2; }
						else if (code === 0 || code === 49) childBg = false;
						else if (code >= 40 && code <= 47 || code >= 100 && code <= 107) childBg = true;
					}
					out += part; continue;
				}
				for (const ch of part) { out += (childBg ? "" : backgroundAnsi(mix(from, to, column / Math.max(1, width - 1)), mode)) + ch; column += W(ch); }
			}
			return out + "\x1b[49m";
		},
		meter: (value: number, total: number, width: number) => {
			const full = Math.round((value / Math.max(1, total)) * width);
			if (!active) return theme.fg("dim", "█".repeat(full) + "░".repeat(width - full));
			return [...Array(width)].map((_, i) => i < full ? foregroundAnsi(mix("success", "accent", i / Math.max(1, width - 1)), mode) + "█" : theme.fg("borderMuted", "░")).join("") + "\x1b[39m";
		},
		box: (lines: string[], width: number, rows: number, o: { title?: string; right?: string; bottom?: string; tone?: "border" | "borderAccent" | "borderMuted" | "accent"; corners?: string } = {}) => {
			const [tl, tr, bl, br, h, v] = [...(o.corners ?? "╭╮╰╯─│")];
			const edge = (text: string) => fg(o.tone ?? "border", text), inner = Math.max(0, width - 2);
			const top = o.title || o.right ? edge(tl + h) + (o.title ?? "") + edge(h.repeat(Math.max(0, inner - 1 - W(o.title ?? "") - W(o.right ?? "") - (o.right ? 1 : 0)))) + (o.right ? (o.right + edge(h)) : "") + edge(tr)
				: edge(tl + h.repeat(inner) + tr);
			const bottom = o.bottom ? edge(bl + h) + o.bottom + edge(h.repeat(Math.max(0, inner - 1 - W(o.bottom)))) + edge(br) : edge(bl + h.repeat(inner) + br);
			return [top, ...height(lines, Math.max(0, rows - 2)).map((line) => edge(v) + fitTo(line, inner) + edge(v)), bottom];
		},
	};
}
