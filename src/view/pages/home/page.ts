/** Home: current-session cards above one project-scoped Plans & Work table. */
import { entries } from "../../../app/workspace/queries.ts";
import { filledChip } from "../../components/chip.ts";
import { safeText, spread, W, fitTo } from "../../theme/paint.ts";
import { Sheet, chips, filterText, listRule, widths, lefts, panel } from "../../components/sheet.ts";
import { filterOf, isOn, type Ctx, type Nav } from "../../shell/state.ts";
import { homeLibrary, learningBadge } from "../../components/library.ts";
import { projectChooser, scopedEntries } from "../projects/selector.ts";

export function homePage(c: Ctx, nav: Nav): Sheet {
	const { p, s, w, shell, ctx } = c, sheet = new Sheet(), all = entries(ctx.cwd), owner = shell.entry(ctx.cwd), library = scopedEntries(c);
	s.sel.home ??= "door:plan";
	const plans = all.filter((item) => item.kind === "plan"), work = all.filter((item) => item.kind === "work");
	sheet.add([` ${p.bold(p.fg("pageHeading", "Home"))}`, ""]);
	const doors = [
		{ place: "plan" as const, title: "Plan", item: owner?.kind === "plan" ? owner : undefined, items: plans },
		{ place: "work" as const, title: "Work", item: owner?.kind === "work" ? owner : undefined, items: work },
	];
	const cols = w >= 64 ? 2 : 1, ws = widths(w - 1, cols), xs = lefts(ws);
	for (let i = 0; i < doors.length; i += cols) {
		const y = sheet.lines.length, boxes = doors.slice(i, i + cols).map(({ place, title, item, items }, j) => {
			const id = `door:${place}`, body = item
				? [p.fg("text", safeText(item.title)), p.fg("muted", safeText(item.kind === "plan" ? item.note : [shell.label(ctx.cwd) ?? item.status, learningBadge(item)].filter(Boolean).join(" · ")))]
				: [p.fg("muted", `No current ${place}`), p.fg("dim", `${items.filter((entry) => entry.open).length} open to choose from`)];
			sheet.place(id, y, xs[j], ws[j], 3, () => { if (item) nav.pick(item); else { nav.filter(); } });
			// Side-by-side cards share a navigation row; stacked cards remain separate rows.
			sheet.rects.at(-1)!.row = `home-session:${i}`;
			const [button] = filledChip(p, { label: title, keyAt: 0, focused: isOn(c, id) }, ws[j]);
			return [spread(button, item ? p.bold(p.fg("accent", "Current")) : "", ws[j]), ...body.map((line) => fitTo(` ${line}`, ws[j]))];
		});
		sheet.add(Array.from({ length: 3 }, (_, row) => ` ${boxes.map((box) => box[row]).join(" ")}`));
	}
	sheet.add([""]);

	// The selector scopes only this table; the session cards above never change projects.
	const table = new Sheet(), tableWidth = Math.max(1, w - 5);
	projectChooser({ ...c, w: tableWidth }, table, nav);
	const filter = filterText(c, filterOf(s), Math.max(6, tableWidth - 13)), filterY = table.lines.length;
	table.add([listRule(c, "Open", tableWidth, filter)]);
	table.place("filter", filterY, tableWidth - W(filter) - 3, W(filter), 1, () => nav.filter());
	table.rects.at(-1)!.mouseOnly = true;
	const list = homeLibrary(c, nav, library, tableWidth);
	table.take(list, 0, table.lines.length, tableWidth); table.add(list.lines);
	panel(c, sheet, "Plans & Work", table);

	sheet.fixed = new Sheet();
	chips(c, sheet.fixed, ["New plan", "New work", "Options"], (label) => label === "Options" ? nav.go("options") : label === "New plan" ? nav.newPlan() : nav.newWork(), { keys: { Options: "o" }, plain: true });
	return sheet;
}
