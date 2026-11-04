/** Read-only presentation of a browsed Work/context. No Shell proxy and no session mutation. */
import { entryOf, projectWork, snapshot, workRecord } from "../core/runtime-store.ts";
import { journeyFor, feedbackFor } from "../core/lesson.ts";
import { profileSummary } from "./profile.ts";
import { learningBadge, relationship } from "./library.ts";
import { routeOf, subjectOf, type Ctx, type Nav } from "./state.ts";
import { safeText, wrap } from "./paint.ts";
import { Sheet, chips, section } from "./shared.ts";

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
/** Panel buttons belong to the page's unbanded area, never its action footer. */
export function workPanels(c: Ctx, sheet: Sheet, nav: Nav) {
	chips(c, sheet.aboveFooter ??= new Sheet(), [c.s.place === "learn" ? "Conversation" : "Learning"], (label) => nav.go(label === "Learning" ? "learn" : "work"), { plain: true, bordered: true, keys: { Learning: "l", Conversation: "r" } });
}
export function previewWork(c: Ctx, nav: Nav): Sheet {
	const entry = subjectOf(c)!, record = workRecord(c.ctx.cwd, entry.id), route = routeOf(c), contextId = route?.kind === "work" ? route.contextId : record.selectedContextId;
	const work = projectWork(record, contextId), context = record.contexts[contextId], sheet = new Sheet();
	const lines = (text: string) => wrap(c.p.fg("text", safeText(text)), c.w - 2).map((line) => ` ${line}`);
	workHeading(c, sheet, nav);
	sheet.add(lines("Browsing saved state only. The current session, unsent prompt and request owner are unchanged."));
	sheet.add(["", section(c, "Contexts", "Enter views saved history")]);
	for (const item of Object.values(record.contexts)) {
		const binding = item.binding, title = binding.kind === "work" ? "General work" : binding.kind === "historical-task" ? `${binding.taskId} · ${binding.taskTitle} (historical)` : `${binding.taskId} · ${snapshot(c.ctx.cwd)?.plans[binding.planId]?.tasks.find((task) => task.id === binding.taskId)?.name ?? "Task"}`;
		sheet.add(lines(`${item.id === context.id ? "● " : ""}${title} · ${item.progress}`), `context:${item.id}`, () => {
			if (!workRecord(c.ctx.cwd, record.id).contexts[item.id]) throw new Error("This context no longer exists.");
			(c.s.routes ??= {}).work = { kind: "work", workId: record.id, contextId: item.id, panel: c.s.place === "learn" ? "learning" : "conversation" }; c.s.reveal = true;
		});
	}
	if (c.s.place === "learn") {
		const journey = journeyFor(work, work.selection);
		sheet.add(["", section(c, "Saved learning")]);
		if (!journey) sheet.add(lines("No saved structured path in this context."));
		else {
			sheet.add(lines(`Path position ${journey.position} of ${journey.steps.length} · ${context.path!.approach === "checked" ? "Teach, practise and check" : "Explain as we go"}`));
			for (const [i, step] of journey.steps.entries()) {
				sheet.add(["", ...lines(`${i + 1}. ${step.title} · ${step.expectation}`), ...(step.notes?.length ? step.notes.flatMap((note) => lines(`${note.title}\n${note.body}`)) : lines("Not written yet."))]);
				if (step.check) sheet.add(lines(step.check.attempt ? feedbackFor(step.check) : "Saved question · not submitted"));
				if (step.code) sheet.add(lines(`Code check: ${step.code.attempts.at(-1)?.state ?? "not checked"}`));
			}
		}
	}
	sheet.add(["", section(c, "Saved dialogue")]);
	const history = record.history.filter((item) => item.contextId === contextId && item.channel === (c.s.place === "learn" ? "learn" : "work"));
	if (!history.length) sheet.add(lines("No saved dialogue in this panel."));
	for (const item of history) sheet.add(["", ...lines(`${item.who} · ${new Date(item.time).toISOString()}`), ...lines(item.text)]);
	sheet.fixed = new Sheet(); workPanels(c, sheet, nav);
	chips(c, sheet.fixed, ["Open work session", "Delete work", "Back"], (label) => label === "Open work session" ? nav.openItem(entry) : label === "Delete work" ? nav.work(label) : nav.back(), { plain: true });
	return sheet;
}
