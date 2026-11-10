/** Isolated, read-only presentation of a saved project. Nothing here can select a runtime subject. */
import { basename } from "node:path";
import { globalProjects, projectPresentation } from "../../../app/workspace/queries.ts";
import { safeText, wrap } from "../../theme/paint.ts";
import { Sheet, chips, section } from "../../components/sheet.ts";
import type { Ctx, Nav } from "../../shell/state.ts";
import { projectControl } from "./selector.ts";

export function projectPreview(c: Ctx, nav: Nav): Sheet {
	const { s, p, w } = c, preview = s.previewProject!, sheet = new Sheet();
	const project = globalProjects(c.ctx.cwd).find((item) => item.id === preview.projectId);
	const data = projectPresentation(c.ctx.cwd, preview.projectId);
	const record = preview.kind === "plan" ? data?.plans[preview.entryId] : data?.works[preview.entryId];
	if (!project || !record || !data) { sheet.add([` ${p.fg("error", "This project or item is no longer available.")}`]); return sheet; }
	projectControl(c, sheet, nav);
	sheet.add([` ${p.bold(p.fg("text", safeText(record.title)))}`,
		` ${p.fg("muted", safeText(`${basename(project.root)} · ${project.root}`))}`, ""]);
	const text = (value: string) => wrap(p.fg("text", safeText(value)), Math.max(1, w - 4)).map((line) => `  ${line}`);
	if (preview.kind === "plan") {
		const plan = data.plans[preview.entryId];
		const task = preview.taskId && plan.tasks.find((item) => item.id === preview.taskId);
		if (task) {
			sheet.add([section(c, `Task ${task.id} · ${task.name}`), ...text(task.text), ""]);
			for (const message of data.talk?.[plan.id]?.filter((entry) => entry.task === task.id) ?? []) sheet.add([` ${p.bold(p.fg("accent", message.who))}`, ...text(message.text), ""]);
		} else {
			if (plan.goal) sheet.add([section(c, "Goal"), ...text(plan.goal), ""]);
			sheet.add([section(c, "Tasks")]);
			for (const task of plan.tasks) sheet.add([`  ${task.done ? "✓" : "○"} ${safeText(task.id)} · ${safeText(task.name)}`], `preview-task:${task.id}`, () => { preview.taskId = task.id; s.sel[s.place] = undefined; delete s.scroll[`${s.place}:main`]; });
			for (const message of data.talk?.[plan.id]?.filter((entry) => !entry.task) ?? []) sheet.add(["", ` ${p.bold(p.fg("accent", message.who))}`, ...text(message.text)]);
		}
	} else {
		const work = data.works[preview.entryId];
		sheet.add([` ${p.fg("muted", `${work.status} · ${work.profile.learning.enabled ? "Learning on" : "Learning off"}`)}`, "", section(c, "Conversation")]);
		for (const message of work.history) sheet.add(["", ` ${p.bold(p.fg(message.who === "You" ? "accent" : "text", message.who))}`, ...text(message.text)]);
		if (!work.history.length) sheet.add([`  ${p.fg("dim", "No saved conversation.")}`]);
	}
	sheet.fixed = new Sheet();
	chips(c, sheet.fixed, ["Back", "Switch project…"], (label) => label === "Back" ? nav.back() : nav.switchProject(preview.projectId), { plain: true });
	return sheet;
}
