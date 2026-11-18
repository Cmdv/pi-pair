/** Explicit maintenance of a saved project identity; never changes the running session or the filesystem project. */
import { lstatSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { WorkspaceWriterLease, WorkspaceLeaseError } from "../../core/storage/lease.ts";
import { openGlobalWorkspaceWriter } from "../../core/storage/global/connection.ts";
import { listGlobalProjects, type GlobalProject } from "../../core/storage/global/catalog.ts";
import { resolveProjectRoot } from "../../core/projects/root.ts";
import type { GlobalWorkspaceLocation } from "../../core/storage/global/location.ts";

function directory(path: string) {
	const stat = lstatSync(path);
	if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`Unsafe project storage directory: ${path}`);
}
function destination(path: string, kind: GlobalProject["kind"]): string {
	if (!isAbsolute(path) || /[\u0000-\u001f\u007f]/.test(path)) throw new Error("Enter an absolute project directory.");
	const root = realpathSync(path);
	if (!statSync(root).isDirectory()) throw new Error("The new project location must be a directory.");
	const resolved = resolveProjectRoot(root, [{ root, kind }]);
	if (resolved.root !== root || resolved.kind !== kind) throw new Error("The new location has a different project boundary or kind; choose its root directory.");
	return root;
}

/** All maintenance is serialized with the selected project's writer lease. Another running Pair process is refused. */
async function maintain<T>(location: GlobalWorkspaceLocation, selection: GlobalProject, change: (db: import("node:sqlite").DatabaseSync, current: GlobalProject) => T): Promise<{ value: T; warnings: string[] }> {
	if (selection.id === location.projectId) throw new Error("The current session's project cannot be changed. Open Pair from another project first.");
	if (!/^[a-zA-Z0-9_-]+$/.test(selection.id)) throw new Error("Invalid saved project identity.");
	const agent = location.agentDirectory, base = join(agent, "pi-pair"), projects = join(base, "projects"), dir = join(projects, selection.id);
	const directories = () => { if (realpathSync(agent) !== agent) throw new WorkspaceLeaseError("The agent directory changed."); for (const path of [base, projects, dir]) directory(path); return true; };
	const lease = new WorkspaceWriterLease(dir, directories);
	lease.acquire();
	try {
		const owned = lease.assert();
		const guard = () => {
			if (lease.assert() !== owned || owned.owners.size !== 1 || owned.effect) throw new WorkspaceLeaseError("This project has an active Pair writer or source effect. Stop it before managing the project.");
		};
		const pending = owned.queue.then(() => {
			guard();
			const writer = openGlobalWorkspaceWriter(agent, guard);
			try {
				const receipt = writer.write((db) => {
					const current = listGlobalProjects(db).find((project) => project.id === selection.id);
					if (!current || current.root !== selection.root || current.kind !== selection.kind || current.works !== selection.works || current.plans !== selection.plans) throw new Error("The saved project changed. Choose it again.");
					return change(db, current);
				});
				return { value: receipt.value, warnings: receipt.warnings };
			} finally { writer.close(); }
		});
		owned.queue = pending.then(() => undefined, () => undefined);
		return await pending;
	} finally { await lease.release(); }
}

export async function editProjectLocation(location: GlobalWorkspaceLocation, project: GlobalProject, path: string) {
	const root = destination(path.trim(), project.kind);
	if (root === project.root) throw new Error("This is already the saved location.");
	return maintain(location, project, (db) => {
		if (destination(path.trim(), project.kind) !== root) throw new Error("The new project directory changed. Choose it again.");
		if (db.prepare("SELECT 1 FROM projects WHERE root = ?").get(root)) throw new Error("Another project already uses this location.");
		db.prepare("UPDATE projects SET root = ? WHERE id = ?").run(root, project.id);
	});
}

export async function deleteSavedProject(location: GlobalWorkspaceLocation, project: GlobalProject) {
	return maintain(location, project, (db) => {
		db.prepare("DELETE FROM projects WHERE id = ?").run(project.id);
	});
}
