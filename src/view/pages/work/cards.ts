/** Work's cards: each request that left cards on the code is one item beside the conversation; opening one shows its cards
 * the way a Learning step does, each with its own conversation. Learning's own You write cards stay in Learning. */
import { getLanguageFromPath, highlightCode } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import type { Card, Chunk } from "../../../core/work/cards.ts";
import { DIVIDER, fitTo, safeText, wrap } from "../../theme/paint.ts";
import { Sheet } from "../../components/sheet.ts";
import { markdown } from "../learning/cards.ts";
import { paletteFor } from "../../theme/palette.ts";
import { talkToggle, type Actions, type Content, type Step } from "../../components/task-layout.ts";
import { isOn, subjectOf, type Ctx, type Nav } from "../../shell/state.ts";

/** Where a card sits in the code. */
export const cardAt = (card: Pick<Card, "path" | "start_line" | "end_line">) => `${safeText(card.path)}:${card.start_line}${card.end_line === card.start_line ? "" : `–${card.end_line}`}`;
/** The open Work task's cards. */
export const workCardsOf = (c: Pick<Ctx, "s" | "ctx" | "shell">) => c.shell.subject ? Object.values(c.shell.work(c.ctx.cwd).cards).filter((card) => !c.shell.selection || !subjectOf(c)?.onPlan || card.task === c.shell.selection) : [];
/** The code a card was left on, as it was saved. */
export function savedCode(c: Ctx, code: Chunk, width: number): string[] {
	const tone = (line: string) => c.p.active ? line : c.p.fg("dim", stripTerminalSequences(line));
	return [c.p.fg("muted", `Saved code · ${cardAt(code)}`), ...(code.text === undefined ? wrap(c.p.fg("muted", `Unavailable: ${safeText(code.unavailable ?? "unknown")}`), width)
		: highlightCode(safeText(code.text), getLanguageFromPath(code.path)).flatMap((line, i) => wrap(`${c.p.fg("dim", `${code.start_line + i} `)}${tone(line)}`, width)))];
}

export type WorkCardName = "Code" | "You write" | "Change";
export type WorkCard = { id: string; n: number; name: WorkCardName; pinned: Card; done: boolean; time?: number };
export type CardGroup = { id: string; title: string; time?: number; cards: WorkCard[]; done: number };

const NAME: Record<Card["kind"], WorkCardName> = { explain: "Code", guidance: "You write", change: "Change" };
const clock = (time: number) => new Date(time).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const firstLine = (text: string) => safeText(text).split("\n").map((line) => line.replace(/^[#>*\-\s]+/, "").trim()).find(Boolean) ?? "";

/** A card is done once read, except You write, which is done when you mark it or its check passes. */
export const cardDone = (card: Card, read: Set<string>) => !!card.done || card.kind !== "guidance" && read.has(card.id);

/** Cards grouped by the request that left them, newest request first; cards from before requests were recorded come last. */
export function groupsOf(c: Pick<Ctx, "s" | "ctx" | "shell">): CardGroup[] {
	if (!c.shell.subject) return [];
	const work = c.shell.work(c.ctx.cwd), read = c.shell.readCards(c.ctx.cwd);
	const lesson = new Set(Object.values(work.lesson?.paths ?? {}).flatMap((path) => path?.steps.flatMap((step) => step.code ? [step.code.card] : []) ?? []));
	const times = new Map<string, number>();
	for (const entry of work.history ?? []) if (entry.kind === "card" && entry.workCard && !times.has(entry.workCard)) times.set(entry.workCard, entry.time);
	const groups = new Map<string, CardGroup>();
	for (const card of workCardsOf(c)) {
		if (lesson.has(card.id)) continue;
		const id = card.group === undefined ? "earlier" : String(card.group), time = times.get(card.id);
		const group = groups.get(id) ?? { id, title: card.group === undefined ? "Earlier cards" : "", cards: [], done: 0 };
		if (!group.title && card.prompt) group.title = card.prompt;
		if (time !== undefined) group.time = Math.max(group.time ?? 0, time);
		group.cards.push({ id: card.id, n: 0, name: NAME[card.kind], pinned: card, done: cardDone(card, read), ...(time === undefined ? {} : { time }) });
		groups.set(id, group);
	}
	for (const group of groups.values()) {
		if (!group.title) group.title = `Request ${group.id}`;
		group.cards.sort((a, b) => (a.time ?? 0) - (b.time ?? 0));
		group.cards.forEach((card, i) => { card.n = i + 1; });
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
/** The open group and card, if the group still exists. */
export function openGroup(c: Pick<Ctx, "s" | "ctx" | "shell">): { group: CardGroup; card?: WorkCard } | undefined {
	const open = c.s.workCards; if (!open) return undefined;
	const group = groupsOf(c).find((item) => item.id === open.group); if (!group) return undefined;
	return { group, card: group.cards.find((card) => card.id === open.card) ?? group.cards[0] };
}
/** The card a prompt asks about, for the prompt's label and the conversation's home. */
export function openWorkCard(c: Pick<Ctx, "s" | "ctx" | "shell">): { id: string; label: string } | undefined {
	const card = openGroup(c)?.card; if (!card) return undefined;
	const title = firstLine(card.pinned.text);
	return { id: card.id, label: `Card ${card.n} · ${title.length > 40 ? `${title.slice(0, 39)}…` : title}` };
}
/** The panel right of the conversation: one item per request, built like a message. A coloured header says what is
 * left (yellow while any card is to do, green once all are done), a tinted body holds the request and a pip per card. */
export function cardPanel(c: Ctx, nav: Nav, width: number, groups: CardGroup[]): Sheet {
	const { p } = c, sheet = new Sheet(), toggle = talkToggle(c, nav, width, false, "Cards");
	sheet.sticky = [toggle.line, ""]; sheet.stickyRects = [toggle.rect];
	if (!groups.length) {
		sheet.add(wrap(p.fg("muted", "Cards Pair leaves on the code appear here, one item for each request. Open one to read its cards and ask about them."), width - 3).map((line) => ` ${line}`));
		return sheet;
	}
	const inner = Math.max(8, width - 3);
	for (const group of groups) {
		const id = `cgroup:${group.id}`, on = isOn(c, id), tone = groupTone(c, group), n = group.cards.length, all = group.done === n;
		const mark = on ? p.fg("controlFocus", "▌") : " ";
		const row = (text: string, bg: typeof tone.bg) => p.active ? `${c.t.style("▐", { fg: bg })}${p.surface(fitTo(text, inner), inner, bg)}` : `${p.fg("dim", "│")}${fitTo(text, inner)}`;
		const time = group.time ? clock(group.time) : "", status = all ? "✓ All done" : `● ${n - group.done} to do`;
		const head = `${fitTo(` ${p.bold(status)}`, Math.max(1, inner - time.length - 1))}${time} `;
		const lines = wrap(safeText(group.title), inner - 2), title = lines.slice(0, 2);
		if (lines.length > 2) title[1] = `${fitTo(title[1], inner - 4).trimEnd()}…`;
		const pips = n <= inner - 12 ? group.cards.map((card) => card.done ? c.t.style("■", { fg: tone.edge }) : p.fg("dim", "□")).join("") : "";
		const count = p.fg("muted", `${group.done} of ${n} done`);
		sheet.add([row(p.active ? c.t.style(head, { fg: tone.fg }) : head, tone.bg), row("", tone.body), ...title.map((line) => row(` ${p.fg("text", line)}`, tone.body)),
			row(` ${pips ? `${pips}  ` : ""}${count}`, tone.body), row("", tone.body)].map((line) => `${mark}${line}`), id, () => nav.cards(group.id));
		sheet.add([""]);
	}
	return sheet;
}
/** The folded panel: a rail of the items' colours, so what is left to do still shows. */
export function cardRail(c: Ctx, nav: Nav, groups: CardGroup[]): Sheet {
	const { p } = c, sheet = new Sheet();
	sheet.area = "talkrail";
	sheet.fit = (height) => {
		const edge = p.fg("pageBorder", DIVIDER), rows: string[] = [`${edge} ${p.bold(p.fg("key", "]"))}`, edge];
		for (const group of groups) {
			const tone = groupTone(c, group), cell = p.active ? c.t.style("  ", { bg: tone.bg }) : p.fg(group.done === group.cards.length ? "success" : "warning", "▒▒");
			if (rows.length + 2 > height) break;
			rows.push(`${edge}${cell}`, `${edge}${cell}`, edge);
		}
		while (rows.length < height) rows.push(edge);
		sheet.lines = []; sheet.rects = [];
		sheet.add(rows);
		sheet.place("fold:talk", 0, 0, 3, height, () => nav.fold("talk")); sheet.rects.at(-1)!.mouseOnly = true;
	};
	return sheet;
}
/** An open group's cards as a column left of the open card. */
export function cardColumn(c: Ctx, nav: Nav, sheet: Sheet, group: CardGroup, open: string | undefined, folded: boolean) {
	const { p } = c, w = Math.max(3, c.w), key = p.bold(p.fg("key", "["));
	sheet.sticky = [folded ? ` ${key}` : `${fitTo(` ${p.bold(p.fg("pageHeading", "Cards"))}`, w - 2)}${key}`, ""];
	sheet.stickyRects = [{ id: "fold:cards", x: folded ? 1 : w - 2, y: 0, w: 1, h: 1, region: "page", mouseOnly: true, act: () => nav.fold("cards") }];
	for (const card of group.cards) {
		const id = `wcard:${card.id}`, on = isOn(c, id), here = card.id === open;
		const mark = on ? p.fg("controlFocus", "▌") : here ? p.fg("muted", "▌") : " ";
		const glyph = card.done ? p.fg("success", "✓") : card.name === "You write" ? p.fg("accent", "▶") : p.fg("muted", "•");
		const act = () => here ? void c.shell.editAt({ path: card.pinned.path, start_line: card.pinned.start_line, end_line: card.pinned.end_line }).catch(nav.error) : nav.cards(group.id, card.id);
		if (folded) { sheet.add([`${mark}${glyph} ${card.n}`, ""], id, act); sheet.rects.at(-1)!.current = here; continue; }
		const title = wrap(firstLine(card.pinned.text) || card.name, w - 7).slice(0, 2);
		const lines = title.map((line, i) => `${mark}${i ? "    " : `${glyph} ${String(card.n).padEnd(2)}`}${here ? p.bold(line) : line}`);
		lines.push(`${mark}    ${p.fg("dim", `${card.name} · ${cardAt(card.pinned)}`)}`);
		sheet.add([...lines, ""], id, act); sheet.rects.at(-1)!.current = here;
	}
}
/** The open card: where it is, its text and the code it was left on. */
export function cardBody(c: Ctx, sheet: Sheet, card: WorkCard) {
	const { p } = c, w = Math.max(16, c.w - 2);
	sheet.add([` ${p.fg("dim", [card.name, cardAt(card.pinned), ...(card.done ? ["done"] : [])].join(" · "))}`, ""]);
	// A card's opening heading is its title in the list and above; the body starts after it.
	const text = safeText(card.pinned.text).replace(/^\s*#{1,6}\s+[^\n]*\n+/, "");
	sheet.add(markdown(text, w).map((line) => ` ${line}`));
	sheet.add([""]);
	sheet.add(savedCode(c, card.pinned.code, w).map((line) => ` ${line}`));
}
/** A request's cards page: its list, the open card and that card's conversation, as a Learning step shows them. */
export function cardsView(c: Ctx, nav: Nav): { step: Step; content: Content; footer: Actions } | undefined {
	const open = openGroup(c); if (!open?.card) return undefined;
	const { p, ctx } = c, { group, card } = open, at = group.cards.indexOf(card), before = group.cards[at - 1], after = group.cards[at + 1];
	const range = { path: card.pinned.path, start_line: card.pinned.start_line, end_line: card.pinned.end_line };
	const dots = group.cards.map((item) => item.id === card.id ? p.fg("accent", "◆") : item.done ? p.fg("success", "●") : p.fg("dim", "○")).join("");
	const then = after ? "then Next card." : "Esc goes back to the conversation.";
	const [lines, labels]: [string[], string[]] = card.name === "You write"
		? card.pinned.done ? [["Choose Reopen if there is more to write here."], ["Reopen"]]
			: [["Write the code it describes and save, then have Pair check it, or mark it done yourself. Ask below if you are stuck."], ["Check my changes", "Mark done"]]
		: card.name === "Change" ? [[`Review the change, ask about it below, ${then}`], []]
		: [[`Read it, ask about it below, ${then}`], []];
	const busy = !ctx.isIdle() || !!c.shell.runs.serving?.open || c.shell.runs.pending.some((run) => run.open) || c.shell.queue.length > 0;
	const step: Step = { title: "Next", lines: lines.map((line) => p.fg("text", line)), labels, disabled: busy ? labels : [], keys: { "Check my changes": "c", "Mark done": "m" },
		act: (label) => nav.workCard(label === "Mark done" ? "Done" : label, card.id) };
	const content: Content = { title: group.title, sub: meta(group), meter: dots, card: card.id,
		list: (into, sheet, folded) => cardColumn(into, nav, sheet, group, card.id, folded),
		body: (left, sheet) => { sheet.add([` ${p.bold(p.fg("pageHeading", safeText(`${card.n}  ${firstLine(card.pinned.text) || card.name}`)))}`, ""]); cardBody(left, sheet, card); } };
	const footer: Actions = { labels: ["Previous card", "Next card", "Edit file", "Back"], disabled: [...(!before ? ["Previous card"] : []), ...(!after ? ["Next card"] : [])],
		keys: { Back: ctx.isIdle() ? "esc" : "b", "Previous card": "<", "Next card": ">", "Edit file": "enter" },
		act: (label) => label === "Back" ? void nav.back() : label === "Previous card" ? nav.cards(group.id, before!.id) : label === "Next card" ? nav.cards(group.id, after!.id)
			: void c.shell.editAt(range).catch(nav.error) };
	return { step, content, footer };
}
