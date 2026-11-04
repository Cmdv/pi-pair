/** One page per task: a step bar, the task's notes and one conversation. Work and Learning history stay separate in storage
 * (they carry different permissions) but are shown together in time order. */
import type { Note } from "../core/notes.ts";
import { SPIN, W, safeText, wrap } from "./paint.ts";
import { liveActivity } from "./activity.ts";
import { truncateToWidth } from "@earendil-works/pi-tui";
import { Sheet, chips, hot } from "./shared.ts";
import { pane } from "./conversation.ts";
import { noteAt, notesOf } from "./notes.ts";
import { isOn, subjectOf, type Ctx, type Nav } from "./state.ts";
import { scrollKey } from "./navigation.ts";

/** What the step bar shows: where the task is and the actions that move it on. The first label is the main one. */
export type Step = { title: string; lines: string[]; labels: string[]; keys?: Record<string, string>; act: (label: string) => void };
/** main: the footer action a page opens on when it has no box or Now button to start on. */
export type Actions = { labels: string[]; keys?: Record<string, string>; main?: string; act: (label: string) => void };
export type Mode = "work" | "learn";
const truncate = (text: string, width: number) => truncateToWidth(text, Math.max(1, width), "…");
const GLYPH: Record<Note["kind"], string> = { guidance: "✎", explain: "ⓘ", change: "⇄" };
const KIND: Record<Note["kind"], string> = { guidance: "guidance", explain: "explains", change: "model change" };
/** Below this the conversation hides behind Show conversation (Learning) or takes the page (Work). */
export const WIDE = 96;

/** What the left lane shows instead of the task's notes (Learning's steps, a step's cards or one card), and which card's
 * conversation the chat lane shows: a card id for its thread, null for everything outside cards. */
export type Content = { title?: string; sub?: string; body: (left: Ctx, sheet: Sheet) => void; card?: string | null; chat?: string };

/** Whether a Learning page shows its conversation: the user's Show/Hide choice once made, else only a wide card does. */
export const conversationShown = (c: Pick<Ctx, "s" | "w">, card: boolean) => c.s.learnChat ?? (card && c.w >= WIDE);
export function taskView(c: Ctx, nav: Nav, mode: Mode, step: Step, footer: Actions, content?: Content): Sheet {
	const { p, w, s, shell, ctx } = c, entry = subjectOf(c)!, task = entry.onPlan ? shell.selectedTask(ctx.cwd) : undefined;
	// Learning hides or shows its conversation as the user last chose (by default only a wide card shows its thread). Work always shows it.
	const wide = w >= WIDE, hidden = !!content && !conversationShown(c, content.card != null);
	const layout = hidden ? "full" : wide ? "split" : "chat";
	const lw = layout === "split" ? Math.floor(w * 0.6) : layout === "full" ? w - 3 : w, left = { ...c, w: lw }, sheet = new Sheet();
	const homes = mode === "learn" ? ["learn", "work"] : ["work", "learn"];
	const title = content?.title ?? (task ? `Task ${task.id} · ${task.name}` : entry.title);
	const where = content?.sub ?? (mode === "learn" ? "Learning · prompts teach, practise and check" : entry.profile?.driver === "model" ? "Work · the model changes the code" : "Work · you write, the model guides");
	const head = [` ${p.bold(p.fg("text", truncate(safeText(title), lw - 2)))}`, ` ${p.fg("muted", truncate(where, lw - 2))}`, ""];
	// "Now:" and what to do, then its buttons: no frame, so it reads as the next thing rather than another panel.
	const bar = new Sheet(), inner = { ...left, w: lw - 1 }, now = `${p.bold(p.fg("accent", `${step.title}:`))} `;
	bar.add([""]); if (hidden) bar.add(activity(c, homes, lw - 2));
	bar.add(wrap(step.lines.join(" "), inner.w - 2 - W(now) ).map((part, i) => ` ${i ? " ".repeat(W(now)) : now}${part}`));
	if (step.labels.length) chips(inner, bar, step.labels, step.act, { id: "step", keys: step.keys, reserved: ["n", "a", "l", "r", "t", "v"] });
	// The actions panel always sits at the bottom of the left lane, above the footer, so it never scrolls away.
	sheet.aboveFooter = bar;
	const card = content ? content.card ?? null : null, body = content?.body ?? ((into: Ctx, target: Sheet) => noteList(into, target, nav));
	if (layout === "split") {
		sheet.add(head); body(left, sheet);
		const side = pane(c, nav, homes, w - lw - 3, card, content?.chat); side.bottom = true; sheet.side = side; sheet.split = lw;
	} else if (layout === "full") { sheet.add(head); body(left, sheet); }
	else {
		const chat = pane(c, nav, homes, w, card, content?.chat), top = new Sheet(); top.add(head.slice(0, 1));
		sheet.add(top.lines); const y = sheet.lines.length; sheet.add(chat.lines); sheet.take(chat, 0, y, w); sheet.bottom = true; sheet.chat = true;
	}
	// A page opens on its topmost box (a step, card, answer or note) in view, since a card may reopen scrolled down; else the main button.
	const top = layout === "chat" ? 0 : s.scroll[scrollKey(c)] ?? 0, shownBox = sheet.rects.find((rect) => !rect.mouseOnly && rect.y >= top)?.id ?? (top ? undefined : sheet.rects[0]?.id);
	if (!s.sel[s.place]) s.sel[s.place] = shownBox ?? (step.labels.length ? `step:${step.labels[0]}` : footer.main ? `foot:${footer.main}` : undefined);
	sheet.fixed = new Sheet();
	chips({ ...c, w: Math.max(1, w - 2) }, sheet.fixed, footer.labels, footer.act, { id: "foot", plain: true, keys: footer.keys, reserved: ["n", "a", ...Object.values(step.keys ?? {}), ...bar.rects.flatMap((rect) => rect.key ? [rect.key] : [])] });
	return sheet;
}
/** With the conversation hidden, what Pair is doing for this task (or why it stopped) still shows above Now. */
function activity(c: Ctx, homes: string[], w: number): string[] {
	const { p, s, shell, ctx } = c, running = shell.runs.serving ?? shell.runs.pending[0], queued = homes.flatMap((home) => shell.queue.for(home)).length;
	const lines: string[] = [];
	if (running?.open && homes.includes(running.home.key)) lines.push(`${p.fg("warning", SPIN[s.frame % 10])} ${p.fg("muted", safeText(liveActivity(c) ?? "Pair is working…"))}`);
	if (queued) lines.push(p.fg("warning", `⏳ ${queued} queued`));
	const last = homes.flatMap((home) => shell.page(ctx.cwd, home)).filter((item) => !item.card && !item.check).sort((a, b) => a.time - b.time).at(-1);
	if (!lines.length && last && (last.interruption || last.severity)) lines.push(p.fg("warning", safeText(`Stopped: ${last.text.split("\n")[0]}`)), p.fg("muted", "Show conversation to see what happened and ask Pair to carry on."));
	return lines.flatMap((line) => wrap(line, w - 1).map((part) => ` ${part}`)).concat(lines.length ? [""] : []);
}
/** Notes are the task's main record. One click (or ↑↓) selects a note and the editor highlights it; a second click or Enter opens it. */
function noteList(c: Ctx, sheet: Sheet, nav: Nav) {
	const { p } = c, notes = notesOf(c), open = notes.filter((note) => !note.done), done = notes.filter((note) => note.done);
	const showDone = c.s.open.has("task:done-notes");
	// Notes and All notes have keys from anywhere on the page: their letters are red, as in every other label.
	sheet.add([` ${p.bold(hot(c, "Notes", 0, "accent"))}  ${notes.length ? `${p.fg("muted", `${open.length} open · Enter opens · `)}${hot(c, "all notes", 0, "muted")}` : ""}`]);
	if (!notes.length) sheet.add(wrap(p.fg("dim", "Guidance, explanations and the model's changes are pinned here as they happen."), c.w - 2).map((line) => ` ${line}`));
	for (const note of [...open, ...(showDone ? done : [])]) {
		const id = `tnote:${note.id}`, on = isOn(c, id), glyph = note.done ? "✓" : GLYPH[note.kind];
		const text = safeText(note.text.split("\n").find((line) => line.trim()) ?? "").replace(/^#+\s*/, "");
		sheet.add([`${on ? p.fg("focus", "▌") : " "}${p.fg(note.done ? "success" : on ? "accent" : "muted", glyph)} ${p.fg(on ? "text" : "muted", truncate(text, c.w - 5))}${on ? p.fg("accent", " ↗") : ""}`,
			`${on ? p.fg("focus", "▌") : " "}  ${p.fg("dim", truncate(`${noteAt(note)} · ${KIND[note.kind]}`, c.w - 5))}`], id, on ? () => nav.notes(note.done ? "all" : "open", note.id) : undefined);
	}
	if (done.length) sheet.add([` ${p.fg("dim", `${showDone ? "Hide" : "Show"} done notes (${done.length})`)}`], "task:done-notes", () => nav.toggle("task:done-notes"));
}
