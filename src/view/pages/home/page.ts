/** Home: one toolbar row, Plans and Works in sections, the focused row's details and the page bar. Browsing never adopts a session. */
import { mixColors } from "@earendil-works/pi-tui";
import { fitTo } from "../../theme/paint.ts";
import { paletteFor } from "../../theme/palette.ts";
import { Sheet, chips, hot, NEW_WORK_KEY } from "../../components/sheet.ts";
import { filterOf, isOn, type Ctx, type Nav } from "../../shell/state.ts";
import { homeCount, homeDetails, homeGroups, homeList, moreCue, HOME_VIEWS } from "../../components/library.ts";
import { dropdownField, dropdownState, focusMark } from "../../components/dropdown.ts";
import { inputField } from "../../components/text-input.ts";
import { projectChooser, scopedEntries } from "../projects/selector.ts";
import { welcomeHome } from "./welcome.ts";
import { PULL_START } from "./pull.ts";

/** Home's keys, at the right of the trail row wherever focus is. */
export const HOME_HINT = "Tab groups · ↑↓ rows · → select child Work · Enter open · m manage";

export function homePage(c: Ctx, nav: Nav): Sheet {
	const { p, s, w } = c, sheet = new Sheet(), filter = filterOf(s);
	if (s.homeMotion) s.homeMotion.visible = false;
	projectChooser(c, sheet, nav);
	// Reuse the count at departure. Don't scan the catalog on every animation frame.
	if (s.homeWelcome) {
		const welcome = welcomeHome(c, nav, sheet, s.homeWelcome.count);
		if (s.homeWelcome.pull && s.homeMotion && s.homeMotion.opening < 0) {
			// Fade just the shortcut text into a quiet theme colour; leave the breadcrumb alone.
			const fade = Math.max(0, 1 - s.homeMotion.opening / PULL_START);
			welcome.hint = fade === 0 ? p.fg("dim", HOME_HINT) : c.t.style(HOME_HINT, {
				fg: mixColors(c.t.colors.dim, paletteFor(c.t).surface, fade, "srgb"),
			});
		}
		return welcome;
	}
	const all = scopedEntries(c);
	if (!all.length && !filter.query && !filter.typing && !Object.values(s.homeView ?? {}).includes(false)) return welcomeHome(c, nav, sheet);
	sheet.homeLibraryCount = all.length;
	filter.input ??= nav.newInput();
	if (filter.input.getText() !== filter.query) filter.input.setText(filter.query);
	// One row below the trail, flush with it: `Filter [ name, goal or task ]  N shown` … `▌View [ Everything ▾ ]`. View drops
	// below it when narrow. The filter's amber brackets and cursor show its focus; View's ▌ sits just left of its label.
	const top = sheet.lines.length, typing = !!filter.typing, onFilter = typing || isOn(c, "filter"), view = dropdownState(c, "home:view");
	const word = (text: string, focused: boolean) => focused ? p.bold(hot(c, text, 0, "text")) : hot(c, text, 0, "muted");
	const fieldW = Math.max(12, Math.min(32, Math.floor((w - 30) / 2))), groups = homeGroups(all, filter.query, s.homeView);
	let row = ` ${word("Filter", onFilter)} ${inputField(c.t, filter.input, fieldW, onFilter, "name, goal or task", { cursor: typing })[0]}`;
	if (filter.query) row += `  ${p.fg("dim", `${homeCount(groups)} shown`)}`;
	const shown = HOME_VIEWS.filter((name) => s.homeView?.[name] !== false), summary = shown.length === HOME_VIEWS.length ? "Everything" : shown.length ? shown.join(" · ") : "Nothing";
	// View's ▌ column; its field follows the label at +6. "N shown" always has room between the two.
	const markX = Math.max(22 + fieldW, w - 42), stacked = w - markX - 12 < 10, viewX = stacked ? 0 : markX, valueW = Math.max(4, Math.min(30, w - viewX - 12));
	const control = `${focusMark(p, view.focused)}${word("View", view.focused)} ${dropdownField(p, summary, valueW, view.focused)}`;
	sheet.add(stacked ? [row, control] : [`${fitTo(row, markX)}${control}`]);
	sheet.place("filter", top, 0, 8 + fieldW, 1, () => nav.filter());
	Object.assign(sheet.rects.at(-1)!, { row: "home:controls", key: "f", label: "Filter" });
	sheet.place("home:view", top + (stacked ? 1 : 0), viewX + 6, valueW + 6, 1, () => nav.modal({ kind: "choice", helpTopic: "dialog:home-view", title: "View", text: "", anchor: "home:view", options: [],
		choices: HOME_VIEWS.map((name) => ({ label: name, selected: s.homeView?.[name] !== false, set(value) { (s.homeView ??= {})[name] = value; } })) }));
	Object.assign(sheet.rects.at(-1)!, { row: "home:controls", dropdown: true, key: "v", label: "View" });
	sheet.add([""]); sheet.sticky = sheet.lines; sheet.lines = []; sheet.stickyRects = sheet.rects; sheet.rects = [];
	sheet.fixed = new Sheet();
	chips(c, sheet.fixed, ["New plan", "New work"], (label) => label === "New plan" ? nav.newPlan() : nav.startWork(focused?.item.kind === "plan" ? focused.item : undefined),
		{ pageBar: true, lead: "", keys: { "New plan": "P", "New work": NEW_WORK_KEY } });
	// The sections share what the toolbar, the details (with a blank row either side) and the page bar leave.
	const listed = homeCount(groups) > 0, details = listed ? 2 : 0;
	const room = c.h === undefined ? Infinity : c.h - Math.max(0, sheet.fixed.lines.length - 1) - details - sheet.sticky.length;
	const { sheet: list, below } = homeList(c, nav, all, w, room);
	sheet.take(list, 0, 0, w); sheet.add(list.lines);
	// The focused row's details stay just above the page bar, so a long list never scrolls them away.
	const focused = list.rects.find((rect) => rect.id === s.sel.home)?.tree;
	if (listed) { sheet.aboveFooter = new Sheet(); sheet.aboveFooter.add([below ? `${" ".repeat(Math.max(0, w - 8))}${moreCue(c, false)}` : "", focused ? homeDetails(c, focused.item, w) : ""]); }
	sheet.more = true; sheet.hint = p.fg("dim", HOME_HINT);
	return sheet;
}
