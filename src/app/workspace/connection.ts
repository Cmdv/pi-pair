/** Session-selected project location and checked storage factories. No presentation cache lives here. */
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { ProjectDirectory, ProjectUnavailable } from "../../core/projects/directory.ts";
import type { GlobalWorkspaceLocation } from "../../core/storage/global/location.ts";
import { WorkspaceStore } from "../../core/storage/workspace-store.ts";
import { openWorkspaceReader } from "../../core/storage/sqlite/connection.ts";
import { openGlobalWorkspaceReader } from "../../core/storage/global/connection.ts";

type Selection = { location: GlobalWorkspaceLocation; directory: ProjectDirectory };
const activeProjects = new Map<string, Selection>();
/** Keep the spelling Pi gave us too: a missing mount or a retargeted symlink is not an unregistered local project. */
export function useGlobalProject(cwd: string, location: GlobalWorkspaceLocation, directory = new ProjectDirectory(cwd, location.project.root)) {
	projectSelection(cwd); // Reopening Pair is not permission to adopt a replacement at the old path.
	directory.verify();
	if (directory.root !== location.project.root) throw new ProjectUnavailable();
	const selected = { location, directory };
	activeProjects.set(resolve(cwd), selected); activeProjects.set(directory.cwd, selected);
	if (directory.root !== directory.cwd) activeProjects.set(directory.root, { location, directory: new ProjectDirectory(directory.root) });
}
export function projectSelection(cwd: string) {
	const key = resolve(cwd), known = activeProjects.get(key);
	if (known) { known.directory.verify(); return known; }
	let canonical: string;
	try { canonical = realpathSync.native(key); } catch (error) { throw new ProjectUnavailable(error); }
	const alias = activeProjects.get(canonical);
	if (!alias) return undefined;
	alias.directory.verify();
	const selected = { location: alias.location, directory: new ProjectDirectory(cwd, alias.directory.root) };
	activeProjects.set(key, selected);
	return selected;
}
export function projectAvailable(cwd: string) {
	try { projectSelection(cwd); return true; }
	catch (error) { if (error instanceof ProjectUnavailable) return false; throw error; }
}
export function activeProject(cwd: string) { return projectSelection(cwd)?.location; }
export const repository = (cwd: string, guard?: () => void) => {
	const selected = projectSelection(cwd);
	return new WorkspaceStore(selected?.directory.root ?? cwd, { global: selected?.location, directory: selected?.directory, guard });
};
export const readerFor = (cwd: string) => { const global = activeProject(cwd); return global ? openGlobalWorkspaceReader(global.agentDirectory) : openWorkspaceReader(cwd); };
