/** Pure projection of legacy saved prose, teaching and checks into direct reading Steps. */
import { getMarkdownTheme } from "@earendil-works/pi-coding-agent";
import { Markdown } from "@earendil-works/pi-tui";
import { cardIds, journeyFor, lessonsOf, type LessonCard, type Step as LessonStep } from "../../../core/learning/lesson.ts";
import { referenceIds, type LearningThread } from "../../../core/learning/subjects.ts";
import type { Card } from "../../../core/work/cards.ts";
import { guidanceVersion } from "../../../core/learning/code.ts";
import type { Work } from "../../../core/work/work.ts";
import { safeText, wrap } from "../../theme/paint.ts";
import { Sheet, choiceCards } from "../../components/sheet.ts";
import { isOn, type Ctx, type Nav } from "../../shell/state.ts";

export type Range = { path: string; start_line: number; end_line: number };
export type StepCard = { id: string; n: number; kind: "read" | "question" | "write"; title: string; at?: Range; from?: string; edited?: boolean; lesson?: LessonCard; reference?: Card;
	/** todo: still blocks the step · read: a Read card (never blocks) · done: answered right or passed · missed: answered wrong · checking/failed: code. */
	state: "todo" | "read" | "done" | "missed" | "checking" | "failed" };
/** Plain-text clipping for labels that leave the screen (prompt label, session data): no terminal codes. */
const clip = (text: string, length: number) => [...text].length > length ? `${[...text].slice(0, length - 1).join("").trimEnd()}…` : text;
const firstLine = (text: string) => safeText(text.split("\n").find((line) => line.trim()) ?? "").replace(/^#+\s*/, "").trim();
/** Use the same project path and inclusive lines in the card list and body. */
export const spot = (at: Range) => `${safeText(at.path)}:${at.start_line}${at.end_line > at.start_line ? `–${at.end_line}` : ""}`;
const where = spot;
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
	// Lesson by lesson once a step has saved lessons; the same order as always for a step taught before.
	const order = cardIds(step);
	return cards.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id)).map((card, i) => ({ ...card, n: i + 1 }));
}

/** Direct reading order, including saved prose and source references; no passage/Card route. */
export function savedCardsOf(work: import("../../../core/work/presentation.ts").WorkView, step: LessonStep): StepCard[] {
	const all = cardsOf(work, step), out: StepCard[] = [];
	for (const passage of lessonsOf(step)) {
		if (passage.body) out.push({ id: `prose:${passage.id}`, n: 0, title: passage.title, kind: "read", state: "read", lesson: { id: `prose:${passage.id}`, title: passage.title, body: passage.body } });
		out.push(...passage.cards.flatMap((id) => all.find((card) => card.id === id) ?? []));
	}
	for (const card of all) if (!out.some((item) => item.id === card.id)) out.push(card);
	const origin = work.origin;
	if (origin) for (const id of referenceIds(origin.record, origin.contextId, step.id)) {
		const card = work.cards[id]; if (card && !out.some((item) => item.id === id)) out.push({ id, n: 0, kind: "read", state: "read", title: firstLine(card.text), at: { path: card.path, start_line: card.start_line, end_line: card.end_line }, reference: card });
	}
	return out.map((item, i) => ({ ...item, n: i + 1 }));
}

/** What Learning shows for the selected task: its path and selected direct Step. */
export function lessonOf(c: Pick<Ctx, "s" | "shell" | "ctx">) {
	const { s, shell, ctx } = c, work = shell.work(ctx.cwd), task = shell.selectedTask(ctx.cwd)?.id, journey = journeyFor(work, task);
	const open = s.lesson && s.lesson.task === task ? s.lesson : undefined;
	const origin = work.origin!, goal = !task && !origin.record.planId && !origin.record.outline?.length;
	const stepIndex = journey && open?.step ? journey.steps.findIndex((step) => step.id === open.step) : goal && !open?.overviewOnly && journey ? Math.min(journey.position, journey.steps.length - 1) : -1;
	const step = journey?.steps[stepIndex], identity = readerIdentity(work, origin.record.contexts[origin.contextId].path?.id, step?.id);
	const selected = open?.readStep ?? open?.card ?? s.readerSteps?.[identity], passages = lessonsOf(step);
	const passage = passages.find((item) => selected === `prose:${item.id}` || !!selected && item.cards.includes(selected)) ?? passages.find((item) => item.id === open?.lesson) ?? passages[0];
	const refs: StepCard[] = step ? referenceIds(origin.record, origin.contextId, step.id).flatMap((id, i) => {
		const pinned = work.cards[id]; return pinned ? [{ id, n: i + 1, kind: "read" as const, title: firstLine(pinned.text), state: "read" as const, at: { path: pinned.path, start_line: pinned.start_line, end_line: pinned.end_line }, reference: pinned }] : [];
	}) : [];
	const all = step ? savedCardsOf(work, step) : [], members = (passage?.cards ?? []).flatMap((id, i) => { const item = all.find((card) => card.id === id); return item ? [{ ...item, n: i + 1 }] : []; });
	const collection = undefined, cards = all;
	const card = cards.find((item) => item.id === selected) ?? cards[0];
	const thread: LearningThread = card && !card.id.startsWith("prose:") ? { card: card.id } : step && (open?.subject === "step" || !passage) ? { stepId: step.id } : passage ? { lesson: passage.id } : {};
	return { work, task, goal, journey, step, stepIndex, passages, passage, refs, members, collection, cards, card, thread };
}
/** Presentation memory is scoped by owner, context, path and Lesson, never by an index. */
export const readerIdentity = (work: import("../../../core/work/presentation.ts").WorkView, path: string | undefined, lesson: string | undefined) => JSON.stringify([work.origin?.record.id, work.origin?.contextId, path, lesson]);
/** The prompt label names the selected Step. */
export function openCard(c: Pick<Ctx, "s" | "shell" | "ctx">): { id: string; label: string } | undefined {
	if (c.s.place !== "learn" || !c.shell.subject || c.shell.entry(c.ctx.cwd)?.kind !== "work") return undefined;
	const { card } = lessonOf(c); return card && !card.id.startsWith("prose:") ? { id: card.id, label: `Step ${card.n} · ${clip(safeText(card.title), 40)}` } : undefined;
}
/** Where a card points in the editor: a Read card's code, or the place the user writes. */
export function cardRange(c: Pick<Ctx, "s" | "shell" | "ctx">, id: string): Range | undefined {
	const { work, journey, refs } = lessonOf(c);
	const ref = refs.find((card) => card.id === id); if (ref) return ref.at;
	for (const step of journey?.steps ?? []) { const card = savedCardsOf(work, step).find((item) => item.id === id); if (card) return card.at; }
	return undefined;
}

/** An open card: its text, inline question or result, or the code you write and its checks. */
export function cardBody(c: Ctx, sheet: Sheet, card: StepCard, cards: StepCard[], step: LessonStep, work: Work, model: boolean, nav: Nav) {
	const { p, shell, ctx } = c, iw = Math.max(16, c.w - 2);
	const text = (inner: Sheet, markdownText: string, style = (line: string) => line) => inner.add(markdown(markdownText, iw).map((line) => ` ${style(line)}`));
	const gap = () => { if (sheet.lines.length && sheet.lines.at(-1) !== "") sheet.add([""]); };
	const from = card.from ? cards.find((item) => item.id === card.from) : undefined;
	const about = [from && `from your question on Step ${from.n}`, card.edited && "updated"].filter(Boolean).join(" · ");
	if (about) sheet.add([` ${p.fg("dim", about)}`, ""]);
	if (card.lesson) text(sheet, card.lesson.body);
	if (card.at) { gap(); sheet.add([` ${p.fg("muted", `↗ ${where(card.at)} · Enter opens the real file`)}`]); }
	if (card.reference) text(sheet, card.reference.text);
	if (card.kind === "question" && step.check) {
		const check = step.check, attempt = check.attempt;
		gap(); text(sheet, check.text, (line) => p.bold(line)); sheet.add([""]);
		const answers = new Sheet(), pending = c.s.lessonSubmission?.question === check.id ? c.s.lessonSubmission : undefined;
		if (attempt) sheet.add([` ${p.bold(p.fg(attempt.correct ? "success" : "warning", attempt.correct ? "Right." : "Not quite. The right answer is ticked."))}`, ""]);
		else sheet.add([...wrap(p.fg("dim", pending ? "Saving your answer…" : "Choose one answer. You have one attempt."), iw).map((line) => ` ${line}`), ""]);
		const editable = step === journeyFor(work, work.selection)?.steps[journeyFor(work, work.selection)!.position];
		// The modal's own choice controls, embedded in the card instead of a modal frame.
		choiceCards(c, answers, check.options.map((option) => ({
			id: `qopt:${option.id}`, label: `${attempt && option.id === attempt.choice && option.id !== check.correct ? "✗ Your answer: " : ""}${option.text}`,
			selected: option.id === (attempt ? check.correct : pending?.choice), focused: !attempt && isOn(c, `qopt:${option.id}`),
			...(attempt && attempt.choice === option.id ? { description: option.feedback } : {}), act: () => nav.lessonChoice?.(option.id),
		})), 1);
		// Results stay on the card but cannot be activated or manufacture another attempt.
		if (!attempt && editable) sheet.take(answers, 0, sheet.lines.length, c.w);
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
