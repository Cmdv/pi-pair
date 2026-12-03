/** Machine-local resume pointers. They never restore a request, lease or permission. */
import type { DatabaseSync } from "node:sqlite";

export type SessionOwner = { kind: "work" | "plan"; id: string };
export type SessionReference = { id: string; file: string; usedAt: string };

export function lastSession(db: DatabaseSync, projectId: string, owner: SessionOwner): SessionReference | undefined {
	const row = db.prepare(`SELECT session_id, session_file, used_at FROM ${owner.kind}_sessions WHERE project_id = ? AND ${owner.kind}_id = ?`).get(projectId, owner.id);
	if (!row) return;
	if (typeof row.session_id !== "string" || typeof row.session_file !== "string" || typeof row.used_at !== "string") throw new Error("Invalid saved Pi session reference.");
	return { id: row.session_id, file: row.session_file, usedAt: row.used_at };
}

export function rememberSession(db: DatabaseSync, projectId: string, owner: SessionOwner, session: SessionReference): void {
	if (!session.id || !session.file || !Number.isFinite(Date.parse(session.usedAt))) throw new Error("Invalid Pi session reference.");
	db.prepare(`INSERT INTO ${owner.kind}_sessions (project_id, ${owner.kind}_id, session_id, session_file, used_at) VALUES (?, ?, ?, ?, ?)
		ON CONFLICT(project_id, ${owner.kind}_id) DO UPDATE SET session_id = excluded.session_id, session_file = excluded.session_file, used_at = excluded.used_at`)
		.run(projectId, owner.id, session.id, session.file, session.usedAt);
}
