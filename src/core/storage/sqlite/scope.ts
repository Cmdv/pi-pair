/** One SQL shape for both layouts: project-local tables, or the same tables keyed by `project_id` in the global database. */
import type { DatabaseSync } from "node:sqlite";
import type { ProjectRoot } from "../../projects/root.ts";
import { valid } from "../check.ts";
import { InvalidWorkspace, nextRevision, uuidSchema } from "../model.ts";

type Bound = string | number | null;
export type Scope = {
	/** `project_id = ? AND ` in the global layout; prepend to a WHERE condition. */
	clause: string;
	/** Prefixes the project identity in the global layout. */
	bind: (...values: Bound[]) => Bound[];
	/** Column list/placeholder prefix for INSERTs: `project_id, ` and `?, `. */
	columns: string; placeholders: string;
	projectId?: string; project?: ProjectRoot;
};
export function scopeFor(projectId?: string, project?: ProjectRoot): Scope {
	const global = projectId !== undefined;
	return { clause: global ? "project_id = ? AND " : "", bind: (...values) => global ? [projectId, ...values] : values,
		columns: global ? "project_id, " : "", placeholders: global ? "?, " : "", projectId, project };
}
/** The workspace root row (identity/revision) for this scope. */
export function workspaceRoot(db: DatabaseSync, scope: Scope) {
	return scope.projectId === undefined ? db.prepare("SELECT * FROM workspace WHERE singleton = 1").get() : db.prepare("SELECT * FROM workspace WHERE project_id = ?").get(scope.projectId);
}
/** Identity and the next revision, for targeted writes that bump the workspace revision. */
export function nextWorkspaceRevision(db: DatabaseSync, scope: Scope): { workspaceId: string; revision: number } {
	const row = workspaceRoot(db, scope);
	if (!row || !valid(uuidSchema, row.id) || typeof row.revision !== "number") throw new InvalidWorkspace("missing or invalid SQLite workspace identity/revision.");
	return { workspaceId: row.id, revision: nextRevision(row.revision) };
}
export function saveWorkspaceRevision(db: DatabaseSync, scope: Scope, revision: number): void {
	if (scope.projectId === undefined) db.prepare("UPDATE workspace SET revision = ? WHERE singleton = 1").run(revision);
	else db.prepare("UPDATE workspace SET revision = ? WHERE project_id = ?").run(revision, scope.projectId);
}
