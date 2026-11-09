/** Project list for presentation; it never grants authority over another project. */
import type { DatabaseSync } from "node:sqlite";
import { isAbsolute } from "node:path";
import { InvalidWorkspace } from "./workspace-model.ts";
import type { ProjectRoot } from "./project-root.ts";

export type GlobalProject = ProjectRoot & { id: string; works: number; plans: number };

/** Read in the caller's snapshot so counts and project identity belong to one database view. */
export function listGlobalProjects(db: DatabaseSync): GlobalProject[] {
	if (!db.isTransaction) throw new Error("The project catalog requires a SQLite transaction.");
	return db.prepare(`SELECT p.id, p.root, p.kind,
		(SELECT count(*) FROM works w WHERE w.project_id = p.id) AS works,
		(SELECT count(*) FROM plans n WHERE n.project_id = p.id) AS plans
		FROM projects p ORDER BY p.root, p.id`).all().map((row) => {
		if (typeof row.id !== "string" || !row.id || typeof row.root !== "string" || !isAbsolute(row.root) || (row.kind !== "git" && row.kind !== "directory") || typeof row.works !== "number" || !Number.isSafeInteger(row.works) || row.works < 0 || typeof row.plans !== "number" || !Number.isSafeInteger(row.plans) || row.plans < 0) throw new InvalidWorkspace("invalid global project catalog row.");
		return { id: row.id, root: row.root, kind: row.kind, works: row.works, plans: row.plans };
	});
}
