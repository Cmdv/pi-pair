/** Independent, identity-keyed Work and Plan collections. No relationship is inferred from a label. */
import { workStateWord } from "../../core/work/status.ts";
import { activeProject, type Entry } from "../../app/workspace/queries.ts";
import { truncateToWidth } from "@earendil-works/pi-tui";
import { fitTo, spread, wrap, safeText, W, type Paint } from "../theme/paint.ts";
import { Sheet, bar, listRow, listRule, sectionRule, statusText, type ListColumn } from "./sheet.ts";
import { isLabel, stateMark } from "./status.ts";
import { paletteFor } from "../theme/palette.ts";
import { profileSummary } from "../pages/settings/profile.ts";
import { filterOf, isOn, type Ctx, type Nav, type HomeView } from "../shell/state.ts";
import type { Place } from "../../app/requests/routing.ts";
import { basename } from "node:path";

/** Older sessions (or another Pi instance) may still point at an item that is no longer open. */
export const currentItem = (item: Entry, subject: string | undefined, projectId: string | undefined) => item.open && item.id === subject && (!item.project || item.project.id === projectId);
export const label = (item: Entry) => item.kind === "plan" ? "Plan" : "Work";
export const learningBadge = (item: Entry) => item.kind !== "work" ? "" : item.learning ? "Learning" : item.hasPath ? "Learning off" : "";
export const relationship = (item: Entry) => item.planId ? `Plan: ${item.planTitle}` : "No plan";
export const matchesText = (text: string, query: string) => query.toLowerCase().split(/\s+/).filter(Boolean).every((word) => text.toLowerCase().includes(word));
export const matching = (items: Entry[], query: string) => items.filter((item) => matchesText([item.title, item.goal ?? "", ...(item.taskNames ?? []), item.note, workStateWord(item.status ?? ""), item.project?.root ?? "", label(item), learningBadge(item), item.kind === "work" ? relationship(item) : "", ...(item.profile ? profileSummary(item.profile) : [])].join(" "), query));
export const redKey = (c: Ctx, key: string) => c.p.active ? c.p.bold(c.p.fg("key", key)) : c.p.fg("dim", key);
/** Home, collections and dialogs share aligned rows; their headings decide which labels are redundant. */
export function itemRow(c: Ctx, item: Entry, w: number, indent = 0, options: { focused?: boolean; index?: number; showKind?: boolean; showProject?: boolean } = {}) {
	const { p } = c, active = activeProject(c.ctx.cwd);
	const project = basename(item.project?.root ?? active?.project.root ?? c.ctx.cwd), width = Math.max(1, w - indent), room = Math.max(0, width - 3);
	const focused = options.focused ?? isOn(c, item.project ? `${item.project.id}:${item.id}` : item.id);
	const title = p.bold(p.fg("text", safeText(item.title)));
	const badge = currentItem(item, c.shell.subject, active?.projectId) ? p.bold(p.fg("accent", "Current")) : "";
	// Widths depend on the viewport and collection, never a row's title or whether its badge is empty.
	const kindWidth = options.showKind !== false && width >= 48 ? 4 : 0;
	const projectWidth = options.showProject !== false ? Math.min(16, Math.floor(room * (width < 62 ? .24 : .16))) : 0;
	const leading = (kindWidth ? kindWidth + 2 : 0) + (projectWidth ? projectWidth + 2 : 0);
	const badgeWidth = Math.min(12, Math.max(0, room - leading - 8)), changedWidth = room - leading >= 98 ? 9 : 0;
	const bodyWidth = Math.max(0, room - leading - (badgeWidth ? badgeWidth + 2 : 0) - (changedWidth ? changedWidth + 2 : 0));
	const statusWidth = item.kind === "work" && bodyWidth >= 26 ? 11 : 0, learningWidth = item.kind === "work" && bodyWidth >= 44 ? 15 : 0;
	const hasDetail = bodyWidth >= (item.kind === "work" ? 64 : 38);
	const flexible = Math.max(0, bodyWidth - statusWidth - learningWidth - 2 * (Number(!!statusWidth) + Number(!!learningWidth) + Number(hasDetail)));
	const titleWidth = hasDetail ? Math.min(40, Math.max(16, Math.floor(flexible * .52))) : flexible;
	const columns: ListColumn[] = [], add = (text: string, width: number) => { if (width > 0) columns.push({ text, width }); };
	add(p.fg(item.kind === "plan" ? "accent" : "warning", label(item).toUpperCase()), kindWidth);
	add(p.fg("muted", safeText(project)), projectWidth);
	add(title, titleWidth);
	add(p.fg("muted", safeText(workStateWord(item.status ?? ""))), statusWidth);
	add(p.fg("muted", learningBadge(item)), learningWidth);
	add(p.fg("muted", safeText(item.kind === "plan" ? item.note : relationship(item))), hasDetail ? flexible - titleWidth : 0);
	add(badge, badgeWidth); add(p.fg("dim", date(item.changed)), changedWidth);
	return " ".repeat(indent) + listRow(c, width, { title, columns, focused, alternate: (options.index ?? 0) % 2 === 1 });
}
export function addItem(c: Ctx, sheet: Sheet, nav: Nav, item: Entry, w: number, from?: Place) {
	const key = item.project ? `${item.project.id}:${item.id}` : item.id;
	const current = currentItem(item, c.shell.subject, item.project && activeProjectId(c));
	const { p } = c, lines = (text: string, tone: "text" | "muted" | "accent" | "warning" = "muted") => wrap(p.fg(tone, safeText(text)), Math.max(1, w - 4)).map((line) => `   ${line}`);
	if (item.kind === "work" && from === "work") {
		const width = Math.max(1, w - 3), title = p.bold(p.fg(item.open ? "text" : "muted", safeText(item.title)));
		const session = current ? p.bold(p.fg("accent", "Current")) : "";
		const titleWidth = Math.min(W(title), Math.max(8, Math.floor(width / 2)));
		const badge = session;
		const detailWidth = Math.max(0, width - titleWidth - 2 - (badge ? W(badge) + 3 : 0));
		const detail = [item.project ? basename(item.project.root) : "", learningBadge(item), relationship(item)].filter(Boolean).join(" · ");
		// Keep the session marker visible; long titles and secondary details yield first.
		const tail = [detailWidth >= 4 ? p.fg("muted", fitTo(safeText(detail), detailWidth).trimEnd()) : "", badge].filter(Boolean).join(p.fg("muted", " · "));
		sheet.add([`${bar(c, key)} ${spread(fitTo(title, titleWidth), tail, width)}`], key, () => nav.pick(item, from));
		return;
	}
	sheet.add([...wrap(p.bold(p.fg(item.open ? "text" : "muted", safeText(item.title))), Math.max(1, w - 4)).map((line, i) => `${i ? "  " : bar(c, key)} ${line}`),
		...lines([item.project ? basename(item.project.root) : "", item.kind === "plan" ? `${item.open ? "" : "Finished · "}${item.note}` : [workStateWord(item.status ?? ""), learningBadge(item)].filter(Boolean).join(" · ")].filter(Boolean).join(" · ")),
		...(item.kind === "work" ? lines(relationship(item)) : []),
		...(current ? lines("Current", "accent").map((line) => p.bold(line)) : [])], key, () => nav.pick(item, from));
	sheet.add([""]);
}
const activeProjectId = (c: Ctx) => activeProject(c.ctx.cwd)?.projectId;
const date = (iso: string) => { const days = Math.floor((Date.now() - Date.parse(iso)) / 86400000); return days <= 0 ? "today" : days === 1 ? "yesterday" : new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" }); };
export const entryKey = (item: Entry) => item.project ? `${item.project.id}:${item.id}` : item.id;
export const HOME_VIEWS = ["Plans", "Without a plan", "Learning", "Build", "Finished"] as const;
export type HomeGroup = { item: Entry; children: Entry[]; changed: string; dim: boolean };
/** Filtering is presentation-only. A hidden Work cannot affect its Plan's position or date. */
export function homeGroups(all: Entry[], query: string, view: HomeView = {}) {
	const groups: Record<"Plans" | "Works without a plan" | "Finished", HomeGroup[]> = { Plans: [], "Works without a plan": [], Finished: [] };
	const visible = (item: Entry) => view[item.learning ? "Learning" : "Build"] !== false;
	const matches = (item: Entry) => matchesText([item.title, item.goal ?? "", ...(item.taskNames ?? [])].join(" "), query);
	const works = all.filter((item) => item.kind === "work");
	if (view.Plans !== false) for (const plan of all.filter((item) => item.kind === "plan")) {
		const linked = works.filter((work) => work.planId === plan.id && work.project?.id === plan.project?.id);
		const finished = !plan.open && linked.every((work) => !work.open);
		if (finished && view.Finished === false) continue;
		const children = linked.filter((work) => visible(work) && (view.Finished !== false || work.open) && matches(work)).sort(newest);
		if (!matches(plan) && !children.length) continue;
		const changed = children.reduce((latest, work) => work.changed > latest ? work.changed : latest, plan.changed);
		groups[finished ? "Finished" : "Plans"].push({ item: plan, children, changed, dim: !matches(plan) });
	}
	if (view["Without a plan"] !== false) for (const work of works.filter((work) => !work.planId && visible(work) && matches(work))) {
		if (!work.open && view.Finished === false) continue;
		groups[work.open ? "Works without a plan" : "Finished"].push({ item: work, children: [], changed: work.changed, dim: false });
	}
	for (const rows of Object.values(groups)) rows.sort((a, b) => b.changed.localeCompare(a.changed) || a.item.title.localeCompare(b.item.title) || entryKey(a.item).localeCompare(entryKey(b.item)));
	return groups;
}
const newest = (a: Entry, b: Entry) => b.changed.localeCompare(a.changed) || a.title.localeCompare(b.title) || entryKey(a).localeCompare(entryKey(b));
export function homeWhen(iso: string, now = new Date(), made = false): string {
	const time = new Date(iso), minutes = Math.max(0, Math.floor((now.getTime() - time.getTime()) / 60000));
	const clock = time.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
	if (!made && minutes < 60) return minutes < 1 ? "just now" : `${minutes} min ago`;
	const day = new Date(now.getFullYear(), now.getMonth(), now.getDate()), yesterday = new Date(day); yesterday.setDate(day.getDate() - 1);
	if (time >= day) return `today ${clock}`;
	if (time >= yesterday) return `yesterday ${clock}`;
	if (now.getTime() - time.getTime() < 7 * 86400000) return `${time.toLocaleDateString("en-GB", { weekday: "short" })} ${clock}`;
	return time.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}
export function homeProgress(item: Entry): string {
	const total = item.taskTotal ?? 0, done = Math.min(total, item.kind === "plan" ? item.acceptedTotal ?? 0 : item.doneTotal ?? 0), word = item.kind === "plan" ? "accepted" : "done";
	if (!total) return item.kind === "work" && !item.open && !item.planId ? "no task list" : "no tasks yet";
	return done === total ? `all ${total} ${word}` : `${done}/${total} ${word}`;
}
function lessonProgress(item: Entry): string | undefined {
	const path = item.steps;
	if (item.kind !== "work" || !item.learning || !path?.total) return;
	return path.done < path.total ? `Lesson ${path.done + 1} of ${path.total}` : `${path.total}/${path.total} lessons done`;
}
/** Home's name width. Kind, progress and status follow at fixed starts and the time is right-aligned; narrow rows drop kind and
 * progress, then the time. */
function homeColumns(w: number) {
	const full = w >= 66;
	return { full, name: full ? Math.max(13, Math.min(26, w - 60)) : Math.max(6, Math.min(26, Math.floor((w - 4) * .45))) };
}
/** Both top-level and child rows finish the name at the same column. */
export const homeFieldsStart = (w: number) => 6 + homeColumns(w).name;
/** The filter's words, underlined in amber where they appear in TEXT; the rest keeps STYLE. */
function marked(p: Paint, text: string, query: string, style: (text: string) => string): string {
	const words = query.toLowerCase().split(/\s+/).filter(Boolean), lower = text.toLowerCase();
	if (!words.length || lower.length !== text.length) return style(text);
	const hit = Array.from({ length: text.length }, () => false);
	for (const word of words) { const at = lower.indexOf(word); if (at >= 0) hit.fill(true, at, at + word.length); }
	let out = "";
	for (let i = 0, j = 0; i < text.length; i = j) {
		while (j < text.length && hit[j] === hit[i]) j++;
		out += hit[i] ? p.bold(p.underline(p.fg("controlFocus", text.slice(i, j)))) : style(text.slice(i, j));
	}
	return out;
}
/** While filtering, a row whose own name doesn't match says what did: one of its task names, or its goal. */
function matchReason(c: Ctx, item: Entry, query: string): string | undefined {
	const { p } = c, words = query.toLowerCase().split(/\s+/).filter(Boolean);
	if (!words.length || matchesText(item.title, query)) return;
	const hit = (text: string) => words.some((word) => text.toLowerCase().includes(word));
	const task = item.taskNames?.find(hit), text = task ?? (item.goal && hit(item.goal) ? item.goal : undefined);
	if (text === undefined) return;
	return `${p.fg("dim", task !== undefined ? "task " : "goal ")}${marked(p, truncateToWidth(safeText(text).replace(/\s+/g, " "), 30, "…"), query, (part) => p.fg("muted", part))}`;
}
/** A finished Plan or Work: a green tick beside a quiet word. */
const finished = (c: Ctx) => `${c.p.fg("success", "✓")} ${c.p.fg("dim", "Finished")}`;
/** A Plan's status: tasks left to accept, then how its Works stand. */
function planState(c: Ctx, item: Entry, works: Entry[]): string {
	if (!item.open) return finished(c);
	const total = item.taskTotal ?? 0, accepted = Math.min(total, item.acceptedTotal ?? 0), open = works.filter((work) => work.open).length;
	if (accepted < total) return c.p.fg("warning", `${total - accepted} to accept`);
	return !works.length ? c.p.fg("dim", "No Work yet") : c.p.fg("muted", open ? `${open} ${open === 1 ? "Work" : "Works"} open` : "All Work finished");
}
/** A Work's state, in the task rows' words and colours. Only the Work Pi has loaded knows whether it is running, queued,
 * interrupted or ready for review; any other open Work is paused, in a dim yellow, until you return to it or finish it. */
const ACTIVE = new Set(["Running", "Queued", "Interrupted", "Ready for review"]);
function workState(c: Ctx, item: Entry, current: boolean): string {
	if (!item.open) return finished(c);
	const live = current ? c.shell.label?.(c.ctx.cwd) : undefined;
	return live && isLabel(live) && ACTIVE.has(live) ? statusText(c, stateMark(live, c.s.frame)) : c.p.fg("paused", "● Paused");
}
/** Below 100%: an 8-cell bar in the item's colour and a muted count. Otherwise the words say it. */
function progressCell(c: Ctx, item: Entry): string {
	const { p } = c, total = item.taskTotal ?? 0, done = Math.min(total, item.kind === "plan" ? item.acceptedTotal ?? 0 : item.doneTotal ?? 0);
	const lesson = lessonProgress(item);
	if (lesson && item.open) return p.fg("muted", lesson);
	if (!total || done >= total) return p.fg("dim", homeProgress(item));
	const filled = Math.round(8 * done / total), colour = item.kind === "plan" ? "plans" : item.learning ? "learning" : "work";
	return `${filled ? p.page(colour, "█".repeat(filled)) : ""}${p.fg("borderMuted", "░".repeat(8 - filled))} ${p.fg("muted", `${done}/${total}`)}`;
}
/** A Plan's row starts its name at 4, after the focus mark and its ▾; its Works hang off ├/└ at 6. */
function homeRow(c: Ctx, group: HomeGroup, w: number, all: Entry[], query: string, child?: { last: boolean }): string {
	const { item } = group, { p } = c, cols = homeColumns(w), focused = isOn(c, entryKey(item)), mark = focused ? p.fg("controlFocus", "▌") : " ";
	const inside = !child && group.children.some((work) => entryKey(work) === c.s.sel.home);
	const current = currentItem(item, c.shell.subject, item.project && activeProjectId(c));
	const nameW = cols.name - (child ? 2 : 0), tone = !item.open || group.dim ? "muted" : "text";
	const title = truncateToWidth(safeText(`${c.s.projectScope === "all" ? `${basename(item.project?.root ?? c.ctx.cwd)} · ` : ""}${item.title}`), nameW, "…");
	const name = marked(p, title, query, (text) => focused ? p.bold(p.fg(tone, text)) : p.fg(tone, text));
	let row = `${child ? `   ${mark}${p.fg("borderMuted", child.last ? "└" : "├")}` : ` ${mark}${p.fg("dim", group.children.length ? "▾" : " ")}`} ${name}${" ".repeat(Math.max(0, nameW - W(title)))}  `;
	if (cols.full) row += `${fitTo(item.kind === "plan" ? p.page("plans", "Plan") : item.learning ? p.page("learning", "Learning") : p.fg("muted", "Build"), 8)}  ${fitTo(progressCell(c, item), 15)} `;
	const linked = item.kind === "plan" ? all.filter((work) => work.kind === "work" && work.planId === item.id && work.project?.id === item.project?.id) : [];
	const status = (!group.dim && matchReason(c, item, query)) || (item.kind === "plan" ? planState(c, item, linked) : workState(c, item, current));
	const badge = current ? p.bold(p.fg("accent", "[Current]")) : "", time = p.fg("dim", inside ? `made ${homeWhen(item.created, new Date(), true)}` : homeWhen(child ? item.changed : group.changed));
	// The time goes before the status gets too short; the status text shortens before [Current] does.
	let room = w - W(row) - W(time) - 2;
	const timed = room >= (badge ? 16 : 8);
	if (!timed) room = Math.max(0, w - W(row));
	const left = room - W(badge) - 2;
	const cell = !badge ? truncateToWidth(status, room, "…") : left >= 2 ? `${truncateToWidth(status, left, "…")}  ${badge}` : truncateToWidth(badge, room, "…");
	return fitTo(`${row}${fitTo(cell, room)}${timed ? `  ${time}` : ""}`, w);
}
/** Rows Home shows: each Plan or Work, and each Plan's listed Works. */
export const homeCount = (groups: ReturnType<typeof homeGroups>) => Object.values(groups).flat().reduce((count, group) => count + 1 + group.children.length, 0);
/** One of Home's rows in display order: a Plan or Work, or one of a Plan's Works. */
type HomeLine = { group: HomeGroup; child?: { parent: string; last: boolean } };
const homeLines = (rows: HomeGroup[]): HomeLine[] => rows.flatMap((group) => [{ group }, ...group.children.map((work, j) => ({
	group: { item: work, children: [], changed: work.changed, dim: false }, child: { parent: entryKey(group.item), last: j === group.children.length - 1 } }))]);
/** Section heights when the list doesn't fit SPACE: each section gets rows in proportion to its length, at least 3 (or all
 * it has, when that is fewer). Rounding's spare rows go to the longest sections, which also give rows back when the minimums
 * overshoot; when even the minimums don't fit, the page scrolls as a whole. */
export function homeShares(counts: number[], space: number): number[] {
	const total = counts.reduce((sum, n) => sum + n, 0);
	if (total <= space) return [...counts];
	const least = (i: number) => Math.min(counts[i], 3), order = [...counts.keys()].sort((a, b) => counts[b] - counts[a]);
	const size = counts.map((n, i) => Math.max(least(i), Math.floor(space * n / total)));
	let spare = space - size.reduce((sum, n) => sum + n, 0);
	for (let k = 0; spare > 0 && order.some((i) => size[i] < counts[i]); k++) { const i = order[k % order.length]; if (size[i] < counts[i]) { size[i]++; spare--; } }
	for (let k = 0; spare < 0 && order.some((i) => size[i] > least(i)); k++) { const i = order[k % order.length]; if (size[i] > least(i)) { size[i]--; spare++; } }
	return size;
}
/** "↑ more" and "↓ more" at a list's right edge. */
export const moreCue = (c: Pick<Ctx, "p" | "t">, up: boolean) => c.p.surface(c.p.bold(c.p.fg("muted", up ? " ↑ more " : " ↓ more ")), 8, paletteFor(c.t).list.stripe);
/** Home's sections, each with a count and a rule; empty ones are left out. In ROOM rows every heading stays in view: a section
 * longer than its share scrolls on its own, with ↑ more on its heading and ↓ more on the row below it (BELOW, for the last).
 * Plans retain their own progress; each nested Work reports only its own completed tasks. */
export function homeList(c: Ctx, nav: Nav, all: Entry[], w: number, room = Infinity): { sheet: Sheet; below: boolean } {
	const { s } = c, sheet = new Sheet(), query = filterOf(s).query;
	const sections = Object.entries(homeGroups(all, query, s.homeView)).filter(([, rows]) => rows.length).map(([name, rows]) => ({ name, count: rows.length, lines: homeLines(rows) }));
	// The whole order, so arrows can reach rows a section has scrolled out of view.
	s.homeTree = sections.flatMap((section) => section.lines.map((line) => ({ id: entryKey(line.group.item), parent: line.child?.parent })));
	if (!sections.length) {
		const everything = HOME_VIEWS.every((view) => s.homeView?.[view] !== false);
		sheet.add([fitTo(`    ${c.p.fg("dim", query ? `Nothing matches “${safeText(query)}”.` : everything ? "Nothing here yet." : "Nothing to show: View ▾ chooses what shows.")}`, w)]);
		return { sheet, below: false };
	}
	const sizes = homeShares(sections.map((section) => section.lines.length), room - (2 * sections.length - 1)), scroll = s.scroll ??= {};
	let below = false;
	for (const [index, { name, count, lines }] of sections.entries()) {
		const key = `home:${name}`, size = Math.max(1, Math.min(sizes[index], lines.length)), at = lines.findIndex((line) => entryKey(line.group.item) === s.sel.home);
		let first = Math.max(0, Math.min(scroll[key] ?? 0, lines.length - size));
		// Arrows bring the focused row into view; after a wheel or page scroll, focus follows the rows still showing.
		if (at >= 0 && s.reveal) first = at < first ? at : at >= first + size ? at - size + 1 : first;
		else if (at >= 0 && (at < first || at >= first + size)) s.sel.home = entryKey(lines[Math.max(first, Math.min(first + size - 1, at))].group.item);
		Object.assign(scroll, { [key]: first, [`${key}:end`]: lines.length - size, [`${key}:rows`]: size });
		if (index) sheet.add([below ? `${" ".repeat(Math.max(0, w - 8))}${moreCue(c, false)}` : ""]);
		sheet.add([first > 0 ? `${sectionRule(c, name, count, w - 8)}${moreCue(c, true)}` : sectionRule(c, name, count, w)]);
		// The wheel scrolls the section under the pointer; rows are placed after it so clicks still reach them.
		sheet.place(`viewport:${key}`, sheet.lines.length, 0, w, size);
		Object.assign(sheet.rects.at(-1)!, { mouseOnly: true, scroll: key });
		for (const line of lines.slice(first, first + size)) {
			sheet.add([homeRow(c, line.group, w, all, query, line.child)], entryKey(line.group.item), () => nav.pick(line.group.item));
			Object.assign(sheet.rects.at(-1)!, { tree: { item: line.group.item, parent: line.child?.parent, dim: line.group.dim }, scroll: key });
		}
		below = first + size < lines.length;
	}
	return { sheet, below };
}
export const homeLibrary = (c: Ctx, nav: Nav, all: Entry[], w: number, room = Infinity): Sheet => homeList(c, nav, all, w, room).sheet;
/** The focused row's details: a Plan's goal, accepted tasks and date; a Work's goal, Plan, tasks and lesson steps. */
export function homeDetails(c: Ctx, item: Entry, w: number): string {
	const { p } = c, part = (label: string, value: string) => value ? `${p.fg("dim", `  ${label}`)}${p.fg("muted", safeText(value))}` : "";
	const total = item.taskTotal ?? 0, accepted = Math.min(total, item.acceptedTotal ?? 0);
	const rest = item.kind === "plan" ? part("Tasks: ", total ? `${accepted} of ${total} accepted` : "none yet") + part("Made ", homeWhen(item.created, new Date(), true))
		: part("Plan: ", item.planTitle ?? "") + part("Tasks: ", (item.taskNames ?? []).join(", ")) + part(item.steps?.unit === "lessons" ? "Lessons " : "Steps ", item.steps ? `${item.steps.done} of ${item.steps.total}` : "");
	const lesson = lessonProgress(item);
	const lead = lesson ? part("", lesson) + (total ? part("Tasks: ", homeProgress(item)) : "") : item.kind === "work" && !item.open && !item.planId && !total ? part("", "Standalone · no task list") : "";
	return fitTo(` ${p.bold(p.fg("text", safeText(item.title)))}${lead}${part("Goal: ", item.goal ?? "")}${lesson ? part("Plan: ", item.planTitle ?? "") + part("Tasks: ", (item.taskNames ?? []).join(", ")) : rest}`, w);
}
export function lifecycleList(c: Ctx, nav: Nav, all: Entry[], w: number, from: Scope, states = [true, false]): Sheet {
	const sheet = new Sheet(), items = matching(all, filterOf(c.s).query).sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
	for (const open of states) {
		const rows = items.filter((item) => item.open === open);
		if (sheet.lines.length && sheet.lines.at(-1) !== "") sheet.add([""]);
		const name = open ? from === "work" ? "Works" : "Plans" : "Finished";
		sheet.add([listRule(c, `${name} ${rows.length}`, w), ""]);
		if (!rows.length) sheet.add([`    ${c.p.fg("dim", filterOf(c.s).query ? "No matches." : "Nothing here yet.")}`]);
		for (const [index, item] of rows.entries()) {
			const key = item.project ? `${item.project.id}:${item.id}` : item.id;
			sheet.add([itemRow(c, item, w, 2, { index, showKind: false, showProject: c.s.projectScope === "all" })], key, () => nav.pick(item, from));
		}
	}
	return sheet;
}
export type Scope = "plan" | "work";
