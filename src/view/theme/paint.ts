/** Shared drawing primitives from the design prototype. Theme colours stay live; every width is terminal columns. */
import { stripVTControlCharacters } from "node:util";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { foregroundAnsi, backgroundAnsi, mixColors, rgbColor, truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { paletteFor, type PageColour } from "./palette.ts";
export type Tone = "workTeal" | "pageHeading" | "pageBorder" | "pageAccent" | "success" | "accent" | "warning" | "muted" | "dim" | "error" | "text" | "notice" | "focus" | "key" | "buttonText" | "readyText" | "readyKey" | "danger" | "selection" | "controlFocus" | "controlBorder" | "controlText" | "controlDescription" | "paused" | "taskGreen";
export type Status = { glyph: string; word: string; tone: Tone };
export const SPIN = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏";
/** Short dashed rules: terminal cells are taller than wide, so use more vertical segments. */
export const DIVIDER = "┆";
export const rule = (width: number) => "╌".repeat(Math.max(0, width));
export const WAVE = ["▁▃▅", "▃▅▇", "▅▇▅", "▇▅▃", "▅▃▁", "▃▁▃"];
export const wave = (frame: number): string => WAVE[frame % WAVE.length];
export const W = visibleWidth;
export const safeText = (text: string) => stripVTControlCharacters(text).replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "");
// A windowed conversation reuses ANSI rows, but its lane, cursor and outer frame each
// fit them again. Cache by exact text + width (including all theme/control sequences),
// not by a message or workspace identity. Bound both entries and retained characters.
const fitted = new Map<string, string>();
let fittedChars = 0;
export function fitTo(text: string, width: number): string {
	const key = `${width}:${text}`, prior = fitted.get(key);
	if (prior !== undefined) { fitted.delete(key); fitted.set(key, prior); return prior; }
	const cut = truncateToWidth(text.replace(/[\t\r\n]+/g, " "), Math.max(0, width), "…");
	const result = cut + " ".repeat(Math.max(0, width - W(cut))), size = key.length + result.length;
	if (size <= 65536) {
		fitted.set(key, result); fittedChars += size;
		while (fitted.size > 512 || fittedChars > 1_048_576) {
			const [old, value] = fitted.entries().next().value!;
			fittedChars -= old.length + value.length; fitted.delete(old);
		}
	}
	return result;
}
export const spread = (left: string, right: string, width: number) => W(left) + W(right) + 1 <= width ? left + " ".repeat(width - W(left) - W(right)) + right : fitTo(left, width);
export const height = (lines: string[], rows: number) => [...lines.slice(0, rows), ...Array(Math.max(0, rows - lines.length)).fill("")];
export const wrap = (text: string, width: number) => text ? wrapTextWithAnsi(text, Math.max(1, width)) : [""];
export const LOGO = ["█▀█ ▄▀█ █ █▀█", "█▀  █▀█ █ █▀▄"];
const WHITE = rgbColor(255, 255, 255);

/** Separate printable runs from complete terminal controls (including OSC links and APC markers). */
export const terminalParts = (text: string) => text.split(/(\x1b(?:\]|_)[\s\S]*?(?:\x07|\x1b\\)|\x1b\[[\x30-\x3f]*[\x20-\x2f]*[\x40-\x7e])/);
/** Fill padding and background resets, without replacing a child's selection/diff background. */
function fillBackground(text: string, width: number, at: (column: number) => string): string {
	let out = "", column = 0, childBg = false, applied: string | undefined;
	// Keep OSC links and APC cursor markers intact while filling padding.
	for (const part of terminalParts(fitTo(text, width))) {
		if (part.startsWith("\x1b")) {
			if (!part.startsWith("\x1b[") || !part.endsWith("m")) { out += part; continue; }
			const codes = part.slice(2, -1).split(";").map(Number);
			for (let i = 0; i < codes.length; i++) {
				const code = codes[i];
				if (code === 48 || code === 38) { if (code === 48) { childBg = true; applied = undefined; } i += codes[i + 1] === 2 ? 4 : 2; }
				else if (code === 0 || code === 49) { childBg = false; applied = undefined; }
				else if (code >= 40 && code <= 47 || code >= 100 && code <= 107) { childBg = true; applied = undefined; }
			}
			out += part; continue;
		}
		for (const ch of part) {
			// Solid surfaces need one background command, not one per character. Keep
			// gradient transitions and reapply after a child's explicit background reset.
			if (!childBg) {
				const background = at(column);
				if (background !== applied) { out += background; applied = background; }
			}
			out += ch; column += W(ch);
		}
	}
	return out + "\x1b[49m";
}

export type Paint = ReturnType<typeof painter>;
export function painter(theme: Theme, active: boolean, page?: PageColour) {
	const mode = theme.getColorMode(), palette = paletteFor(theme);
	const surface = (text: string, width: number, background = palette.surface) => {
		const ansi = backgroundAnsi(background, mode);
		return fillBackground(text, width, () => ansi);
	};
	const fg = (tone: Tone | "border" | "borderAccent" | "borderMuted", text: string) => {
		if (!active) return theme.fg("dim", text);
		if (tone === "pageHeading" || tone === "pageBorder" || tone === "pageAccent") return page ? theme.style(text, { fg: palette.pages[page] }) : theme.fg("accent", text);
		if (tone === "notice") return theme.style(text, { fg: palette.notice });
		if (tone === "paused" || tone === "taskGreen") return theme.style(text, { fg: palette[tone] });
		if (tone === "workTeal") return theme.style(text, { fg: palette.pages.work });
		if (tone === "focus") return theme.style(text, { fg: palette.edge });
		if (tone === "key") return theme.style(text, { fg: palette.key });
		if (tone === "danger") return theme.style(text, { fg: palette.danger });
		if (tone === "buttonText") return theme.style(text, { fg: palette.buttonText });
		if (tone === "readyText") return theme.style(text, { fg: palette.ready.fg });
		if (tone === "readyKey") return theme.style(text, { fg: palette.ready.key, bold: true, underline: true });
		if (tone === "selection") return theme.style(text, { fg: palette.control.selection });
		if (tone === "controlFocus") return theme.style(text, { fg: palette.control.focus });
		if (tone === "controlBorder") return theme.style(text, { fg: palette.control.border });
		if (tone === "controlText") return theme.style(text, { fg: palette.control.text });
		if (tone === "controlDescription") return theme.style(text, { fg: palette.control.description });
		return theme.fg(tone, text);
	};
	const mix = (from: Parameters<Theme["fg"]>[0] | "selectedBg" | "customMessageBg" | "toolPendingBg" | "toolSuccessBg" | "toolErrorBg" | "userMessageBg",
		to: typeof from, amount: number) => mixColors(theme.colors[from], theme.colors[to], amount);
	const box = (lines: string[], width: number, rows: number, o: { title?: string; right?: string; bottom?: string; tone?: "pageBorder" | "border" | "borderAccent" | "borderMuted" | "accent" | "focus" | "selection" | "controlFocus" | "controlBorder" | "warning"; corners?: string } = {}) => {
		const [tl, tr, bl, br, h, v] = [...(o.corners ?? "╭╮╰╯─│")];
		// Keyboard focus is amber on every outlined box, the same as buttons, so the cursor is never mistaken for "current".
		const edge = (text: string) => active && o.tone === "focus" ? theme.style(text, { fg: palette.control.focus }) : fg(o.tone ?? "border", text);
		const inner = Math.max(0, width - 2);
		const top = o.title || o.right ? edge(tl + h) + (o.title ?? "") + edge(h.repeat(Math.max(0, inner - 1 - W(o.title ?? "") - W(o.right ?? "") - (o.right ? 1 : 0)))) + (o.right ? (o.right + edge(h)) : "") + edge(tr)
			: edge(tl + h.repeat(inner) + tr);
		const bottom = o.bottom ? edge(bl + h) + o.bottom + edge(h.repeat(Math.max(0, inner - 1 - W(o.bottom)))) + edge(br) : edge(bl + h.repeat(inner) + br);
		return [top, ...height(lines, Math.max(0, rows - 2)).map((line) => edge(v) + fitTo(line, inner) + edge(v)), bottom];
	};
	return {
		active, fg, bold: (text: string) => theme.bold(text), italic: (text: string) => theme.italic(text), underline: (text: string) => theme.underline(text),
		/** Text in another page's colour, as when Home names a Plan or a Learning Work. */
		page: (colour: PageColour, text: string) => active ? theme.style(text, { fg: palette.pages[colour] }) : theme.fg("dim", text),
		/** Failure summaries share the same red background as destructive actions. */
		errorLabel: (text: string) => active ? theme.style(text, { fg: WHITE, bg: palette.danger }) : theme.fg("dim", text),
		/** Red attention marks share the View tab's neutral background. */
		errorMark: (text: string) => active ? surface(theme.bold(fg("danger", text)), W(text), palette.button) : theme.fg("dim", text),
		/** A neutral View tab keeps its red mnemonic distinct from the surrounding warning. */
		errorView: (text: string, at: number) => active ? surface(fg("buttonText", text.slice(0, at)) + theme.bold(fg("key", text[at] ?? "")) + fg("buttonText", text.slice(at + 1)), W(text), palette.button) : theme.fg("dim", text),
		notice: (text: string, part?: "tab" | "destination") => foregroundAnsi(part === "destination" ? palette.noticeDestination : WHITE, mode) + backgroundAnsi(palette.notice, mode)
			+ theme.bold(part === "tab" ? `\x1b[4m${text.charAt(0)}\x1b[24m${text.slice(1)}` : text) + "\x1b[39;49m",
		bg: (tone: "selectedBg" | "customMessageBg" | "toolPendingBg" | "toolSuccessBg" | "toolErrorBg" | "userMessageBg", text: string) => active ? theme.bg(tone, text) : text,
		/** ALT is the quieter fill a list of choices alternates with, so neighbouring options stay distinct. */
		chipFill: (text: string, width: number, focused: boolean, selected: boolean, alt = false) => surface(text, width, selected ? palette.control.selected : focused && active ? palette.chipFocus : alt ? palette.chipAlt : palette.chip),
		readyChipFill: (text: string, width: number) => surface(text, width, palette.ready.bg),
		/** The fill behind text fields and dropdown values. */
		controlFill: (text: string, width: number) => surface(text, width, palette.control.bg),
		/** An open dropdown's highlighted row: reversed control text, bold. Highlighting never chooses. */
		highlight: (text: string, width: number) => active ? surface(theme.bold(theme.style(text, { fg: palette.surface })), width, palette.control.text) : theme.fg("dim", fitTo(text, width)),
		/** btop's trick: the key that goes there is the word's first letter, in its own colour. */
		hot: (word: string, base: Tone = "text") => active ? theme.bold(fg("key", word[0])) + fg(base, word.slice(1)) : theme.fg("dim", word),
		/** A word whose letters run from one colour to another. */
		grad: (text: string, from: Parameters<Theme["fg"]>[0], to: Parameters<Theme["fg"]>[0]) => {
			text = safeText(text);
			if (!active) return theme.fg("dim", text);
			const chars = [...text];
			return chars.map((ch, i) => foregroundAnsi(mix(from, to, chars.length > 1 ? i / (chars.length - 1) : 0), mode) + ch).join("") + "\x1b[39m";
		},
		/** A band of WIDTH columns whose background fades from one colour to another, with TEXT written over it. */
		band: (text: string, width: number, from: Parameters<typeof mix>[0], to: Parameters<typeof mix>[0]) => active
			? fillBackground(text, width, (column) => backgroundAnsi(mix(from, to, column / Math.max(1, width - 1)), mode)) : fitTo(text, width),
		/** Neutral filled surfaces preserve nested message, card and diff colours. */
		surface, modal: surface,
		meter: (value: number, total: number, width: number) => {
			const full = Math.round((value / Math.max(1, total)) * width);
			if (!active) return theme.fg("dim", "█".repeat(full) + "░".repeat(width - full));
			return [...Array(width)].map((_, i) => i < full ? foregroundAnsi(mix("success", "accent", i / Math.max(1, width - 1)), mode) + "█" : theme.fg("borderMuted", "░")).join("") + "\x1b[39m";
		},
		box,
	};
}
