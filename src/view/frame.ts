/** The view's bands, aligned page lanes, scrolling and modal compositing. No page owns its own frame. */
import { compositeTuiLine, sliceByColumn, truncateToWidth } from "@earendil-works/pi-tui";
import { LOGO, painter, spread, fitTo, height, W, safeText } from "./paint.ts";
import { CHAT_TEXT_INSET, Sheet, hot } from "./shared.ts";
import { lessonOf, openCard } from "./lesson-cards.ts";
import { PLACES, PARENT, filterOf, showsItem, listy, chatPage, workDetail, isListModal, subjectOf, ownsView, routeOf, type Ctx, type Nav, type Rect } from "./state.ts";
import { pageKey, unreadPlace, type At } from "./routing.ts";
import { homePage } from "./home.ts";
import { planPage, taskPage } from "./plan.ts";
import { workPage } from "./work.ts";
import { notesPage, notesOf } from "./notes.ts";
import { learnPage } from "./learn.ts";
import { talkPage } from "./talk.ts";
import { modalCard } from "./modal.ts";
import { scrollbar, scrollKey, scrolling } from "./navigation.ts";
import { displayTitle, loadPlan, painting } from "../core/runtime-store.ts";
import { paletteFor } from "./palette.ts";

export function atPage(c: Pick<Ctx, "s" | "ctx" | "shell">): At {
	const subject = subjectOf(c), route = routeOf(c), task = subject?.planId ? c.s.place === "task" ? loadPlan(c.ctx.cwd, subject.planId).tasks.find((task) => task.id === c.s.task)
		: ownsView(c) && (c.s.place === "work" && c.s.workTask || c.s.place === "learn" || c.s.place === "notes") ? c.shell.selectedTask(c.ctx.cwd) : undefined : undefined;
	const overview = c.s.place === "work" && subject?.kind === "work" && subject.onPlan && !c.s.workTask;
	const card = ownsView(c) && c.s.place === "learn" ? openCard(c) : undefined;
	return { place: c.s.place, ...(subject ? { subject } : {}), ...(route?.kind === "work" ? { contextId: route.contextId } : {}), preview: !ownsView(c), ...(task ? { task: { id: task.id, name: task.name } } : {}), listing: c.s.listing[c.s.place] || overview, ...(card ? { card } : {}) };
}
/** One plain page heading below the logo, not another coloured header band. */
function breadcrumb(c: Ctx, width: number): string {
	const { s } = c, at = atPage(c), subject = subjectOf(c), root = s.place === "plan" || s.place === "task" ? "Plans" : PLACES.find(([place]) => place === (PARENT[s.place] ?? s.place))?.[1] ?? "Home";
	// Learning shows how deep you are: the Work's tasks, this task's steps, a step, a card.
	const lesson = s.place === "learn" && showsItem(c) && ownsView(c) ? lessonOf(c) : undefined, tasks = subject?.onPlan ? ["Tasks"] : [];
	const leaves = lesson ? [...tasks, "Steps", ...(lesson.step ? [`Step ${lesson.stepIndex + 1}`] : []), ...(lesson.card ? [`Card ${lesson.card.n}`] : [])]
		: s.place === "learn" ? ["Learning"] : s.place === "notes" ? [s.notesMode === "all" ? "All notes" : "Open notes"] : at.task ? s.place === "work" ? [...tasks, `Task ${at.task.id}`] : [`Task ${at.task.id}`]
		: s.place === "work" && showsItem(c) && subject?.onPlan ? ["Tasks"] : [];
	const title = subject && (showsItem(c) || s.place === "notes" || s.place === "task")
		? safeText(s.place === "plan" || s.place === "task" ? subject.title : displayTitle(subject)) : undefined;
	const ends = [root, ...leaves], room = width - W(ends.join(" › ")) - 3;
	const parts = title && room >= 7 ? [root, truncateToWidth(title, s.place === "plan" || s.place === "task" ? room : Math.min(18, room), "..."), ...leaves] : ends;
	// Too narrow: keep the deepest parts, they say where you are.
	for (let from = 0; from < parts.length; from++) { const path = parts.slice(from).join(" › "); if (W(path) <= width) return path; }
	return truncateToWidth(parts.at(-1) ?? root, width, "...");
}
const page = (c: Ctx, nav: Nav) => c.s.place === "home" ? homePage(c, nav) : c.s.place === "plan" ? planPage(c, nav) : c.s.place === "task" ? taskPage(c, nav)
	: c.s.place === "work" ? workPage(c, nav) : c.s.place === "notes" ? notesPage(c, nav) : c.s.place === "learn" ? learnPage(c, nav) : c.s.place === "talk" ? talkPage(c) : homePage(c, nav);
/** Pages ask for the Work, Plan and lesson many times per frame; they all share one read of the saved workspace. */
export const frame = (c: Ctx, nav: Nav, h: number, native?: string[]): string[] => painting(() => draw(c, nav, h, native));
function draw(c: Ctx, nav: Nav, h: number, native?: string[]): string[] {
	const actual = c.s;
	actual.chatSelection = undefined;
	if (actual.error) c = { ...c, s: { ...actual, modal: { kind: "choice", title: "Pair error", text: actual.error.text, options: [["Close", () => {}]] }, modalSel: 0, scroll: { ...actual.scroll, modal: actual.error.top, modalChoice: 0, modalTab: -1 } } };
	const { s, t, shell, ctx, w } = c, showBreadcrumb = s.place !== "home", planHeading = s.place === "task" || s.place === "plan" && showsItem(c), headerH = showBreadcrumb ? planHeading ? 4 : 3 : 2;
	const footerH = s.place === "talk" && s.nativeChat && !s.modal && !filterOf(s).typing ? 0 : 1, pageH = h - headerH - footerH;
	const p = painter(t, !s.modal), pc = { ...c, p, w: Math.max(1, w - (chatPage(c) ? 0 : 3)), h: Math.max(1, pageH) }, rects: Rect[] = [];
	if (h < 12 || w < 38) { actual.rects = []; actual.navRects = []; return height([fitTo(`  ${t.fg("accent", t.bold("PAIR"))}  ${t.fg("dim", "Pi needs the room below; the view comes back when it closes")}`, w)], h).map((line) => fitTo(line, w)); }
	if (!s.modal && !c.permissions.count && (s.place === "talk" || ownsView(pc) && (s.place === "task" || s.place === "notes" || showsItem(pc) && (s.place !== "work" || workDetail(pc))))) s.unread.delete(pageKey(s.place, s.task));
	const pages = PLACES.filter(([place]) => place !== "options");
	const parts = pages.map(([place, label], i) => {
		const selected = s.place === place || PARENT[s.place] === place;
		return { place, text: unreadPlace(s.unread, place) ? p.notice(selected ? `[${label}]` : ` ${label} `) : selected ? p.bold(p.fg("text", `[${label}]`)) : ` ${hot(pc, label, 0, "muted")}${i < pages.length - 1 ? " " : ""}` };
	});
	const tabs = parts.map((part) => part.text).join(" ");
	let x = w - 2 - W(tabs);
	for (const part of parts) { rects.push({ id: `tab:${part.place}`, x, y: 0, w: W(part.text), h: 1, region: "place", act: () => nav.visit(part.place) }); x += W(part.text) + 1; }
	const utilities = [{ id: "keys", label: "Keys", act: () => nav.modal({ kind: "keys", here: s.legend }) }, { id: "options", label: "Options", act: () => nav.visit("options") }];
	const tools = utilities.map((item) => hot(pc, item.label, 0, "muted")).join("  ");
	let toolX = w - 2 - W(tools);
	for (const item of utilities) { const size = W(item.label); rects.push({ id: `utility:${item.id}`, x: toolX, y: 1, w: size, h: 1, region: "place", act: item.act }); toolX += size + 2; }
	const subject = subjectOf(pc);
	const count = notesOf(pc).filter((note) => !note.done).length;
	// A task page lists its own notes (Work) or holds them in steps (Learning); only the notes pages switch between open and all here.
	const noteLinks = subject && ownsView(pc) && s.place === "notes"
		? [{ key: "n", label: `Open notes (${count})`, mode: "open" as const }, { key: "a", label: "All notes", mode: "all" as const }] : [];
	const logo = `  ${p.grad(LOGO[1], "accent", "success")}`, available = w - 4;
	if (W(noteLinks.map((link) => link.label).join("  ")) > available - 15) {
		for (const link of noteLinks) link.label = link.mode === "open" ? `Open ${count}` : "All";
	}
	const links = noteLinks.map((link) => hot(pc, link.label, link.label.toLowerCase().indexOf(link.key), "muted")).join("  ");
	const contextW = Math.max(1, available - (links ? W(links) + 2 : 0));
	const context = p.fg("text", breadcrumb(pc, contextW));
	const third = `  ${fitTo(context, contextW)}${links ? `  ${links}` : ""}  `;
	let linkX = w - 2 - W(links);
	for (const link of noteLinks) { const size = W(link.label); rects.push({ id: `notes:${link.mode}`, x: linkX, y: 2, w: size, h: 1, region: "place", act: () => nav.notes(link.mode) }); linkX += size + 2; }
	const head = [p.band(spread(`  ${p.grad(LOGO[0], "accent", "success")}`, `${tabs}  `, w), w, "customMessageBg", "selectedBg"),
		p.band(spread(logo, `${tools}  `, w), w, "customMessageBg", "selectedBg")];
	if (listy(pc) || s.place === "notes") s.chatFocus = undefined;
	let sheet: Sheet;
	// A page that picks its first box while drawing draws once more, so that box is outlined on the first frame.
	try { const before = s.sel[s.place]; sheet = page(pc, nav); if (before === undefined && s.sel[s.place] !== undefined) sheet = page(pc, nav); } catch (error) { sheet = new Sheet(); sheet.add([` ${p.fg("error", safeText((error as Error).message))}`, "", ` ${p.fg("dim", "h Home · Esc back")}`]); }
	if (sheet.chat) s.chatFocus = "main";
	else if (!sheet.side?.chat || s.chatFocus === "main") s.chatFocus = undefined;
	// Fixed page actions consume the existing footer row, not an extra row above it.
	const fixedH = Math.min(sheet.fixed?.lines.length ?? 0, Math.max(0, pageH - 3)), bodyH = pageH - Math.max(0, fixedH - 1);
	// Chats reclaim the outer right padding and scrollbar column; ordinary lanes keep their gutters.
	const mainW = sheet.side ? sheet.split : sheet.chat ? w : Math.max(1, w - 3);
	const sideW = sheet.side ? pc.w - sheet.split - (sheet.side.chat ? 0 : 2) - (chatPage(c) ? 3 : 0) : 0, fixedW = Math.max(1, w - 2);
	const aboveFooterH = Math.min(sheet.aboveFooter?.lines.length ?? 0, Math.max(0, bodyH - 1)), mainBodyH = bodyH - aboveFooterH;
	const sideFixedH = Math.min(sheet.side?.fixed?.lines.length ?? 0, Math.max(0, bodyH - 3)), sideBodyH = bodyH - sideFixedH;
	const fullRects: Rect[] = sheet.rects.map((r) => ({ ...r, w: Math.min(r.w, mainW - r.x) }));
	if (sheet.side) {
		fullRects.push(...sheet.side.rects.map((r) => ({ ...r, x: r.x + sheet.split + 2, lane: "side" as const, w: Math.min(r.w, sideW - r.x) })));
		if (sideFixedH) fullRects.push(...sheet.side.fixed!.rects.map((r) => ({ ...r, x: r.x + sheet.split + 2, y: r.y + sideBodyH, lane: "side" as const, w: Math.min(r.w, sideW - r.x) })));
	}
	const fixedRects = (sheet.fixed?.rects ?? []).filter((r) => r.y < fixedH).map((r) => ({ ...r, x: r.x + 1, y: r.y + headerH + bodyH, w: Math.min(r.w, fixedW - r.x) }));
	const aboveFooterRects = (sheet.aboveFooter?.rects ?? []).filter((r) => r.y < aboveFooterH).map((r) => ({ ...r, x: r.x + 1, y: r.y + headerH + mainBodyH, w: Math.min(r.w, mainW - r.x) }));
	const selectable = [...fullRects, ...aboveFooterRects, ...fixedRects].filter((r) => r.w > 0 && !r.mouseOnly);
	if (selectable.length && !selectable.some((r) => r.id === s.sel[s.place])) {
		const order = [...selectable].sort((a, b) => a.y - b.y || a.x - b.x);
		s.sel[s.place] = (sheet.bottom ? order.filter((r) => r.y === order.at(-1)!.y)[0] : order[0]).id;
		// Paint the initial cursor and its enclosing box in this frame, not on the next keypress.
		return frame({ ...c, s: actual }, nav, h, native);
	}
	const navRects: Rect[] = [];
	const lane = (part: Sheet, name: "main" | "side", left: number, width: number, rows = bodyH, top = headerH, area: string = name) => {
		const key = scrollKey(pc, area), overlay = part.chat || name === "side" && !!sheet.side?.chat;
		const limit = Math.max(0, rows - 1);
		// Small terminals lose heading spacing before content, and retain the final status row.
		let heading = part.sticky.length > limit ? part.sticky.filter((line) => W(line) > 0) : part.sticky;
		if (heading.length > limit) heading = limit ? [...heading.slice(0, limit - 1), heading.at(-1)!] : [];
		const stickyH = heading.length, sticky = heading.map((line) => fitTo(line, width) + (overlay ? "" : " "));
		rows -= stickyH; top += stickyH;
		if (part.chat || area !== name) {
			const inset = left > 0 ? 1 : 0;
			const viewport: Rect = { id: part.chat ? `chat:${name}` : `viewport:${area}`, x: left - inset, y: top, w: width + inset, h: rows, region: "page", ...(name === "side" ? { lane: "side" } : {}), mouseOnly: true, chat: part.chat, scroll: key };
			navRects.push(viewport); rects.push(viewport);
		}
		const messages = part.rects.filter((r) => r.message), last = Math.max(0, part.lines.length - rows);
		const before = s.scroll[key], selection = s.chatMessage ??= {};
		let first = before ?? (part.bottom ? last : 0);
		const following = part.bottom && first === s.scroll[`${key}:end`];
		if (following) first = last;
		const oldTail = actual.navRects.filter((r) => r.message && (r.lane ?? "main") === name).at(-1)?.id;
		if (messages.length && (!messages.some((r) => r.id === selection[key]) || following && !(s.reveal && s.chatFocus === name) && selection[key] === oldTail)) selection[key] = messages.at(-1)!.id;
		const message = messages.find((r) => r.id === selection[key]);
		const chosen = part.chat && s.chatFocus === name ? message : part.rects.find((r) => !r.mouseOnly && r.id === s.sel[s.place]);
		if (s.reveal && chosen) {
			if (chosen.h > rows) {
				// A partly visible long message/question need not jump to its header or tail.
				if (chosen.y + chosen.h <= first) first = chosen.y + chosen.h - rows;
				else if (chosen.y >= first + rows) first = chosen.y;
			} else {
				if (chosen.y < first || chosen.y >= first + rows) first = chosen.y;
				if (chosen.y + chosen.h > first + rows) first = chosen.y + chosen.h - rows;
			}
		}
		s.scroll[key] = first = Math.max(0, Math.min(first, last)); s.scroll[`${key}:end`] = last; s.scroll[`${key}:left`] = left; s.scroll[`${key}:rows`] = rows;
		// Stacked narrow Plan views also contain conversation rows. Their copy map
		// leaves controls blank; exporting it must not turn the whole page into chat.
		if (part.copy.size && width > CHAT_TEXT_INSET) actual.chatSelection = {
			key: [shell.subject, s.place, s.task, s.place === "work" ? shell.selection : "", area].join(":"), scroll: key,
			x: left + (part.chat ? 0 : 1), y: top, w: width - (part.chat ? 0 : 1), h: rows, top: first, lines: part.lines.map((_, row) => part.copy.get(row) ?? ""),
		};
		for (const r of part.rects) {
			const hit: Rect = { ...r, x: r.x + left, y: r.y - first + top, w: Math.min(r.w, width - r.x), ...(name === "side" ? { lane: "side" } : {}), scroll: key };
			navRects.push(hit);
			if (r.w === 0 || hit.y < top + rows && hit.y + r.h > top) rects.push({ ...hit, y: Math.max(top, hit.y), h: Math.min(hit.y + r.h, top + rows) - Math.max(top, hit.y) });
		}
		const bar = scrollbar(c, key);
		bar.update(part.lines.length, rows, c.redraw);
		if (s.userScroll && before !== undefined && first !== before) bar.activity();
		const drawW = width + (overlay ? 0 : 1);
		if (last && bar.visible) rects.push({ id: `scroll:${area}`, x: left + drawW - 1, y: top, w: 1, h: rows, region: "page", scroll: key });
		const lines = last ? scrolling(part.lines, first, rows, drawW, (text) => t.fg("scrollbarThumb", text), (text) => t.fg("scrollbarTrack", text), bar.visible, overlay)
			: height(part.lines, rows).map((line) => fitTo(line, width) + (overlay ? "" : " "));
		if (!message || !p.active || s.prompt || s.chatFocus !== name) return [...sticky, ...lines];
		const cursor = t.style("│", { fg: paletteFor(t).focusBorder });
		return [...sticky, ...lines.map((line, i) => first + i >= message.y && first + i < message.y + message.h
			? compositeTuiLine(line, cursor, message.x, 1, drawW) : line)];
	};
	let body = lane(sheet, "main", sheet.chat ? 0 : 1, mainW, mainBodyH);
	body.push(...(sheet.aboveFooter?.lines.slice(0, aboveFooterH) ?? []).map((line) => fitTo(line, mainW) + (sheet.chat ? "" : " ")));
	if (sheet.side) {
		const left = sheet.split + 3, side = lane(sheet.side, "side", left, sideW, sideBodyH);
		if (sideFixedH) side.push(...lane(sheet.side.fixed!, "side", left, sideW, sideFixedH, headerH + sideBodyH, "side:fixed"));
		body = body.map((line, i) => line + " " + side[i]);
	}
	const bodyRows = body.map((line) => sheet.chat ? fitTo(line, w) : sheet.side?.chat ? ` ${fitTo(line, w - 1)}` : ` ${fitTo(line, w - 2)} `);
	navRects.push(...aboveFooterRects, ...fixedRects); rects.push(...aboveFooterRects, ...fixedRects);
	let out = [...head, ...(showBreadcrumb ? [fitTo(third, w), ...(planHeading ? [" ".repeat(w)] : [])] : []), ...bodyRows, ...(sheet.fixed?.lines.slice(0, fixedH) ?? []).map((line) => p.band(` ${fitTo(line, fixedW)} `, w, "customMessageBg", "selectedBg"))];
	if (native && s.place === "talk") out = height(native.slice(0, h - footerH), h - footerH);
	const filter = filterOf(s), keys: [string, string][] = s.modal?.kind === "options" ? [["arrows", "move"], ["tab", "next"], ["enter / space", "select"], ["1–3", "section"], ["esc", "close"]] : s.modal?.kind === "work-setup" ? [["⇥", "next control"], ["arrows", "move"], ["⏎", "select"], ["esc", "cancel setup"]] : s.modal?.kind === "form" ? [["⇥", "next field"], ["⏎", "next, or create"], ["⇧⏎", "new line"], ["esc", "cancel"]]
		: isListModal(s.modal) ? [["↑↓", "move"], ["←→", "page"], ["f", "filter"], ["esc", "clear/close"]] : s.modal?.kind === "choice" && s.modal.reading ? [["↑↓", "scroll"], ["PgUp / PgDn", "page"], ["⏎ / esc", "close"]] : s.modal ? [["↑↓", "choose"], ["←→", s.modal.kind === "ask" ? "question" : "page"], ["⏎", "open"], ["esc", "close"]]
		: filter.typing ? [["type", "to filter"], ["⏎", "keep it"], ["esc", "clear"]] : s.place === "notes" ? [["↑↓", s.noteViewport ? "scroll note" : "select note"], ["⇥ / space", "collapse/expand"], ["⏎", "focus editor"], ["esc", "back"]] : s.place === "talk" && s.nativeChat ? [["↑↓", "scroll"], ["PgUp / PgDn", "page"], ["Ctrl+O", "tools"], ["wheel", "native scroll"], ["esc", "back"]] : chatPage(pc) || s.chatFocus ? [["↑↓", "message"], ["PgUp / PgDn", "page"], ["wheel", "scroll chat"], ...(s.chatFocus === "side" ? [["←", "back to controls"] as [string, string]] : []), ["click", "open/expand"], ["esc", "back"], ["?", "waiting questions"]] : [["←↑↓→", "move"], ["⏎", "open"], ["⇥", "expand"], ["esc", "back"], ...(listy(pc) ? [["f", "filter"] as [string, string]] : []), ["?", "waiting questions"]];
	if (!s.modal && !filter.typing && !s.chatFocus && navRects.some((r) => r.id === s.sel[s.place] && r.reading)) keys.splice(0, 3, ["↑↓", "scroll description"], ["←→", "move"], ["⇥", "next control"]);
	if (!s.modal && s.place === "task") {
		if (navRects.some((r) => r.id === "reference:Research" && r.key)) keys.push(["r", "Research"]);
		if (navRects.some((r) => r.id === "reference:Implementation brief" && r.key)) keys.push(["e", "Implementation brief"]);
	}
	if (s.modal?.kind !== "keys") s.legend = keys;
	if (s.modal) {
		const modalH = bodyH; // The Pair header and the entire action footer stay outside the modal.
		const mp = painter(t, true), mw = Math.max(20, Math.min(isListModal(s.modal) || s.modal.kind === "options" ? 110 : 76, w - 6)), card = modalCard({ ...pc, p: mp, w }, mw, modalH, nav);
		const topH = card.sticky.length, bottomH = card.fixed?.lines.length ?? 0;
		const ch = Math.min(topH + card.lines.length + bottomH, modalH), rows = ch - topH - bottomH;
		const selected = s.modal.kind === "form" ? s.modal.field : s.modalSel, tab = s.modal.kind === "ask" ? s.modal.tab : -1;
		const choice = card.rects.find((r) => r.id === (s.modal!.kind === "form" && selected < 2 ? `field:${selected}` : `opt:${s.modalSel}`)), last = Math.max(0, card.lines.length - rows);
		if (tab !== s.scroll.modalTab) { s.scroll.modal = 0; delete s.scroll.modalChoice; }
		const before = s.scroll.modal;
		let top = before ?? 0;
		if (s.scroll.modalChoice !== undefined && selected !== s.scroll.modalChoice && choice) {
			if (choice.y < top || choice.y >= top + rows) top = choice.y;
			if (choice.h < rows && choice.y + choice.h > top + rows) top = choice.y + choice.h - rows;
		}
		s.scroll.modal = top = Math.max(0, Math.min(top, last)); s.scroll["modal:end"] = last; s.scroll["modal:rows"] = rows;
		s.scroll.modalChoice = selected; s.scroll.modalTab = tab;
		const bar = scrollbar(c, actual.error ? "error" : "modal");
		bar.update(card.lines.length, rows, c.redraw);
		if (s.userScroll && before !== undefined && top !== before) bar.activity();
		// Reserve the last inner cell for the scrollbar, then restore the box's right border.
		const drawW = mw, content = last ? scrolling(card.lines.map((line) => sliceByColumn(line, 0, mw - 2, true)), top, rows, mw - 1, (text) => t.fg("scrollbarThumb", text), (text) => t.fg("scrollbarTrack", text), bar.visible)
			.map((line, i) => line + sliceByColumn(card.lines[top + i], mw - 1, 1, true)) : card.lines;
		const lines = [...card.sticky, ...content, ...(card.fixed?.lines ?? [])].map((line) => mp.modal(line, drawW));
		const row = headerH + Math.floor((modalH - ch) / 2), col = Math.floor((w - drawW) / 2);
		out = out.map((line, i) => i >= row && i < row + ch ? compositeTuiLine(line, lines[i - row], col, drawW, w) : line);
		for (const r of card.rects) if (r.y + r.h > top && r.y < top + rows) rects.push({ ...r, x: r.x + col,
			y: Math.max(r.y, top) - top + row + topH, h: Math.min(r.y + r.h, top + rows) - Math.max(r.y, top), region: "modal" });
		for (const r of card.fixed?.rects ?? []) rects.push({ ...r, x: r.x + col, y: r.y + row + topH + rows, region: "modal" });
		if (bar.visible) rects.push({ id: "modal-scroll", x: col + mw - 2, y: row + topH, w: 1, h: rows, region: "modal" });
	}
	actual.rects = rects; actual.navRects = navRects; actual.reveal = false; actual.userScroll = false;
	if (actual.error) { actual.error.top = s.scroll.modal ?? 0; actual.error.end = s.scroll["modal:end"] ?? 0; }
	const hint = !s.prompt && !s.modal && filter.typing ? keys.map(([key, value]) => `${t.fg("accent", key)} ${t.fg("muted", value)}`).join("  ") : "";
	const footer = hint ? p.band(` ${hint}`, w, "customMessageBg", "selectedBg") : "";
	if (!fixedH && footerH) out.push(footer);
	else if (hint) out[out.length - 1] = footer;
	return out.map((line) => fitTo(line, w));
}
