/** Session-selected project location and checked storage factories. No presentation cache lives here. */
import { realpathSync } from "node:fs";
import type { GlobalWorkspaceLocation } from "../../core/storage/global/location.ts";
import { WorkspaceStore } from "../../core/storage/workspace-store.ts";
import { openWorkspaceReader } from "../../core/storage/sqlite/connection.ts";
import { openGlobalWorkspaceReader } from "../../core/storage/global/connection.ts";

const activeProjects = new Map<string, GlobalWorkspaceLocation>();
/** Register only after explicit startup and any local handoff succeeds. */
export function useGlobalProject(cwd: string, location: GlobalWorkspaceLocation) { activeProjects.set(realpathSync(cwd), location); }
export function activeProject(cwd: string) { return activeProjects.get(realpathSync(cwd)); }
export const repository = (cwd: string, guard?: () => void) => {
	const global = activeProject(cwd);
	return new WorkspaceStore(global?.project.root ?? cwd, { ...(global ? { global } : {}), ...(guard ? { guard } : {}) });
};
export const readerFor = (cwd: string) => { const global = activeProject(cwd); return global ? openGlobalWorkspaceReader(global.agentDirectory) : openWorkspaceReader(cwd); };
