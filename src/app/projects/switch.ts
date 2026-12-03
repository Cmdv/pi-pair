/** Validate a saved project selection without changing the active project or creating storage. */
import { realpathSync, statSync } from "node:fs";
import { isAbsolute } from "node:path";
import { activeProject, globalProjects } from "../workspace.ts";
import { resolveProjectRoot } from "../../core/projects/root.ts";
import type { GlobalProject } from "../../core/storage/global/catalog.ts";

/** Re-read the catalog and filesystem at confirmation and again before a handoff. */
export function switchDestination(cwd: string, selection: Pick<GlobalProject, "id" | "root" | "kind">): GlobalProject {
	const current = activeProject(cwd);
	if (!current) throw new Error("Start Pair before switching projects.");
	const project = globalProjects(cwd).find((item) => item.id === selection.id);
	if (!project || project.root !== selection.root || project.kind !== selection.kind) throw new Error("The project changed; choose it again.");
	if (!isAbsolute(project.root) || /[\u0000-\u001f\u007f]/.test(project.root)) throw new Error("The project directory is invalid.");
	let root: string;
	try {
		root = realpathSync(project.root);
		if (!statSync(root).isDirectory() || root !== project.root) throw new Error("changed");
	} catch { throw new Error("The project directory is unavailable or changed; choose it again."); }
	const resolved = resolveProjectRoot(root, [{ root: project.root, kind: project.kind }]);
	if (resolved.root !== root || resolved.kind !== project.kind) throw new Error("The project boundary changed; inspect it before switching.");
	if (current.projectId === project.id || current.project.root === root) throw new Error("This is already the current project.");
	return project;
}
