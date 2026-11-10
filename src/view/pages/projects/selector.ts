/** Project selection changes presentation only; it never changes the runtime's working directory. */
import { basename } from "node:path";
import { activeProject, entries, globalProjects, projectEntries } from "../../../app/workspace/queries.ts";
import { fitTo, W, safeText } from "../../theme/paint.ts";
import { bar, type Sheet } from "../../components/sheet.ts";
import { isOn, type Ctx, type Nav } from "../../shell/state.ts";

export function scopedEntries(c: Ctx) {
	return c.s.projectScope ? projectEntries(c.ctx.cwd, c.s.projectScope) : entries(c.ctx.cwd);
}
/** Collection pages share Home's static project label and separate, borderless chooser. */
export function projectChooser(c: Ctx, sheet: Sheet, nav: Nav, options: { readOnly?: boolean } = {}) {
	const { p, s, ctx, w } = c, active = activeProject(ctx.cwd), currentRoot = active?.project.root ?? ctx.cwd;
	const selected = s.projectScope && s.projectScope !== "all" ? globalProjects(ctx.cwd).find((item) => item.id === s.projectScope) : undefined;
	const scope = s.projectScope === "all" ? "All projects" : basename(selected?.root ?? currentRoot);
	const foreign = !!s.projectScope && s.projectScope !== "all" && s.projectScope !== active?.projectId;
	sheet.add([fitTo(` ${p.fg("muted", "Project:")} ${p.bold(p.fg("accent", safeText(scope)))}`, w)]);
	const viewStatus = foreign && options.readOnly !== false ? p.bold(p.fg("warning", "Read only")) : "";
	const session = foreign || s.projectScope === "all" ? p.fg("muted", `Session: ${safeText(basename(currentRoot))}`) : "";
	if (viewStatus || session) sheet.add([` ${[viewStatus, session].filter(Boolean).join(p.fg("dim", " · "))}`]);
	const chooser = `${bar(c, "project-scope")} ${p.fg(isOn(c, "project-scope") ? "controlFocus" : "accent", "Choose project")} ${p.fg("muted", "▾")}`;
	sheet.place("project-scope", sheet.lines.length, 1, W(chooser), 1, () => nav.chooseProject());
	sheet.rects.at(-1)!.row = "project-scope";
	sheet.add([` ${chooser}`, ""]);
}
export function projectControl(c: Ctx, sheet: Sheet, nav: Nav) {
	const { s, ctx } = c, selected = s.projectScope;
	const project = selected && selected !== "all" ? globalProjects(ctx.cwd).find((item) => item.id === selected) : undefined;
	const current = activeProject(ctx.cwd)?.project.root ?? ctx.cwd;
	const name = selected === "all" ? "All projects" : basename(project?.root ?? current);
	const currentName = safeText(basename(current));
	const label = `[ ${safeText(name)}${!selected || selected === activeProject(ctx.cwd)?.projectId ? " · Current" : ""} ▾ ]`;
	const suffix = selected && selected !== activeProject(ctx.cwd)?.projectId ? `   Current: ${currentName}` : "";
	const y = sheet.lines.length;
	const focused = isOn(c, "project-scope");
	sheet.add([`${focused ? c.p.fg("controlFocus", "▌") : " "}${c.p.fg("muted", "Project")}  ${focused ? c.p.bold(c.p.fg("controlFocus", label)) : c.p.fg("accent", label)}${c.p.fg("muted", suffix)}`]);
	sheet.place("project-scope", y, 10, W(label), 1, () => nav.chooseProject());
	sheet.rects.at(-1)!.row = "project-scope";
}
