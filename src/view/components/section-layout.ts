/** Shared modal section rail: fixed beside a wide form, in reading order above a narrow one. */
import type { Ctx } from "../shell/state.ts";
import { DIVIDER, fitTo } from "../theme/paint.ts";
import { Sheet } from "./sheet.ts";
import { laneHeading, ruledHeading } from "./workspace-layout.ts";

export const profileSectionsNav = [
	{ name: "Work profile", heading: "Work profile", first: "who" }, { name: "Tests", heading: "Tests (when relevant)", first: "create" },
];
export const sectionId = (n: number) => `section:${n}`;
const railWidth = 21;
export const splitSections = (width: number) => width - 2 >= 62;
const editorOffset = (width: number) => splitSections(width) ? railWidth + 4 : 1;
export const sectionWidth = (width: number) => Math.max(1, width - 3 - editorOffset(width));
export function sectionLayout(c: Ctx, width: number, items: { n: number; name: string; scope: string }[], selected: number, title: string, browsing: boolean, editing: boolean, select: (n: number) => void) {
	const { p } = c, inner = width - 2, split = splitSections(width), rw = split ? railWidth : Math.max(1, inner - 2), offset = editorOffset(width);
	const rail = new Sheet(), edge = p.fg("borderMuted", DIVIDER), head = laneHeading(c, "Sections", rw, browsing);
	const heading = ruledHeading(c, title, sectionWidth(width), items.find(item => item.n === selected)?.scope ?? "", editing);
	for (const { n, name, scope } of items) {
		const current = n === selected, mark = current && browsing ? p.fg("controlFocus", "▌") : " ";
		const label = p.fg(current ? "selection" : "text", current ? p.bold(name) : name), scopeText = p.fg("muted", scope);
		const lines = split ? [`${mark}${current ? "▸" : " "} ${label}`, `   ${scopeText}`] : [`${mark}${current ? "▸" : " "} ${label}  ${scopeText}`];
		rail.add(lines.map(line => current ? p.chipFill(fitTo(line, rw), rw, false, true) : line), sectionId(n), () => select(n));
		Object.assign(rail.rects.at(-1)!, { w: rw, current, key: String(n) }); if (split) rail.add([""]);
	}
	return { rail, compose(editor: Sheet, editorRows: number) {
		const body = new Sheet();
		if (split) {
			body.sticky = [` ${head} ${edge} ${heading}`, " ".repeat(rw + 2) + edge];
			body.minBodyRows = Math.max(editorRows, rail.lines.length);
			body.rail = rail; body.railW = offset;
			rail.lines = Array.from({ length: body.minBodyRows }, (_, i) => ` ${fitTo(rail.lines[i] ?? "", rw)} ${edge} `);
			rail.rects.forEach(r => r.x++);
		} else {
			body.sticky = [` ${head}`]; body.take(rail, 1, 0, rw); body.add([...rail.lines.map(l => ` ${l}`), "", ` ${heading}`, ""]);
			body.minBodyRows = body.lines.length + editorRows;
		}
		body.take(editor, offset, body.lines.length, sectionWidth(width)); body.add(editor.lines.map(line => " ".repeat(offset) + line));
		body.fixed = editor.fixed; body.aboveFooter = editor.aboveFooter; return body;
	} };
}
