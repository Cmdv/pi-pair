/** Independent, identity-keyed Work and Plan collections. No relationship is inferred from a label. */
import { activeProject, type Entry } from "../../app/workspace/queries.ts";
import { fitTo, spread, wrap, safeText, W } from "../theme/paint.ts";
import { Sheet, bar, chips, filterText, listRow, listRule, panel, section } from "./sheet.ts";
import { profileSummary } from "../pages/settings/profile.ts";
import { filterOf, isOn, type Ctx, type Nav } from "../shell/state.ts";
import type { Place } from "../../app/requests/routing.ts";
import { basename } from "node:path";
import { projectChooser, scopedEntries } from "../pages/projects/selector.ts";

export const label = (item: Entry) => item.kind === "plan" ? "Plan" : "Work";
export const learningBadge = (item: Entry) => item.kind !== "work" ? "" : item.learning ? "Learning" : item.hasPath ? "Learning paused" : "";
export const relationship = (item: Entry) => item.planId ? `Plan: ${item.planTitle}` : "No plan";
export const matchesText = (text: string, query: string) => query.toLowerCase().split(/\s+/).filter(Boolean).every((word) => text.toLowerCase().includes(word));
export const matching = (items: Entry[], query: string) => items.filter((item) => matchesText([item.title, item.note, item.status, item.project?.root ?? "", label(item), learningBadge(item), item.kind === "work" ? relationship(item) : "", ...(item.profile ? profileSummary(item.profile) : [])].join(" "), query));
export const redKey = (c: Ctx, key: string) => c.p.active ? c.p.bold(c.p.fg("key", key)) : c.p.fg("dim", key);
/** Home, collection pages and selection dialogs share one compact, project-qualified row. */
export function itemRow(c: Ctx, item: Entry, w: number, indent = 0, on = isOn(c, item.project ? `${item.project.id}:${item.id}` : item.id)) {
	const { p } = c, active = activeProject(c.ctx.cwd), foreign = !!item.project && item.project.id !== active?.projectId;
	const project = basename(item.project?.root ?? active?.project.root ?? c.ctx.cwd);
	const detail = item.kind === "plan" ? item.note : [item.status, learningBadge(item), relationship(item)].filter(Boolean).join(" · ");
	const badge = foreign ? p.bold(p.fg("warning", "Read only")) : item.id === c.shell.subject ? p.bold(p.fg("accent", "This session")) : "";
	const changed = p.fg("dim", date(item.changed)), right = badge ? `${badge}${w >= 80 ? `  ${changed}` : ""}` : changed;
	return " ".repeat(indent) + listRow(c, Math.max(1, w - indent), {
		title: p.bold(p.fg("text", safeText(item.title))), detail: p.fg("muted", safeText(`${project} · ${detail}`)), right,
		prefix: p.fg(item.kind === "plan" ? "accent" : "warning", label(item).toUpperCase()), focused: on,
	});
}
export function addItem(c: Ctx, sheet: Sheet, nav: Nav, item: Entry, w: number, from?: Place) {
	const key = item.project ? `${item.project.id}:${item.id}` : item.id;
	const current = !item.project || item.project.id === activeProjectId(c);
	const { p } = c, lines = (text: string, tone: "text" | "muted" | "accent" | "warning" = "muted") => wrap(p.fg(tone, safeText(text)), Math.max(1, w - 4)).map((line) => `   ${line}`);
	if (item.kind === "work" && from === "work") {
		const width = Math.max(1, w - 3), title = p.bold(p.fg(item.open ? "text" : "muted", safeText(item.title)));
		const session = current && item.id === c.shell.subject ? p.bold(p.fg("accent", "This session")) : "";
		const titleWidth = Math.min(W(title), Math.max(8, Math.floor(width / 2)));
		const badge = session || (!current ? p.bold(p.fg("warning", "Read only")) : "");
		const detailWidth = Math.max(0, width - titleWidth - 2 - (badge ? W(badge) + 3 : 0));
		const detail = [item.project ? basename(item.project.root) : "", item.status === "paused" ? "Paused" : "", learningBadge(item), relationship(item)].filter(Boolean).join(" · ");
		// Keep the session or read-only marker visible; long titles and secondary details yield first.
		const tail = [detailWidth >= 4 ? p.fg("muted", fitTo(safeText(detail), detailWidth).trimEnd()) : "", badge].filter(Boolean).join(p.fg("muted", " · "));
		sheet.add([`${bar(c, key)} ${spread(fitTo(title, titleWidth), tail, width)}`], key, () => nav.pick(item, from));
		return;
	}
	sheet.add([...wrap(p.bold(p.fg(item.open ? "text" : "muted", safeText(item.title))), Math.max(1, w - 4)).map((line, i) => `${i ? "  " : bar(c, key)} ${line}`),
		...lines([item.project ? basename(item.project.root) : "", item.kind === "plan" ? `${item.open ? "Open" : "Closed"} · ${item.note}` : [item.status, learningBadge(item)].filter(Boolean).join(" · ")].filter(Boolean).join(" · ")),
		...(item.kind === "work" ? lines(relationship(item)) : []),
		...(!current ? lines("Read only", "warning") : current && item.id === c.shell.subject ? lines("This session", "accent").map((line) => p.bold(line)) : [])], key, () => nav.pick(item, from));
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
		for (const item of items) {
			const key = item.project ? `${item.project.id}:${item.id}` : item.id;
			sheet.add([itemRow(c, item, w, 2)], key, () => nav.pick(item));
		}
	}
	sheet.add(["", listRule(c, "Finished", w), ""]);
	for (const [name, which] of [...HOME_GROUPS].reverse()) {
		const items = all.filter((item) => !item.open && which(item)).sort((a, b) => b.changed.localeCompare(a.changed) || a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
		const id = `inactive:${name}`, title = `${p.fg("text", name)}  ${p.fg("muted", String(items.length))}`;
		// Reserve the same inset and focus-marker gutter as a populated collection.
		if (!items.length) { sheet.add([`    ${title}`]); continue; }
		const show = () => nav.modal({ kind: "list", title: `Finished ${name.toLowerCase()}`, items, filter: { query: "", typing: false }, top: 0, rows: 10, from: "home" });
		sheet.add([`  ${listRow(c, Math.max(1, w - 2), { title, right: p.fg("muted", "›"), focused: isOn(c, id) })}`], id, show, show);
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
		for (const item of rows) {
			const key = item.project ? `${item.project.id}:${item.id}` : item.id;
			sheet.add([itemRow(c, item, w, 2)], key, () => nav.pick(item, from));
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
	// Plans and Work already show a read-only badge beside the page title.
	projectChooser({ ...c, w: tableWidth }, table, nav, { readOnly: s.place === "learn" });
	const learning = s.workLearningFilter ?? "all", status = place === "work" ? s.workFilter ?? "all" : s.planFilter ?? "all";
	const byLearning = all.filter((item) => place !== "work" || learning === "all" || (learning === "on") === !!item.learning);
	const shown = byLearning.filter((item) => status === "all" || (status === "open") === item.open);
	const statuses: ("all" | "open" | "finished" | "closed")[] = place === "work" ? ["all", "open", "finished"] : ["all", "open", "closed"];
	const names = place === "work" ? ["All", "Open", "Finished"] : ["All", "Open", "Closed"];
	const settings = ["all", "on", "off"] as const, learningNames = ["Any", "On", "Off"];
	const paintControl = (id: string, label: string) => `${bar(c, id)} ${p.fg(isOn(c, id) ? "controlFocus" : "accent", label)} ${p.fg("muted", "▾")}`;
	const statusText = paintControl(`${place}-status`, `Status: ${names[statuses.indexOf(status)]}`);
	const learningText = paintControl("work-learning", `Learning: ${learningNames[settings.indexOf(learning)]}`);
	const wrapLearning = place === "work" && W(statusText) + W(learningText) + 3 > tableWidth;
	const statusY = table.lines.length, learningY = wrapLearning ? statusY + 1 : statusY;
	table.add([` ${statusText}${place === "work" && !wrapLearning ? `  ${learningText}` : ""}`, ...(wrapLearning ? [` ${learningText}`] : []), ""]);
	table.place(`${place}-status`, statusY, 1, W(statusText), 1, () => nav.modal({ kind: "choice", title: "Status", text: "", options: names.map((name, i) => [name, () => { const selected = statuses[i]; if (place === "work" && selected !== "closed") s.workFilter = selected; else if (place === "plan" && selected !== "finished") s.planFilter = selected; delete s.scroll[`${s.place}:list:main`]; }]) }));
	table.rects.at(-1)!.row = `${place}-filters:${statusY}`;
	if (place === "work") {
		table.place("work-learning", learningY, wrapLearning ? 1 : W(statusText) + 3, W(learningText), 1, () => nav.modal({ kind: "choice", title: "Learning", text: "", options: learningNames.map((name, i) => [name, () => { s.workLearningFilter = settings[i]; delete s.scroll[`${s.place}:list:main`]; }]) }));
		table.rects.at(-1)!.row = `${place}-filters:${learningY}`;
	}
	const states = status === "all" ? [true, false] : [status === "open"];
	const list = lifecycleList(c, nav, shown, tableWidth, place, states);
	table.take(list, 0, table.lines.length, tableWidth); table.add(list.lines);
	const filter = ` ${filterText(c, filterOf(s), Math.max(10, w - W(sc.title) - 11))} `, top = sheet.lines.length;
	panel(c, sheet, sc.title, table, "borderMuted", filter);
	sheet.place("filter", top, w - W(filter) - 2, W(filter), 1, () => nav.filter());
	sheet.rects.at(-1)!.mouseOnly = true;
	sheet.fixed = new Sheet();
	const foreign = s.projectScope && s.projectScope !== "all" && s.projectScope !== activeProjectId(c);
	const action = foreign ? "Switch project…" : place === "plan" ? "New plan" : "New work";
	chips(c, sheet.fixed, [action], () => foreign ? nav.switchProject(s.projectScope) : place === "plan" ? nav.newPlan() : nav.newWork(), { plain: true });
	return sheet;
}
