/** Project selection changes presentation only; it never changes the runtime's working directory. */
import { basename } from "node:path";
import { truncateToWidth } from "@earendil-works/pi-tui";
import { activeProject, entries, globalProjects, projectEntries } from "../../../app/workspace/queries.ts";
import { fitTo, W, safeText } from "../../theme/paint.ts";
import { bar, type Sheet } from "../../components/sheet.ts";
import { isOn, showsItem, type Ctx, type Nav } from "../../shell/state.ts";

export function scopedEntries(c: Ctx) {
	return c.s.projectScope ? projectEntries(c.ctx.cwd, c.s.projectScope) : entries(c.ctx.cwd);
}
/** Collection pages share Home's static project label and separate, borderless chooser. */
export function projectChooser(c: Ctx, sheet: Sheet, nav: Nav) {
	if (c.s.previewProject || c.s.place !== "home" && !((c.s.place === "plan" || c.s.place === "work") && !showsItem(c))) return;
	const { p, s, ctx, w } = c, active = activeProject(ctx.cwd), currentRoot = active?.project.root ?? ctx.cwd;
	const selected = s.projectScope && s.projectScope !== "all" ? globalProjects(ctx.cwd).find((item) => item.id === s.projectScope) : undefined;
	const scope = s.projectScope === "all" ? "All projects" : basename(selected?.root ?? currentRoot);
	const foreign = !!s.projectScope && s.projectScope !== "all" && s.projectScope !== active?.projectId;
	// With only one project there is nothing to choose, so the page starts with its own content.
	const several = !globalProjects(ctx.cwd).every((project) => project.root === currentRoot);
	if (!several && !foreign && s.projectScope !== "all") return;
	sheet.add([fitTo(` ${p.fg("muted", "Project:")} ${p.bold(p.fg("pageAccent", safeText(scope)))}`, w)]);
	const session = foreign || s.projectScope === "all" ? p.fg("muted", `Current project: ${safeText(basename(currentRoot))}`) : "";
	if (session) sheet.add([` ${session}`]);
	if (!several) { sheet.add([""]); return; }
	const chooser = `${bar(c, "project-scope")} ${p.fg(isOn(c, "project-scope") ? "controlFocus" : "accent", "Choose project")} ${p.fg("muted", "▾")}`;
	sheet.place("project-scope", sheet.lines.length, 1, W(chooser), 1, () => nav.chooseProject());
	sheet.rects.at(-1)!.row = "project-scope";
	sheet.add([` ${chooser}`, ""]);
}
/** Static subpage context: the actual project and saved driver, never a project selector. */
export function projectSummary(c: Pick<Ctx, "p" | "w">, root: string, options: { driver?: "model" | "user" } = {}): string[] {
	const { p, w } = c, width = Math.max(1, w - 2), lines: string[] = [];
	const driving = options.driver === "model" ? "Model is driving" : options.driver === "user" ? "You are driving" : "";
	const name = safeText(basename(root));
	let prefix = driving ? `${driving} · ` : "";
	if (W(prefix) + 8 + Math.min(5, W(name)) > width && driving) { lines.push(` ${p.fg("muted", driving)}`); prefix = ""; }
	const shown = truncateToWidth(name, Math.max(1, width - W(prefix) - 8), "…");
	lines.push(` ${p.fg("muted", `${prefix}project: `)}${p.fg("pageAccent", shown)}`);
	return [...lines, ""];
}
