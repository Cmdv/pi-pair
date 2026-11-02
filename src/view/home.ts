/** Two independent collections; learning belongs inside Work. */
import { entries } from "../core/runtime-store.ts";
import { spread, safeText, wrap } from "./paint.ts";
import { Sheet, chips } from "./shared.ts";
import { filterOf, isOn, type Ctx, type Nav } from "./state.ts";
import { filterBox, matching, openThenClosed, HOME_CLOSED } from "./library.ts";

export function homePage(c: Ctx, nav: Nav): Sheet {
	const { p, s, w, ctx } = c, sheet = new Sheet(), all = entries(ctx.cwd);
	sheet.add(wrap(p.grad(all.length ? "Welcome back" : "Welcome to Pair", "text", "accent"), w - 2).map((line) => ` ${line}`));
	for (const [place, title, kind] of [["plan", "Plans", "plan"], ["work", "Work", "work"]] as const) {
		const items = all.filter((item) => item.kind === kind), id = `door:${place}`;
		sheet.add([spread(` ${p.bold(p.fg(isOn(c, id) ? "focus" : "text", title))}`, p.fg("muted", `${items.filter((item) => item.open).length} open · ${items.filter((item) => !item.open).length} closed`), w - 1)], id, () => { s.listing[place] = true; nav.go(place); });
	}
	sheet.add([` ${p.fg("dim", safeText("Learning is part of Work, under either driver."))}`, ""]);
	filterBox(c, sheet, nav, "Collections", openThenClosed(c, nav, all, HOME_CLOSED, w - 4), matching(all, filterOf(s).query).length, all.length, w);
	sheet.fixed = new Sheet(); chips(c, sheet.fixed, ["New plan", "New work"], (label) => label === "New plan" ? nav.newPlan() : nav.newWork());
	return sheet;
}
