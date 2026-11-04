/** Scoped Pair conversations. Work keeps words, notes and expandable file changes; Pi owns full Chat. */
import { sliceByColumn, stripTerminalSequences } from "@earendil-works/pi-tui";
import { markdown as render } from "./lesson-cards.ts";
import { fileChange, type Said } from "../core/conversation.ts";
import type { Report } from "../run.ts";
import { fitTo, wrap, SPIN, safeText } from "./paint.ts";
import { CHAT_TEXT_INSET, Sheet, section } from "./shared.ts";
import type { Ctx, Nav, State } from "./state.ts";
import { noteAt } from "./notes.ts";
import { paletteFor } from "./palette.ts";
import { liveActivity } from "./activity.ts";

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
	const report: Report | undefined = item.report ?? (legacy ? { status: legacy[1] === "Handed back" ? "implemented" : "blocked", summary, checks, changes: [] } : undefined);
	const markdown = (text: string) => render(text, w - 4).map((line) => ` ${line}`);
	if (report) {
		const title = report.status === "implemented" ? "✓ Handed back" : "! Blocked", tone = report.status === "implemented" ? "success" : "warning";
		return messageBlock(c, item, [` ${c.p.bold(c.p.fg(tone, title))} · Model ${time}`, "",
			...markdown(report.status === "implemented" ? "Task implementation: complete. Awaiting your acceptance." : "Task implementation: incomplete (blocked)."), "",
			...markdown(report.summary),
			...(report.checks ? ["", ` ${c.p.bold(c.p.fg("accent", "Checks"))}`, ...markdown(report.checks)] : []),
			...(report.changes.length ? ["", ` ${c.p.bold(c.p.fg("accent", "Changes"))}`,
				...report.changes.flatMap((change) => wrap(`${safeText(change.path)} · ${safeText(change.why)}`, w - 6).map((line) => `   ${line}`))] : []),
			...(report.commitMessage ? ["", ` ${c.p.bold(c.p.fg("accent", "Commit message"))}`,
				...wrap(safeText(report.commitMessage), w - 4).map((line) => ` ${line}`)] : [])], w);
	}
	return messageBlock(c, item, [` ${c.p.bold(item.who)} ${time}`, "",
		...(item.who === "Model" ? markdown(item.text) : wrap(safeText(item.text), w - 4).map((line) => ` ${line}`))], w);
}
type PaintedMessage = {
	text: string; who: Said["who"]; time: Said["time"]; severity: Said["severity"]; report: string | undefined;
	width: number; active: boolean; colors: Ctx["t"]["colors"]; appearance: Ctx["t"]["appearance"]; mode: ReturnType<Ctx["t"]["getColorMode"]>;
	lines: string[]; copy: string[];
};
const painted = new WeakMap<State, Map<string, PaintedMessage>>();
export const invalidateConversation = (state: State) => { painted.delete(state); };
const copyLines = (lines: string[], width: number) => lines.map((line) => sliceByColumn(stripTerminalSequences(line), CHAT_TEXT_INSET, Math.max(0, width - CHAT_TEXT_INSET)).trimEnd());
/** Shell.page recreates message objects; cache their material content, not object identity. */
function paintedMessage(c: Ctx, item: Said, width: number, cache: Map<string, PaintedMessage>): PaintedMessage {
	const report = item.report ? JSON.stringify(item.report) : undefined, mode = c.t.getColorMode(), prior = cache.get(item.id);
	if (prior && prior.width === width && prior.active === c.p.active && prior.colors === c.t.colors && prior.appearance === c.t.appearance && prior.mode === mode &&
		prior.text === item.text && prior.who === item.who && prior.time === item.time && prior.severity === item.severity && prior.report === report) return prior;
	const lines = talkLines(c, item, width), next = { text: item.text, who: item.who, time: item.time, severity: item.severity, report,
		width, active: c.p.active, colors: c.t.colors, appearance: c.t.appearance, mode, lines, copy: copyLines(lines, width) };
	cache.set(item.id, next); return next;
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
/** KEYS merges homes into one time-ordered conversation (a task's Work and Learning history); storage stays per home. */
/** CARD keeps a lesson card's conversation on that card: a card id shows only its thread, null hides every card's thread. */
export function conversation(c: Ctx, nav: Nav, keys: string | string[], w: number, card?: string | null): Sheet {
	const homes = typeof keys === "string" ? [keys] : keys, key = homes[0];
	const { p, s, shell } = c, sheet = new Sheet(), items = homes.flatMap((home) => shell.page(c.ctx.cwd, home)).sort((a, b) => a.time - b.time).filter((item) => item.note || words(item) || homes.includes("work") && fileChange(item) && item.toolState !== "running")
		.filter((item) => card === undefined || !item.check && (item.card ?? item.scope?.card ?? null) === card);
	const cache = painted.get(s) ?? new Map<string, PaintedMessage>(); painted.set(s, cache);
	const ids = new Set(items.filter(words).map((item) => item.id));
	for (const id of cache.keys()) if (!ids.has(id)) cache.delete(id);
	const copy = (lines: string[], text = copyLines(lines, w)) => {
		const top = sheet.lines.length - lines.length;
		for (const [i, line] of text.entries()) sheet.copy.set(top + i, line);
	};
	if (!items.length) sheet.add([...wrap(p.fg("dim", card ? "Ask about this card in the prompt. Pair replies here and improves the card itself when it was unclear." : "Nothing said yet."), w - 2).map((line) => ` ${line}`), ""]);
	const seenNotes = new Set<string>();
	for (const item of items) {
		if (item.note) {
			if (seenNotes.has(item.note)) continue;
			seenNotes.add(item.note);
			const note = shell.subject ? shell.work(c.ctx.cwd).notes[item.note] : undefined;
			if (note) {
				const background = paletteFor(c.t).note, tone = note.done ? "success" : "text";
				const title = `${note.done ? "✓" : "○"} Note · ${noteAt(note)}`;
				const label = ` ${p.fg(tone, p.bold(title))} ${p.fg("dim", "⏎ opens")}`;
				const edge = p.active ? c.t.style("▐", { fg: background }) : p.fg("borderMuted", "│");
				const lines = ["", label, ...wrap(safeText(note.text), w - 4).map((line) => ` ${line}`), ""].map((line) => {
					const text = fitTo(line, w - 2);
					return ` ${edge}${p.active ? c.t.style(text, { bg: background }) : text}`;
				});
				if (sheet.lines.length && sheet.lines.at(-1) !== "") sheet.add([""]);
				sheet.add(lines, `note-call:${item.id}`, () => nav.notes("all", note.id));
				copy(lines); sheet.copy.set(sheet.lines.length - lines.length + 1, title);
				sheet.rects.at(-1)!.message = true;
				sheet.add([""]); continue;
			}
			continue;
		}
		if (words(item)) {
			const message = paintedMessage(c, item, w, cache);
			sheet.add(message.lines, `talk:${item.id}`); copy(message.lines, message.copy);
		} else {
			const id = `talk:${item.id}`, toggle = () => nav.toggle(id);
			const lines = [activityLine(c, item, w), ...(s.open.has(id) ? changeLines(c, item, w) : [])];
			sheet.add(lines, id, toggle, toggle); copy(lines);
			// Keep the filename, not the status/fold controls, at its painted column.
			sheet.copy.set(sheet.lines.length - lines.length, "   " + sliceByColumn(stripTerminalSequences(lines[0]), 6, Math.max(0, w - 6)).trimEnd());
		}
		const rect = sheet.rects.at(-1); if (rect) rect.message = true;
		sheet.add([""]);
	}
	const running = shell.runs.serving ?? shell.runs.pending[0];
	// Leave Learn's unfinished activity UI unchanged.
	if (key !== "work" && key !== "plan" && !key.startsWith("task:") && running?.open && homes.includes(running.home.key)) {
		const text = `${SPIN[s.frame % 10]} working${running.purpose === "plan" && running.scope.step === "approve" ? " · building the task from your answers and conversation" : "…"}`;
		sheet.add(wrap(p.fg("warning", text), w - 2).map((line) => ` ${line}`));
	}
	for (const item of homes.flatMap((home) => shell.queue.for(home))) sheet.add([` ${p.fg("warning", "⏳ queued")} ${p.fg("muted", safeText(item.label))}`]);
	// Paint, don't append to history. This is always the last row, even after queued messages.
	const activity = homes.includes(shell.runs.serving?.home.key ?? "") ? liveActivity(c) : undefined;
	if (activity) sheet.add([fitTo(` ${p.fg("warning", SPIN[s.frame % 10])} ${p.fg("muted", activity)}`, w)]);
	for (const rect of sheet.rects) rect.mouseOnly = true;
	sheet.bottom = true;
	return sheet;
}
export function pane(c: Ctx, nav: Nav, key: string | string[], w: number, card?: string | null, title = "Conversation"): Sheet {
	const sheet = new Sheet(); sheet.add([section(c, title), ""]);
	const body = conversation(c, nav, key, w, card);
	sheet.add(body.lines); sheet.take(body, 0, 2, w); sheet.bottom = true; sheet.chat = true;
	return sheet;
}
