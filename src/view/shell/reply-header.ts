/** Pair's two fixed header rows and the reply chip on the right of the existing trail row. */
import { truncateToWidth } from "@earendil-works/pi-tui";
import { type Home } from "../../app/requests/routing.ts";
import type { Workspace } from "../../core/storage/model.ts";
import { contextTask } from "../../core/work/presentation.ts";
import { hot } from "../components/sheet.ts";
import { fitTo, LOGO, safeText, W } from "../theme/paint.ts";
import { PARENT, PLACES, tabAvailable, type Ctx, type Nav, type Rect } from "./state.ts";

const tabOf = (home: Home) => PARENT[home.place] ?? home.place;
function destination(home: Home, room: number, state?: Workspace) {
	if (home.key === "talk") return "π › Pi chat";
	const plan = tabOf(home) === "plan", tab = plan ? "Plan" : "Work";
	const owner = home.subject && (plan ? state?.plans : state?.works)?.[home.subject]?.title;
	const work = home.subject ? state?.works[home.subject] : undefined;
	const context = home.contextId ? work?.contexts[home.contextId] : undefined;
	const task = context && contextTask(context);
	const label = home.label.replace(/^(Plan|Work) · /, "");
	const parts: string[] = [];
	if (task && !label.startsWith(`Task ${task} ·`)) parts.push(`Task ${task}`);
	if (home.key === "learn" && home.step && label !== `Lesson ${home.step}`) parts.push(`Lesson ${home.step}`);
	if (label !== owner || !parts.length) parts.push(label);
	const clean = (text: string) => safeText(text).replace(/[\r\n\t]+/g, " ");
	let detail = clean(parts.join(" › "));
	// Keep the Work name and numbered path ahead of optional Step prose.
	if (owner && W(tab) + W(clean(owner)) + W(detail) + 6 > room)
		detail = detail.replace(/(Step \d+) · .+$/, "$1");
	const title = owner && owner !== label ? truncateToWidth(clean(owner), Math.max(0, room - W(tab) - W(detail) - 6), "…") : "";
	return [tab, title, detail].filter(Boolean).join(" › ");
}

export function replyHeader(c: Ctx, nav: Nav, rects: Rect[], trail: string, replies: Home[], question?: Home, state?: Workspace) {
	const { s, p, w } = c, end = w - 2, pending = replies[0];
	const tabs = PLACES.map(([place, name, , tab]) => {
		const label = (tab ?? name).toLowerCase(), selected = (PARENT[s.place] ?? s.place) === place;
		const target = replies.find(home => tabOf(home) === place);
		const word = target ? p.notice(label, "tab") : tabAvailable(c, place) ? hot(c, label, 0, selected ? "text" : "muted") : p.fg("dim", label);
		return { place, target, text: selected ? `[${word}]` : ` ${word} ` };
	});
	const menu = tabs.map(t => t.text).join(" "), tools = hot(c, "settings", 0, "muted"), settingsX = end - W(tools);
	let x = end - W(menu), stem = 0;
	for (const { place, target, text } of tabs) {
		const width = W(text);
		rects.push({ id: `tab:${place}`, x, y: 0, w: width, h: 1, region: "place", act: () => nav.visit(place) });
		const center = x + Math.floor(width / 2);
		if (target && target === pending && center < settingsX - 1) stem = center;
		x += width + 1;
	}
	rects.push({ id: "utility:settings", key: "s", x: settingsX, y: 1, w: W(tools), h: 1, region: "place", act: () => nav.go("settings") });
	const pi = pending?.key === "talk", line = (text: string) => p.fg("notice", text);
	const logo = (row: number) => ` ${p.grad(LOGO[row], "accent", "success")}`;
	// For π the wire uses the trailing space after the tab, then the gutter outside Settings.
	const top = fitTo(logo(0), end - W(menu)) + (pi && s.place !== "talk" ? menu.slice(0, -1) + line("━┓") : menu + (pi ? line("┓") : ""));
	const second = stem && !pi ? fitTo(logo(1), stem) + line("▎") + " ".repeat(settingsX - stem - 1) : fitTo(logo(1), settingsX);
	const bands = [top, second + tools + (pi ? line("┃") : "")].map(row => p.band(row, w, "customMessageBg", "selectedBg"));
	let cue: Rect | undefined;
	if (pending) {
		const status = pending === question ? "New question" : "New reply";
		// Leave a few cells for the trail even on a 38-column terminal. Trim by display width, not code units.
		const room = end - 8 - W(status) - 5;
		const label = truncateToWidth(destination(pending, room, state), room, "…");
		const chip = p.notice(` ${status}`) + p.notice(` — ${label} `, "destination"), width = W(chip);
		cue = { id: "return:reply", key: "r", label: "Reply", x: end - width, y: 2, w: width, h: 1, region: "place", act: () => nav.returnReply(pending) };
		rects.push(cue);
		trail = fitTo(trail.trimEnd(), cue.x - 1) + " " + chip + (pi ? line("┛") : "");
	}
	return { bands, trail, cue };
}
