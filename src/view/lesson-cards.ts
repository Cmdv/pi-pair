/** Learning as cards: a task's path is a list of steps, a step is a list of cards (notes, its question, the code you write),
 * and a card opens on its own screen with its own conversation. Cards are read from the saved path; nothing here saves. */
import { getMarkdownTheme } from "@earendil-works/pi-coding-agent";
import { Markdown, truncateToWidth } from "@earendil-works/pi-tui";
import { journeyFor, taught, type Journey, type LessonNote, type Step as LessonStep } from "../core/lesson.ts";
import { guidanceVersion } from "../core/lesson-code.ts";
import type { Work } from "../core/work.ts";
import { W, fitTo, safeText, wrap } from "./paint.ts";
import { Sheet, choiceCards, panel } from "./shared.ts";
import { isOn, type Ctx, type Nav } from "./state.ts";

export type Range = { path: string; start_line: number; end_line: number };
export type Card = { id: string; n: number; kind: "note" | "question" | "write"; title: string; at?: Range; from?: string; edited?: boolean; note?: LessonNote;
	/** todo: still blocks the step · read: a note (never blocks) · done: answered right or passed · missed: answered wrong · checking/failed: code. */
	state: "todo" | "read" | "done" | "missed" | "checking" | "failed" };
const truncate = (text: string, width: number) => truncateToWidth(text, Math.max(1, width), "…");
const firstLine = (text: string) => safeText(text.split("\n").find((line) => line.trim()) ?? "").replace(/^#+\s*/, "").trim();
const where = (at: Range) => `${at.path}:${at.start_line}${at.end_line > at.start_line ? `–${at.end_line}` : ""}`;
/** Code blocks keep their own indentation, so copying them gives back the code as written. */
export const markdownTheme = () => ({ ...getMarkdownTheme(), codeBlockIndent: "" });
export const markdown = (text: string, width: number) => new Markdown(safeText(text), 0, 0, markdownTheme()).render(Math.max(1, width));

/** Cards in reading order: the step's notes, then its question or code, then follow-ups made from the user's questions. */
export function cardsOf(work: Work, step: LessonStep): Card[] {
	const cards: Omit<Card, "n">[] = [], notes = step.notes ?? [];
	const note = (item: LessonNote): Omit<Card, "n"> => ({ id: item.id, kind: "note", title: item.title, note: item, state: "read", ...(item.at ? { at: item.at } : {}), ...(item.from ? { from: item.from } : {}), ...(item.edited ? { edited: true } : {}) });
	cards.push(...notes.filter((item) => !item.from).map(note));
	if (step.check) cards.push({ id: step.check.id, kind: "question", title: firstLine(step.check.text), state: !step.check.attempt ? "todo" : step.check.attempt.correct ? "done" : "missed" });
	if (step.code) {
		const guide = work.notes[step.code.note], last = step.code.attempts.at(-1);
		cards.push({ id: step.code.note, kind: "write", title: guide ? firstLine(guide.text) : "Write the code", ...(guide ? { at: { path: guide.path, start_line: guide.start_line, end_line: guide.end_line } } : {}),
			state: last?.state === "passed" ? "done" : last?.state === "checking" ? "checking" : last?.state === "failed" ? "failed" : "todo" });
	}
	cards.push(...notes.filter((item) => item.from).map(note));
	return cards.map((card, i) => ({ ...card, n: i + 1 }));
}

/** What Learning shows for the selected task: its path, and the step/card the user opened (if they still exist). */
export function lessonOf(c: Pick<Ctx, "s" | "shell" | "ctx">) {
	const { s, shell, ctx } = c, work = shell.work(ctx.cwd), task = shell.selectedTask(ctx.cwd)?.id, journey = journeyFor(work, task);
	const open = s.lesson && s.lesson.task === task ? s.lesson : undefined;
	const stepIndex = journey && open?.step ? journey.steps.findIndex((step) => step.id === open.step) : -1, step = stepIndex >= 0 ? journey!.steps[stepIndex] : undefined;
	const cards = step ? cardsOf(work, step) : [], card = open?.card ? cards.find((item) => item.id === open.card) : undefined;
	return { work, task, journey, step, stepIndex, cards, card };
}
/** The prompt label names the open card, so typing asks about it. */
export function openCard(c: Pick<Ctx, "s" | "shell" | "ctx">): { id: string; label: string } | undefined {
	if (c.s.place !== "learn" || !c.shell.subject || c.shell.entry(c.ctx.cwd)?.kind !== "work") return undefined;
	const { card } = lessonOf(c); return card && { id: card.id, label: `Card ${card.n} · ${truncate(safeText(card.title), 40)}` };
}
/** Where a card points in the editor: a note's code, or the place the user writes. */
export function cardRange(c: Pick<Ctx, "s" | "shell" | "ctx">, id: string): Range | undefined {
	const { work, journey } = lessonOf(c);
	for (const step of journey?.steps ?? []) { const card = cardsOf(work, step).find((item) => item.id === id); if (card) return card.at; }
	return undefined;
}

const KIND = (card: Card, model: boolean) => card.kind === "question" ? model ? "Explain it back" : "Question" : card.kind === "write" ? "You write" : "Note";
const expects = (step: LessonStep, model: boolean) => step.review ? "Try again" : step.expectation === "answer" ? model ? "Explain it back" : "Question" : step.expectation === "code" ? "You write" : "Read";

/** Wider than this a tile's title and its kind drift too far apart to read as one line. */
const TILE = 100;
/** A step or card as a small outlined tile: number and title on the left, what it is on the right, an optional second line.
 * Only keyboard selection is outlined (amber); what is still to do shows by its ▶ and Now says it. One click selects, a second opens. */
function tile(c: Ctx, sheet: Sheet, rows: [string, string][], o: { id: string; indent?: number; act?: () => void }) {
	const { p } = c, on = isOn(c, o.id), indent = o.indent ?? 0, width = Math.max(16, Math.min(TILE, c.w - 2) - indent), inner = width - 4;
	const lines = rows.map(([left, right]) => { const room = Math.max(4, inner - (right ? W(right) + 2 : 0)); return ` ${fitTo(truncate(left, room), room)}${right ? `  ${right}` : ""} `; });
	sheet.add(p.control(lines, width, false, on).map((line) => `${" ".repeat(1 + indent)}${line}`), o.id, on ? o.act : undefined);
	sheet.add([""]);
}

/** The path as step tiles. Steps not written yet can't open. */
export function stepList(c: Ctx, nav: Nav, sheet: Sheet, journey: Journey, work: Work, model: boolean) {
	const { p } = c;
	sheet.add([` ${p.bold(p.fg("text", "Path"))}  ${p.fg("muted", `${Math.min(journey.position, journey.steps.length)} of ${journey.steps.length} done · Enter opens a step`)}`, ""]);
	for (const [i, step] of journey.steps.entries()) {
		const past = i < journey.position, now = i === journey.position, cards = taught(step) ? cardsOf(work, step) : [];
		const question = cards.find((card) => card.kind === "question"), write = cards.find((card) => card.kind === "write"), notes = cards.filter((card) => card.kind === "note").length;
		const glyph = past ? p.fg("success", "✓") : now ? p.fg("accent", "▶") : p.fg("dim", "○"), name = `${i + 1}  ${safeText(step.title)}`;
		const what = past && question ? question.state === "missed" ? p.fg("warning", "✗ check") : p.fg("success", "✓ check") : past && write ? p.fg("success", "✓ code") : p.fg(now ? "text" : "muted", expects(step, model).toLowerCase());
		const right = `${what}${notes ? p.fg("muted", ` · ${notes} ${notes === 1 ? "note" : "notes"}`) : ""}`;
		tile(c, sheet, [[`${glyph} ${now ? p.bold(p.fg("accent", name)) : p.fg(past ? "text" : "muted", name)}`, right]], { id: `lstep:${step.id}`, act: past || now ? () => nav.lesson(step.id) : undefined });
	}
}
const STATE: Record<Card["state"], string> = { todo: "", read: "", done: "✓", missed: "✗", checking: "checking…", failed: "✗ not yet" };
/** A step's cards in reading order; follow-ups sit indented under the card they came from. Selecting one highlights its code in the editor. */
export function cardList(c: Ctx, nav: Nav, sheet: Sheet, step: LessonStep, cards: Card[], model: boolean) {
	const { p } = c;
	if (!cards.length) { sheet.add(wrap(p.fg("dim", "This step's cards appear here as soon as Pair writes them."), c.w - 2).map((line) => ` ${line}`)); return; }
	for (const card of cards) {
		const todo = card.kind !== "note" && (card.state === "todo" || card.state === "failed"), from = card.from ? cards.find((item) => item.id === card.from) : undefined;
		const glyph = card.state === "done" ? p.fg("success", "✓") : card.state === "missed" || card.state === "failed" ? p.fg("warning", "✗") : todo ? p.fg("accent", "▶") : p.fg("muted", "•");
		const word = card.kind === "question" ? model ? "explain" : "question" : card.kind === "write" ? "you write" : "note";
		const right = p.fg(todo ? "text" : "muted", [word, STATE[card.state]].filter(Boolean).join(" "));
		const status = card.kind === "question" ? card.state === "todo" ? "answer here" : card.state === "done" ? "right" : "missed · feedback inside" : card.kind === "write" ? card.state === "todo" ? "to do" : card.state === "done" ? "passed" : STATE[card.state] : "";
		// The second line only says what the right side doesn't: where it points, where it came from, what's left.
		const sub = [card.at && p.fg("accent", `↗ ${where(card.at)}`), from && p.fg("muted", `↳ from your question on card ${from.n}`), ...[status, card.edited && "updated"].filter(Boolean).map((part) => p.fg("muted", part as string))].filter(Boolean).join(p.fg("muted", " · "));
		const title = `${glyph} ${p.fg(card.state === "done" || card.state === "missed" ? "muted" : "text", `${card.n}  ${safeText(card.title)}`)}`;
		tile(c, sheet, [[title, right], ...(sub ? [[`  ${sub}`, ""] as [string, string]] : [])], { id: `card:${card.id}`, indent: card.from ? 4 : 0, act: () => nav.lesson(step.id, card.id) });
	}
}
/** An open card: its whole text (markdown), then what it asks of you: a question's choices or the code you write and its checks. */
export function cardBody(c: Ctx, sheet: Sheet, card: Card, cards: Card[], step: LessonStep, work: Work, model: boolean) {
	const { p, s, shell, ctx } = c, iw = Math.max(16, c.w - 5);
	// Every card's text sits in a framed box named for what it is, like Pair's question prompt.
	const text = (inner: Sheet, markdownText: string, style = (line: string) => line) => inner.add(markdown(markdownText, iw - 1).map((line) => ` ${style(line)}`));
	const from = card.from ? cards.find((item) => item.id === card.from) : undefined;
	const about = [card.at && where(card.at), from && `from your question on card ${from.n}`, card.edited && "updated"].filter(Boolean).join(" · ");
	if (about) sheet.add([` ${p.fg("dim", about)}`, ""]);
	if (card.note) { const inner = new Sheet(); text(inner, card.note.body); panel(c, sheet, KIND(card, model), inner); }
	if (card.kind === "question" && step.check) {
		// Laid out like Pair's question prompt: the whole question, then one outlined answer per row.
		// After the single attempt the right answer is ticked and the one you picked carries its feedback.
		const check = step.check, attempt = check.attempt, inner = new Sheet();
		text(inner, check.text, (line) => p.bold(line)); inner.add([""]);
		if (attempt) inner.add([` ${p.bold(p.fg(attempt.correct ? "success" : "warning", attempt.correct ? "Right." : "Not quite. The right answer is ticked."))}`, ""]);
		choiceCards({ ...c, w: iw }, inner, check.options.map((option) => {
			const picked = attempt?.choice === option.id;
			return { id: `qopt:${option.id}`, label: `${attempt && picked && !attempt.correct ? "✗ Your answer: " : ""}${option.text}`,
				selected: attempt ? option.id === check.correct : s.lesson?.choice === option.id, ...(picked ? { description: option.feedback } : {}),
				...(attempt ? {} : { act: () => {
					// The choice keeps the authority it was made under; a later Plan, profile or task change makes Submit refuse it.
					if (s.lesson) Object.assign(s.lesson, { choice: option.id, target: shell.lessonTarget(ctx.cwd, lessonOf(c).journey!.revision, step.id, check.id) });
				} }) };
		}), 1);
		panel(c, sheet, KIND(card, model), inner);
	}
	if (card.kind === "write" && step.code) {
		// The guidance and the last check's result; its feedback is in the card's conversation, where the user can answer it.
		const guide = work.notes[step.code.note], last = step.code.attempts.at(-1), inner = new Sheet();
		if (guide) text(inner, guide.text);
		if (last) {
			inner.add([...(inner.lines.length ? [""] : []), ` ${p.bold(p.fg(last.state === "passed" ? "success" : last.state === "checking" ? "accent" : "warning", last.state === "passed" ? "✓ Check passed" : last.state === "checking" ? "Checking…" : "✗ Not yet"))}`]);
		}
		if (guide && !guide.done && guide.baselines && last?.state !== "checking") {
			// Compared with what the model last saw: the guidance's baselines, or the last check's snapshot of the same guidance.
			const since = last && ["failed", "passed"].includes(last.state) && last.guidance === guidanceVersion(guide) ? "the last check" : "the guidance";
			const against = since === "the last check" ? Object.fromEntries(Object.entries(last!.snapshot).map(([path, source]) => [path, source.digest])) : guide.baselines;
			const edited = shell.editedSince(ctx.cwd, against);
			if (edited?.length) inner.add(["", ...wrap(p.fg("accent", safeText(`You changed ${edited.join(", ")} since ${since}.`)), iw - 1).map((line) => ` ${line}`)]);
		} else shell.unwatch();
		if (inner.lines.length) panel(c, sheet, KIND(card, model), inner);
	}
}
