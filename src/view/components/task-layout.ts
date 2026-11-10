/** One page per task: a step bar, the task's cards and one conversation. Work and Learning history stay separate in storage
 * (they carry different permissions) but are shown together in time order. */
import { DIVIDER, SPIN, W, fitTo, rule, safeText, wrap } from "../theme/paint.ts";
import { liveActivity } from "../conversation/activity.ts";
import { truncateToWidth } from "@earendil-works/pi-tui";
import { Sheet, chips, section } from "./sheet.ts";
import { conversation, EMPTY, pane, speakerColors } from "../conversation/conversation.ts";
import { paletteFor } from "../theme/palette.ts";
import { cardPanel, cardRail, groupsOf } from "../pages/work/cards.ts";
import { changesPanel } from "../pages/work/changes.ts";
import { subjectOf, type Ctx, type Nav, type Rect } from "../shell/state.ts";
import { scrollKey } from "../shell/navigation.ts";

/** What the step bar shows: where the task is and the actions that move it on. The first label is the main one. */
export type Step = { title: string; lines: string[]; labels: string[]; keys?: Record<string, string>; act: (label: string) => void };
/** The footer: clicks and keys only, never the arrow keys' cursor. */
export type Actions = { labels: string[]; keys?: Record<string, string>; act: (label: string) => void };
export type Mode = "work" | "learn";
const truncate = (text: string, width: number) => truncateToWidth(text, Math.max(1, width), "…");
/** Below this an open conversation takes the page instead of sitting beside it. */
export const WIDE = 96;

/** What the left lane shows instead of the task's cards (Learning's steps, a step's cards or one card), and which card's
 * conversation the chat lane shows: a card id for its thread, null for everything outside cards. */
export type Content = { title?: string; sub?: string; /** Styled progress shown after `sub`, e.g. the path's dots. */ meter?: string; body: (left: Ctx, sheet: Sheet) => void; card?: string | null; chat?: string;
	/** A step's card list, drawn left of the open card; `folded` draws it as a rail of numbers. */ list?: (into: Ctx, sheet: Sheet, folded: boolean) => void };

/** A step's page: its card list, the open card, and the card's conversation. [ folds the list to a rail of numbers and ] the
 * conversation to a rail of message blocks; what doesn't fit folds on its own, the list first, then the card. */
const LIST = { min: 26, max: 36 }, RAIL = 5, CARD = 44, TALK = { min: 34, max: 56 };
export type Panels = { list: "open" | "rail"; card: boolean; talk: boolean; listW: number; talkW: number };
export function panels(c: Pick<Ctx, "s" | "w">, talk = c.s.learnChat ?? false): Panels {
	const { w, s } = c, listW = Math.min(LIST.max, Math.max(LIST.min, Math.floor(w * 0.28))), talkW = Math.min(TALK.max, Math.max(TALK.min, Math.floor(w * 0.32)));
	const room = (list: number) => list + 2 + CARD + (talk ? talkW + 3 : 6);
	return { list: !s.foldCards && w >= room(listW) ? "open" : "rail", card: !talk || w >= room(RAIL), talk, listW, talkW };
}
/** The top line of a conversation: its title, if it has one, and a red ] that folds or opens it (an amber ● when Pair replied
 * since it was last open). Open or folded, the ] sits in the screen's last column. */
export function talkToggle(c: Ctx, nav: Nav, width: number, unread: boolean, title?: string): { line: string; rect: Rect } {
	const { p } = c, at = Math.max(0, width - 2);
	const line = `${fitTo(title ? section(c, title) : "", at)}${unread ? p.fg("warning", "●") : " "}${p.bold(p.fg("key", "]"))}`;
	return { line, rect: { id: "fold:talk", x: at, y: 0, w: 2, h: 1, region: "page", mouseOnly: true, act: () => nav.fold("talk") } };
}
/** An open conversation that ] folds: the toggle line stays put above the messages. */
export function openTalk(c: Ctx, nav: Nav, homes: string[], width: number, card: string | null, title?: string, empty?: string): Sheet {
	const sheet = conversation(c, nav, homes, width, card, empty), toggle = talkToggle(c, nav, width, false, title);
	unseen(c, homes, card, true);
	sheet.sticky = [toggle.line, ...(title ? [""] : [])]; sheet.stickyRects = [toggle.rect]; sheet.chat = true; sheet.bottom = true;
	return sheet;
}
/** A folded conversation: each message a block of its speaker's colour on the rows it fills when open (`width` wide, scrolled
 * to `at`), with the open conversation's ] on top. No scrollbar; a click or ] opens it again. Any page's conversation folds
 * this way: a step's, the Steps page's, a Plan's and a Plan task's. */
export function talkRail(c: Ctx, nav: Nav, homes: string[], card: string | null, width: number, at: { top?: number; end?: number }, title?: boolean): Sheet {
	const { p, shell, ctx } = c, sheet = new Sheet(), unread = unseen(c, homes, card, false);
	sheet.area = "talkrail";
	sheet.fit = (height) => {
		const rows = Math.max(0, height - 1 - (title ? 1 : 0)), talk = conversation(c, nav, homes, width, card);
		const last = Math.max(0, talk.lines.length - rows), first = at.top === undefined || at.top === at.end ? last : Math.min(at.top, last);
		const said = new Map(homes.flatMap((home) => shell.page(ctx.cwd, home)).map((item) => [item.id, item])), palette = paletteFor(c.t);
		const cells: (typeof palette.card | undefined)[] = Array(rows).fill(undefined);
		for (const rect of talk.rects) {
			if (!rect.message || rect.id === EMPTY) continue;
			const item = rect.id.startsWith("talk:") ? said.get(rect.id.slice(5)) : undefined, colors = item ? speakerColors(c, item) : undefined;
			for (let y = Math.max(rect.y, first); y < Math.min(rect.y + rect.h, first + rows); y++) cells[y - first] = colors ? y === rect.y ? colors.bg : colors.body : palette.card;
		}
		// The rail's line runs up to the ] row, level with a list's [; a reply you haven't seen marks the ] with ● after it.
		const edge = p.fg("borderMuted", DIVIDER), toggle = `${edge}${unread ? p.fg("warning", "●") : " "}${p.bold(p.fg("key", "]"))}`;
		sheet.lines = []; sheet.rects = [];
		sheet.add([toggle, ...(title ? [edge] : []), ...cells.map((color) => `${edge}${color ? p.active ? c.t.style("  ", { bg: color }) : p.fg("dim", "▒▒") : "  "}`)]);
		sheet.place("fold:talk", 0, 0, 3, height, () => nav.fold("talk")); sheet.rects.at(-1)!.mouseOnly = true;
	};
	return sheet;
}
/** Whether a conversation (a card's, or a page's outside cards) has a reply newer than the last time it was open; one seen for the
 * first time has none. */
function unseen(c: Ctx, homes: string[], card: string | null, open: boolean): boolean {
	const { s, shell, ctx } = c, key = card ?? `${shell.subject}:${homes.join("+")}`;
	const items = homes.flatMap((home) => shell.page(ctx.cwd, home)).filter((item) => !item.check && (item.card ?? item.scope?.card ?? item.scope?.workCard ?? null) === card);
	const newest = Math.max(0, ...items.map((item) => item.time)), seen = (s.seenTalk ??= {});
	if (open || seen[key] === undefined) { seen[key] = newest; return false; }
	return items.some((item) => item.who === "Model" && item.time > seen[key]);
}

/** Whether a Learning page shows its conversation: the user's Show/Hide choice once made, else only a wide card does. */
export const conversationShown = (c: Pick<Ctx, "s" | "w">, card: boolean) => c.s.learnChat ?? (card && c.w >= WIDE);
/** Whether Work's card panel is open: the user's ] once pressed, else only where it fits beside the conversation. */
export const workPanel = (c: Pick<Ctx, "s" | "w">) => c.s.workPanel ?? c.w >= WIDE;
export function taskView(c: Ctx, nav: Nav, mode: Mode, step: Step, footer: Actions, content?: Content): Sheet {
	const { p, w, s, shell, ctx } = c, entry = subjectOf(c)!, task = entry.onPlan ? shell.selectedTask(ctx.cwd) : undefined;
	// Learning folds its conversation with ] as the user last chose (by default only a wide card shows its thread).
	// A step's page lays out its list, card and conversation by what fits (see panels).
	const wide = w >= WIDE, folds = content?.list ? panels(c) : undefined, hidden = folds ? !folds.talk : !!content && !conversationShown(c, content.card != null);
	const layout = folds ? folds.card ? "cards" : "chat" : !content ? "work" : hidden ? "folded" : wide ? "split" : "chat";
	const railW = folds ? folds.list === "open" ? folds.listW : RAIL : 0;
	// Work's card panel: open beside the conversation where both fit, else in its place; folded, a rail at the right edge.
	const panelW = Math.min(44, Math.max(30, Math.floor(w * 0.34))), panel = layout === "work" ? workPanel(c) ? w - panelW - 2 >= 40 ? "side" : "page" : "rail" : undefined;
	const lw = layout === "cards" ? folds!.talk ? w - 3 - folds!.talkW : w - 6 : layout === "split" ? Math.floor(w * 0.6) : layout === "folded" ? w - 6
		: panel === "side" ? w - panelW - 2 : panel === "rail" ? w - 4 : w, left = { ...c, w: lw }, sheet = new Sheet();
	const homes = mode === "learn" ? ["learn", "work"] : ["work", "learn"];
	const title = content?.title ?? (task ? `Task ${task.id} · ${task.name}` : entry.title);
	const where = content?.sub ?? (mode === "learn" ? "Learning · prompts teach, practise and check" : entry.profile?.driver === "model" ? "Work · the model changes the code" : "Work · you write, the model guides");
	const meter = content?.meter && W(content.meter) + 13 <= lw ? content.meter : "";
	const head = [` ${p.bold(p.fg("text", truncate(safeText(title), lw - 2)))}`, ` ${p.fg("muted", truncate(where, lw - 2 - (meter ? W(meter) + 3 : 0)))}${meter ? `   ${meter}` : ""}`, ""];
	// Separate "Now:" and its buttons from the content with the same muted dashed style as the lane dividers.
	const bar = new Sheet(), inner = { ...left, w: lw - 1 }, now = `${p.bold(p.fg("accent", `${step.title}:`))} `;
	if (step.lines.length || step.labels.length) {
		bar.add([p.fg("borderMuted", rule(lw))]); if (hidden) bar.add(activity(c, homes, lw - 2));
		if (step.lines.length) bar.add(wrap(step.lines.join(" "), inner.w - 2 - W(now)).map((part, i) => ` ${i ? " ".repeat(W(now)) : now}${part}`));
		if (step.labels.length) chips(inner, bar, step.labels, step.act, { id: "step", keys: step.keys, reserved: ["n", "a", "l", "r", "t", "v"] });
		// The actions panel stays above the footer; an empty step leaves no dock or divider.
		sheet.aboveFooter = bar;
	}
	const card = content ? content.card ?? null : null, body = content?.body ?? (() => undefined);
	// Learning's conversation (a card's, or the Steps page's) opens and folds with ].
	const talkTitle = folds ? undefined : content?.chat ?? "Conversation";
	const talkAt = (open: boolean) => open ? { top: s.scroll[scrollKey(c, "side")], end: s.scroll[`${scrollKey(c, "side")}:end`] } : {};
	if (folds) {
		const rail = new Sheet(); content!.list!({ ...c, w: railW }, rail, folds.list === "rail"); sheet.rail = rail; sheet.railW = railW;
		if (layout === "cards") {
			sheet.head = head; body({ ...c, w: lw - railW - 2 }, sheet); sheet.split = lw;
			if (folds.talk) sheet.side = openTalk(c, nav, homes, folds.talkW, card);
			else {
				// Folded, its blocks sit where the open conversation's messages would: beside the card, or (too narrow for both) in its place.
				const open = panels(c, true), at = open.card ? talkAt(true) : s.talkScroll?.card === card ? s.talkScroll! : {};
				sheet.side = talkRail(c, nav, homes, card, open.card ? open.talkW : w - RAIL - 3, at);
			}
		} else {
			// Too narrow for card and conversation side by side: the card folds and its conversation takes the room.
			const width = w - railW - 3, talk = openTalk(c, nav, homes, width, card);
			sheet.head = head.slice(0, 1); sheet.sticky = talk.sticky; sheet.stickyRects = talk.stickyRects;
			sheet.add(talk.lines); sheet.take(talk, 0, 0, width); sheet.bottom = true; sheet.chat = true;
		}
	} else if (layout === "folded") {
		sheet.add(head); body(left, sheet); sheet.split = lw;
		sheet.side = talkRail(c, nav, homes, card, wide ? w - Math.floor(w * 0.6) - 3 : w, talkAt(wide), true);
	} else if (layout === "split") {
		sheet.add(head); body(left, sheet);
		const side = content ? openTalk(c, nav, homes, w - lw - 3, card, talkTitle) : pane(c, nav, homes, w - lw - 3, card); side.bottom = true; sheet.side = side; sheet.split = lw;
	} else if (content) {
		const talk = openTalk(c, nav, homes, w, card, talkTitle);
		sheet.head = head.slice(0, 1); sheet.sticky = talk.sticky; sheet.stickyRects = talk.stickyRects;
		sheet.add(talk.lines); sheet.take(talk, 0, 0, w); sheet.bottom = true; sheet.chat = true;
	} else {
		// Work: the conversation on the left; on the right, behind ], one item for each request that left cards on the code.
		// Folded, the items stay a rail of their colours; where the panel can't sit beside the conversation it takes the page.
		const groups = groupsOf(c), changes = mode === "work" && shell.settings(ctx.cwd).driver === "model";
		if (panel === "page") {
			const list = changes ? changesPanel(c, nav, w - 2, true) : cardPanel(c, nav, w - 2, groups);
			sheet.head = head; sheet.area = list.area; sheet.sticky = list.sticky; sheet.stickyRects = list.stickyRects; sheet.add(list.lines); sheet.take(list, 0, 0, w - 2);
		} else {
			const chat = conversation(c, nav, homes, lw, null, "Talk about this task here. Cards Pair leaves on the code collect on the right, behind ].", mode === "work");
			sheet.head = head; sheet.virtual = chat.virtual; sheet.add(chat.lines); sheet.take(chat, 0, 0, lw); sheet.bottom = true; sheet.chat = true; sheet.split = lw;
			sheet.side = panel === "side" ? changes ? changesPanel(c, nav, panelW) : cardPanel(c, nav, panelW, groups) : cardRail(c, nav, groups);
		}
	}
	// A page opens on its topmost box (a step, card or answer) in view, since a card may reopen scrolled down; else the main button.
	const top = layout === "chat" ? 0 : s.scroll[scrollKey(c)] ?? 0, shownBox = sheet.rects.find((rect) => !rect.mouseOnly && rect.y >= top)?.id ?? (top ? undefined : sheet.rects[0]?.id);
	// A step's page starts on the open card in its list.
	if (!s.sel[s.place]) s.sel[s.place] = folds && content?.card ? `${mode === "work" ? "wcard" : "card"}:${content.card}` : (folds ? undefined : shownBox) ?? (step.labels.length ? `step:${step.labels[0]}` : undefined);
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
	if (!lines.length && last && (last.interruption || last.severity)) lines.push(p.fg("warning", safeText(`Stopped: ${last.text.split("\n")[0]}`)), p.fg("muted", "Open the conversation with ] to see what happened and ask Pair to carry on."));
	return lines.flatMap((line) => wrap(line, w - 1).map((part) => ` ${part}`)).concat(lines.length ? [""] : []);
}
