/** Scoped Pair conversations. Work keeps words, notes and expandable file changes; Pi owns full Chat. */
import { getMarkdownTheme } from "@earendil-works/pi-coding-agent";
import { Markdown, stripTerminalSequences } from "@earendil-works/pi-tui";
import { fileChange, type Said } from "../core/conversation.ts";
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
	// Old work files stored reports as plain messages; keep them readable without a migration.
	const legacy = item.who === "Model" ? /^(Handed back|Blocked): ([\s\S]*)$/.exec(item.text) : null;
	const [summary, checks] = legacy?.[2].split("\nChecks: ") ?? [];
	const report = item.report ?? (legacy ? { status: legacy[1] === "Handed back" ? "implemented" : "blocked", summary, checks, changes: [] } : undefined);
	const markdown = (text: string) => new Markdown(safeText(text), 0, 0, getMarkdownTheme()).render(Math.max(1, w - 4)).map((line) => ` ${line}`);
	if (report) {
		const title = report.status === "implemented" ? "✓ Handed back" : "! Blocked", tone = report.status === "implemented" ? "success" : "warning";
		return messageBlock(c, item, [` ${c.p.bold(c.p.fg(tone, title))} · Model ${time}`, "",
			...markdown(report.summary),
			...(report.checks ? ["", ` ${c.p.bold(c.p.fg("accent", "Checks"))}`, ...markdown(report.checks)] : []),
			...(report.changes.length ? ["", ` ${c.p.bold(c.p.fg("accent", "Changes"))}`,
				...report.changes.flatMap((change) => wrap(`${safeText(change.path)} · ${safeText(change.why)}`, w - 6).map((line) => `   ${line}`))] : [])], w);
	}
	return messageBlock(c, item, [` ${c.p.bold(item.who)} ${time}`, "",
		...wrap(safeText(item.text), w - 4).map((line) => ` ${line}`)], w);
}
/** Render actual write content / edit replacements, never JSON-escaped code. */
function changeLines(c: Ctx, item: Said, w: number): string[] {
	const input = item.input, lines: string[] = [];
	const code = (text: string, prefix: string, tone: "success" | "error" | "text") => {
		for (const line of safeText(text).replace(/\t/g, "  ").split("\n")) lines.push(...wrap(c.p.fg(tone, `${prefix}${line}`), w - 4).map((part) => `   ${part}`));
	};
	if (item.toolName === "write" && typeof input?.content === "string") code(input.content, "", "text");
	if (item.toolName === "edit" && input) {
		const edits = Array.isArray(input.edits) ? input.edits : [input];
		for (const edit of edits) {
			if (!edit || typeof edit !== "object") continue;
			if (typeof edit.oldText === "string") code(edit.oldText, "- ", "error");
			if (typeof edit.newText === "string") code(edit.newText, "+ ", "success");
		}
	}
	const output = item.output ?? (!input ? item.detail : undefined);
	if (output) {
		if (lines.length) lines.push("");
		lines.push(...wrap(c.p.fg(item.toolState === "error" ? "error" : "muted", safeText(output).replace(/\t/g, "  ")), w - 4).map((line) => `   ${line}`));
	}
	return lines.length ? lines : [`   ${c.p.fg("dim", "Waiting for file change details…")}`];
}
function activityLine(c: Ctx, item: Said, w: number): string {
	const colors = paletteFor(c.t), running = item.toolState === "running";
	const bg = item.toolState === "error" ? colors.failure.body : running ? colors.button : colors.note;
	const fg = item.toolState === "error" ? colors.failure.edge : item.toolState === "cancelled" ? colors.warning.edge : running ? colors.focusBorder : colors.you.fg;
	const icon = running ? SPIN[c.s.frame % 10] : item.toolState === "error" ? "✗" : item.toolState === "cancelled" ? "–" : "✓";
	const detail = item.progress && !["read", "edit", "write", "pair_note"].includes(item.toolName ?? "") ? ` · ${item.progress}` : "";
	const label = safeText(`${item.text}${item.toolState === "cancelled" ? " · stopped" : detail}`).replace(/\s+/g, " ");
	const arrow = c.s.open.has(`talk:${item.id}`) ? "▾" : "▸";
	const line = ` ${c.t.style(icon, { fg })} ${arrow} ${c.p.fg("text", label)}`;
	return ` ${c.p.surface(fitTo(line, w - 1), w - 1, bg)}`;
}
export function conversation(c: Ctx, nav: Nav, key: string, w: number): Sheet {
	const { p, s, shell } = c, sheet = new Sheet(), items = shell.page(c.ctx.cwd, key).filter((item) => item.note || words(item) || key === "work" && fileChange(item));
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
		if (words(item)) sheet.add(talkLines(c, item, w), `talk:${item.id}`);
		else {
			const id = `talk:${item.id}`, toggle = () => nav.toggle(id);
			sheet.add([activityLine(c, item, w), ...(s.open.has(id) ? changeLines(c, item, w) : [])], id, toggle, toggle);
			sheet.add([""]);
		}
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
