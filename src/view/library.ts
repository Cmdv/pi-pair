/** Independent, identity-keyed Work and Plan collections. No relationship is inferred from a label. */
import { entries, type Entry } from "../core/runtime-store.ts";
import { spread, wrap, safeText } from "./paint.ts";
import { Sheet, bar, chips, hot, section } from "./shared.ts";
import { profileSummary } from "./profile.ts";
import { filterOf, isOn, type Ctx, type Nav } from "./state.ts";
import type { Place } from "./routing.ts";

export const label = (item: Entry) => item.kind === "plan" ? "Plan" : "Work";
export const learningBadge = (item: Entry) => item.kind !== "work" ? "" : item.learning ? "Learning" : item.hasPath ? "Learning paused" : "";
export const relationship = (item: Entry) => item.planId ? `Plan: ${item.planTitle}` : "No plan";
export const matchesText = (text: string, query: string) => query.toLowerCase().split(/\s+/).filter(Boolean).every((word) => text.toLowerCase().includes(word));
export const matching = (items: Entry[], query: string) => items.filter((item) => matchesText([item.title, item.note, label(item), learningBadge(item), ...(item.profile ? profileSummary(item.profile) : [])].join(" "), query));
export const redKey = (c: Ctx, key: string) => c.p.active ? c.p.bold(c.p.fg("key", key)) : c.p.fg("dim", key);
/** Compact form for generic selection dialogs; collection rows below wrap instead of truncating. */
export function itemRow(c: Ctx, item: Entry, w: number, indent = 0, on = isOn(c, item.id)) {
	return spread(`${" ".repeat(indent)}${on ? c.p.fg("focus", "▌") : " "}${c.p.fg("text", safeText(item.title))}`, c.p.fg("muted", item.kind === "plan" ? item.note : learningBadge(item)), w);
}
export function addItem(c: Ctx, sheet: Sheet, nav: Nav, item: Entry, w: number, from?: Place) {
	const { p, s } = c, lines = (text: string, tone: "text" | "muted" | "dim" = "muted") => wrap(p.fg(tone, safeText(text)), Math.max(1, w - 4)).map((line) => `   ${line}`);
	sheet.add([...wrap(p.bold(p.fg(item.open ? "text" : "muted", safeText(item.title))), Math.max(1, w - 4)).map((line, i) => `${i ? "  " : bar(c, item.id)} ${line}`),
		...lines(item.kind === "plan" ? `${item.open ? "Open" : "Closed"} · ${item.note}` : `${item.status} · ${item.profile?.driver === "model" ? "Model drives" : "You drive"}${learningBadge(item) ? ` · ${learningBadge(item)}` : ""}`),
		...(item.kind === "work" ? lines(relationship(item)) : []),
		...(item.id === c.shell.subject ? lines("This session", "dim") : [])], item.id, () => nav.pick(item, from));
	if (item.profile) {
		const id = `profile:${item.id}`, expanded = s.open.has(id);
		sheet.add(lines(`${expanded ? "▾" : "▸"} Profile · Tab ${expanded ? "collapse" : "expand"}`, "dim"), id, undefined, () => nav.toggle(id));
		if (expanded) sheet.add(profileSummary(item.profile).flatMap((line) => lines(line)));
	}
	sheet.add([""]);
}
export type Group = [string, (item: Entry) => boolean];
export const HOME_CLOSED: Group[] = [["Work", (item) => item.kind === "work"], ["Plans", (item) => item.kind === "plan"]];
export function openThenClosed(c: Ctx, nav: Nav, all: Entry[], groups: Group[], w: number, from?: Place): Sheet {
	const sheet = new Sheet(), list = matching(all, filterOf(c.s).query);
	for (const [name, which] of groups) {
		const items = list.filter(which).sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
		if (groups.length > 1) sheet.add([section(c, name)]);
		for (const open of [true, false]) {
			const rows = items.filter((item) => item.open === open);
			sheet.add([section(c, open ? "Open" : "Closed", String(rows.length))]);
			if (!rows.length) sheet.add([`  ${c.p.fg("dim", filterOf(c.s).query ? "No matches." : "Nothing here yet.")}`, ""]);
			for (const item of rows) addItem(c, sheet, nav, item, w, from);
		}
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
export const SCOPES: Record<Scope, { title: string; scope: (item: Entry) => boolean; closed: Group[] }> = {
	plan: { title: "Plans", scope: (item) => item.kind === "plan", closed: [["Plans", () => true]] },
	work: { title: "Work", scope: (item) => item.kind === "work", closed: [["Work", () => true]] },
};
export function placeList(c: Ctx, nav: Nav, place: Scope): Sheet {
	const { p, s, w } = c, sheet = new Sheet(), sc = SCOPES[place], all = entries(c.ctx.cwd).filter(sc.scope);
	const shown = all.filter((item) => place !== "work" || !s.workFilter || s.workFilter === "all" || (s.workFilter === "on") === !!item.learning);
	sheet.add(wrap(p.fg("muted", "Browse without starting a request. Open a session explicitly to work on another item."), w - 2).map((line) => ` ${line}`));
	if (place === "work") {
		const filters = ["All work", "Learning on", "Learning off"], chosen = s.workFilter === "on" ? 1 : s.workFilter === "off" ? 2 : 0;
		chips(c, sheet, filters.map((label, i) => `${i === chosen ? "● " : ""}${label}`), (label) => { s.workFilter = label.endsWith("on") ? "on" : label.endsWith("off") ? "off" : "all"; delete s.scroll["work:main"]; }, { keys: Object.fromEntries(filters.map((label, i) => [`${i === chosen ? "● " : ""}${label}`, String(i)])) });
		for (const rect of sheet.rects) rect.mouseOnly = true;
	}
	sheet.add([""]);
	filterBox(c, sheet, nav, sc.title, openThenClosed(c, nav, shown, sc.closed, w - 4, place), matching(shown, filterOf(s).query).length, all.length, w);
	sheet.fixed = new Sheet();
	chips(c, sheet.fixed, [place === "plan" ? "New plan" : "New work"], () => place === "plan" ? nav.newPlan() : nav.newWork());
	return sheet;
}
