/** Home: the session's doors, then the indexed Library, open and closed. */
import { displayTitle, entries } from "../core/runtime-store.ts";
import { approved, stateOf } from "../core/plan.ts";
import { spread, safeText } from "./paint.ts";
import { Sheet, chips, widths } from "./shared.ts";
import { filterOf, isOn, subjectOf, type Ctx, type Nav } from "./state.ts";
import { filterBox, matching, openThenClosed, HOME_CLOSED } from "./library.ts";

export function homePage(c: Ctx, nav: Nav): Sheet {
	const { p, s, w, shell, ctx } = c, sheet = new Sheet(), all = entries(ctx.cwd), subject = subjectOf(c), ws = widths(w - 1, 3);
	const counts = `${all.filter((item) => item.onPlan).length} plans · ${all.filter((item) => !item.onPlan && item.kind === "work").length} works and ${all.filter((item) => !item.onPlan && item.kind === "lesson").length} lessons without one`;
	sheet.add([spread(` ${p.grad(all.length ? "Welcome back" : "Welcome to Pair", "text", "accent")}`, p.fg("muted", counts), w), ""]);
	const none = (what: string, which: (item: typeof all[number]) => boolean) => [p.fg("muted", `No ${what} in this session`), p.fg("dim", `${all.filter((item) => item.open && which(item)).length} open to choose from`)];
	let planInfo = "";
	if (subject?.onPlan) { const plan = shell.load(ctx.cwd); planInfo = `${plan.tasks.filter((task) => stateOf(task) !== "drafting").length}/${plan.tasks.length} drafted · ${plan.tasks.filter((task) => task.done || approved(task)).length} ready to work`; }
	const doors = [
		{ place: "plan" as const, title: "Plan", body: subject?.onPlan ? [p.fg("text", safeText(subject.title)), p.fg("muted", planInfo)] : none("plan", (item) => item.onPlan) },
		{ place: "work" as const, title: "Work", body: subject?.kind === "work" ? [p.fg("text", safeText(displayTitle(subject))), p.fg("warning", shell.label(ctx.cwd) ?? "not started")] : none("work", (item) => item.kind === "work") },
		{ place: "learn" as const, title: "Learn", body: subject?.kind === "lesson" ? [p.fg("text", safeText(displayTitle(subject))), p.fg("muted", safeText(subject.note))] : none("lesson", (item) => item.kind === "lesson") },
	];
	let x = 1;
	const y = sheet.lines.length, boxes = doors.map(({ place, title, body }, i) => {
		sheet.place(`door:${place}`, y, x, ws[i], 5, () => nav.visit(place)); x += ws[i] + 1;
		return p.box([` ${p.hot(title)}`, ...body.map((line) => ` ${line}`)], ws[i], 5, { tone: isOn(c, `door:${place}`) ? "focus" : "borderMuted" });
	});
	sheet.add(Array.from({ length: 5 }, (_, row) => ` ${boxes.map((box) => box[row]).join(" ")}`));
	sheet.add([""]);
	filterBox(c, sheet, nav, "Library", openThenClosed(c, nav, all, HOME_CLOSED, w - 4), matching(all, filterOf(s).query).length, all.length, w);
	sheet.add([""]);
	chips(c, sheet, ["New plan", "New work", "New lesson"], (label) => label === "New plan" ? nav.newPlan() : label === "New work" ? nav.newWork() : nav.newLesson());
	return sheet;
}
