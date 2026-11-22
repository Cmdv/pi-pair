/** The shared Work heading. */
import { workStateWord } from "../../../core/work/status.ts";
import { profileSummary } from "../settings/profile.ts";
import { learningBadge, relationship } from "../../components/library.ts";
import { subjectOf, type Ctx, type Nav } from "../../shell/state.ts";
import { safeText, wrap } from "../../theme/paint.ts";
import { Sheet } from "../../components/sheet.ts";

export function workHeading(c: Ctx, sheet: Sheet, nav: Nav) {
	const entry = subjectOf(c)!;
	const lines = (text: string) => wrap(c.p.fg("muted", safeText(text)), c.w - 2).map((line) => ` ${line}`);
	sheet.add(lines(`Status: ${workStateWord(entry.status ?? "")}${learningBadge(entry) ? ` · ${learningBadge(entry)}` : ""}`));
	sheet.add(lines(relationship(entry)), entry.planId ? `plan-link:${entry.planId}` : undefined, entry.planId ? () => nav.work("View plan") : undefined);
	const id = `detail-profile:${entry.id}`, expanded = c.s.open.has(id);
	sheet.add(lines(`${expanded ? "▾" : "▸"} Profile · Tab ${expanded ? "collapse" : "expand"}`), id, undefined, () => nav.toggle(id));
	if (expanded && entry.profile) sheet.add(profileSummary(entry.profile).flatMap(lines));
	sheet.add([""]);
}
