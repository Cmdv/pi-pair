/** Independent, identity-keyed Work and Plan collections. No relationship is inferred from a label. */
import { workStateWord } from "../../core/work/status.ts";
import { activeProject, type Entry } from "../../app/workspace/queries.ts";
import { fitTo, spread, wrap, safeText, W } from "../theme/paint.ts";
import { Sheet, bar, listRow, listRule, section, type ListColumn } from "./sheet.ts";
import { profileSummary } from "../pages/settings/profile.ts";
import { filterOf, isOn, type Ctx, type Nav, type HomeView } from "../shell/state.ts";
import type { Place } from "../../app/requests/routing.ts";
import { basename } from "node:path";

export const label = (item: Entry) => item.kind === "plan" ? "Plan" : "Work";
export const learningBadge = (item: Entry) => item.kind !== "work" ? "" : item.learning ? "Learning" : item.hasPath ? "Learning off" : "";
export const relationship = (item: Entry) => item.planId ? `Plan: ${item.planTitle}` : "No plan";
export const matchesText = (text: string, query: string) => query.toLowerCase().split(/\s+/).filter(Boolean).every((word) => text.toLowerCase().includes(word));
export const matching = (items: Entry[], query: string) => items.filter((item) => matchesText([item.title, item.goal ?? "", ...(item.taskNames ?? []), item.note, workStateWord(item.status ?? ""), item.project?.root ?? "", label(item), learningBadge(item), item.kind === "work" ? relationship(item) : "", ...(item.profile ? profileSummary(item.profile) : [])].join(" "), query));
export const redKey = (c: Ctx, key: string) => c.p.active ? c.p.bold(c.p.fg("key", key)) : c.p.fg("dim", key);
/** Home, collections and dialogs share aligned rows; their headings decide which labels are redundant. */
export function itemRow(c: Ctx, item: Entry, w: number, indent = 0, options: { focused?: boolean; index?: number; showKind?: boolean; showProject?: boolean } = {}) {
	const { p } = c, active = activeProject(c.ctx.cwd), foreign = !!item.project && item.project.id !== active?.projectId;
	const project = basename(item.project?.root ?? active?.project.root ?? c.ctx.cwd), width = Math.max(1, w - indent), room = Math.max(0, width - 3);
	const focused = options.focused ?? isOn(c, item.project ? `${item.project.id}:${item.id}` : item.id);
	const title = p.bold(p.fg("text", safeText(item.title)));
	const badge = !foreign && item.id === c.shell.subject ? p.bold(p.fg("accent", "Current")) : "";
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
	const current = !item.project || item.project.id === activeProjectId(c);
	const { p } = c, lines = (text: string, tone: "text" | "muted" | "accent" | "warning" = "muted") => wrap(p.fg(tone, safeText(text)), Math.max(1, w - 4)).map((line) => `   ${line}`);
	if (item.kind === "work" && from === "work") {
		const width = Math.max(1, w - 3), title = p.bold(p.fg(item.open ? "text" : "muted", safeText(item.title)));
		const session = current && item.id === c.shell.subject ? p.bold(p.fg("accent", "Current")) : "";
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
		...(current && item.id === c.shell.subject ? lines("Current", "accent").map((line) => p.bold(line)) : [])], key, () => nav.pick(item, from));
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
	return !total ? "no tasks yet" : done === total ? `all ${total} ${word}` : `${done}/${total} ${word}`;
}
function homeRow(c: Ctx, group: HomeGroup, w: number, index: number, parent?: string): string {
	const { item } = group, { p } = c, focused = isOn(c, entryKey(item)), inside = !parent && group.children.some((work) => entryKey(work) === c.s.sel.home);
	const mode = item.kind === "plan" ? "Plan" : item.learning ? "Learning" : "Build";
	const title = `${parent ? "  └ " : group.children.length ? "▾ " : ""}${c.s.projectScope === "all" ? `${basename(item.project?.root ?? c.ctx.cwd)} · ` : ""}${safeText(item.title)}`;
	const name = p.fg(group.dim ? "dim" : "text", title), total = item.taskTotal ?? 0, count = item.kind === "plan" ? item.acceptedTotal ?? 0 : item.doneTotal ?? 0;
	const progress = homeProgress(item), bar = total && count < total && w >= 100 ? `${"━".repeat(Math.floor(6 * count / total))}${"─".repeat(6 - Math.floor(6 * count / total))} ` : "";
	const current = (!item.project || item.project.id === activeProjectId(c)) && c.shell.subject === item.id;
	const right = inside ? `made ${homeWhen(item.created, new Date(), true)}` : homeWhen(group.changed);
	const columns: ListColumn[] = [], widths = w >= 72 ? [8, w >= 100 ? 25 : 17, w >= 100 ? 8 : 0, w >= 100 ? 23 : 16] : w >= 48 ? [0, 16, 0, 13] : [0, 0, 0, 0];
	const rest = widths.reduce((sum, width) => sum + (width ? width + 2 : 0), 0);
	columns.push({ text: name, width: Math.max(0, w - 3 - rest) });
	for (const [i, text] of [mode, bar + progress, current ? "Current" : !item.open ? "Finished" : "", right].entries()) if (widths[i]) columns.push({ text: p.fg(i === 2 && current ? "accent" : "muted", text), width: widths[i] });
	return listRow(c, w, { title: name, columns, focused, alternate: index % 2 === 1 });
}
/** Plans retain their own progress; each nested Work reports only its own completed tasks. */
export function homeLibrary(c: Ctx, nav: Nav, all: Entry[], w: number): Sheet {
	const sheet = new Sheet(), groups = homeGroups(all, filterOf(c.s).query, c.s.homeView);
	for (const [name, rows] of Object.entries(groups)) {
		if (name === "Plans" && c.s.homeView?.Plans === false || name === "Works without a plan" && c.s.homeView?.["Without a plan"] === false || name === "Finished" && c.s.homeView?.Finished === false) continue;
		sheet.add(["", section(c, name)]);
		if (!rows.length) sheet.add([`   ${c.p.fg("dim", filterOf(c.s).query ? "No matches." : "Nothing here yet.")}`]);
		let index = 0;
		const add = (group: HomeGroup, parent?: string) => {
			const key = entryKey(group.item);
			sheet.add([homeRow(c, group, w, index++, parent)], key, () => nav.pick(group.item));
			sheet.rects.at(-1)!.tree = { item: group.item, parent, dim: group.dim };
		};
		for (const group of rows) {
			add(group);
			for (const work of group.children) add({ item: work, children: [], changed: work.changed, dim: false }, entryKey(group.item));
		}
	}
	return sheet;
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
