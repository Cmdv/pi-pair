/** Pair's two fixed header rows and the reply chip on the right of the existing trail row. */
import { truncateToWidth } from "@earendil-works/pi-tui";
import { type Home } from "../../app/requests/routing.ts";
import type { Workspace } from "../../core/storage/model.ts";
import { hot } from "../components/sheet.ts";
import { fitTo, LOGO, safeText, W } from "../theme/paint.ts";
import { PARENT, PLACES, tabAvailable, type Ctx, type Nav, type Rect } from "./state.ts";

const tabOf = (home: Home) => PARENT[home.place] ?? home.place;
function destination(home: Home, state?: Workspace) {
	if (home.key === "talk") return "π › Pi chat";
	const plan = tabOf(home) === "plan", tab = plan ? "Plan" : "Work";
	const owner = home.subject && (plan ? state?.plans : state?.works)?.[home.subject]?.title;
	const label = home.label.replace(/^(Plan|Work) · /, "");
	return safeText([tab, ...(owner && owner !== label ? [owner] : []), label].join(" › ")).replace(/[\r\n\t]+/g, " ");
}

export function replyHeader(c: Ctx, nav: Nav, rects: Rect[], trail: string, replies: Home[], question?: Home, state?: Workspace) {
	const { s, p, w } = c, end = w - 2, pending = replies[0];
	const tabs = PLACES.map(([place, name, key, tab]) => {
		const label = (tab ?? name).toLowerCase(), selected = (PARENT[s.place] ?? s.place) === place;
		const target = replies.find(home => tabOf(home) === place);
		const word = target ? p.notice(label, "tab") : tabAvailable(c, place) ? hot(c, label, 0, selected ? "text" : "muted") : p.fg("dim", label);
		return { place, key, target, text: selected ? `[${word}]` : ` ${word} ` };
	});
	const menu = tabs.map(t => t.text).join(" "), tools = hot(c, "settings", 0, "muted"), settingsX = end - W(tools);
	let x = end - W(menu), stem = 0;
	for (const { place, key, target, text } of tabs) {
		const width = W(text);
		rects.push({ id: `tab:${place}`, x, y: 0, w: width, h: 1, region: "place", key: target ? key : undefined, act: () => target ? nav.returnReply(target) : nav.visit(place) });
		if (target && target === pending) stem = Math.min(x + Math.floor(width / 2), settingsX - 1);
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
		const label = truncateToWidth(destination(pending, state), end - 8 - W(status) - 5, "…");
		const chip = p.notice(` ${status}`) + p.notice(` — ${label} `, "destination"), width = W(chip);
		cue = { id: "return:reply", key: "r", label: "Reply", x: end - width, y: 2, w: width, h: 1, region: "place", act: () => nav.returnReply(pending) };
		rects.push(cue);
		trail = fitTo(trail.trimEnd(), cue.x - 1) + " " + chip + (pi ? line("┛") : "");
	}
	return { bands, trail, cue };
}
