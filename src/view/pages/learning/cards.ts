/** Learning as cards: a task's path is a list of steps, a step is a list of cards (Read cards, its question, the code you write),
 * and a card opens on its own screen with its own conversation. Cards are read from the saved path; nothing here saves. */
import { getMarkdownTheme } from "@earendil-works/pi-coding-agent";
import { Markdown, truncateToWidth } from "@earendil-works/pi-tui";
import { journeyFor, taught, type Journey, type LessonCard, type Step as LessonStep } from "../../../core/learning/lesson.ts";
import { guidanceVersion } from "../../../core/learning/code.ts";
import type { Work } from "../../../core/work/work.ts";
import { SPIN, W, fitTo, safeText, wrap } from "../../theme/paint.ts";
import { Sheet, choiceCards } from "../../components/sheet.ts";
import { isOn, type Ctx, type Nav } from "../../shell/state.ts";

export type Range = { path: string; start_line: number; end_line: number };
export type StepCard = { id: string; n: number; kind: "read" | "question" | "write"; title: string; at?: Range; from?: string; edited?: boolean; lesson?: LessonCard;
	/** todo: still blocks the step · read: a Read card (never blocks) · done: answered right or passed · missed: answered wrong · checking/failed: code. */
	state: "todo" | "read" | "done" | "missed" | "checking" | "failed" };
const truncate = (text: string, width: number) => truncateToWidth(text, Math.max(1, width), "…");
/** Plain-text clipping for labels that leave the screen (prompt label, session data): no terminal codes. */
const clip = (text: string, length: number) => [...text].length > length ? `${[...text].slice(0, length - 1).join("").trimEnd()}…` : text;
const firstLine = (text: string) => safeText(text.split("\n").find((line) => line.trim()) ?? "").replace(/^#+\s*/, "").trim();
const where = (at: Range) => `${at.path}:${at.start_line}${at.end_line > at.start_line ? `–${at.end_line}` : ""}`;
/** Where a card points, short: the file's name and lines. */
export const spot = (at: Range) => `${at.path.split("/").at(-1)}:${at.start_line}${at.end_line > at.start_line ? `–${at.end_line}` : ""}`;
/** What a card is, in the words Pair uses everywhere: Read (an explanation), Code (pinned on lines), Question (Explain it back when
 * the model drives), You write (the code you write), Change (what the model changed, in Work). */
export type CardName = "Read" | "Code" | "Question" | "Explain it back" | "You write" | "Change";
export const cardName = (card: Pick<StepCard, "kind" | "at">, model: boolean): CardName =>
	card.kind === "question" ? model ? "Explain it back" : "Question" : card.kind === "write" ? "You write" : card.at ? "Code" : "Read";
/** Code blocks keep their own indentation, so copying them gives back the code as written. */
export const markdownTheme = () => ({ ...getMarkdownTheme(), codeBlockIndent: "" });
export const markdown = (text: string, width: number) => new Markdown(safeText(text), 0, 0, markdownTheme()).render(Math.max(1, width));

/** Cards in reading order: the step's Read cards, then its question or code, then follow-ups made from the user's questions. */
export function cardsOf(work: Work, step: LessonStep): StepCard[] {
	const cards: Omit<StepCard, "n">[] = [], reads = step.cards ?? [];
	const read = (item: LessonCard): Omit<StepCard, "n"> => ({ id: item.id, kind: "read", title: item.title, lesson: item, state: "read", ...(item.at ? { at: item.at } : {}), ...(item.from ? { from: item.from } : {}), ...(item.edited ? { edited: true } : {}) });
	cards.push(...reads.filter((item) => !item.from).map(read));
	if (step.check) cards.push({ id: step.check.id, kind: "question", title: firstLine(step.check.text), state: !step.check.attempt ? "todo" : step.check.attempt.correct ? "done" : "missed" });
	if (step.code) {
		const guide = work.cards[step.code.card], last = step.code.attempts.at(-1);
		cards.push({ id: step.code.card, kind: "write", title: guide ? firstLine(guide.text) : "Write the code", ...(guide ? { at: { path: guide.path, start_line: guide.start_line, end_line: guide.end_line } } : {}),
			state: last?.state === "passed" ? "done" : last?.state === "checking" ? "checking" : last?.state === "failed" ? "failed" : "todo" });
	}
	cards.push(...reads.filter((item) => item.from).map(read));
	return cards.map((card, i) => ({ ...card, n: i + 1 }));
}

/** What Learning shows for the selected task: its path, and the step/card the user opened (if they still exist). */
export function lessonOf(c: Pick<Ctx, "s" | "shell" | "ctx">) {
	const { s, shell, ctx } = c, work = shell.work(ctx.cwd), task = shell.selectedTask(ctx.cwd)?.id, journey = journeyFor(work, task);
	const open = s.lesson && s.lesson.task === task ? s.lesson : undefined;
	const stepIndex = journey && open?.step ? journey.steps.findIndex((step) => step.id === open.step) : -1, step = stepIndex >= 0 ? journey!.steps[stepIndex] : undefined;
	const cards = step ? cardsOf(work, step) : [];
	// A step opened before Pair wrote its cards opens on its first card once they arrive.
	if (open?.step && step && !open.card && cards.length) { open.card = startCard(c, cards, stepIndex < journey!.position)!.id; c.shell.markRead(c.ctx.cwd, [open.card]); }
	const card = open?.card ? cards.find((item) => item.id === open.card) : undefined;
	return { work, task, journey, step, stepIndex, cards, card };
}
/** The prompt label names the open card, so typing asks about it. */
export function openCard(c: Pick<Ctx, "s" | "shell" | "ctx">): { id: string; label: string } | undefined {
	if (c.s.place !== "learn" || !c.shell.subject || c.shell.entry(c.ctx.cwd)?.kind !== "work") return undefined;
	const { card } = lessonOf(c); return card && { id: card.id, label: `Card ${card.n} · ${clip(safeText(card.title), 40)}` };
}
/** Where a card points in the editor: a Read card's code, or the place the user writes. */
export function cardRange(c: Pick<Ctx, "s" | "shell" | "ctx">, id: string): Range | undefined {
	const { work, journey } = lessonOf(c);
	for (const step of journey?.steps ?? []) { const card = cardsOf(work, step).find((item) => item.id === id); if (card) return card.at; }
	return undefined;
}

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
/** A step whose cards, and its question or code card, are all saved. */
const ready = (step: LessonStep) => taught(step) && (step.expectation !== "answer" || !!step.check) && (step.expectation !== "code" || !!step.code);
/** `writing`: Pair is writing the current step now, so it spins until its cards are saved. */
export function stepList(c: Ctx, nav: Nav, sheet: Sheet, journey: Journey, work: Work, model: boolean, writing = false) {
	const { p } = c;
	// Progress as on a step's page: green ● done, ◆ the step you're on, ○ later.
	const dots = journey.steps.map((_, i) => i < journey.position ? p.fg("success", "●") : i === journey.position ? p.fg("accent", "◆") : p.fg("dim", "○")).join(" ");
	sheet.add([` ${p.bold(p.fg("pageHeading", "Path"))}  ${p.fg("muted", `${Math.min(journey.position, journey.steps.length)} of ${journey.steps.length} done`)}   ${dots}`, ""]);
	for (const [i, step] of journey.steps.entries()) {
		const past = i < journey.position, now = i === journey.position, cards = taught(step) ? cardsOf(work, step) : [];
		const question = cards.find((card) => card.kind === "question"), write = cards.find((card) => card.kind === "write");
		const reads = cards.filter((card) => card.kind === "read" && !card.at).length, codes = cards.filter((card) => card.kind === "read" && card.at).length;
		const spin = now && writing && !ready(step);
		const glyph = past ? p.fg("success", "✓") : spin ? p.fg("warning", SPIN[c.s.frame % 10]) : now ? p.fg("accent", "▶") : p.fg("dim", "○"), name = `${i + 1}  ${safeText(step.title)}`;
		// What the step holds, as its cards are named: `2 read · ✓ question`, `3 code · you write`.
		const ask = question ? cardName(question, model).toLowerCase() : write ? "you write" : step.expectation === "read" ? "" : expects(step, model).toLowerCase();
		const what = spin ? p.fg("warning", "writing…") : !ask ? "" : past && question ? question.state === "missed" ? p.fg("warning", `✗ ${ask}`) : p.fg("success", `✓ ${ask}`) : past && write ? p.fg("success", `✓ ${ask}`) : p.fg(now ? "text" : "muted", ask);
		const held = [reads && `${reads} read`, codes && `${codes} code`].filter(Boolean).join(" · ");
		const right = [held && p.fg("muted", held), what || (!held ? p.fg(now ? "text" : "muted", expects(step, model).toLowerCase()) : "")].filter(Boolean).join(p.fg("muted", " · "));
		tile(c, sheet, [[`${glyph} ${now ? p.bold(p.fg("accent", name)) : p.fg(past ? "text" : "muted", name)}`, right]], { id: `lstep:${step.id}`, act: past || now ? () => nav.lesson(step.id) : undefined });
	}
}
const STATE: Record<StepCard["state"], string> = { todo: "", read: "", done: "✓", missed: "✗", checking: "checking…", failed: "✗ not yet" };
/** The card a step opens on: the first Read card not read yet or the question/code still to do, else the first card. */
export function startCard(c: Pick<Ctx, "shell" | "ctx">, cards: StepCard[], finished: boolean): StepCard | undefined {
	const read = c.shell.readCards(c.ctx.cwd);
	return finished ? cards[0] : cards.find((card) => card.kind === "read" ? !read.has(card.id) : card.state === "todo" || card.state === "failed") ?? cards[0];
}
/** A step's cards as a column left of the open card, in reading order; follow-ups sit indented under the card they came from.
 * ↑↓ or a click opens a card, which highlights its code in the editor (a light preview there); Enter or a click on the open card
 * opens that file for real, as Edit file does; on an unanswered question it focuses the inline answers.
 * A red [ folds the column to a rail of card numbers. */
export function cardColumn(c: Ctx, nav: Nav, sheet: Sheet, step: LessonStep, cards: StepCard[], open: string | undefined, model: boolean, folded: boolean, finished = false) {
	const { p, s } = c, w = Math.max(3, c.w), key = p.bold(p.fg("key", "[")), read = c.shell.readCards(c.ctx.cwd);
	sheet.sticky = [folded ? ` ${key}` : `${fitTo(` ${p.bold(p.fg("pageHeading", "Cards"))}`, w - 2)}${key}`, ""];
	sheet.stickyRects = [{ id: "fold:cards", x: folded ? 1 : w - 2, y: 0, w: 1, h: 1, region: "page", mouseOnly: true, act: () => nav.fold("cards") }];
	if (!cards.length) { if (!folded) sheet.add(wrap(p.fg("dim", "This step's cards appear here as soon as Pair writes them."), w - 2).map((line) => ` ${line}`)); return; }
	for (const card of cards) {
		const todo = card.kind !== "read" && (card.state === "todo" || card.state === "failed"), id = `card:${card.id}`, here = card.id === open, on = isOn(c, id);
		const glyph = card.state === "done" ? p.fg("success", "✓") : card.state === "missed" || card.state === "failed" ? p.fg("warning", "✗") : todo ? p.fg("accent", "▶") : p.fg(finished || read.has(card.id) ? "success" : "muted", "•");
		// The open card is marked blue; the keyboard's place amber, as everywhere.
		const mark = on ? p.fg("controlFocus", "▌") : here ? p.fg("muted", "▌") : " ", number = p.fg(here ? "text" : "muted", String(card.n));
		const act = () => here && card.at ? void c.shell.editAt(card.at).catch(nav.error)
			: here && card.kind === "question" && card.state === "todo" && !finished ? nav.lessonChoice?.() : nav.lesson(step.id, card.id);
		if (folded) { sheet.add([`${mark}${glyph} ${number}`], id, act); sheet.rects.at(-1)!.current = here; sheet.add([""]); continue; }
		const indent = card.from ? 2 : 0, room = Math.max(4, w - 7 - indent), tone = here ? "text" : card.state === "done" || card.state === "missed" ? "muted" : "text";
		const title = wrap(safeText(card.title), room).slice(0, 2), word = cardName(card, model);
		const meta = [card.from ? "↳ " : "", word, STATE[card.state] ? ` ${STATE[card.state]}` : "", card.at ? ` · ${spot(card.at)}` : "", card.edited ? " · updated" : ""].join("");
		const lead = `${" ".repeat(indent)}${glyph} ${number}${card.n < 10 ? " " : ""} `, hang = " ".repeat(W(lead));
		sheet.add([
			...title.map((line, i) => `${mark}${i ? hang : lead}${here ? p.bold(p.fg(tone, line)) : p.fg(tone, line)}`),
			`${mark}${hang}${p.fg("dim", truncate(meta, room))}`,
		], id, act);
		sheet.rects.at(-1)!.current = here;
		sheet.add([""]);
	}
}
/** An open card: its text, inline question or result, or the code you write and its checks. */
export function cardBody(c: Ctx, sheet: Sheet, card: StepCard, cards: StepCard[], step: LessonStep, work: Work, model: boolean, nav: Nav) {
	const { p, shell, ctx } = c, iw = Math.max(16, c.w - 2);
	const text = (inner: Sheet, markdownText: string, style = (line: string) => line) => inner.add(markdown(markdownText, iw).map((line) => ` ${style(line)}`));
	const gap = () => { if (sheet.lines.length && sheet.lines.at(-1) !== "") sheet.add([""]); };
	const from = card.from ? cards.find((item) => item.id === card.from) : undefined;
	const about = [card.kind !== "question" && cardName(card, model), card.at && where(card.at), from && `from your question on card ${from.n}`, card.edited && "updated"].filter(Boolean).join(" · ");
	if (about) sheet.add([` ${p.fg("dim", about)}`, ""]);
	if (card.lesson) text(sheet, card.lesson.body);
	if (card.kind === "question" && step.check) {
		const check = step.check, attempt = check.attempt;
		gap(); text(sheet, check.text, (line) => p.bold(line)); sheet.add([""]);
		const answers = new Sheet(), pending = c.s.lessonSubmission?.question === check.id ? c.s.lessonSubmission : undefined;
		if (attempt) sheet.add([` ${p.bold(p.fg(attempt.correct ? "success" : "warning", attempt.correct ? "Right." : "Not quite. The right answer is ticked."))}`, ""]);
		else sheet.add([...wrap(p.fg("dim", pending ? "Saving your answer…" : "→ / Tab focus answers · ↑↓ move · Enter or click to answer · one attempt"), iw).map((line) => ` ${line}`), ""]);
		// The modal's own choice controls, embedded in the card instead of a modal frame.
		choiceCards(c, answers, check.options.map((option) => ({
			id: `qopt:${option.id}`, label: `${attempt && option.id === attempt.choice && option.id !== check.correct ? "✗ Your answer: " : ""}${option.text}`,
			selected: option.id === (attempt ? check.correct : pending?.choice), focused: !attempt && isOn(c, `qopt:${option.id}`),
			...(attempt && attempt.choice === option.id ? { description: option.feedback } : {}), act: () => nav.lessonChoice?.(option.id),
		})), 1);
		// Results stay on the card but cannot be activated or manufacture another attempt.
		if (!attempt) sheet.take(answers, 0, sheet.lines.length, c.w);
		sheet.add(answers.lines);
	}
	if (card.kind === "write" && step.code) {
		// The guidance and the last check's result; its feedback is in the card's conversation, where the user can answer it.
		const guide = work.cards[step.code.card], last = step.code.attempts.at(-1), inner = new Sheet();
		gap(); if (guide) text(inner, guide.text);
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
		sheet.add(inner.lines);
	}
}
