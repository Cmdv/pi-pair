/** The view's bands, aligned page lanes, scrolling and modal compositing. No page owns its own frame. */
import { compositeTuiLine, mixColors, sliceByColumn, stripTerminalSequences } from "@earendil-works/pi-tui";
import { DIVIDER, painter, spread, fitTo, height, W, safeText } from "../theme/paint.ts";
import { CHAT_TEXT_INSET, Sheet, copyText, pageBarRoom } from "../components/sheet.ts";
import { lessonOf, openCard } from "../pages/learning/cards.ts";
import { nativeLessonOf } from "../pages/learning/overview.ts";
import { readingOf } from "../pages/learning/steps.ts";
import { filterOf, showsItem, listy, chatPage, hasTaskWorkflow, isListModal, subjectOf, ownsView, routeOf, foreignWork, textArea, type Ctx, type Nav, type Rect, type TextArea } from "./state.ts";
import { learningActive } from "../../core/work/presentation.ts";
import { presentWork } from "./presentation.ts";
import { homeOf, unreadKey, type At } from "../../app/requests/routing.ts";
import { acknowledgeReply, atQuestion, displayedReplies, pendingDestination } from "./unread.ts";
import { replyHeader } from "./reply-header.ts";
import { homePage } from "../pages/home/page.ts";
import { captureLibrary, enterWelcome, leaveWelcome, PULL_SECONDS, PULL_START } from "../pages/home/pull.ts";
import { homePalette } from "../pages/home/animation.ts";
import { homeFieldsStart, homeWhen, moreCue } from "../components/library.ts";
import { projectPreview } from "../pages/projects/preview.ts";
import { projectSummary } from "../pages/projects/selector.ts";
import { planPage, taskPage } from "../pages/plans/page.ts";
import { workPage, taskListPage } from "../pages/work/page.ts";
import { learnPage } from "../pages/learning/page.ts";
import { talkPage } from "../pages/pi/page.ts";
import { modalCard } from "../components/modal.ts";
import { modalPlacement, modalViewport } from "../components/modal-frame.ts";
import { dropdownBounds } from "../components/dropdown.ts";
import { scrollbar, scrollKey, scrolling } from "./navigation.ts";
import { activeProject, loadPlan, painting, snapshot } from "../../app/workspace/queries.ts";
import { paletteFor } from "../theme/palette.ts";
import { pageColour } from "../theme/pages.ts";
import { openWorkCard } from "../pages/work/cards.ts";
import { userMessage } from "../../core/messages.ts";
import { helpEntry, helpFrame } from "../help/reader.ts";

export function atPage(c: Pick<Ctx, "s" | "ctx" | "shell">): At {
	const { place } = c.s;
	if (place === "talk" || place === "home" || place === "settings") return { place };
	if (c.s.previewProject && !foreignWork(c)) return { place, preview: true };
	const subject = subjectOf(c), route = routeOf(c);
	const display = route?.kind === "work" && subject?.kind === "work" && !ownsView(c) ? presentWork(c as Ctx) : c;
	const task = c.s.place === "task" && subject?.planId ? loadPlan(c.ctx.cwd, subject.planId).tasks.find((task) => task.id === c.s.task)
		: subject?.kind === "work" && (c.s.place === "work" && c.s.workTask || c.s.place === "learn") ? display.shell.selectedTask(c.ctx.cwd) : undefined;
	const lessonChat = c.s.lesson?.chat ? c.s.lesson.chat === "lesson" : !!c.s.listFocus;
	const card = c.s.place === "learn" && !lessonChat ? openCard(display) : c.s.place === "work" && c.s.workCards ? openWorkCard(display) : undefined;
	// What is sent from a step, or a card in it, keeps their stable ids: the card's lesson is the only one a card added in reply joins.
	const open = c.s.place === "learn" && subject?.kind === "work" ? lessonOf(display) : undefined;
	const native = open?.work.lessonPath ? nativeLessonOf(display) : undefined;
	const direct = native?.lesson ? readingOf(display) : undefined, selected = !lessonChat ? direct?.selected : undefined;
	const lesson = !lessonChat && open?.passage && (open.thread.lesson || card && !open.card?.reference) ? open.passage.id : undefined;
	return { place: c.s.place, ...(subject ? { subject } : {}), ...(route?.kind === "work" ? { contextId: display.shell.work(c.ctx.cwd).origin?.contextId ?? route.contextId } : {}), preview: !ownsView(c) && subject?.kind !== "work", ...(task ? { task: { id: task.id, name: task.name } } : {}),
		...(native?.lesson ? { pathId: native.path!.id, step: native.index + 1, lesson: native.lesson.id, ...(selected ? { stepId: selected.id } : {}), lessonLabel: selected ? `Step ${direct!.steps.indexOf(selected) + 1}` : `Lesson ${native.index + 1}` } : {}),
		...(open?.step ? { step: open.stepIndex + 1, stepId: open.step.id, lessonLabel: !lessonChat && open.card ? `Step ${open.card.n}` : `Lesson ${open.stepIndex + 1}`, ...(lesson ? { lesson } : {}), ...(card && open.card?.reference ? { reference: true as const } : {}) } : {}), ...(card ? { card } : {}) };
}
/** The chosen item's identity is separate from the stable, nameless tabs. */
function itemTitle(c: Ctx): { name: string; detail: string } {
	const item = subjectOf(c); if (!item || !showsItem(c)) return { name: c.s.place === "talk" ? "Pi chat" : "", detail: "" };
	const title = safeText(item.title);
	if (item.kind === "plan") return { name: title, detail: `Plan · ${item.acceptedTotal ?? 0} of ${item.taskTotal ?? 0} tasks accepted · ${item.linkedCount ?? 0} Works · made ${homeWhen(item.created, new Date(), true)}` };
	const display = ownsView(c) ? c : presentWork(c);
	const learning = learningActive(display.shell.work(c.ctx.cwd));
	const writer = !learning && item.profile ? ` · ${item.profile.driver === "user" ? "User writes" : "Model writes"}` : "";
	const kind = `${learning ? "Learning" : "Build"} Work${writer}${!learning && c.s.place === "learn" ? " · Read-only" : ""}`, room = (c.viewportWidth ?? c.w) - 3;
	// Preserve the code writer on narrow Build headers; the timestamp is secondary.
	const name = writer && W(title) + 2 + W(kind) > room ? fitTo(title, Math.max(1, room - 2 - W(kind))) : title;
	const link = item.planTitle ? `from Plan ${safeText(item.planTitle)}` : "no plan", detail = `${kind} · ${link}`;
	const stamp = ` · ${item.open ? "updated" : "Finished"} ${homeWhen(item.changed)}`;
	return { name, detail: writer && item.open && W(name + detail + stamp) + 2 > room ? detail : detail + stamp };
}
/** The generic trail names levels, never items, and shows only the levels that apply to the open page. */
export function trail(s: Pick<Ctx["s"], "place" | "task" | "workTask" | "workCards" | "lesson">, tasks = true, native = false): string[] {
	if (s.place === "home") return ["Home"];
	// A Plan with tasks always shows one of them; only an empty Plan's goal page is the Plan level alone.
	if (s.place === "plan" || s.place === "task") return s.task ? ["Plan", "Task"] : ["Plan"];
	// Learning has no intervening passage, pager or Cards route. Build keeps its Cards.
	if (s.place === "learn") return ["Work", ...(tasks ? ["Task"] : []), ...(native && s.lesson?.native || s.lesson?.step || !tasks ? ["Lesson"] : [])];
	// A goal-led Work has no Task level: its chat is the Work's own.
	return ["Work", ...(s.place === "work" && s.workTask && tasks ? ["Task"] : []), ...(s.place === "work" && s.workCards ? ["Cards"] : [])];
}
const page = (c: Ctx, nav: Nav) => c.s.previewProject && !foreignWork(c) ? projectPreview(c) : c.s.place === "home" ? homePage(c, nav) : c.s.place === "plan" ? planPage(c, nav) : c.s.place === "task" ? taskPage(c, nav)
	: c.s.place === "tasks" ? taskListPage(c, nav) : c.s.place === "work" ? workPage(c, nav) : c.s.place === "learn" ? learnPage(c, nav) : c.s.place === "talk" ? talkPage(c) : homePage(c, nav);
/** Pages ask for the Work, Plan and lesson many times per frame; they all share one read of the saved workspace. */
export const frame = (c: Ctx, nav: Nav, h: number, native?: string[]): string[] => painting(() => draw(c, nav, h, native));
function draw(c: Ctx, nav: Nav, h: number, native?: string[]): string[] {
	const actual = c.s;
	if (actual.help) return helpFrame(c, h);
	const areas: TextArea[] = actual.textAreas = [];
	if (actual.error) {
		const scroll = { ...actual.scroll }; delete scroll.modalTab;
		// The page's click handlers keep this copy. It must not carry the last frame's click targets, or every frame keeps the one before it alive while the error is shown.
		c = { ...c, s: { ...actual, rects: [], navRects: [], modal: { kind: "choice", title: "Pair error", text: actual.error.text, options: [["Close", () => {}]] }, modalSel: 0, scroll: { ...scroll, modal: actual.error.top, modalChoice: 0 } } };
	}
	// Below the two Pair bands: the trail, a spacing row (dropped first on short terminals), then the chosen item's title.
	const { s, t, shell, ctx, w } = c, workspace = ["plan", "task", "work", "learn", "tasks"].includes(s.place), spaced = h >= 20;
	const headRows = s.place === "talk" ? 1 : 1 + (spaced ? 1 : 0) + (s.place === "home" ? 0 : 1), headerH = 2 + headRows;
	const footerH = 1;
	let pageH = h - headerH - footerH;
	const dropdown = s.modal?.kind === "choice" && s.modal.anchor ? s.modal : undefined;
	if (dropdown) s.reveal = true; // Keep its field visible when a narrow resize wraps the filter row.
	// Home supplies its own one-cell inset for labels and row cursors.
	const gutter = s.place === "home" ? 0 : 1;
	// A page-owned dropdown keeps the page active; a dropdown inside a modal must not undim the page behind that modal.
	const p = painter(t, !s.modal || !!dropdown && !dropdown.returnSetup && !dropdown.returnSettings, pageColour(s.place)), pc = { ...c, p, viewportWidth: w, w: Math.max(1, w - (workspace || chatPage(c) ? 0 : 2 + gutter)), h: Math.max(1, pageH) }, rects: Rect[] = [];
	if (h < 12 || w < 38) {
		const entry = helpEntry(c, Math.max(0, h - 1)); entry.rect.act = nav.help;
		actual.rects = [entry.rect]; actual.navRects = [];
		const lines = height([fitTo(`  ${t.fg("accent", t.bold("PAIR"))}  ${t.fg("dim", "Pi needs the room below; the view comes back when it closes")}`, w)], h).map(line => fitTo(line, w));
		if (h) lines[h - 1] = compositeTuiLine(lines[h - 1], entry.text, entry.rect.x, entry.rect.w, w);
		return lines;
	}
	if (listy(pc)) s.chatFocus = undefined;
	let sheet: Sheet;
	// Build the actual visible lanes before acknowledging a reply: lists and folded rails do not show it.
	try { const before = s.sel[s.place]; sheet = page(pc, nav); if (before === undefined && s.sel[s.place] !== undefined) sheet = page(pc, nav); } catch (error) { sheet = new Sheet(); sheet.add([` ${p.fg("error", safeText(userMessage(error)))}`, "", ` ${p.fg("dim", "Return Home and open the item again.")}`]); }
	const home = homeOf(atPage(pc));
	const subject = subjectOf(pc), visible = c.visibleFrame && !s.previewProject && !c.permissions.count;
	if (visible && s.ask && s.modal === s.ask) s.ask.seen = true;
	if (visible && s.replyHomes.size) {
		const shown = s.modal?.kind === "choice" ? s.modal.displayedReplies : !s.modal && (sheet.chat || sheet.side?.chat || s.place === "talk" && s.nativeChat)
			? displayedReplies(s, home, workspace && subject?.kind === "plan" ? subject.id : undefined) : undefined;
		for (const target of shown ?? []) {
			// A compact transcript is a snapshot: a newer arrival isn't in the already-open dialog.
			const key = unreadKey(target);
			if (s.replyHomes.get(key) === target) { s.unread.delete(key); s.replyHomes.delete(key); }
		}
	}
	// Use the active project's saved destinations, never the item being previewed.
	const state = s.replyHomes.size || s.ask ? snapshot(ctx.cwd) : undefined;
	for (const [key, target] of s.replyHomes) {
		if (state && !pendingDestination(state, target)) { s.replyHomes.delete(key); s.unread.delete(key); }
	}
	const question = s.ask && !s.ask.seen && (!state || pendingDestination(state, s.ask.home)) ? s.ask.home : undefined;
	const pending = s.modal ? [] : [...s.replyHomes.values()].reverse();
	if (question && !s.modal) pending.unshift(question);
	const contextW = Math.max(1, w - 3), title = itemTitle(pc);
	// The last level is where you are, so it stands out; a note replaces the item's title until the next move.
	const levels = trail(s, s.place === "learn" ? !!atPage(pc).task : s.place !== "work" || hasTaskWorkflow(pc), s.place === "learn" && showsItem(pc) && !!nativeLessonOf(ownsView(pc) ? pc : presentWork(pc)).path), path = levels.map((level, i) => i === levels.length - 1 ? p.bold(p.fg("text", level)) : p.fg("muted", level)).join(p.fg("dim", " → "));
	// A page's key hint sits at the trail row's right, and is left out when it doesn't fit.
	const keyHint = !pending.length && sheet.hint && W(path) + 4 + W(sheet.hint) <= contextW ? sheet.hint : "";
	const crumbs = ` ${keyHint ? spread(path, keyHint, contextW) : fitTo(path, contextW)}`;
	const context = s.note ? p.bold(p.fg("pageHeading", s.note)) : `${p.bold(p.fg("pageHeading", title.name))}${title.detail ? `  ${p.fg("dim", title.detail)}` : ""}`;
	const third = s.place === "talk" ? ` ${fitTo(p.bold(p.fg("pageHeading", "Pi chat")), contextW)}  ` : ` ${fitTo(context, contextW)}  `;
	const header = replyHeader({ ...pc, w }, nav, rects, s.place === "talk" ? third : crumbs, pending, question, state);
	const wideLeft = sheet.wideTalkLeft, wideTalk = wideLeft !== undefined;
	// Work's card panel beside its conversation takes the arrows while the user is in it.
	if (s.inPanel && sheet.area !== "changes" && (!sheet.chat || !sheet.side || sheet.side.chat || sheet.side.area === "talkrail")) s.inPanel = false;
	if (wideTalk) {
		if (!sheet.rail) s.listFocus = false;
		s.chatFocus = s.listFocus ? undefined : "side";
	} else if (sheet.chat && !s.inPanel && !s.listFocus && !s.sel[s.place]?.startsWith("now")) s.chatFocus = "main";
	else if (s.listFocus || !sheet.side?.chat || s.chatFocus === "main") s.chatFocus = undefined;
	// Share the page bar's last row when Help fits. A crowded bar keeps every control and gains a separate footer row.
	const entry = helpEntry(c, h - 1), lastBar = sheet.fixed?.lines[Math.min(sheet.fixed.lines.length, pageBarRoom(pageH)) - 1];
	const count = sheet.homeLibraryCount ?? 0, pulling = s.place === "home" && !!s.homeWelcome?.pull;
	const toggleW = count || pulling ? W(" * welcome ") : 0, utilityX = entry.rect.x - toggleW;
	const separateHelp = lastBar !== undefined && W(stripTerminalSequences(lastBar).trimEnd()) + 2 > utilityX;
	if (separateHelp) { pageH--; pc.h = Math.max(1, pageH); }
	// Take the extra row from content, not from controls that were already visible.
	const fixedH = Math.min(sheet.fixed?.lines.length ?? 0, pageBarRoom(pageH + (separateHelp ? 1 : 0))), bodyH = pageH - Math.max(0, fixedH - 1);
	// Chats and a folded conversation's rail reclaim the outer right padding and scrollbar column; ordinary lanes keep their gutters.
	const inset = workspace || sheet.chat || sheet.fullWidth ? 0 : gutter, mainW = sheet.side ? sheet.split : workspace || sheet.chat || sheet.fullWidth ? w : Math.max(1, w - 2 - inset);
	if (!workspace && (!s.previewProject || foreignWork(pc)) && showsItem(pc)) {
		const work = subject?.kind === "work" && (s.place === "work" || s.place === "learn");
		sheet.head = [...projectSummary({ p, w: mainW }, foreignWork(pc) ? subject?.project?.root ?? ctx.cwd : activeProject(ctx.cwd)?.project.root ?? ctx.cwd,
			work ? { driver: subject.profile?.driver } : {}), ...(sheet.head ?? [])];
	}
	// Beside a chat (Work's conversation) the side lane starts right after the divider and runs to the screen's edge.
	const sideOverlay = !!sheet.side && (sheet.side.chat || sheet.side.area === "talkrail");
	const sideW = wideTalk ? w - wideLeft : !sheet.side ? 0 : workspace ? Math.max(1, w - sheet.split - 2) : sheet.chat ? Math.max(1, w - sheet.split - (sideOverlay ? 1 : 2)) : pc.w - sheet.split - (sideOverlay ? 0 : 2) - (chatPage(c) ? 3 : 0), fixedW = Math.max(1, w - 2);
	const aboveFooterH = wideTalk ? 0 : Math.min(sheet.aboveFooter?.lines.length ?? 0, Math.max(0, bodyH - 1));
	// A page head spans the main lane and its rail; the rail (a step's card list) scrolls on its own left of the main lane.
	const railW = sheet.rail ? Math.max(1, Math.min(sheet.railW, mainW - 8)) : 0;
	const railOff = railW ? railW + (workspace ? 3 : 2 + (sheet.chat ? 1 : 0)) : 0;
	// Activity is outside scrolling content and side panes, immediately above the existing Next/action dock.
	const activityRoom = bodyH - aboveFooterH, activityHead = wideTalk ? 0 : sheet.head?.length ?? 0;
	const activitySticky = wideTalk ? sheet.side?.sticky.length ?? 0 : sheet.sticky.length;
	const requestedActivity = Math.max(0, activityRoom - activityHead - activitySticky - 3, Math.min(sheet.activityMinRows ?? 0, activityRoom - 1));
	// Reserve room for the split Task overview before Activity, even on a short terminal.
	const minLanes = sheet.taskLessons && !wideTalk ? 4 : wideTalk || sheet.stepReader ? 3 : 0;
	const activityBudget = minLanes ? Math.min(requestedActivity, Math.max(0, activityRoom - activityHead - minLanes)) : requestedActivity;
	const activityW = wideTalk ? sideW : Math.max(1, mainW - railOff);
	const activity = sheet.activity?.(activityW, activityBudget) ?? [];
	const activityH = activity.length, mainBodyH = bodyH - aboveFooterH - activityH;
	const headH = wideTalk ? 0 : Math.min(sheet.head?.length ?? 0, Math.max(0, mainBodyH - 2));
	const sideTop = sheet.rail ? headH : 0, sideRoom = bodyH - sideTop, lower = sheet.side?.fixed;
	const sideFixedH = sheet.side?.fixedRows?.(sideRoom) ?? Math.min((lower?.lines.length ?? 0) + (lower?.sticky.length ?? 0), Math.max(0, sideRoom - 3));
	const sideBodyH = bodyH - sideFixedH - (wideTalk ? activityH : 0);
	const headingRows = (part: Sheet, rows: number) => {
		const limit = Math.max(0, rows - 1);
		let heading = part.sticky.map((line, y) => ({ line, y }));
		if (heading.length > limit) heading = heading.filter(({ line }) => W(line) > 0);
		return heading.length > limit ? limit ? [...heading.slice(0, limit - 1), heading.at(-1)!] : [] : heading;
	};
	// Short introductory text needs no focus stop; its list below receives the keys directly.
	const selectedIntro = !wideTalk && sheet.rects.find(rect => rect.overflowOnly && rect.id === s.sel[s.place]);
	const readingRows = Math.max(0, mainBodyH - headH - headingRows(sheet, mainBodyH - headH).length);
	sheet.rects = sheet.rects.filter(rect => !rect.overflowOnly || rect.h > readingRows);
	if (selectedIntro && !sheet.rects.includes(selectedIntro)) {
		const next = sheet.rects.find(rect => !rect.mouseOnly && rect.w > 0 && rect.y >= selectedIntro.y + selectedIntro.h);
		if (next) {
			s.sel[s.place] = next.id; if (!s.listFocus && !s.chatFocus) s.reveal = true;
			return frame({ ...c, s: actual }, nav, h, native);
		}
	}
	const sections = sheet.stepReader ? [sheet.stepReader.list, sheet.stepReader.text] : sheet.taskLessons ? [sheet.taskLessons.list] : [];
	const sectionRects = sections.flatMap((part) => [...part.rects, ...part.stickyRects]);
	const fullRects: Rect[] = (sheet.rail?.rects ?? []).map((r) => ({ ...r, w: Math.min(r.w, railW - r.x) }));
	if (!wideTalk) fullRects.unshift(...sectionRects, ...[...sheet.rects, ...sheet.stickyRects].map((r) => ({ ...r, w: Math.min(r.w, mainW - railOff - r.x) })));
	if (sheet.side) {
		fullRects.push(...sheet.side.rects.map((r) => ({ ...r, x: r.x + (wideLeft ?? sheet.split + 2), lane: "side" as const, w: Math.min(r.w, sideW - r.x) })));
		if (sideFixedH) fullRects.push(...sheet.side.fixed!.rects.map((r) => ({ ...r, x: r.x + sheet.split + 2, y: r.y + sideBodyH, lane: "side" as const, w: Math.min(r.w, sideW - r.x) })));
	}
	// Home's list reaches its bar with arrows; workspace footers remain click/shortcut targets.
	const fixedRects = (sheet.fixed?.rects ?? []).filter((r) => r.y < fixedH).map((r) => ({ ...r, x: r.x + 1, y: r.y + headerH + bodyH, w: Math.min(r.w, fixedW - r.x), mouseOnly: listy(pc) ? r.mouseOnly : true }));
	// Where the bar is taller than the room, its bottom (the buttons) stays.
	const aboveCut = (sheet.aboveFooter?.lines.length ?? 0) - aboveFooterH;
	// The bar under the page belongs to its panel: arrows reach it from the page's text, not from a list or the conversation.
	const aboveFooterRects = (sheet.aboveFooter?.rects ?? []).filter((r) => r.y >= aboveCut).map((r) => ({ ...r, x: r.x + (sheet.chat ? 0 : 1) + railOff, y: r.y - aboveCut + headerH + mainBodyH + activityH, w: Math.min(r.w, mainW - railOff - r.x), scroll: scrollKey(pc, "main") }));
	const activityRects = (sheet.activityRects ?? []).filter((r) => r.y >= 0 && r.y < activityH).map((r) => ({ ...r,
		x: r.x + (wideLeft ?? inset + railOff), y: r.y + headerH + mainBodyH, w: Math.min(r.w, activityW - r.x) }));
	const selectable = [...fullRects, ...activityRects, ...aboveFooterRects, ...fixedRects].filter((r) => r.w > 0 && !r.mouseOnly);
	if (sheet.homePullFooter === undefined && (!wideTalk || s.listFocus) && selectable.length && !selectable.some((r) => r.id === s.sel[s.place])) {
		const order = [...selectable].sort((a, b) => a.y - b.y || a.x - b.x);
		// Index pages start on a result, not a filter; Up still reaches the filter rows.
		s.sel[s.place] = (sheet.bottom ? order.filter((r) => r.y === order.at(-1)!.y)[0] : listy(pc) ? order.find((r) => !r.row) ?? order[0] : order[0]).id;
		// Paint the initial cursor and its enclosing box in this frame, not on the next keypress.
		return frame({ ...c, s: actual }, nav, h, native);
	}
	const navRects: Rect[] = header.cue ? [header.cue] : [];
	const lane = (part: Sheet, name: "main" | "side", left: number, width: number, rows = bodyH, top = headerH, area: string = name) => {
		// A chat, and a folded conversation's rail, run to the screen's edge without the lane's gutter.
		const key = part.scrollKey ?? scrollKey(pc, part.scrollAs ?? area), overlay = workspace || sheet.fullWidth || part.chat || name === "side" && (!!sheet.side?.chat || sheet.side?.area === "talkrail");
		// Small terminals lose heading spacing before content, and retain the final status row.
		const tail = rows >= 2 ? part.tailAction : undefined;
		const tailGap = tail ? Math.min(part.tailGap, rows - 2) : 0;
		if (tail) rows -= 1 + tailGap; // Keep the local button and its spacing outside the scrolling text.
		const heading = headingRows(part, rows);
		const stickyH = heading.length, sticky = heading.map(({ line }) => fitTo(line, width) + (overlay ? "" : " "));
		if (area !== "talkrail" && width > 0 && rows > 0) {
			// Every visible pane owns its blank space as well as its controls. Keep the chat's
			// navigation bounds below its heading; a separate mouse target covers that heading.
			const inset = left > 0 ? 1 : 0, skip = part.chat ? stickyH : 0;
			const viewport: Rect = { id: part.chat ? `chat:${name}` : `viewport:${area}`, x: left - inset, y: top + skip, w: width + inset, h: rows - skip, region: "page", ...(name === "side" ? { lane: "side" } : {}), mouseOnly: true, chat: part.chat, scroll: key };
			navRects.push(viewport); rects.push(viewport);
			if (part.chat && skip) rects.push({ ...viewport, id: `viewport:${area}:heading`, y: top, h: skip });
		}
		// Hit targets follow the retained rows, not their positions before heading compaction.
		for (const r of part.stickyRects) {
			const y = heading.findIndex((row) => row.y >= r.y && row.y < r.y + r.h);
			if (y < 0) continue;
			const hit: Rect = { ...r, x: r.x + left, y: y + top, h: heading.filter((row) => row.y >= r.y && row.y < r.y + r.h).length,
				w: Math.min(r.w, width - r.x), ...(name === "side" ? { lane: "side" } : {}), scroll: key };
			navRects.push(hit); rects.push(hit);
		}
		rows -= stickyH; top += stickyH;
		part.fit?.(rows);
		const content = part.virtual ?? part.lines, messages = part.rects.filter((r) => r.message), last = Math.max(0, content.length - rows);
		const before = s.scroll[key], selection = s.chatMessage ??= {};
		// Modal focus reveals its own controls, never a message or control in the page behind it.
		const reveal = s.reveal && p.active;
		let first = before ?? (part.bottom ? last : 0);
		// Resizing the viewport follows the last message only while already at the tail.
		// Explicit wheel/page reading keeps its message anchor as Activity or Next changes height.
		const following = part.bottom && (before === undefined || first === s.scroll[`${key}:end`]);
		first = part.virtual?.align(first, following) ?? first;
		if (following) first = last;
		const oldTail = actual.navRects.filter((r) => r.message && (r.lane ?? "main") === name).at(-1)?.id;
		if (messages.length && (!messages.some((r) => r.id === selection[key]) || following && !(reveal && s.chatFocus === name) && selection[key] === oldTail)) selection[key] = messages.at(-1)!.id;
		const message = messages.find((r) => r.id === selection[key]);
		const firstLesson = area === "task-lessons" && before === undefined;
		const chosen = area === "steps" ? part.rects.find((r) => r.current) : part.chat && s.chatFocus === name ? message
			: part.rects.find((r) => !r.mouseOnly && r.id === s.sel[s.place]) ?? (firstLesson ? part.rects.find((r) => r.current) : undefined);
		const changedStep = area === "steps" && chosen && s.scroll[`${key}:choice`] !== chosen.y;
		if (area === "steps" && chosen) s.scroll[`${key}:choice`] = chosen.y;
		if ((reveal || firstLesson || changedStep || (area === "steps" || area === "changes" || part === lower || area === "reading" && chosen?.id.startsWith("qresult:")) && (rows !== s.scroll[`${key}:rows`] || width !== s.scroll[`${key}:width`])) && chosen) {
			if (area === "task-lessons" && chosen.h > rows) first = chosen.y;
			else if (chosen.h > rows) {
				// A partly visible long message/question need not jump to its header or tail.
				if (chosen.y + chosen.h <= first) first = chosen.y + chosen.h - rows;
				else if (chosen.y >= first + rows) first = chosen.y;
			} else {
				if (chosen.y < first || chosen.y >= first + rows) first = chosen.y;
				if (chosen.y + chosen.h > first + rows) first = chosen.y + chosen.h - rows;
				// Keep the section's heading in view with the control when both fit.
				const from = chosen.revealFrom ?? chosen.y;
				if (from < first && chosen.y + chosen.h - from <= rows) first = from;
			}
		}
		s.scroll[key] = first = Math.max(0, Math.min(first, last)); s.scroll[`${key}:end`] = last; s.scroll[`${key}:left`] = left; s.scroll[`${key}:rows`] = rows; s.scroll[`${key}:width`] = width;
		const detail = part.cardDetail;
		if (detail?.rows && rows > 0 && first < detail.first + detail.rows && first + rows > detail.first && !s.modal) c.displayedDetail?.(detail.id);
		// Each lane is its own selectable part. A conversation copies its message text without the rail; stacked
		// narrow Plan views also contain conversation rows, and their copy map leaves controls blank.
		const id = [shell.subject, s.place, s.task, s.place === "work" ? shell.selection : "", area].join(":");
		if (part.virtual) {
			const virtual = part.virtual;
			if (width > CHAT_TEXT_INSET) areas.push({ key: id, scroll: key, x: left, y: top, w: width, h: rows, top: first, inset: CHAT_TEXT_INSET, count: virtual.length, get lines() { return virtual.copyLines(); } });
			virtual.warm(first, rows);
		}
		else if (part.copyColumns) {
			for (const col of part.copyColumns) areas.push(textArea({ key: `${id}:${col.x}`, scroll: key, x: left + col.x, y: top, w: Math.min(width - col.x, col.w), h: rows, top: first, inset: 0 }, part.lines, (line) => copyText(sliceByColumn(line, col.x, col.w))));
		}
		else if (part.copy.size) { if (width > CHAT_TEXT_INSET) areas.push(textArea({ key: id, scroll: key, x: left + (part.chat ? 0 : 1), y: top, w: width - (part.chat ? 0 : 1), h: rows, top: first, inset: CHAT_TEXT_INSET }, part.lines, (_, row) => part.copy.get(row) ?? "")); }
		else if (part.lines.length) areas.push(textArea({ key: id, scroll: key, x: left, y: top, w: width, h: rows, top: first, inset: 0 }, part.lines, copyText));
		for (const r of part.rects) {
			// A page may scroll part of its lane itself (Home's sections); its rows keep that key for the wheel and paging.
			const hit: Rect = { ...r, x: r.x + left, y: r.y - first + top, w: Math.min(r.w, width - r.x), ...(name === "side" ? { lane: "side" } : {}), scroll: r.scroll ?? key };
			navRects.push(hit);
			if (r.w === 0 || hit.y < top + rows && hit.y + r.h > top) rects.push({ ...hit, y: Math.max(top, hit.y), h: Math.min(hit.y + r.h, top + rows) - Math.max(top, hit.y) });
		}
		const bar = scrollbar(c, key);
		bar.update(content.length, rows, c.repaint ?? c.redraw);
		if (s.userScroll && before !== undefined && first !== before) bar.activity();
		const drawW = width + (overlay ? 0 : 1);
		if (last && bar.visible) rects.push({ id: `scroll:${area}`, x: left + drawW - 1, y: top, w: 1, h: rows, region: "page", scroll: key });
		const lines = last ? scrolling(content, first, rows, drawW, (text) => t.fg("scrollbarThumb", text), (text) => t.fg("scrollbarTrack", text), bar.visible, overlay)
			: height(content.slice(0, rows), rows).map((line) => fitTo(line, width) + (overlay ? "" : " "));
		const reading = !s.chatFocus ? part.rects.find((rect) => rect.focusGutter && rect.id === s.sel[s.place]) : undefined;
		const focused = reading ?? (s.chatFocus === name ? message : undefined);
		const cursor = t.style("▌", { fg: paletteFor(t).control.focus });
		// Compositing drops a full-width row's closing reset; without it the row's background runs on past the divider.
		const painted = focused && p.active && !s.prompt ? lines.map((line, i) => first + i >= focused.y && first + i < focused.y + focused.h
			? `${compositeTuiLine(line, cursor, focused.x, 1, drawW)}\x1b[0m` : line) : lines;
		if (tail) {
			const at = Math.min(content.length, rows);
			painted.splice(at, 0, ...Array.from({ length: tailGap }, () => fitTo("", drawW)), fitTo(tail.lines[0], drawW));
			for (const r of tail.rects) { const hit = { ...r, x: left + r.x, y: top + at + tailGap, w: Math.min(r.w, width - r.x), scroll: key }; navRects.push(hit); rects.push(hit); }
		}
		return [...sticky, ...painted];
	};
	for (const r of sheet.headRects ?? []) if (r.y < headH) { const hit = { ...r, x: inset + r.x, y: headerH + r.y }; navRects.push(hit); rects.push(hit); }
	const lanesH = mainBodyH - headH, lanesTop = headerH + headH;
	let body: string[];
	if (wideTalk && sheet.side) {
		// Keep the conversation's side scroll key, but don't mount the hidden centre's controls or copy area.
		body = [...lane(sheet.side, "side", wideLeft, sideW, sideBodyH), ...activity.map(line => fitTo(line, sideW))];
		if (sheet.rail) {
			const width = wideLeft - 1, rail = lane(sheet.rail, "main", 0, width, bodyH, headerH, "rail"), edge = p.fg("borderMuted", DIVIDER);
			body = body.map((line, i) => `${fitTo(rail[i] ?? "", width)}${edge}${line}`);
		}
	} else if (sheet.taskLessons && lanesH >= 2) {
		const { list, heading } = sheet.taskLessons, width = mainW - railOff, left = inset + railOff;
		const cap = Math.floor(lanesH / 2), wanted = list.lines.length + 1 + Number(!!list.tailAction);
		const listH = Math.min(cap, wanted), briefRoom = lanesH - listH, top = lanesTop + briefRoom;
		const gap = briefRoom >= 3 ? 1 : 0, briefH = briefRoom - gap;
		// On compact screens, keep the action reachable without taking the only lesson row.
		if (listH < 3 && list.tailAction) {
			list.take(list.tailAction, 0, list.lines.length, width);
			list.add(list.tailAction.lines);
			list.tailAction = undefined;
		}
		const cueRow = wanted > cap && listH >= 3 + Number(!!list.tailAction) ? 1 : 0;
		list.sticky = [heading(width)];
		const more = (key: string) => {
			const first = s.scroll[key] ?? 0;
			return { up: first > 0 ? moreCue(pc, true) : "", down: first < (s.scroll[`${key}:end`] ?? 0) ? moreCue(pc, false) : "" };
		};
		const right = (text: string) => fitTo("", width - W(text)) + text;
		const brief = lane(sheet, "main", left, width, briefH, lanesTop), briefMore = more(scrollKey(pc));
		// The separator also holds the downward cue, keeping it off the final line of text.
		const briefHeading = headingRows(sheet, briefH).findIndex(({ line }) => !stripTerminalSequences(line).trim());
		const briefFlags = gap ? briefHeading >= 0 ? briefMore.up : "" : briefMore.up + briefMore.down;
		if (briefFlags) {
			const at = Math.max(0, briefHeading);
			brief[at] = compositeTuiLine(brief[at], briefFlags, width - W(briefFlags), W(briefFlags), width);
		}
		if (gap) {
			brief.push(right((briefHeading < 0 ? briefMore.up : "") + briefMore.down));
			const viewport = rects.find((r) => r.id === "viewport:main");
			if (viewport) viewport.h = briefRoom;
		}
		const lessons = lane(list, "main", left, width, listH - cueRow, top, "task-lessons");
		const { up, down } = more(scrollKey(pc, "task-lessons")), flags = up + (cueRow ? "" : down);
		if (flags) {
			const room = width - W(flags);
			lessons[0] = listH > 1 ? heading(room) + flags : compositeTuiLine(lessons[0], flags, room, W(flags), width);
		}
		if (cueRow) lessons.push(right(down));
		const viewport = rects.find((r) => r.id === "viewport:task-lessons");
		if (viewport) viewport.h = listH;
		body = [...brief, ...lessons];
	} else if (sheet.stepReader && lanesH >= 6) {
		const { list, text } = sheet.stepReader, width = mainW - railOff, left = inset + railOff;
		const listH = Math.min(Math.max(2, list.lines.length + 1), Math.max(3, Math.floor(lanesH / 3)));
		const trailing = text.tailAction ? 0 : 1, textH = lanesH - listH - 1 - trailing;
		body = [...lane(list, "main", left, width, listH, lanesTop, "steps"), fitTo("", width), ...lane(text, "main", left, width, textH, lanesTop + listH + 1, "reading"), ...(trailing ? [fitTo("", width)] : [])];
		const cue = (at: number, label: string) => { if (body[at] !== undefined) body[at] = compositeTuiLine(body[at], p.fg("muted", label), Math.max(0, width - W(label)), W(label), width); };
		const listKey = list.scrollKey!, textKey = text.scrollKey!;
		if ((s.scroll[listKey] ?? 0) > 0) cue(0, " ↑ more ");
		if ((s.scroll[listKey] ?? 0) < (s.scroll[`${listKey}:end`] ?? 0)) cue(listH, " ↓ more ");
		if ((s.scroll[textKey] ?? 0) > 0) cue(listH + 2, " ↑ more ");
		if ((!text.tailAction || W(text.tailAction.lines[0]) + 8 <= width) && (s.scroll[textKey] ?? 0) < (s.scroll[`${textKey}:end`] ?? 0)) cue(body.length - 1, " ↓ more ");
	} else body = lane(sheet.stepReader?.text ?? sheet, "main", inset + railOff, mainW - railOff, lanesH, lanesTop, sheet.area ?? "main");
	if (!wideTalk && workspace) body = body.map((line) => fitTo(line, mainW - railOff));
	if (!wideTalk) body.push(...activity.map((line) => fitTo(line, mainW - railOff) + (workspace || sheet.chat ? "" : " ")),
		...(sheet.aboveFooter?.lines.slice(aboveCut) ?? []).map((line) => fitTo(line, mainW - railOff) + (workspace || sheet.chat || sheet.fullWidth ? "" : " ")));
	if (!wideTalk && sheet.more) {
		// While a list scrolls, "↑ more" and "↓ more" sit on the blank rows just outside it, at its right.
		const key = scrollKey(pc, sheet.area ?? "main"), first = s.scroll[key] ?? 0, last = s.scroll[`${key}:end`] ?? 0;
		const cue = (text: string) => p.surface(p.bold(p.fg("muted", text)), W(text), paletteFor(t).list.stripe);
		const put = (i: number, text: string) => { if (body[i] !== undefined && !stripTerminalSequences(body[i]).trim()) body[i] = compositeTuiLine(body[i], cue(text), Math.max(0, mainW - railOff - W(text)), W(text), W(body[i])); };
		// Short terminals drop the toolbar's blank rows; the cue then has no row of its own.
		if (first > 0 && sheet.sticky.length <= lanesH - 1) put(sheet.sticky.length - 1, " ↑ more ");
		if (first < last) put(lanesH + activityH, " ↓ more ");
	}
	if (!wideTalk && sheet.rail) {
		// The list owns its full-height lane, including the rows beside the card's pinned dock.
		const width = railW + (workspace ? 1 : 0);
		const rail = lane(sheet.rail, "main", workspace ? 0 : 1, width, lanesH + activityH + aboveFooterH, lanesTop, "rail"), edge = p.fg("borderMuted", DIVIDER);
		body = body.map((line, i) => workspace ? `${fitTo(rail[i] ?? "", width)}${edge} ${fitTo(line, mainW - railOff)}` : `${sheet.chat ? " " : ""}${rail[i]}${edge}${line}`);
	}
	body.unshift(...(sheet.head ?? []).slice(0, headH).map((line) => workspace ? fitTo(line, mainW) : sheet.chat ? fitTo(` ${line}`, mainW) : fitTo(line, mainW) + " "));
	if (!wideTalk && sheet.side) {
		// Beside a step's card list the conversation starts level with the card, so its ] sits on the list's [ line.
		const left = sheet.split + (workspace ? 2 : sheet.chat ? 1 : 3), side = lane(sheet.side, "side", left, sideW, sideBodyH - sideTop, headerH + sideTop, sheet.side.area ?? "side");
		side.unshift(...Array.from({ length: sideTop }, () => " ".repeat(W(side[0] ?? ""))));
		if (lower && sideFixedH) side.push(...lane(lower, "side", left, sideW, sideFixedH, headerH + sideBodyH, lower.area ?? "side:fixed"));
		// Keep the same divider when the panel collapses to its reopen key.
		const edge = p.fg("borderMuted", DIVIDER);
		body = body.map((line, i) => workspace ? `${fitTo(line, mainW)} ${i < sideTop ? " " : edge}${fitTo(side[i] ?? "", sideW)}` : line + (i < sideTop ? " " : edge) + side[i]);
	}
	const bodyRows = body.map((line) => !inset ? fitTo(line, w) : sheet.side?.chat || sheet.side?.area === "talkrail" ? ` ${fitTo(line, w - 1)}` : ` ${fitTo(line, w - 2)} `);
	navRects.push(...activityRects, ...aboveFooterRects, ...fixedRects); rects.push(...activityRects, ...aboveFooterRects, ...fixedRects);
	const below = [header.trail, ...(s.place === "talk" ? [] : [...(spaced ? [""] : []), ...(s.place === "home" ? [] : [third])])];
	let out = [...header.bands, ...below.map((line) => fitTo(line, w)), ...bodyRows, ...(sheet.fixed?.lines.slice(0, fixedH) ?? []).map((line) => fitTo(` ${fitTo(line, fixedW)} `, w))];
	if (native && s.place === "talk") out = height(native.slice(0, h - footerH), h - footerH);
	if (s.modal) {
		// A dropdown floats over its owning form, retaining that form's draft and cursor.
		if (dropdown?.returnSettings || dropdown?.returnSetup) {
			// Rendering the Settings backdrop rebuilds controls. Keep the live parent's action callbacks bound to live state.
			const setup = dropdown.returnSetup, form = setup?.draft ?? { ...dropdown.returnSettings! }, width = Math.max(20, Math.min(110, w - 6));
			// The form's click handlers keep this copy. It must not carry the last frame's click targets, or every frame keeps the one before it alive while the dropdown is open.
			const parent = { ...pc, openDropdown: dropdown.anchor, dropdownPreview: s.modalSel, p: painter(t, true, "settings"), s: { ...s, rects: [], navRects: [], sel: { ...s.sel }, modal: form, modalSel: setup?.selected ?? s.modalSel } };
			const owner = setup?.draft ?? dropdown.returnSettings!, placement = modalPlacement(owner, w, headerH, bodyH);
			const card = modalCard(parent, width, placement.maxHeight, nav), state = { top: setup?.top ?? dropdown.returnSettings!.top, end: 0, rows: 0 };
			const shown = modalViewport(parent.p, card, width, placement.maxHeight, state, { target: `opt:${parent.s.modalSel}`, reveal: true, owner });
			const x = Math.floor((w - width) / 2), y = placement.row(shown.lines.length);
			out = out.map((line, i) => i >= y && i < y + shown.lines.length ? compositeTuiLine(line, shown.lines[i - y], x, width, w) : line);
			rects.length = 0;
			for (const r of shown.rects) if (r.dropdown) rects.push({ ...r, id: form.kind === "settings" ? form.controls[Number(r.id.slice(4))].id : r.id, x: r.x + x, y: r.y + y, region: "page" });
		}
		const anchor = dropdown && rects.find((rect) => rect.id === dropdown.anchor && (rect.region === "page" || rect.region === "place"));
		const bounds = anchor && dropdown && dropdownBounds(anchor, [...(dropdown.choices?.map((choice) => choice.label) ?? []), ...dropdown.options.map(([label]) => label)], w, h, headerH, footerH);
		const scoped = s.modal.kind === "choice" ? s.modal.dialog : undefined;
		if (scoped) out = out.map(line => t.fg("dim", stripTerminalSequences(line)));
		const questionModal = s.modal.kind === "ask" || s.modal.kind === "grade";
		// Questions use a fixed share of the whole Pair window, bounded by its page area.
		const placement = bounds ? undefined : modalPlacement(s.modal, w, scoped ? 1 : headerH, scoped ? h - 2 : bodyH);
		const modalH = bounds ? bounds.h : Math.min(placement!.maxHeight, scoped ? h - 2 : questionModal ? Math.min(bodyH, Math.max(1, Math.floor(h * .55))) : bodyH);
		const mp = painter(t, true, pageColour(s.place, s.modal)), mw = bounds ? bounds.w : Math.max(20, Math.min(scoped?.kind === "menu" ? 64 : isListModal(s.modal) || s.modal.kind === "action-panel" || s.modal.kind === "settings" || s.modal.kind === "work-setup" || s.modal.kind === "review" ? 110 : 76, w - (scoped ? 4 : 6))), card = modalCard({ ...pc, p: mp, w }, mw, modalH, nav);
		const selected = s.modal.kind === "form" ? s.modal.field : s.modalSel, tab = s.modal.kind === "ask" || s.modal.kind === "plan-brief" ? s.modal.tab : undefined;
		const state = { top: s.scroll.modal ?? 0, end: 0, rows: 0, choice: s.scroll.modalChoice, tab: s.scroll.modalTab };
		const shown = modalViewport(mp, card, mw, modalH, state, { choice: selected, tab, owner: bounds ? undefined : s.modal, revealOnResize: !!scoped,
			target: s.modal.kind === "form" && selected < 2 ? `field:${selected}` : `opt:${s.modal.kind === "form" ? selected - 2 : s.modalSel}`,
			reveal: s.reveal, caret: s.reveal && (s.modal.kind === "form" || s.modal.kind === "work-setup" || s.modal.kind === "ask" && !!s.modal.input),
			minBodyRows: questionModal ? modalH : undefined,
			bar: scrollbar(c, actual.error ? "error" : "modal"), redraw: c.redraw, activity: s.userScroll, progress: s.modal.kind === "plan-brief" });
		s.scroll.modal = state.top; s.scroll["modal:end"] = state.end; s.scroll["modal:rows"] = state.rows;
		s.scroll.modalChoice = selected;
		if (tab === undefined) delete s.scroll.modalTab; else s.scroll.modalTab = tab;
		s.modal.controlsRect = [...card.rects, ...(card.fixed?.rects ?? [])];
		if (isListModal(s.modal)) { s.modal.top = state.top; s.modal.rows = state.rows; }
		const ch = shown.lines.length, row = bounds ? bounds.y : placement!.row(ch), col = bounds ? bounds.x : Math.floor((w - mw) / 2);
		// Selection/copy belongs to the visible body, never the pinned frame or another page.
		areas.splice(0, areas.length, textArea({ key: `modal:${s.modal.kind}:${"title" in s.modal ? s.modal.title : ""}`, scroll: actual.error ? "error" : "modal",
			x: col, y: row + shown.bodyY, w: mw, h: shown.bodyH, top: state.top, inset: 0 }, card.lines, copyText));
		out = out.map((line, i) => i >= row && i < row + ch ? compositeTuiLine(line, shown.lines[i - row], col, mw, w) : line);
		if (dropdown) rects.push({ id: "dropdown-menu", x: col, y: row, w: mw, h: ch, region: "modal", mouseOnly: true });
		for (const r of shown.rects) rects.push({ ...r, x: r.x + col, y: r.y + row, region: "modal" });
	}
	actual.rects = rects; actual.navRects = navRects; actual.reveal = false; actual.userScroll = false;
	if (actual.error) { actual.error.top = s.scroll.modal ?? 0; actual.error.end = s.scroll["modal:end"] ?? 0; }
	const hint = !s.prompt && !s.modal && filterOf(s).typing ? [["type", "Filter"], ["enter", "Keep filter"], ["esc", "Clear filter"]].map(([key, value]) => `${t.fg("accent", key)} ${t.fg("muted", value)}`).join("  ") : "";
	const footer = hint ? ` ${hint}` : sheet.homePullFooter ?? "";
	if (!fixedH || separateHelp) out.push(footer);
	else if (hint && s.place !== "home") out[out.length - 1] = footer;
	out = height(out, h);
	const bottom = h - 1;
	if (bottom >= 0) {
		// Only the typing hint may shorten; page actions have their own row if needed.
		if (hint && W(stripTerminalSequences(out[bottom]).trimEnd()) > entry.rect.x) out[bottom] = fitTo(footer, entry.rect.x);
		const pageBar = out[bottom]; // The library snapshot must never include the live utility labels.
		out[bottom] = compositeTuiLine(fitTo(pageBar, w), entry.text, entry.rect.x, entry.rect.w, w);
		entry.rect.act = nav.help; actual.rects.push(entry.rect);
		if (toggleW && !s.modal && !s.prompt && !filterOf(s).typing) {
			const fade = pulling && s.homeMotion ? Math.min(1, Math.max(0, (s.homeMotion.opening - PULL_START) / PULL_SECONDS)) : 0;
			const palette = paletteFor(t);
			const key = fade ? t.style("*", { fg: mixColors(palette.key, palette.surface, fade, "srgb") }) : p.fg("key", "*");
			const label = fade ? t.style("welcome", { fg: mixColors(t.colors.accent, palette.surface, fade, "srgb") }) : p.fg("accent", "welcome");
			const text = ` ${p.bold(key)} ${label} `;
			out[bottom] = compositeTuiLine(out[bottom], fitTo(text, toggleW), utilityX, toggleW, w);
			const act = pulling ? () => leaveWelcome(s) : () => {
				// These are final viewport rows, after both section and whole-page scrolling.
				const top = rects.find(r => r.id === "filter")?.y;
				if (top === undefined || top >= bottom) return enterWelcome(s, count);
				const fields = new Map(rects.filter(r => r.tree).map(r => [r.y - top, r.x + homeFieldsStart(pc.w)]));
				for (const r of fixedRects) fields.set(r.y - top, 0); // Include the red shortcuts on each visible action row.
				enterWelcome(s, count, captureLibrary([...out.slice(top, bottom), pageBar], w, pageH + Number(separateHelp),
					{ theme: t, ring: homePalette(t)[2], fields }));
			};
			actual.rects.push({ id: "utility:home-toggle", x: utilityX, y: bottom, w: toggleW, h: 1, key: "*", region: "place", mouseOnly: true, act });
		}
	}
	return out.map((line) => fitTo(line, w));
}
