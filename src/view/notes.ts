/** Toggleable note cards: a bounded reader scrolls independently above its own fixed actions. */
import { getLanguageFromPath, getMarkdownTheme, highlightCode } from "@earendil-works/pi-coding-agent";
import { Markdown, ScrollView, stripTerminalSequences, truncateToWidth } from "@earendil-works/pi-tui";
import type { Chunk, Note } from "../core/notes.ts";
import { fitTo, safeText, wrap } from "./paint.ts";
import { Sheet, chips } from "./shared.ts";
import { scrolling } from "./navigation.ts";
import { isOn, subjectOf, type Ctx, type Nav } from "./state.ts";

export const noteAt = (note: Pick<Note, "path" | "start_line" | "end_line">) => `${safeText(note.path)}:${note.start_line}${note.end_line === note.start_line ? "" : `–${note.end_line}`}`;
export const notesOf = (c: Ctx) => c.shell.subject ? Object.values(c.shell.work(c.ctx.cwd).notes).filter((note) => !c.shell.selection || !subjectOf(c)?.onPlan || note.task === c.shell.selection) : [];
/** First durable anchor is the chronology, independent of the current Pi branch. */
export function chatNotes(c: Ctx): Note[] {
	const work = c.shell.subject ? c.shell.work(c.ctx.cwd) : undefined, saved = new Map(notesOf(c).map((note) => [note.id, note]));
	const result: Note[] = [];
	for (const entry of work?.history ?? []) {
		if (entry.kind !== "note" || !entry.note || !saved.has(entry.note)) continue;
		result.push(saved.get(entry.note)!); saved.delete(entry.note);
	}
	return [...result, ...saved.values()];
}
export const visibleNotes = (c: Ctx) => c.s.notesMode === "all" ? chatNotes(c) : notesOf(c).filter((note) => !note.done);
export function selectedNote(c: Ctx): Note | undefined {
	const notes = visibleNotes(c), id = c.s.sel.notes?.startsWith("open:") ? c.s.sel.notes.slice(5) : c.s.noteId;
	return notes.find((note) => note.id === id) ?? notes[0];
}
const bodies = new WeakMap<Note, { theme: Ctx["t"]; body: Markdown }>();
function savedCode(c: Ctx, code: Chunk, width: number): string[] {
	const tone = (line: string) => c.p.active ? line : c.p.fg("dim", stripTerminalSequences(line));
	return [c.p.fg("muted", `Saved code · ${noteAt(code)}`), ...(code.text === undefined ? wrap(c.p.fg("muted", `Unavailable: ${safeText(code.unavailable ?? "unknown")}`), width)
		: highlightCode(safeText(code.text), getLanguageFromPath(code.path)).flatMap((line, i) => wrap(`${c.p.fg("dim", `${code.start_line + i} `)}${tone(line)}`, width)))];
}
function noteHistory(c: Ctx, note: Note, width: number): string[] {
	const entries = c.shell.work(c.ctx.cwd).history?.filter((entry) => entry.note === note.id && entry.kind !== "note") ?? [];
	return ["", c.p.bold("History"), ...(!note.revisions?.length && !entries.length ? wrap("No earlier versions or replies.", width) : []),
		...(note.revisions ?? []).flatMap((revision, i, all) => ["", c.p.fg("muted", `Version ${i + 1}${i === all.length - 1 ? " (current)" : ""}`),
			...new Markdown(safeText(revision.text), 0, 0, getMarkdownTheme()).render(width), "", ...savedCode(c, revision.code, width)]),
		...entries.flatMap((entry) => ["", c.p.fg("muted", entry.who), ...wrap(safeText(entry.text), width)])];
}
export function noteBody(c: Ctx, note: Note, width: number): string[] {
	let cached = bodies.get(note);
	if (!cached || cached.theme !== c.t) {
		cached = { theme: c.t, body: new Markdown(safeText(note.text), 0, 0, getMarkdownTheme()) };
		bodies.set(note, cached);
	}
	const tone = (line: string) => c.p.active ? line : c.t.fg("dim", stripTerminalSequences(line));
	return [...cached.body.render(width).map(tone), "", ...savedCode(c, note.code, width), "", ...wrap(c.p.fg("dim", "Current source may have changed. Enter focuses the current source range; this snapshot stays as originally read."), width),
		...(c.s.open.has(`note-history:${note.id}`) ? noteHistory(c, note, width) : [])];
}
/** Footers are mouse/shortcut targets, not extra stops between notes in the collapsed list. */
export function moveNote(c: Ctx, by: number): void {
	const notes = visibleNotes(c), current = selectedNote(c);
	if (!current) return;
	const note = notes[Math.max(0, Math.min(notes.length - 1, notes.indexOf(current) + by))];
	c.s.sel.notes = `open:${note.id}`; c.s.noteId = note.id; c.s.reveal = true;
}
/** Consume scrolling while a card is open, including at its edges: it must not move to another note. */
export function scrollNote(c: Ctx, by: number): boolean {
	const viewport = c.s.noteViewport;
	if (!viewport || !c.s.open.has(`note:${viewport.id}`) || selectedNote(c)?.id !== viewport.id) return false;
	viewport.view.scrollBy(by); c.s.reveal = false;
	return true;
}
export function notesPage(c: Ctx, nav: Nav): Sheet {
	const { p, w, s } = c, sheet = new Sheet(), notes = visibleNotes(c), shown = selectedNote(c);
	const cardW = Math.max(8, w - 1), innerW = cardW - 4;
	const footer = new Sheet(), toggleLabel = shown && s.open.has(`note:${shown.id}`) ? "Collapse" : "Expand";
	chips(c, footer, ["Back", ...(shown ? [toggleLabel, "Open in editor"] : [])], (label) => label === "Back" ? nav.back() : nav.note(label === toggleLabel ? "Toggle" : "Show in editor", shown!.id),
		{ keys: { Back: c.ctx.isIdle() ? "esc" : "b", [toggleLabel]: "tab", "Open in editor": "enter" }, plain: true });
	sheet.fixed = footer;
	sheet.add([""]);
	if (!shown || !s.open.has(`note:${shown.id}`)) { s.noteViewport?.view.setScrollbar("hidden"); s.noteViewport = undefined; }
	if (!notes.length) sheet.add([` ${p.fg("dim", "No notes here.")}`]);
	for (const note of notes) {
		const id = `open:${note.id}`, expanded = note.id === shown?.id && s.open.has(`note:${note.id}`), on = isOn(c, id) || expanded;
		const title = truncateToWidth(` ${expanded ? "▾" : "▸"} ${note.done ? "✓" : "○"} ${noteAt(note)} `, cardW - 4, "...");
		const y = sheet.lines.length, options = { title: p.fg(note.done ? "success" : on ? "text" : "muted", title), tone: on ? "focus" as const : "borderMuted" as const };
		const toggle = () => nav.note("Toggle", note.id), actions = new Sheet();
		if (expanded) chips({ ...c, w: innerW }, actions, ["Reply", "History", ...(note.kind === "guidance" && !note.done ? ["Check my changes"] : []), note.done ? "Reopen" : "Done", "Dismiss"],
			(label) => nav.note(label, note.id), { id: `note-action:${note.id}`, reserved: ["n", "a"] });
		let body = [fitTo(p.fg(note.done ? "success" : on ? "text" : "muted", safeText(note.text.split("\n")[0])), innerW)];
		if (expanded) {
			const content = [...(s.highlightError ? wrap(p.fg("warning", `Editor highlight unavailable: ${safeText(s.highlightError)}`), innerW - 1) : []), ...noteBody(c, note, innerW - 1)];
			const rows = Math.max(1, Math.min(content.length, (c.h ?? 24) - footer.lines.length - actions.lines.length - 4));
			if (s.noteViewport?.id !== note.id) {
				s.noteViewport?.view.setScrollbar("hidden");
				s.noteViewport = { id: note.id, view: new ScrollView({ render: () => [], invalidate() {} }, { follow: "none", scrollbar: "auto", overscroll: "contain" }), end: 0 };
			}
			const view = s.noteViewport.view;
			view.updateLayout(content.length, rows, c.redraw);
			s.noteViewport.end = Math.max(0, content.length - rows);
			view.setScrollbar("auto");
			body = scrolling(content, view.scrollTop, rows, innerW, (text) => c.t.fg("scrollbarThumb", text), (text) => c.t.fg("scrollbarTrack", text), view.isScrollbarVisible);
		}
		const lines = [...body.map((line) => ` ${line} `), ...(expanded ? [p.fg("borderMuted", "─".repeat(cardW - 2)), ...actions.lines.map((line) => ` ${line} `)] : [])];
		sheet.add(p.box(lines, cardW, lines.length + 2, options).map((line) => ` ${line}`), id, () => nav.note("Show in editor", note.id), toggle);
		sheet.take(actions, 3, y + body.length + 2, innerW);
		if (expanded && s.noteViewport?.view.isScrollbarVisible) sheet.place(`note-scroll:${note.id}`, y + 1, cardW - 2, 1, body.length);
	}
	return sheet;
}
