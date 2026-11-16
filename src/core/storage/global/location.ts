/** Resolve a current project without creating or mutating global storage. */
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { resolveProjectRoot, type ProjectRoot } from "../../projects/root.ts";
import { openGlobalWorkspaceReader, prepareGlobalWorkspaceDatabase } from "./connection.ts";
import { listGlobalProjects } from "./catalog.ts";
import { WorkspaceStore } from "../workspace-store.ts";

export type GlobalWorkspaceLocation = { agentDirectory: string; projectId: string; project: ProjectRoot };

export function globalWorkspaceLocation(start: string, directory = getAgentDir()): GlobalWorkspaceLocation {
	const agentDirectory = realpathSync(directory), reader = openGlobalWorkspaceReader(agentDirectory);
	let projects: ReturnType<typeof listGlobalProjects> = [];
	if (reader) {
		try { projects = reader.snapshot(listGlobalProjects); } finally { reader.close(); }
	}
	const project = resolveProjectRoot(start, projects.map(({ root, kind }) => ({ root, kind })));
	const existing = projects.find((item) => item.root === project.root);
	if (existing && existing.kind !== project.kind) throw new Error("The saved project kind changed; inspect the project before opening it.");
	const projectId = existing?.id ?? createHash("sha256").update(project.root).digest("hex");
	return { agentDirectory, projectId, project };
}

/** Explicit Pair startup migrates known legacy storage, then resolves roots and imports local SQLite if needed. */
export async function prepareGlobalWorkspace(start: string, directory = getAgentDir()): Promise<{ location: GlobalWorkspaceLocation; warnings: string[] }> {
	await prepareGlobalWorkspaceDatabase(directory);
	const location = globalWorkspaceLocation(start, directory);
	const global = new WorkspaceStore(location.project.root, { global: location });
	if (global.inspect()) return { location, warnings: [] };
	const local = new WorkspaceStore(location.project.root);
	if (!local.inspect()) return { location, warnings: [] };
	local.acquire();
	try {
		global.acquire();
		try { const result = await global.importLocal(local); return { location, warnings: result.warnings }; }
		finally { await global.release(); }
	} finally { await local.release(); }
}
