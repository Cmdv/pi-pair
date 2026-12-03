/** Request authority for one project, read from only the rows a binding names, inside the caller's fresh SQLite transaction. */
import type { DatabaseSync } from "node:sqlite";
import type { Operation, RequestBinding } from "../../work/lifecycle.ts";
import { captureSqliteBinding, checkSqliteBinding } from "../sqlite/authority.ts";
import { scopeFor } from "../sqlite/scope.ts";

function projectAt(db: DatabaseSync, projectId: string, canonicalRoot: string) {
	if (!db.isTransaction) throw new Error("Global request authority requires a transaction.");
	const project = db.prepare("SELECT root FROM projects WHERE id = ?").get(projectId);
	if (!project || project.root !== canonicalRoot) throw new Error("The captured project root changed. Make a fresh explicit request.");
	return scopeFor(projectId);
}

/** Captures only freshly validated state. Session, lease and effect ownership remain the caller's responsibility. */
export function captureGlobalBinding(db: DatabaseSync, projectId: string, session: Pick<RequestBinding, "canonicalRoot" | "sessionId" | "generation" | "requestId">, input: { owner: RequestBinding["owner"]; contextId?: string; operation: Operation; taskId?: string; cardIds?: string[] }): RequestBinding {
	return captureSqliteBinding(db, session, input, projectAt(db, projectId, session.canonicalRoot));
}

export function checkGlobalBinding(db: DatabaseSync, projectId: string, binding: RequestBinding): void {
	checkSqliteBinding(db, binding, projectAt(db, projectId, binding.canonicalRoot));
}
