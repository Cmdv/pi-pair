/** Home's project-scoped tree, editable search field and explicit exit. Browsing never adopts a session. */
import { W } from "../../theme/paint.ts";
import { Sheet, chips, hot } from "../../components/sheet.ts";
import { filterOf, type Ctx, type Nav } from "../../shell/state.ts";
import { homeLibrary, HOME_VIEWS } from "../../components/library.ts";
import { dropdownControl } from "../../components/dropdown.ts";
import { inputField } from "../../components/text-input.ts";
import { projectChooser, scopedEntries } from "../projects/selector.ts";

export function homePage(c: Ctx, nav: Nav): Sheet {
	const { p, s, w } = c, sheet = new Sheet(), filter = filterOf(s);
	sheet.add([` ${p.bold(p.fg("pageHeading", "Home"))}`, ""]);
	projectChooser(c, sheet, nav);
	filter.input ??= nav.newInput();
	if (filter.input.getText() !== filter.query) filter.input.setText(filter.query);
	const fieldWidth = Math.max(8, w - 19), top = sheet.lines.length;
	sheet.add([` ${p.fg("muted", `${hot(c, "Filter", 0)} · names, goals and tasks`)}`]);
	sheet.add(inputField(c.t, filter.input, fieldWidth, filter.typing, "Search…", 3).map((line) => ` ${line}`));
	sheet.place("filter", top + 1, 1, fieldWidth, 3, () => nav.filter());
	Object.assign(sheet.rects.at(-1)!, { row: "home:controls", key: "f", label: "Filter" });
	const view = dropdownControl(c, "home:view", "", ["View"], 0), viewX = fieldWidth + 3;
	sheet.lines[top + 2] += " ".repeat(Math.max(1, viewX - W(sheet.lines[top + 2]))) + view;
	sheet.place("home:view", top + 2, viewX, W(view), 1, () => nav.modal({ kind: "choice", title: "View", text: "", anchor: "home:view", options: [],
		choices: HOME_VIEWS.map((label) => ({ label, selected: s.homeView?.[label] !== false, set(value) { (s.homeView ??= {})[label] = value; } })) }));
	Object.assign(sheet.rects.at(-1)!, { row: "home:controls", dropdown: true, key: "v", label: "View" });
	sheet.sticky = sheet.lines; sheet.lines = []; sheet.stickyRects = sheet.rects; sheet.rects = [];
	const library = homeLibrary(c, nav, scopedEntries(c), w);
	sheet.take(library, 0, 0, w); sheet.add(library.lines);
	sheet.fixed = new Sheet();
	chips(c, sheet.fixed, ["New plan", "Start work", "Leave Pair"], (label) => label === "New plan" ? nav.newPlan() : label === "Start work" ? nav.startWork() : nav.leavePair(),
		{ keys: { "New plan": "n", "Start work": "s", "Leave Pair": "l" } });
	return sheet;
}
