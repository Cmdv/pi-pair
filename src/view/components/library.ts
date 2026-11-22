/** Independent, identity-keyed Work and Plan collections. No relationship is inferred from a label. */
import { workStateWord } from "../../core/work/status.ts";
import { activeProject, type Entry } from "../../app/workspace/queries.ts";
import { fitTo, spread, wrap, safeText, W } from "../theme/paint.ts";
import { Sheet, bar, chips, filterText, listRow, listRule, panel, section, type ListColumn } from "./sheet.ts";
import { profileSummary } from "../pages/settings/profile.ts";
import { filterOf, isOn, type Ctx, type Nav } from "../shell/state.ts";
import type { Place } from "../../app/requests/routing.ts";
import { basename } from "node:path";
import { dropdownControl } from "./dropdown.ts";
import { projectChooser, scopedEntries } from "../pages/projects/selector.ts";

export const label = (item: Entry) => item.kind === "plan" ? "Plan" : "Work";
export const learningBadge = (item: Entry) => item.kind !== "work" ? "" : item.learning ? "Learning" : item.hasPath ? "Learning off" : "";
export const relationship = (item: Entry) => item.planId ? `Plan: ${item.planTitle}` : "No plan";
export const matchesText = (text: string, query: string) => query.toLowerCase().split(/\s+/).filter(Boolean).every((word) => text.toLowerCase().includes(word));
export const matching = (items: Entry[], query: string) => items.filter((item) => matchesText([item.title, item.note, workStateWord(item.status ?? ""), item.project?.root ?? "", label(item), learningBadge(item), item.kind === "work" ? relationship(item) : "", ...(item.profile ? profileSummary(item.profile) : [])].join(" "), query));
export const redKey = (c: Ctx, key: string) => c.p.active ? c.p.bold(c.p.fg("key", key)) : c.p.fg("dim", key);
/** Home, collections and dialogs share aligned rows; their headings decide which labels are redundant. */
export function itemRow(c: Ctx, item: Entry, w: number, indent = 0, options: { focused?: boolean; index?: number; showKind?: boolean; showProject?: boolean } = {}) {
	const { p } = c, active = activeProject(c.ctx.cwd), foreign = !!item.project && item.project.id !== active?.projectId;
	const project = basename(item.project?.root ?? active?.project.root ?? c.ctx.cwd), width = Math.max(1, w - indent), room = Math.max(0, width - 3);
	const focused = options.focused ?? isOn(c, item.project ? `${item.project.id}:${item.id}` : item.id);
	const title = p.bold(p.fg("text", safeText(item.title)));
	const badge = !foreign && item.id === c.shell.subject ? p.bold(p.fg("accent", "This session")) : "";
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
		const session = current && item.id === c.shell.subject ? p.bold(p.fg("accent", "This session")) : "";
		const titleWidth = Math.min(W(title), Math.max(8, Math.floor(width / 2)));
		const badge = session;
		const detailWidth = Math.max(0, width - titleWidth - 2 - (badge ? W(badge) + 3 : 0));
		const detail = [item.project ? basename(item.project.root) : "", item.status === "paused" ? workStateWord(item.status) : "", learningBadge(item), relationship(item)].filter(Boolean).join(" · ");
		// Keep the session marker visible; long titles and secondary details yield first.
		const tail = [detailWidth >= 4 ? p.fg("muted", fitTo(safeText(detail), detailWidth).trimEnd()) : "", badge].filter(Boolean).join(p.fg("muted", " · "));
		sheet.add([`${bar(c, key)} ${spread(fitTo(title, titleWidth), tail, width)}`], key, () => nav.pick(item, from));
		return;
	}
	sheet.add([...wrap(p.bold(p.fg(item.open ? "text" : "muted", safeText(item.title))), Math.max(1, w - 4)).map((line, i) => `${i ? "  " : bar(c, key)} ${line}`),
		...lines([item.project ? basename(item.project.root) : "", item.kind === "plan" ? `${item.open ? "Open" : "Closed"} · ${item.note}` : [workStateWord(item.status ?? ""), learningBadge(item)].filter(Boolean).join(" · ")].filter(Boolean).join(" · ")),
		...(item.kind === "work" ? lines(relationship(item)) : []),
		...(current && item.id === c.shell.subject ? lines("This session", "accent").map((line) => p.bold(line)) : [])], key, () => nav.pick(item, from));
	sheet.add([""]);
}
const activeProjectId = (c: Ctx) => activeProject(c.ctx.cwd)?.projectId;
export type Group = [string, (item: Entry) => boolean];
const HOME_GROUPS: Group[] = [["Plans", (item) => item.kind === "plan"], ["Works", (item) => item.kind === "work"]];
const date = (iso: string) => { const days = Math.floor((Date.now() - Date.parse(iso)) / 86400000); return days <= 0 ? "today" : days === 1 ? "yesterday" : new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" }); };
/** One row per open identity; finished collections open independently filtered dialogs. */
export function homeLibrary(c: Ctx, nav: Nav, all: Entry[], w: number): Sheet {
	const { p, s } = c, sheet = new Sheet(), query = filterOf(s).query;
	const open = matching(all.filter((item) => item.open), query);
	for (const [name, which] of HOME_GROUPS) {
		const items = open.filter(which).sort((a, b) => b.changed.localeCompare(a.changed) || a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
		const total = all.filter((item) => item.open && which(item)).length;
		sheet.add(["", section(c, name, query ? `${items.length} of ${total}` : String(total))]);
		if (!items.length) sheet.add([`    ${p.fg("dim", query ? "No matches." : name === "Plans" ? "No open plans." : "No open work.")}`]);
		for (const [index, item] of items.entries()) {
			const key = item.project ? `${item.project.id}:${item.id}` : item.id;
			sheet.add([itemRow(c, item, w, 2, { index, showKind: false, showProject: s.projectScope === "all" })], key, () => nav.pick(item));
		}
	}
	sheet.add(["", listRule(c, "Finished", w), ""]);
	for (const [index, [name, which]] of [...HOME_GROUPS].reverse().entries()) {
		const items = all.filter((item) => !item.open && which(item)).sort((a, b) => b.changed.localeCompare(a.changed) || a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
		const id = `inactive:${name}`, title = `${p.fg("text", name)}  ${p.fg("muted", String(items.length))}`;
		// Reserve the same inset and focus-marker gutter as a populated collection.
		if (!items.length) { sheet.add([`    ${title}`]); continue; }
		const show = () => nav.modal({ kind: "list", title: `Finished ${name.toLowerCase()}`, items, filter: { query: "", typing: false }, top: 0, rows: 10, from: "home" });
		sheet.add([`  ${listRow(c, Math.max(1, w - 2), { title, right: p.fg("muted", "›"), focused: isOn(c, id), alternate: index % 2 === 1 })}`], id, show, show);
	}
	return sheet;
}
export function lifecycleList(c: Ctx, nav: Nav, all: Entry[], w: number, from: Scope, states = [true, false]): Sheet {
	const sheet = new Sheet(), items = matching(all, filterOf(c.s).query).sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
	for (const open of states) {
		const rows = items.filter((item) => item.open === open);
		if (sheet.lines.length && sheet.lines.at(-1) !== "") sheet.add([""]);
		const name = open ? "Open" : from === "work" ? "Finished" : "Closed";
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
export const SCOPES: Record<Scope, { title: string; description: string; scope: (item: Entry) => boolean }> = {
	plan: {
		title: "Plans", scope: (item) => item.kind === "plan",
		description: "Plans turn a goal into clear tasks. Discuss and approve what needs doing, then use the same plan to guide one or more work items.",
	},
	work: {
		title: "Work", scope: (item) => item.kind === "work",
		description: "Work is where you and the model build, investigate or learn together. Start on its own or follow a plan, keeping conversations and progress in one place.",
	},
};
export function placeList(c: Ctx, nav: Nav, place: Scope): Sheet {
	const { p, s, w } = c, sheet = new Sheet(), table = new Sheet(), tableWidth = Math.max(1, w - 5);
	const sc = SCOPES[place], all = scopedEntries(c).filter(sc.scope);
	sheet.add(["", ...wrap(p.fg("muted", sc.description), Math.max(1, w - 2)).map((line) => ` ${line}`), ""]);
	projectChooser({ ...c, w: tableWidth }, table, nav);
	const learning = s.workLearningFilter ?? "all", status = place === "work" ? s.workFilter ?? "all" : s.planFilter ?? "all";
	const byLearning = all.filter((item) => place !== "work" || learning === "all" || (learning === "on") === !!item.learning);
	const shown = byLearning.filter((item) => status === "all" || (status === "open") === item.open);
	const statuses: ("all" | "open" | "finished" | "closed")[] = place === "work" ? ["all", "open", "finished"] : ["all", "open", "closed"];
	const names = place === "work" ? ["All", "Open", "Finished"] : ["All", "Open", "Closed"];
	const settings = ["all", "on", "off"] as const, learningNames = ["Any", "On", "Off"];
	const statusText = dropdownControl(c, `${place}-status`, "Status", names, statuses.indexOf(status));
	const learningText = dropdownControl(c, "work-learning", "Learning", learningNames, settings.indexOf(learning));
	const wrapLearning = place === "work" && W(statusText) + W(learningText) + 3 > tableWidth;
	const statusY = table.lines.length, learningY = wrapLearning ? statusY + 1 : statusY;
	table.add([` ${statusText}${place === "work" && !wrapLearning ? `  ${learningText}` : ""}`, ...(wrapLearning ? [` ${learningText}`] : []), ""]);
	table.place(`${place}-status`, statusY, 1 + W("Status: "), W(statusText) - W("Status: "), 1, () => nav.modal({ kind: "choice", title: "Status", text: "", anchor: `${place}-status`, selected: statuses.indexOf(status), options: names.map((name, i) => [name, () => { const selected = statuses[i]; if (place === "work" && selected !== "closed") s.workFilter = selected; else if (place === "plan" && selected !== "finished") s.planFilter = selected; delete s.scroll[`${s.place}:list:main`]; }]) }));
	table.rects.at(-1)!.row = `${place}-filters:${statusY}`; table.rects.at(-1)!.dropdown = true;
	if (place === "work") {
		table.place("work-learning", learningY, (wrapLearning ? 1 : W(statusText) + 3) + W("Learning: "), W(learningText) - W("Learning: "), 1, () => nav.modal({ kind: "choice", title: "Learning", text: "", anchor: "work-learning", selected: settings.indexOf(learning), options: learningNames.map((name, i) => [name, () => { s.workLearningFilter = settings[i]; delete s.scroll[`${s.place}:list:main`]; }]) }));
		table.rects.at(-1)!.row = `${place}-filters:${learningY}`; table.rects.at(-1)!.dropdown = true;
	}
	const states = status === "all" ? [true, false] : [status === "open"];
	const list = lifecycleList(c, nav, shown, tableWidth, place, states);
	table.take(list, 0, table.lines.length, tableWidth); table.add(list.lines);
	const filter = ` ${filterText(c, filterOf(s), Math.max(10, w - W(sc.title) - 11))} `, top = sheet.lines.length;
	panel(c, sheet, sc.title, table, "pageBorder", filter);
	sheet.place("filter", top, w - W(filter) - 2, W(filter), 1, () => nav.filter());
	sheet.rects.at(-1)!.mouseOnly = true;
	sheet.fixed = new Sheet();
	if (!s.projectScope || s.projectScope === "all" || s.projectScope === activeProjectId(c)) {
		chips(c, sheet.fixed, [place === "plan" ? "New plan" : "New work"], () => place === "plan" ? nav.newPlan() : nav.newWork(), { plain: true });
	}
	return sheet;
}
