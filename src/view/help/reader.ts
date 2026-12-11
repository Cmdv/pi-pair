/** An independent reading overlay: it never replaces or paints the live dialog/page underneath. */
import { getMarkdownTheme } from "@earendil-works/pi-coding-agent";
import { compositeTuiLine, Key, Markdown, matchesKey, stripTerminalSequences, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { modalBox, modalViewport, scrollViewport, viewportKey, viewportState, type ViewportState } from "../components/modal-frame.ts";
import { Sheet } from "../components/sheet.ts";
import { filledChip } from "../components/chip.ts";
import { DIVIDER, fitTo, height, painter, safeText, W, wrap } from "../theme/paint.ts";
import type { Ctx, Rect } from "../shell/state.ts";
import { helpSections, type HelpContext, type HelpSection } from "./content.ts";
import { renderHelpExample } from "./examples.ts";

export const HELP_ENTRY = "+ help";
export const isHelpKey = (data: string, printable = true) => printable && (["+", "shift++", "shift+="] as const).some(key => matchesKey(data, key)) || matchesKey(data, "alt+h") || matchesKey(data, "f1");
export type HelpReader = {
	context: HelpContext; sections: readonly HelpSection[]; section: number; focus: "sections" | "reader" | "close";
	viewport: ViewportState; rects: Rect[]; background: string[];
};
export function openHelp(context: HelpContext, background: string[], sections = helpSections(context)): HelpReader {
	const found = sections.findIndex(section => section.topic === context.topic);
	return { context, sections, section: Math.max(0, found < 0 ? sections.findIndex(section => section.id === "general") : found), focus: "sections", viewport: viewportState(), rects: [], background: background.slice() };
}
function select(reader: HelpReader, n: number) {
	const next = Math.max(0, Math.min(reader.sections.length - 1, n));
	if (reader.section !== next) { reader.section = next; reader.viewport = viewportState(); }
	reader.focus = "sections";
}
/** Return true only for Close; every other key stays within Help, including paste, Pi keys and question shortcuts. */
export function helpKey(reader: HelpReader, data: string): boolean {
	if (matchesKey(data, Key.escape) || isHelpKey(data)) return true;
	if (matchesKey(data, Key.tab) || matchesKey(data, "shift+tab")) {
		const stops = ["sections", "reader", "close"] as const, i = stops.indexOf(reader.focus);
		reader.focus = stops[(i + (matchesKey(data, "shift+tab") ? 2 : 1)) % 3];
	} else if (viewportKey(reader.viewport, data)) { reader.focus = "reader"; }
	else if (matchesKey(data, Key.home) || matchesKey(data, Key.end)) { reader.viewport.top = matchesKey(data, Key.home) ? 0 : reader.viewport.end; reader.focus = "reader"; }
	else if (matchesKey(data, Key.left)) reader.focus = "sections";
	else if (matchesKey(data, Key.right)) reader.focus = "reader";
	else if (matchesKey(data, Key.enter) || data === " ") { if (reader.focus === "close") return true; reader.focus = "reader"; }
	else if (matchesKey(data, Key.up) || matchesKey(data, Key.down)) {
		const by = matchesKey(data, Key.up) ? -1 : 1;
		if (reader.focus === "sections") {
			if (by > 0 && reader.section === reader.sections.length - 1) reader.focus = "close";
			else select(reader, reader.section + by);
		} else if (reader.focus === "close" && by < 0) select(reader, reader.sections.length - 1);
		else if (reader.focus === "reader") scrollViewport(reader.viewport, by);
	} else if (/^[1-9]$/.test(data) && Number(data) <= reader.sections.length) select(reader, Number(data) - 1);
	return false;
}
export function helpMouse(reader: HelpReader, event: TuiMouseEvent): boolean {
	const rect = reader.rects.find(r => event.x >= r.x && event.x < r.x + r.w && event.y >= r.y && event.y < r.y + r.h);
	if (event.type === "wheel") { reader.focus = "reader"; scrollViewport(reader.viewport, event.wheelDelta ?? 0); }
	else if (event.type === "click" && event.button === "left") {
		if (rect?.id === "help:close") return true;
		if (rect?.id.startsWith("help:section:")) select(reader, Number(rect.id.slice(13)));
		else { reader.focus = "reader"; if (rect?.id === "help:scroll") reader.viewport.top = Math.round((event.y - rect.y) / Math.max(1, rect.h - 1) * reader.viewport.end); }
	}
	return false;
}
/** Right-aligned footer target, also used by Pi's real native viewport footer. */
export function helpEntry(c: Pick<Ctx, "t" | "w">, y: number): { text: string; rect: Rect } {
	const label = c.w >= W(HELP_ENTRY) + 2 ? HELP_ENTRY : "+", w = Math.min(c.w, W(label) + 2), x = Math.max(0, c.w - w);
	const p = painter(c.t, true, "settings"), text = `${p.bold(p.fg("key", "+"))}${label === HELP_ENTRY ? ` ${c.t.fg("accent", "help")}` : ""}`;
	return { text: fitTo(` ${text} `, w), rect: { id: "utility:help", x, y, w, h: 1, region: "place", key: "+", mouseOnly: true } };
}
export function helpFrame(c: Pick<Ctx, "s" | "t" | "w">, rows: number): string[] {
	const reader = c.s.help!, p = painter(c.t, true, "settings"), width = Math.max(1, Math.min(110, c.w - (c.w >= 38 ? 6 : 0)));
	const inner = Math.max(1, width - 2), split = inner >= 62, railW = split ? 21 : inner - 2, offset = split ? railW + 4 : 1;
	const bodyW = Math.max(1, inner - offset - 1), body = new Sheet(), rail = new Sheet();
	const maxHeight = Math.max(1, rows - (rows >= 12 ? 2 : 0)), browsing = reader.focus === "sections", reading = reader.focus === "reader";
	reader.sections.forEach((section, i) => {
		const selected = i === reader.section, cursor = selected && browsing ? p.fg("controlFocus", "▌") : " ";
		const label = cursor + p.fg(browsing ? "text" : "muted", `${selected ? "▸" : " "} ${safeText(section.title)}`);
		rail.add([selected ? p.chipFill(fitTo(label, railW), railW, browsing, true) : fitTo(label, railW)], `help:section:${i}`);
		Object.assign(rail.rects.at(-1)!, { w: railW, current: selected });
	});
	const markdownTheme = { ...getMarkdownTheme(), heading: (text: string) => p.fg("pageHeading", text),
		code: (text: string) => p.fg("controlText", p.bold(text)), listBullet: (text: string) => p.fg("muted", text) };
	const articles = reader.sections.map(section => {
		const lines = [p.bold(p.fg("pageHeading", safeText(section.title))), ""];
		const examples = (after: number) => {
			for (const example of section.examples ?? []) if (example.after === after) {
				lines.push(...wrap(p.fg("dim", "Example · not interactive"), bodyW), ...renderHelpExample(p, example, bodyW), "");
			}
		};
		examples(-1);
		section.paragraphs.forEach((paragraph, i) => {
			lines.push(...new Markdown(safeText(paragraph), 0, 0, markdownTheme, { color: text => p.fg("text", text) }, { renderLatex: false }).render(bodyW), "");
			examples(i);
		});
		return lines;
	});
	const text = articles[reader.section];
	// Every section shares the largest article's frame, capped by the available Pair area.
	const minBodyRows = Math.max(split ? rail.lines.length : 0, ...articles.map(lines => lines.length));
	if (split) {
		body.sticky = [` ${p.fg("muted", "Sections")} ${" ".repeat(Math.max(0, railW - 8))}${p.fg("borderMuted", DIVIDER)} ${reading ? p.bold(p.fg("selection", "Read")) : p.fg("muted", "Read")}`];
		body.add(height(text, Math.max(text.length, rail.lines.length)).map(line => " ".repeat(offset) + line));
	} else {
		// Keep sections reachable above the text on narrow screens; the text alone scrolls.
		const room = Math.max(1, rows - 7), top = Math.max(0, reader.section + 1 - room), shown = rail.lines.slice(top, top + room);
		body.sticky = shown.map(line => ` ${line}`);
		body.stickyRects = rail.rects.filter(r => r.y >= top && r.y < top + room).map(r => ({ ...r, x: r.x + 1, y: r.y - top }));
		body.add(text.map(line => ` ${line}`));
	}
	body.fixed = new Sheet();
	const close = filledChip(p, { label: "Close", focused: reader.focus === "close" }, Math.max(1, Math.min(12, inner - 1)), 1);
	body.fixed.add(close.map(line => ` ${line}`));
	body.fixed.place("help:close", 0, 1, W(close[0]), close.length);
	const card = modalBox(p, body, width, { title: `Help · ${safeText(reader.context.label)}`, right: ` ${p.fg("dim", "esc closes")} ` });
	if (split) {
		card.rail = rail; card.railW = offset;
		rail.lines = height(rail.lines, Math.max(rail.lines.length, Math.min(minBodyRows, maxHeight))).map(line => ` ${fitTo(line, railW)} ${p.fg("borderMuted", DIVIDER)} `);
		rail.rects.forEach(r => r.x++);
	}
	const shown = modalViewport(p, card, width, maxHeight, reader.viewport, { minBodyRows });
	const x = Math.max(0, Math.floor((c.w - width) / 2)), y = Math.max(0, Math.floor((rows - shown.lines.length) / 2));
	reader.rects = shown.rects.map(r => ({ ...r, x: r.x + x, y: r.y + y }));
	// A persistent scrollbar makes long articles and the available scrolling obvious.
	if (reader.viewport.end && shown.bodyH) {
		const thumb = Math.round(reader.viewport.top / reader.viewport.end * Math.max(0, shown.bodyH - 1));
		for (let i = 0; i < shown.bodyH; i++) shown.lines[shown.bodyY + i] = compositeTuiLine(shown.lines[shown.bodyY + i], p.fg("muted", i === thumb ? "█" : "│"), width - 2, 1, width);
		reader.rects.unshift({ id: "help:scroll", x: x + width - 2, y: y + shown.bodyY, w: 1, h: shown.bodyH, region: "modal" });
	}
	const background = height(reader.background, rows).map(line => c.t.fg("dim", fitTo(stripTerminalSequences(line), c.w)));
	return background.map((line, i) => i >= y && i < y + shown.lines.length ? compositeTuiLine(line, shown.lines[i - y], x, width, c.w) : line);
}
