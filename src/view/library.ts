/** Independent, identity-keyed Work and Plan collections. No relationship is inferred from a label. */
import { entries, type Entry } from "../core/runtime-store.ts";
import { fitTo, spread, wrap, safeText, W } from "./paint.ts";
import { Sheet, bar, chips, hot, section } from "./shared.ts";
import { profileSummary, setting } from "./profile.ts";
import { filterOf, isOn, type Ctx, type Nav } from "./state.ts";
import type { Place } from "./routing.ts";

export const label = (item: Entry) => item.kind === "plan" ? "Plan" : "Work";
export const learningBadge = (item: Entry) => item.kind !== "work" ? "" : item.learning ? "Learning" : item.hasPath ? "Learning paused" : "";
export const relationship = (item: Entry) => item.planId ? `Plan: ${item.planTitle}` : "No plan";
export const matchesText = (text: string, query: string) => query.toLowerCase().split(/\s+/).filter(Boolean).every((word) => text.toLowerCase().includes(word));
export const matching = (items: Entry[], query: string) => items.filter((item) => matchesText([item.title, item.note, label(item), learningBadge(item), ...(item.profile ? profileSummary(item.profile) : [])].join(" "), query));
export const redKey = (c: Ctx, key: string) => c.p.active ? c.p.bold(c.p.fg("key", key)) : c.p.fg("dim", key);
/** Compact form for generic selection dialogs. */
export function itemRow(c: Ctx, item: Entry, w: number, indent = 0, on = isOn(c, item.id)) {
	return spread(`${" ".repeat(indent)}${on ? c.p.fg("controlFocus", "▌") : " "}${c.p.fg("text", safeText(item.title))}`, c.p.fg("muted", item.kind === "plan" ? item.note : learningBadge(item)), w);
}
export function addItem(c: Ctx, sheet: Sheet, nav: Nav, item: Entry, w: number, from?: Place) {
	const { p } = c, lines = (text: string, tone: "text" | "muted" | "accent" = "muted") => wrap(p.fg(tone, safeText(text)), Math.max(1, w - 4)).map((line) => `   ${line}`);
	if (item.kind === "work" && from === "work") {
		const width = Math.max(1, w - 3), title = p.bold(p.fg(item.open ? "text" : "muted", safeText(item.title)));
		const current = item.id === c.shell.subject ? p.bold(p.fg("accent", "This session")) : "";
		const titleWidth = Math.min(W(title), Math.max(8, Math.floor(width / 2)));
		const detailWidth = Math.max(0, width - titleWidth - 2 - (current ? W(current) + 3 : 0));
		const detail = [item.status === "paused" ? "Paused" : "", learningBadge(item), relationship(item)].filter(Boolean).join(" · ");
		// Keep the session marker visible; long titles and secondary details yield first.
		const tail = [detailWidth >= 4 ? p.fg("muted", fitTo(safeText(detail), detailWidth).trimEnd()) : "", current].filter(Boolean).join(p.fg("muted", " · "));
		sheet.add([`${bar(c, item.id)} ${spread(fitTo(title, titleWidth), tail, width)}`], item.id, () => nav.pick(item, from));
		return;
	}
	sheet.add([...wrap(p.bold(p.fg(item.open ? "text" : "muted", safeText(item.title))), Math.max(1, w - 4)).map((line, i) => `${i ? "  " : bar(c, item.id)} ${line}`),
		...lines(item.kind === "plan" ? `${item.open ? "Open" : "Closed"} · ${item.note}` : [item.status, learningBadge(item)].filter(Boolean).join(" · ")),
		...(item.kind === "work" ? lines(relationship(item)) : []),
		...(item.id === c.shell.subject ? lines("This session", "accent").map((line) => p.bold(line)) : [])], item.id, () => nav.pick(item, from));
	sheet.add([""]);
}
export type Group = [string, (item: Entry) => boolean];
const HOME_GROUPS: Group[] = [["Plans", (item) => item.kind === "plan"], ["Work", (item) => item.kind === "work"]];
const date = (iso: string) => { const days = Math.floor((Date.now() - Date.parse(iso)) / 86400000); return days <= 0 ? "today" : days === 1 ? "yesterday" : new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" }); };
/** Home is an index, not the expanded collection editor: one row per open identity. */
export function homeLibrary(c: Ctx, nav: Nav, all: Entry[], w: number): Sheet {
	const { p, s } = c, sheet = new Sheet(), query = filterOf(s).query, list = matching(all, query);
	sheet.add([section(c, "Open")]);
	// Rows sit two columns in from their group's heading, with dates ending where the heading's rule ends; a blank line parts the groups.
	const open = list.filter((item) => item.open), grouped = HOME_GROUPS.every(([, which]) => open.some(which));
	let first = true;
	for (const [name, which] of HOME_GROUPS) {
		const items = open.filter(which).sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
		if (!items.length) continue;
		if (grouped && !first) sheet.add([""]);
		first = false;
		if (grouped) sheet.add([`  ${p.bold(p.fg("text", name))} ${p.fg("dim", String(items.length))} ${p.fg("borderMuted", "─".repeat(Math.max(0, w - W(name) - String(items.length).length - 5)))}`]);
		for (const item of items) {
			const detail = item.kind === "plan" ? item.note : [item.status, learningBadge(item), relationship(item)].filter(Boolean).join(" · ");
			const text = `${p.fg(item.kind === "plan" ? "accent" : "warning", label(item).padEnd(6))} ${p.fg("text", safeText(item.title).replace(/[\t\r\n]+/g, " "))}  ${p.fg("muted", safeText(detail).replace(/[\t\r\n]+/g, " "))}${item.id === c.shell.subject ? p.bold(p.fg("accent", " · This session")) : ""}`;
			sheet.add([`  ${bar(c, item.id)} ${spread(text, p.fg("dim", date(item.changed)), w - 5)}`], item.id, () => nav.pick(item));
		}
	}
	if (!open.length) sheet.add([`    ${p.fg("dim", query ? "No matches." : "Nothing here yet.")}`]);
	let count = 0;
	for (const [name, which] of HOME_GROUPS) {
		const items = all.filter((item) => !item.open && which(item)), hits = matching(items, query);
		if (!items.length) continue;
		sheet.add(["", section(c, name === "Work" ? "Finished Work" : "Closed Plans", "Enter opens the whole list")]);
		if (!hits.length) { sheet.add([`    ${p.fg("dim", "No matches.")}`]); continue; }
		const id = `inactive:${name}`, key = String(++count), show = () => nav.modal({ kind: "list", title: name, items, filter: { query, typing: false }, top: 0, rows: 10 });
		sheet.add([`  ${bar(c, id)} ${redKey(c, key)} ${p.fg("accent", "▸")} ${p.fg("text", name)}  ${p.fg("muted", query ? `${hits.length} of ${items.length}` : String(items.length))}`], id, show, show);
		sheet.rects.at(-1)!.key = key;
	}
	return sheet;
}
export function lifecycleList(c: Ctx, nav: Nav, all: Entry[], w: number, from: Scope, states = [true, false]): Sheet {
	const sheet = new Sheet(), items = matching(all, filterOf(c.s).query).sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
	for (const open of states) {
		const rows = items.filter((item) => item.open === open);
		if (sheet.lines.length && sheet.lines.at(-1) !== "") sheet.add([""]);
		sheet.add([section(c, open ? "Open" : from === "work" ? "Finished" : "Closed", String(rows.length))]);
		if (!rows.length) sheet.add([`  ${c.p.fg("dim", filterOf(c.s).query ? "No matches." : "Nothing here yet.")}`, ""]);
		for (const item of rows) addItem(c, sheet, nav, item, w, from);
	}
	return sheet;
}
export function filterBox(c: Ctx, sheet: Sheet, nav: Nav, title: string, inner: Sheet, shown: number, total: number, w: number) {
	const { p, s } = c, filter = filterOf(s), y = sheet.lines.length;
	const right = filter.typing ? ` ${p.fg("accent", "filter:")} ${p.fg("text", filter.query)}${p.fg("accent", "█")} ` : filter.query ? ` ${p.fg("accent", "filter:")} ${p.fg("text", filter.query)} ${p.fg("dim", `· ${shown} of ${total} · esc clears`)} ` : ` ${hot(c, "filter", 0, "muted")} `;
	const on = filter.typing || inner.rects.some((rect) => isOn(c, rect.id));
	sheet.add(p.box(inner.lines.map((line) => ` ${line}`), w - 1, inner.lines.length + 2, { title: ` ${p.bold(p.fg("accent", title))} `, right, tone: on ? "focus" : "borderMuted" }).map((line) => ` ${line}`));
	sheet.place("filter", y, 1, w - 1, 1, () => nav.filter()); sheet.rects.at(-1)!.mouseOnly = true;
	sheet.take(inner, 3, y + 1, w - 4);
}
export type Scope = "plan" | "work";
export const SCOPES: Record<Scope, { title: string; scope: (item: Entry) => boolean }> = {
	plan: { title: "Plans", scope: (item) => item.kind === "plan" },
	work: { title: "Work", scope: (item) => item.kind === "work" },
};
export function placeList(c: Ctx, nav: Nav, place: Scope): Sheet {
	const { p, s, w } = c, sheet = new Sheet(), sc = SCOPES[place], all = entries(c.ctx.cwd).filter(sc.scope);
	const learning = s.workLearningFilter ?? "all", status = s.workFilter ?? "all";
	const byLearning = all.filter((item) => place !== "work" || learning === "all" || (learning === "on") === !!item.learning);
	const shown = byLearning.filter((item) => place !== "work" || status === "all" || (status === "open") === item.open);
	sheet.add(wrap(p.fg("muted", "Opening starts nothing. Another Plan or Work opens in its own Pi session and picks up where it left off."), w - 2).map((line) => ` ${line}`));
	if (place === "work") {
		const statuses = ["all", "open", "finished"] as const, names = ["All", "Open", "Finished"];
		const labels = names.map((name, i) => `${name} · ${byLearning.filter((item) => i === 0 || item.open === (i === 1)).length}`);
		setting(c, sheet, "Status", "work-status", labels, statuses.indexOf(status), (i) => { s.workFilter = statuses[i]; delete s.scroll["work:main"]; });
		const settings = ["all", "on", "off"] as const;
		setting(c, sheet, "Learning", "work-learning", ["Any", "On", "Off"], settings.indexOf(learning), (i) => { s.workLearningFilter = settings[i]; delete s.scroll["work:main"]; });
	}
	sheet.add([""]);
	const states = place !== "work" || status === "all" ? [true, false] : [status === "open"];
	filterBox(c, sheet, nav, sc.title, lifecycleList(c, nav, shown, w - 4, place, states), matching(shown, filterOf(s).query).length, all.length, w);
	sheet.fixed = new Sheet();
	chips(c, sheet.fixed, [place === "plan" ? "New plan" : "New work"], () => place === "plan" ? nav.newPlan() : nav.newWork(), { plain: true, focusable: true });
	return sheet;
}
