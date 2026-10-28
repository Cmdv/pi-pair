/** The view's bands, aligned page lanes, scrolling and modal compositing. No page owns its own frame. */
import { compositeTuiLine } from "@earendil-works/pi-tui";
import { LOGO, painter, spread, fitTo, height, W, safeText } from "./paint.ts";
import { Sheet, hot } from "./shared.ts";
import { PLACES, PARENT, filterOf, showsItem, listy, isListModal, type Ctx, type Nav, type Rect } from "./state.ts";
import { pageKey, unreadPlace, sendsTo, type At } from "./routing.ts";
import { homePage } from "./home.ts";
import { planPage, taskPage } from "./plan.ts";
import { workPage, notesPage } from "./work.ts";
import { learnPage } from "./learn.ts";
import { talkPage } from "./talk.ts";
import { optionsPage } from "./options.ts";
import { modalCard } from "./modal.ts";
import { scrollKey, scrolling } from "./navigation.ts";

export function atPage(c: Pick<Ctx, "s" | "ctx" | "shell">): At {
	const subject = c.shell.entry(c.ctx.cwd), task = c.s.place === "task" && subject?.onPlan ? c.shell.load(c.ctx.cwd).tasks.find((task) => task.id === c.s.task) : undefined;
	return { place: c.s.place, ...(subject ? { subject } : {}), ...(task ? { task: { id: task.id, name: task.name } } : {}), listing: c.s.listing[c.s.place] };
}
const page = (c: Ctx, nav: Nav) => c.s.place === "home" ? homePage(c, nav) : c.s.place === "plan" ? planPage(c, nav) : c.s.place === "task" ? taskPage(c, nav)
	: c.s.place === "work" ? workPage(c, nav) : c.s.place === "notes" ? notesPage(c, nav) : c.s.place === "learn" ? learnPage(c, nav) : c.s.place === "talk" ? talkPage(c, nav) : optionsPage(c, nav);
export function frame(c: Ctx, nav: Nav, h: number): string[] {
	const actual = c.s;
	if (actual.error) c = { ...c, s: { ...actual, modal: { kind: "choice", title: "Pair error", text: actual.error.text, options: [["Close", () => {}]] }, modalSel: 0, scroll: { ...actual.scroll, modal: actual.error.top, modalChoice: 0, modalTab: -1 } } };
	const { s, t, shell, ctx, w } = c, p = painter(t, !s.modal), pc = { ...c, p, w: Math.max(1, w - 3) }, rects: Rect[] = [];
	if (h < 12 || w < 38) { actual.rects = []; actual.navRects = []; return height([fitTo(`  ${t.fg("accent", t.bold("PAIR"))}  ${t.fg("dim", "Pi needs the room below; the view comes back when it closes")}`, w)], h).map((line) => fitTo(line, w)); }
	if (!s.modal && !c.permissions.count && (s.place === "talk" || s.place === "task" || s.place === "notes" || showsItem(pc))) s.unread.delete(pageKey(s.place, s.task));
	const parts = PLACES.map(([place, label], i) => {
		const selected = s.place === place || PARENT[s.place] === place;
		return { place, text: unreadPlace(s.unread, place) ? p.notice(selected ? `[${label}]` : ` ${label} `) : selected ? p.bold(p.fg("text", `[${label}]`)) : ` ${hot(pc, label, 0, "muted")}${i < PLACES.length - 1 ? " " : ""}` };
	});
	const tabs = parts.map((part) => part.text).join(" ");
	let x = w - 2 - W(tabs);
	for (const part of parts) { rects.push({ id: `tab:${part.place}`, x, y: 0, w: W(part.text), h: 1, region: "place", act: () => nav.visit(part.place) }); x += W(part.text) + 1; }
	const subject = shell.entry(ctx.cwd), run = shell.runs.serving, busy = run?.open || shell.runs.pending.length > 0;
	const context = [p.fg("text", safeText(subject?.title ?? "fresh session")), ...(c.permissions.count ? [t.fg("warning", `⚠ asking · ${safeText(c.permissions.home ?? "Pi")}${c.permissions.count > 1 ? ` · 1 of ${c.permissions.count}` : ""}`)] : s.ask ? [p.fg("warning", `? questions · ${safeText(s.ask.home.label)}`)] : busy ? [p.fg("warning", `working · ${safeText(run?.home.label ?? shell.runs.pending[0]?.home.label ?? "Chat")}`)]
		: [p.fg("muted", subject ? safeText(subject.note) : "nothing chosen yet")]), ...(shell.queue.length ? [p.fg("warning", `${shell.queue.length} queued`)] : [])].join(p.fg("borderMuted", " · "));
	const head = [p.band(spread(`  ${p.grad(LOGO[0], "accent", "success")}`, `${tabs}  `, w), w, "customMessageBg", "selectedBg"), p.band(spread(`  ${p.grad(LOGO[1], "accent", "success")}`, `${context}  `, w), w, "customMessageBg", "selectedBg")];
	const bodyH = h - 3;
	let sheet: Sheet;
	try { sheet = page(pc, nav); } catch (error) { sheet = new Sheet(); sheet.add([` ${p.fg("error", safeText((error as Error).message))}`, "", ` ${p.fg("dim", "h Home · Esc back")}`]); }
	const fullRects: Rect[] = sheet.rects.map((r) => ({ ...r, w: Math.min(r.w, (sheet.side ? sheet.split : pc.w) - r.x) }));
	if (sheet.side) fullRects.push(...sheet.side.rects.map((r) => ({ ...r, x: r.x + sheet.split + 2, lane: "side" as const, w: Math.min(r.w, pc.w - sheet.split - 2) })));
	const selectable = fullRects.filter((r) => r.w > 0);
	if (selectable.length && !selectable.some((r) => r.id === s.sel[s.place])) {
		const order = [...selectable].sort((a, b) => a.y - b.y || a.x - b.x);
		s.sel[s.place] = (sheet.bottom ? order.filter((r) => r.y === order.at(-1)!.y)[0] : order[0]).id;
	}
	const navRects: Rect[] = [];
	const lane = (part: Sheet, name: string, left: number, width: number) => {
		const key = scrollKey(pc, name), chosen = part.rects.find((r) => r.id === s.sel[s.place]), last = Math.max(0, part.lines.length - bodyH);
		const initial = s.scroll[key] === undefined;
		let first = s.scroll[key] ?? (part.bottom ? last : 0);
		if (part.bottom && first === s.scroll[`${key}:end`]) first = last;
		if (s.reveal && chosen) {
			if (chosen.y < first || chosen.y >= first + bodyH) first = chosen.y;
			if (chosen.h < bodyH && chosen.y + chosen.h > first + bodyH) first = chosen.y + chosen.h - bodyH;
		}
		s.scroll[key] = first = Math.max(0, Math.min(first, last)); s.scroll[`${key}:end`] = last; s.scroll[`${key}:left`] = left;
		for (const r of part.rects) {
			const hit: Rect = { ...r, x: r.x + left, y: r.y - first + 2, w: Math.min(r.w, width - r.x), ...(name === "side" ? { lane: "side" } : {}) };
			navRects.push(hit);
			if (r.w === 0 || hit.y < 2 + bodyH && hit.y + r.h > 2) rects.push({ ...hit, y: Math.max(2, hit.y), h: Math.min(hit.y + r.h, 2 + bodyH) - Math.max(2, hit.y) });
		}
		if (s.place === "talk") {
			// Pair owns the offsets; Pi's ScrollView supplies its native activity/auto-hide policy.
			s.chatScrollbar.updateLayout(part.lines.length, bodyH, c.redraw);
			if (initial) { s.chatScrollbar.setScrollbar("hidden"); s.chatScrollbar.scrollToEnd(); }
			s.chatScrollbar.setScrollbar("auto");
			s.chatScrollbar.scrollTo(first);
		}
		if (last) {
			rects.push({ id: `scroll:${name}`, x: left + width, y: 2, w: 1, h: bodyH, region: "page" });
			return scrolling(part.lines, first, bodyH, width + 1, (text) => t.fg("scrollbarThumb", text), (text) => t.fg("scrollbarTrack", text), s.place !== "talk" || s.chatScrollbar.isScrollbarVisible);
		}
		return height(part.lines, bodyH).map((line) => fitTo(line, width) + (sheet.side && name === "main" ? p.fg("borderMuted", "│") : " "));
	};
	let body = lane(sheet, "main", 1, sheet.side ? sheet.split : pc.w);
	if (sheet.side) { const side = lane(sheet.side, "side", sheet.split + 3, pc.w - sheet.split - 2); body = body.map((line, i) => line + " " + side[i]); }
	let out = [...head, ...body.map((line) => ` ${fitTo(line, pc.w + 1)} `)];
	const filter = filterOf(s), keys: [string, string][] = s.modal?.kind === "form" ? [["⇥", "next field"], ["⏎", "next, or create"], ["⇧⏎", "new line"], ["esc", "cancel"]]
		: isListModal(s.modal) ? [["↑↓", "move"], ["←→", "page"], ["f", "filter"], ["esc", "clear/close"]] : s.modal ? [["↑↓", "choose"], ["←→", s.modal.kind === "ask" ? "question" : "page"], ["⏎", "open"], ["esc", "close"]]
		: filter.typing ? [["type", "to filter"], ["⏎", "keep it"], ["esc", "clear"]] : [["←↑↓→", "move"], ["⏎", "open"], ["⇥", "expand"], ["esc", "back"], ...(listy(pc) ? [["f", "filter"] as [string, string]] : []), ["?", "waiting questions"]];
	if (s.modal?.kind !== "keys") s.legend = keys;
	if (s.modal) {
		const mw = Math.max(20, Math.min(isListModal(s.modal) ? 110 : 76, w - 6)), card = modalCard({ ...pc, p: painter(t, true), w }, mw, h - 3);
		const ch = Math.min(card.lines.length, h - 3), selected = s.modal.kind === "form" ? s.modal.field : s.modalSel, tab = s.modal.kind === "ask" ? s.modal.tab : -1;
		const choice = card.rects.find((r) => r.id === (s.modal!.kind === "form" && selected < 2 ? `field:${selected}` : `opt:${s.modalSel}`)), last = Math.max(0, card.lines.length - ch);
		if (tab !== s.scroll.modalTab) { s.scroll.modal = 0; delete s.scroll.modalChoice; }
		let top = s.scroll.modal ?? 0;
		if (s.scroll.modalChoice !== undefined && selected !== s.scroll.modalChoice && choice) {
			if (choice.y < top || choice.y >= top + ch) top = choice.y;
			if (choice.h < ch && choice.y + choice.h > top + ch) top = choice.y + choice.h - ch;
		}
		s.scroll.modal = top = Math.max(0, Math.min(top, last)); s.scroll["modal:end"] = last;
		s.scroll.modalChoice = selected; s.scroll.modalTab = tab;
		const drawW = mw + (last ? 1 : 0), lines = last ? scrolling(card.lines, top, ch, drawW, (text) => t.fg("scrollbarThumb", text), (text) => t.fg("scrollbarTrack", text)) : card.lines;
		const row = Math.max(1, Math.floor((h - 1 - ch) / 2)), col = Math.floor((w - drawW) / 2);
		out = out.map((line, i) => i >= row && i < row + ch ? compositeTuiLine(line, lines[i - row], col, drawW, w) : line);
		for (const r of card.rects) if (r.y >= top && r.y < top + ch) rects.push({ ...r, x: r.x + col, y: r.y - top + row, region: "modal" });
		if (last) rects.push({ id: "modal-scroll", x: col + mw, y: row, w: 1, h: ch, region: "modal" });
	}
	actual.rects = rects; actual.navRects = navRects; actual.reveal = false;
	if (actual.error) { actual.error.top = s.scroll.modal ?? 0; actual.error.end = s.scroll["modal:end"] ?? 0; }
	const to = safeText(sendsTo(atPage(c), ctx.ui.getEditorText(), s.pending?.label)), verb = busy || shell.queue.length ? "queues for" : "sends to", tone = busy ? "warning" : "accent";
	const label = s.prompt ? `${t.bg("selectedBg", t.fg(tone, t.bold(` ⏎ ${verb} `)))}${t.bg("selectedBg", t.fg("text", `${to} `))}` : ` ${t.fg(tone, `⏎ ${verb}`)} ${t.fg("text", to)}`;
	const hint = c.permissions.compatibility && !s.prompt && !s.modal ? t.fg("warning", "⚠ extension tools unavailable · o Options") : s.prompt ? t.fg("dim", "Shift+Esc back to Pair") : s.modal && s.modal.kind !== "keys" || filter.typing ? keys.map(([key, value]) => `${t.fg("accent", key)} ${t.fg("muted", value)}`).join("  ") : `${t.fg("muted", "i prompt · ")}${t.bold(t.fg("error", "k"))}${t.fg("muted", "eys")}`;
	out.push(p.band(spread(label, `${hint}  `, w), w, "customMessageBg", "selectedBg"));
	return out.map((line) => fitTo(line, w));
}
