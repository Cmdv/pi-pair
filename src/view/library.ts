/** The same indexed rows, btop filter and open/closed lists for Home, each place and modal lists. */
import { displayTitle, entries, type Entry } from "../core/runtime-store.ts";
import { spread, W, safeText, type Tone } from "./paint.ts";
import { Sheet, bar, chips, hot, section } from "./shared.ts";
import { filterOf, fits, isOn, subjectOf, type Ctx, type Nav } from "./state.ts";
import type { Place } from "./routing.ts";

export const label = (item: Entry) => item.kind === "plan" ? "plan" : item.onPlan ? `plan·${item.kind}` : item.kind;
export const matchesText = (text: string, query: string) => query.toLowerCase().split(/\s+/).filter(Boolean).every((word) => text.toLowerCase().includes(word));
export const matching = (items: Entry[], query: string) => items.filter((item) => matchesText(`${item.title} ${item.workTitle ?? ""} ${item.lessonTitle ?? ""} ${label(item)}`, query));
const TONE: Record<Entry["kind"], Tone> = { plan: "accent", work: "warning", lesson: "success" };
export const redKey = (c: Ctx, key: string) => c.p.active ? c.p.bold(c.p.fg("key", key)) : c.p.fg("dim", key);
const date = (iso: string) => { const days = Math.floor((Date.now() - Date.parse(iso)) / 86400000); return days <= 0 ? "today" : days === 1 ? "yesterday" : new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" }); };
export function itemRow(c: Ctx, item: Entry, w: number, indent = 0, on = isOn(c, item.id)) {
	const { p, shell } = c, here = item.id === shell.subject ? p.fg("accent", "  ● this session") : "";
	const left = `${" ".repeat(indent)}${p.fg(item.open ? TONE[item.kind] : "dim", label(item).padEnd(11))} ${p.fg(item.open ? "text" : "muted", safeText(c.s.place === "plan" ? item.title : displayTitle(item)))}  ${p.fg(item.open ? "muted" : "dim", safeText(item.note))}${here}`;
	return `${on ? p.fg("focus", "▌") : " "}${spread(left, `${p.fg("dim", date(item.changed))} `, w - 1)}`;
}
export type Group = [string, (item: Entry) => boolean];
export const HOME_CLOSED: Group[] = [["Plans", (item) => item.onPlan], ["Work without a plan", (item) => !item.onPlan && item.kind === "work"], ["Lessons without a plan", (item) => !item.onPlan && item.kind === "lesson"]];
export function openThenClosed(c: Ctx, nav: Nav, all: Entry[], groups: Group[], w: number, from?: Place): Sheet {
	const { p, s } = c, sheet = new Sheet(), query = filterOf(s).query, list = matching(all, query);
	sheet.add([section(c, "Open")]);
	let any = 0;
	const both = all.some((item) => item.onPlan) && all.some((item) => !item.onPlan);
	for (const [name, on] of [["On a plan", true], ["No plan", false]] as const) {
		const items = list.filter((item) => item.open && item.onPlan === on);
		if (!items.length) continue;
		any++;
		if (both) sheet.add([...(any > 1 ? [""] : []), `  ${p.bold(p.fg("text", name))} ${p.fg("dim", String(items.length))} ${p.fg("borderMuted", "─".repeat(Math.max(0, w - W(name) - 5 - String(items.length).length)))}`]);
		for (const item of items) sheet.add([itemRow(c, item, w, 3)], item.id, () => nav.pick(item, from));
	}
	if (!any) sheet.add([`  ${p.fg("dim", query ? "Nothing open matches." : "Nothing open yet.")}`]);
	sheet.add(["", section(c, "Closed", "Enter opens the whole list")]);
	let count = 0;
	for (const [name, which] of groups) {
		const items = all.filter((item) => !item.open && which(item)), hits = matching(items, query);
		if (!items.length || query && !hits.length) continue;
		const id = `closed:${name}`, key = String(++count), open = () => nav.modal({ kind: "list", title: name, items, filter: { query, typing: false }, top: 0, rows: 10, from });
		sheet.add([`${bar(c, id)} ${redKey(c, key)} ${p.fg("accent", "▸")} ${p.fg("text", name)}  ${p.fg("muted", query ? `${hits.length} of ${items.length}` : String(items.length))}`], id, open, open);
		sheet.rects.at(-1)!.key = key;
	}
	if (!all.some((item) => !item.open)) sheet.add([`  ${p.fg("dim", "Nothing closed.")}`]);
	return sheet;
}
export function filterBox(c: Ctx, sheet: Sheet, nav: Nav, title: string, inner: Sheet, shown: number, total: number, w: number) {
	const { p, s } = c, filter = filterOf(s), y = sheet.lines.length;
	const right = filter.typing ? ` ${p.fg("accent", "filter:")} ${p.fg("text", filter.query)}${p.fg("accent", "█")} ` : filter.query ? ` ${p.fg("accent", "filter:")} ${p.fg("text", filter.query)} ${p.fg("dim", `· ${shown} of ${total} · esc clears`)} ` : ` ${hot(c, "filter", 0, "muted")} `;
	const on = filter.typing || inner.rects.some((rect) => isOn(c, rect.id));
	sheet.add(p.box(inner.lines.map((line) => ` ${line}`), w - 1, inner.lines.length + 2, { title: ` ${p.bold(p.fg("accent", title))} `, right, tone: on ? "focus" : "borderMuted" }).map((line) => ` ${line}`));
	sheet.place("filter", y, 1, w - 1, 1, () => nav.filter());
	// The header is a mouse/filter shortcut, not an extra stop before the first row.
	sheet.rects.at(-1)!.mouseOnly = true;
	sheet.take(inner, 3, y + 1, w - 4);
}
export type Scope = "plan" | "work" | "learn";
export const SCOPES: Record<Scope, { title: string; scope: (item: Entry) => boolean; closed: Group[] }> = {
	plan: { title: "Plans", scope: (item) => item.kind === "plan", closed: [["Plans", () => true]] },
	work: { title: "Work", scope: (item) => item.kind === "work", closed: [["Work on a plan", (item) => item.onPlan], ["Work without a plan", (item) => !item.onPlan]] },
	learn: { title: "Learning", scope: (item) => item.kind === "work" && !!item.learning, closed: [["Lessons on a plan", (item) => item.onPlan], ["Lessons without a plan", (item) => !item.onPlan]] },
};
export function placeList(c: Ctx, nav: Nav, place: Scope): Sheet {
	const { p, s, w } = c, sheet = new Sheet(), sc = SCOPES[place], all = entries(c.ctx.cwd).filter(sc.scope), subject = subjectOf(c);
	sheet.add([` ${p.fg("muted", `${all.filter((item) => item.open).length} open · ${all.filter((item) => !item.open).length} closed`)}`,
		` ${p.fg("muted", !subject ? "Nothing is chosen in this session yet: choose one, or start a new one." : fits(place, subject) ? `This session is on ${safeText(displayTitle(subject))}; Enter on it goes back to it.` : `This session is on ${safeText(displayTitle(subject))}. Another one opens in a session of its own.`)}`, ""]);
	if (subject?.kind === "plan" && place === "work") { chips(c, sheet, [`Start work on ${subject.title}`], () => nav.work("Start work")); sheet.add([""]); }
	filterBox(c, sheet, nav, sc.title, openThenClosed(c, nav, all, sc.closed, w - 4, place), matching(all, filterOf(s).query).length, all.length, w);
	sheet.add([""]);
	chips(c, sheet, [place === "plan" ? "New plan" : place === "work" ? "New work" : "New lesson"], () => place === "plan" ? nav.newPlan() : place === "work" ? nav.newWork() : nav.newLesson());
	return sheet;
}
