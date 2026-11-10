/** The Work heading, and the page for a Work held by another Pi session. */
import { entryOf } from "../../../app/workspace/queries.ts";
import { profileSummary } from "../settings/profile.ts";
import { learningBadge, relationship } from "../../components/library.ts";
import { subjectOf, type Ctx, type Nav } from "../../shell/state.ts";
import { safeText, wrap } from "../../theme/paint.ts";
import { Sheet, chips } from "../../components/sheet.ts";

export function workHeading(c: Ctx, sheet: Sheet, nav: Nav) {
	const entry = subjectOf(c)!;
	const lines = (text: string) => wrap(c.p.fg("muted", safeText(text)), c.w - 2).map((line) => ` ${line}`);
	sheet.add(lines(`${entry.title} · Status: ${entry.status}${learningBadge(entry) ? ` · ${learningBadge(entry)}` : ""}`));
	sheet.add(lines(relationship(entry)), entry.planId ? `plan-link:${entry.planId}` : undefined, entry.planId ? () => {
		const plan = entryOf(c.ctx.cwd, entry.planId!); if (!plan) throw new Error("This Plan is no longer here."); nav.pick(plan);
	} : undefined);
	const id = `detail-profile:${entry.id}`, expanded = c.s.open.has(id);
	sheet.add(lines(`${expanded ? "▾" : "▸"} Profile · Tab ${expanded ? "collapse" : "expand"}`), id, undefined, () => nav.toggle(id));
	if (expanded && entry.profile) sheet.add(profileSummary(entry.profile).flatMap(lines));
	sheet.add([""]);
}
/** A Work belongs to one Pi session at a time. Picking another opens it in its own session, so
 * this only shows if a stale route points at a Work this session does not hold. */
export function otherWork(c: Ctx, nav: Nav): Sheet {
	const entry = subjectOf(c)!, sheet = new Sheet();
	const lines = (text: string) => wrap(c.p.fg("text", safeText(text)), c.w - 2).map((line) => ` ${line}`);
	workHeading(c, sheet, nav);
	sheet.add(lines("This Work is not open in this Pi session. Open it to carry on: its saved tasks, steps and conversations come with it."));
	sheet.fixed = new Sheet();
	chips(c, sheet.fixed, ["Open work", "Back"], (label) => label === "Open work" ? nav.openItem(entry) : nav.back(), { plain: true });
	return sheet;
}
