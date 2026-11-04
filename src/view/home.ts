/** Home: the session's doors, then a compact, indexed Library. Learning stays inside Work. */
import { entries } from "../core/runtime-store.ts";
import { spread, safeText } from "./paint.ts";
import { Sheet, chips, widths, lefts } from "./shared.ts";
import { filterOf, isOn, type Ctx, type Nav } from "./state.ts";
import { filterBox, matching, homeLibrary, learningBadge } from "./library.ts";

export function homePage(c: Ctx, nav: Nav): Sheet {
	const { p, s, w, shell, ctx } = c, sheet = new Sheet(), all = entries(ctx.cwd), owner = shell.entry(ctx.cwd);
	const plans = all.filter((item) => item.kind === "plan"), work = all.filter((item) => item.kind === "work");
	const counts = `${plans.length} ${plans.length === 1 ? "plan" : "plans"} · ${work.length} work`;
	sheet.add([spread(` ${p.grad(all.length ? "Welcome back" : "Welcome to Pair", "text", "accent")}`, p.fg("muted", counts), w), ""]);
	const doors = [
		{ place: "plan" as const, title: "Plan", item: plans.find((item) => item.id === owner?.planId), items: plans },
		{ place: "work" as const, title: "Work", item: owner?.kind === "work" ? owner : undefined, items: work },
	];
	const cols = w >= 64 ? 2 : 1, ws = widths(w - 1, cols), xs = lefts(ws);
	for (let i = 0; i < doors.length; i += cols) {
		const y = sheet.lines.length, boxes = doors.slice(i, i + cols).map(({ place, title, item, items }, j) => {
			const id = `door:${place}`, body = item
				? [p.fg("text", safeText(item.title)), p.fg("muted", item.kind === "plan" ? item.note : [shell.label(ctx.cwd) ?? item.status, learningBadge(item)].filter(Boolean).join(" · "))]
				: [p.fg("muted", `No ${place} in this session`), p.fg("dim", `${items.filter((entry) => entry.open).length} open to choose from`)];
			sheet.place(id, y, xs[j], ws[j], 5, () => { if (item) nav.pick(item); else { s.listing[place] = true; nav.go(place); } });
			return p.box([` ${p.hot(title)}`, ...body.map((line) => ` ${line}`)], ws[j], 5, { tone: isOn(c, id) ? "focus" : "borderMuted" });
		});
		sheet.add(Array.from({ length: 5 }, (_, row) => ` ${boxes.map((box) => box[row]).join(" ")}`));
	}
	sheet.add([""]);
	filterBox(c, sheet, nav, "Library", homeLibrary(c, nav, all, w - 4), matching(all, filterOf(s).query).length, all.length, w);
	sheet.fixed = new Sheet();
	chips(c, sheet.fixed, ["New plan", "New work"], (label) => label === "New plan" ? nav.newPlan() : nav.newWork(), { plain: true, focusable: true });
	return sheet;
}
