/** Resolve a current project without creating or mutating global storage. */
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { ProjectDirectory, ProjectUnavailable } from "../../projects/directory.ts";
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
export async function prepareGlobalWorkspace(start: string, directory = getAgentDir(), selected?: ProjectDirectory) {
	const starting = selected ?? new ProjectDirectory(start);
	starting.verify();
	await prepareGlobalWorkspaceDatabase(directory, () => starting.verify());
	starting.verify();
	const location = globalWorkspaceLocation(start, directory);
	const pin = selected ?? new ProjectDirectory(start, location.project.root);
	if (pin.root !== location.project.root) throw new ProjectUnavailable();
	const global = new WorkspaceStore(pin.root, { global: location, directory: pin });
	if (global.inspect()) return { location, pin, warnings: [] as string[] };
	const local = new WorkspaceStore(pin.root, { directory: pin });
	if (!local.inspect()) return { location, pin, warnings: [] as string[] };
	local.acquire();
	try {
		global.acquire();
		try { const result = await global.importLocal(local); return { location, pin, warnings: result.warnings }; }
		finally { await global.release(); }
	} finally { await local.release(); }
}
