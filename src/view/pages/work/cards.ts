/** Work's cards: each Build interval lists the cards it made, and one Cards reader shows a collection of them — numbered
 * titles beside the chosen card, with that card's own chat on the right. Learning's own You write cards stay in Learning. */
import { getLanguageFromPath, highlightCode } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import type { Card, Chunk } from "../../../core/work/cards.ts";
import { historyFor } from "../../../core/work/history.ts";
import { changeGroups, type ReviewGroup } from "../../../app/reviews.ts";
import { fitTo, safeText, W, wrap } from "../../theme/paint.ts";
import { Sheet } from "../../components/sheet.ts";
import { codePanel } from "../../components/code-panel.ts";
import { questionSplit } from "../../components/question-pane.ts";
import { centreFocused } from "../../components/workspace-layout.ts";
import { markdown } from "../learning/cards.ts";
import { paletteFor } from "../../theme/palette.ts";
import { type Actions, type Content, type Step } from "../../components/task-layout.ts";
import { actualShell } from "../../shell/presentation.ts";
import { scrollKey } from "../../shell/navigation.ts";
import { isOn, subjectOf, type Ctx, type Nav } from "../../shell/state.ts";

/** Where a card sits in the code. */
export const cardAt = (card: Pick<Card, "path" | "start_line" | "end_line">) => `${safeText(card.path)}:${card.start_line}${card.end_line === card.start_line ? "" : `–${card.end_line}`}`;
/** The open Work task's cards. */
export const workCardsOf = (c: Pick<Ctx, "s" | "ctx" | "shell">) => c.shell.subject ? Object.values(c.shell.work(c.ctx.cwd).cards).filter((card) => !c.shell.selection || !subjectOf(c)?.onPlan || card.task === c.shell.selection) : [];
/** The code a card was left on, as it was saved. */
export function savedCode(c: Ctx, code: Chunk, width: number): string[] {
	const tone = (line: string) => c.p.active ? line : c.p.fg("dim", stripTerminalSequences(line));
	return [c.p.fg("muted", "Saved code"), ...codePanel(c.p, code.path, width, (inner) => code.text === undefined ? wrap(c.p.fg("muted", `Unavailable: ${safeText(code.unavailable ?? "unknown")}`), inner)
		: highlightCode(safeText(code.text), getLanguageFromPath(code.path)).flatMap((line, i) => wrap(`${c.p.fg("dim", `${code.start_line + i} `)}${tone(line)}`, inner)))];
}

export type WorkCardName = "Code" | "You write" | "Change";
/** N is the card's place in the collection being shown, newest first. */
export type WorkCard = { id: string; n: number; name: WorkCardName; title: string; pinned: Card; done: boolean; time?: number; learning?: boolean };
/** The cards one request left, for the conversation's note of what that request made. */
export type CardGroup = { id: string; title: string; time?: number; cards: WorkCard[]; done: number };
/** One page of the Interval panel: a recorded interval (CARDS undefined when it was saved before intervals listed their cards),
 * or the cards made before intervals recorded them. */
export type IntervalPage = { id: string; group?: ReviewGroup; cards?: WorkCard[] };
/** The Interval panel's page for cards no recorded interval lists. */
export const EARLIER = "earlier";

const NAME: Record<Card["kind"], WorkCardName> = { explain: "Code", guidance: "You write", change: "Change" };
export const clock = (time: number) => new Date(time).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const firstLine = (text: string) => safeText(text).split("\n").map((line) => line.replace(/^[#>*\-\s]+/, "").trim()).find(Boolean) ?? "";

/** A card is done once read, except You write, which is done when you mark it or its check passes. */
export const cardDone = (card: Card, read: Set<string>) => !!card.done || card.kind !== "guidance" && read.has(card.id);

/** The open task's Work cards by id, with when each was made. A lesson's code cards stay in Learning. */
function madeCards(c: Pick<Ctx, "s" | "ctx" | "shell">): Map<string, WorkCard> {
	const cards = new Map<string, WorkCard>();
	if (!c.shell.subject) return cards;
	const work = c.shell.work(c.ctx.cwd), read = c.shell.readCards(c.ctx.cwd);
	const lesson = new Set(Object.values(work.lesson?.paths ?? {}).flatMap((path) => path?.steps.flatMap((step) => step.code ? [step.code.card] : []) ?? []));
	const made = new Map<string, { time: number; learning: boolean }>();
	for (const entry of work.history ?? []) if (entry.kind === "card" && entry.workCard && !made.has(entry.workCard)) made.set(entry.workCard, { time: entry.time, learning: entry.channel === "learn" });
	for (const card of workCardsOf(c)) {
		if (lesson.has(card.id)) continue;
		const at = made.get(card.id);
		cards.set(card.id, { id: card.id, n: 0, name: NAME[card.kind], title: firstLine(card.text) || NAME[card.kind], pinned: card, done: cardDone(card, read),
			...(at ? { time: at.time, ...(at.learning ? { learning: true } : {}) } : {}) });
	}
	return cards;
}
/** Number a collection's cards in the order shown. */
const numbered = (cards: WorkCard[]) => cards.map((card, i) => ({ ...card, n: i + 1 }));
const newest = (a: WorkCard, b: WorkCard) => (b.time ?? 0) - (a.time ?? 0);

/** Cards grouped by the request that left them, newest request first; cards from before requests were recorded come last. */
export function groupsOf(c: Pick<Ctx, "s" | "ctx" | "shell">): CardGroup[] {
	const groups = new Map<string, CardGroup>();
	for (const card of madeCards(c).values()) {
		const id = card.pinned.group === undefined ? "earlier" : String(card.pinned.group);
		const group = groups.get(id) ?? { id, title: card.pinned.group === undefined ? "Earlier cards" : "", cards: [], done: 0 };
		if (!group.title && card.pinned.prompt) group.title = card.pinned.prompt;
		if (card.time !== undefined) group.time = Math.max(group.time ?? 0, card.time);
		group.cards.push(card); groups.set(id, group);
	}
	for (const group of groups.values()) {
		if (!group.title) group.title = `Request ${group.id}`;
		group.cards = numbered(group.cards.sort((a, b) => (a.time ?? 0) - (b.time ?? 0)));
		group.done = group.cards.filter((card) => card.done).length;
	}
	return [...groups.values()].sort((a, b) => a.id === "earlier" ? 1 : b.id === "earlier" ? -1 : Number(b.id) - Number(a.id));
}
export const meta = (group: CardGroup) => {
	const n = group.cards.length, count = `${n} ${n === 1 ? "card" : "cards"}`;
	return [group.done === n ? `✓ ${count} · all done` : `${count} · ${group.done} of ${n} done`, ...(group.time ? [clock(group.time)] : [])].join(" · ");
};
/** Yellow while any card is still to do, green once all are done. */
export function groupTone(c: Pick<Ctx, "t">, group: CardGroup) {
	const palette = paletteFor(c.t);
	return group.done === group.cards.length ? palette.you : palette.warning;
}

/** The open task's Build intervals, oldest first, each with the new cards it recorded (newest first). Cards no interval lists
 * — made before intervals recorded their cards — form one page before the first; learning's cards and lessons' code cards
 * belong to Learning. Membership is read as saved, never matched by time, path or order. */
export function intervalPages(c: Pick<Ctx, "s" | "ctx" | "shell">): IntervalPage[] {
	if (!c.shell.subject) return [];
	const groups = changeGroups(c.shell.reviewBatches(c.ctx.cwd), historyFor(c.shell.work(c.ctx.cwd), "work", c.shell.selectedTask(c.ctx.cwd)?.id));
	const cards = madeCards(c), listed = new Set(groups.flatMap((group) => group.batch?.cards ?? []));
	const pages = groups.map((group): IntervalPage => ({ id: group.id, group,
		...(group.batch?.cards ? { cards: numbered(group.batch.cards.flatMap((id) => cards.get(id) ?? []).reverse()) } : {}) }));
	const earlier = [...cards.values()].filter((card) => !listed.has(card.id) && !card.learning).sort(newest);
	return earlier.length ? [{ id: EARLIER, cards: numbered(earlier) }, ...pages] : pages;
}
/** The page the Interval panel shows: the one chosen, else the latest. */
export const selectedPage = (c: Pick<Ctx, "s" | "ctx" | "shell">, pages = intervalPages(c)) => pages.find((page) => page.id === c.s.changesSelected) ?? pages.at(-1);
/** A collection the Cards reader can show: a page's cards, or a single card reached from elsewhere (`card:ID`). */
export function collectionOf(c: Pick<Ctx, "s" | "ctx" | "shell">, id: string): { id: string; cards: WorkCard[] } | undefined {
	if (id.startsWith("card:")) { const card = madeCards(c).get(id.slice(5)); return card ? { id, cards: numbered([card]) } : undefined; }
	const page = intervalPages(c).find((item) => item.id === id);
	return page?.cards?.length ? { id, cards: page.cards } : undefined;
}
/** The interval (or earlier page) holding CARD, else the card on its own. */
export function collectionFor(c: Pick<Ctx, "s" | "ctx" | "shell">, card: string): { id: string; cards: WorkCard[] } | undefined {
	const page = intervalPages(c).find((item) => item.cards?.some((entry) => entry.id === card));
	return page?.cards ? { id: page.id, cards: page.cards } : collectionOf(c, `card:${card}`);
}
/** The open reader's collection and card, if the collection still exists. */
export function openReader(c: Pick<Ctx, "s" | "ctx" | "shell">): { id: string; cards: WorkCard[]; card: WorkCard } | undefined {
	const open = c.s.workCards; if (!open) return undefined;
	const found = collectionOf(c, open.group); if (!found) return undefined;
	return { ...found, card: found.cards.find((card) => card.id === open.card) ?? found.cards[0] };
}
/** The card a prompt asks about, for the prompt's label and the conversation's home. */
export function openWorkCard(c: Pick<Ctx, "s" | "ctx" | "shell">): { id: string; label: string } | undefined {
	const card = openReader(c)?.card; if (!card) return undefined;
	return { id: card.id, label: `Work card ${card.n} · ${card.title.length > 40 ? `${card.title.slice(0, 39)}…` : card.title}` };
}
/** The reader's centre: numbered titles on the left, the chosen card beside them. The titles stay level with the top of
 * what is shown, so a long card scrolls past them; NOTES (what to do with this card) follow the card. */
function readerBody(c: Ctx, nav: Nav, sheet: Sheet, id: string, cards: WorkCard[], card: WorkCard, notes: string[]) {
	const { p } = c, { list, detail } = questionSplit(Math.max(24, c.w)), focused = centreFocused(c), palette = paletteFor(c.t);
	const text = safeText(card.pinned.text).replace(/^\s*#{1,6}\s+[^\n]*\n+/, "");
	const body = [p.fg("dim", [card.name, cardAt(card.pinned), ...(card.done ? ["done"] : [])].join(" · ")), "", ...markdown(text, detail), "",
		...savedCode(c, card.pinned.code, detail), ...(notes.length ? ["", ...wrap(notes.join(" "), detail)] : [])];
	const total = Math.max(body.length, cards.length), top = c.s.scroll[scrollKey(c)] ?? 0, from = Math.max(0, Math.min(top, total - cards.length));
	const range = { path: card.pinned.path, start_line: card.pinned.start_line, end_line: card.pinned.end_line };
	for (let row = 0; row < total; row++) {
		const item = cards[row - from], here = item?.id === card.id;
		let cell = " ".repeat(list);
		if (item) {
			const number = `${item.n} `, title = here ? p.bold(p.fg("text", item.title)) : p.fg("muted", item.title);
			cell = fitTo(`${p.fg(here && focused ? "controlFocus" : "dim", here ? p.bold(number) : number)}${fitTo(title, Math.max(1, list - W(number)))}`, list);
			if (here && p.active) cell = p.surface(cell, list, palette.focus);
		}
		sheet.add([`${cell} ${p.fg("borderMuted", "│")} ${fitTo(body[row] ?? "", detail)}`]);
		if (!item) continue;
		// Enter on the chosen title opens its file; a click only chooses.
		const pick = () => nav.cards(id, item.id);
		sheet.place(`wcard:${item.id}`, sheet.lines.length - 1, 0, list, 1, here ? () => void c.shell.editAt(range).catch(nav.error) : pick, pick);
		sheet.rects.at(-1)!.current = here;
	}
}
/** The Cards reader: the collection's numbered titles and the chosen card, its chat beside them, Activity below. */
export function cardsView(c: Ctx, nav: Nav): { step: Step; content: Content; footer: Actions } | undefined {
	const open = openReader(c); if (!open) return undefined;
	const { p, ctx } = c, { id, cards, card } = open, at = cards.indexOf(card);
	const range = { path: card.pinned.path, start_line: card.pinned.start_line, end_line: card.pinned.end_line };
	const [notes, labels]: [string[], string[]] = card.name === "You write"
		? card.pinned.done ? [["Continue writing if there is more to do here."], ["Reopen"]]
			: [["Write and save the code, then choose Check my changes or Done writing. Ask in this card's chat if you are stuck."], ["Check my changes", "Mark done"]]
		: [[], []];
	const busy = !ctx.isIdle() || !!c.shell.runs.serving?.open || c.shell.runs.pending.some((run) => run.open) || c.shell.queue.length > 0;
	const checkReason = actualShell(c.shell).editor.unavailable("buffer_state");
	const step: Step = { title: "Cards", lines: [], labels, reasons: { "Check my changes": checkReason }, disabled: labels.filter((label) => busy || label === "Check my changes" && !!checkReason), keys: { "Check my changes": "c", "Mark done": "m" },
		act: (label) => nav.workCard(label === "Mark done" ? "Done" : label, card.id) };
	const content: Content = { title: "Work cards", card: card.id,
		reader: { at, total: cards.length, pick: (i) => { const next = cards[i]; if (next) nav.cards(id, next.id); }, chat: { title: `Work card ${card.n} chat`, card: card.id, label: card.title } },
		body: (left, sheet) => readerBody(left, nav, sheet, id, cards, card, notes.map((line) => p.fg("text", line))) };
	// Only a card linked to a file offers Edit file.
	const linked = !!card.pinned.path;
	const footer: Actions = { labels: linked ? ["Edit file"] : [], reserve: [...(cards.some((item) => item.name === "You write") ? ["Check my changes", "Mark done", "Reopen"] : []), ...(linked ? ["Edit file"] : [])],
		keys: { "Edit file": "enter" }, act: () => void c.shell.editAt(range).catch(nav.error) };
	return { step, content, footer };
}
