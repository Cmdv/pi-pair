/** Scoped Pair conversations. Pi owns full Chat; Work adds compact links to its live activity. */
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import type { Said } from "../core/conversation.ts";
import { fitTo, wrap, SPIN, safeText } from "./paint.ts";
import { Sheet, section } from "./shared.ts";
import type { Ctx, Nav } from "./state.ts";
import { noteAt } from "./notes.ts";
import { paletteFor } from "./palette.ts";

export const words = (item: Said) => item.kind === "said" || item.kind === "request";
const speakerColors = (c: Ctx, item: Said) => {
	const palette = paletteFor(c.t);
	if (item.who === "You") return palette.you;
	if (item.who === "Model") return palette.model;
	return item.severity === "error" ? palette.failure : palette.warning;
};
/** Keep the speaker header distinct, with only a subdued tint beneath it. */
function messageBlock(c: Ctx, item: Said, lines: string[], width: number): string[] {
	const { p } = c, colors = speakerColors(c, item), inner = Math.max(1, width - 2);
	return lines.map((line, index) => {
		const background = index === 0 ? colors.bg : colors.body;
		const edge = p.active ? c.t.style("▐", { fg: background }) : p.fg("dim", "│");
		const text = fitTo(p.active ? line : stripTerminalSequences(line), inner);
		const content = index === 0 ? c.t.style(text, { fg: colors.fg }) : p.fg("text", text);
		return ` ${edge}${p.active ? p.surface(content, inner, background) : p.fg("dim", text)}`;
	});
}
export function talkLines(c: Ctx, item: Said, w: number): string[] {
	const time = new Date(item.time).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
	return messageBlock(c, item, [` ${c.p.bold(item.who)} ${time}`, "",
		...wrap(safeText(item.text), w - 4).map((line) => ` ${line}`), ""], w);
}
function activityLine(c: Ctx, item: Said, w: number): string {
	const colors = paletteFor(c.t), running = item.toolState === "running";
	const bg = item.toolState === "error" ? colors.failure.body : running ? colors.button : colors.note;
	const fg = item.toolState === "error" ? colors.failure.edge : item.toolState === "cancelled" ? colors.warning.edge : running ? colors.focusBorder : colors.you.fg;
	const icon = running ? SPIN[c.s.frame % 10] : item.toolState === "error" ? "✗" : item.toolState === "cancelled" ? "–" : "✓";
	const detail = item.progress && !["read", "edit", "write", "pair_note"].includes(item.toolName ?? "") ? ` · ${item.progress}` : "";
	const title = item.kind === "thinking" ? running ? "Thinking…" : "Thinking" : item.text;
	// Breadcrumbs keep terminal path links from stealing the row's Open Chat action.
	const label = safeText(`${title}${item.toolState === "cancelled" ? " · stopped" : detail}`).replace(/\s+/g, " ").replace(/[\\/]/g, " › ");
	const line = ` ${c.t.style(icon, { fg })} ${c.p.fg("text", label)}`;
	return ` ${c.p.surface(fitTo(line, w - 1), w - 1, bg)}`;
}
export function conversation(c: Ctx, nav: Nav, key: string, w: number): Sheet {
	const { p, s, shell } = c, sheet = new Sheet(), items = shell.page(c.ctx.cwd, key);
	if (!items.length) sheet.add([` ${p.fg("dim", "Nothing said yet.")}`, ""]);
	const seenNotes = new Set<string>();
	for (const item of items) {
		if (item.note) {
			if (seenNotes.has(item.note)) continue;
			seenNotes.add(item.note);
			const note = shell.subject ? shell.work(c.ctx.cwd).notes[item.note] : undefined;
			if (note) {
				const background = paletteFor(c.t).note, tone = note.done ? "success" : "text";
				const label = ` ${p.fg(tone, p.bold(`${note.done ? "✓" : "○"} Note · ${noteAt(note)}`))} ${p.fg("dim", "⏎ opens")}`;
				const edge = p.active ? c.t.style("▐", { fg: background }) : p.fg("borderMuted", "│");
				const lines = ["", label, ...wrap(safeText(note.text), w - 4).map((line) => ` ${line}`), ""].map((line) => {
					const text = fitTo(line, w - 2);
					return ` ${edge}${p.active ? c.t.style(text, { bg: background }) : text}`;
				});
				if (sheet.lines.length && sheet.lines.at(-1) !== "") sheet.add([""]);
				sheet.add(lines, `note-call:${item.id}`, () => nav.notes("all", note.id));
				sheet.rects.at(-1)!.message = true;
				sheet.add([""]); continue;
			}
			continue;
		}
		if (words(item)) { sheet.add(talkLines(c, item, w), `talk:${item.id}`); sheet.add([""]); }
		else sheet.add([activityLine(c, item, w)], `talk:${item.id}`, () => { nav.go("talk"); s.came = "work"; });
		const rect = sheet.rects.at(-1); if (rect) rect.message = true;
	}
	const running = shell.runs.serving ?? shell.runs.pending[0];
	if (key !== "work" && running?.open && running.home.key === key) {
		const text = `${SPIN[s.frame % 10]} working${running.purpose === "plan" && running.scope.step === "approve" ? " · building the task from your answers and conversation" : "…"}`;
		sheet.add(wrap(p.fg("warning", text), w - 2).map((line) => ` ${line}`));
	}
	for (const item of shell.queue.for(key)) sheet.add([` ${p.fg("warning", "⏳ queued")} ${p.fg("muted", safeText(item.label))}`]);
	for (const rect of sheet.rects) rect.mouseOnly = true;
	sheet.bottom = true;
	return sheet;
}
export function pane(c: Ctx, nav: Nav, key: string, w: number): Sheet {
	const sheet = new Sheet(); sheet.add([section(c, "Conversation"), ""]);
	const body = conversation(c, nav, key, w);
	sheet.add(body.lines); sheet.take(body, 0, 2, w); sheet.bottom = true; sheet.chat = true;
	return sheet;
}
