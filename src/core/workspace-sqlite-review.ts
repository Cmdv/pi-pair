/** A narrow, transaction-bound review write. It does not grant execution authority. */
import { Value } from "typebox/value";
import { checkReview, savedReviewSchema, type SavedReview } from "./reviews.ts";
import { contextSchema, fingerprint, InvalidWorkspace, nextRevision, parseUniqueJson, scopedHistorySchema, uuidSchema } from "./workspace-model.ts";
import { StaleWorkspaceWrite, type Commit } from "./workspace-store.ts";
import { WorkspaceSqliteWriter } from "./workspace-sqlite-connection.ts";
import { readReview } from "./workspace-sqlite-read.ts";
import type { ProjectRoot } from "./project-root.ts";
import { assertGlobalProject } from "./global-workspace-project.ts";

function json(value: unknown): unknown {
	if (typeof value !== "string") throw new InvalidWorkspace("invalid SQLite row payload.");
	return parseUniqueJson(value);
}

/**
 * Save one review without loading unrelated snapshots. The writer must already
 * hold the originating workspace lease and validate its current guard. Sealed
 * handbacks and stale fingerprints are refused, never recaptured or retried.
 */
export function saveSqliteReview(writer: WorkspaceSqliteWriter, workId: string, review: SavedReview, expected: string | null, projectId?: string, project?: ProjectRoot): Commit<SavedReview> {
	const scope = projectId === undefined ? "" : "project_id = ? AND ";
	const bind = (...values: (string | number | null)[]) => projectId === undefined ? values : [projectId, ...values];
	const frozen = structuredClone(review);
	if (!Value.Check(savedReviewSchema, frozen)) throw new InvalidWorkspace("invalid review structure.");
	try { checkReview(frozen); } catch (error) { throw new InvalidWorkspace((error as Error).message); }
	const receipt = writer.write((db) => {
		if (projectId !== undefined && project) assertGlobalProject(db, projectId, project);
		const context = db.prepare(`SELECT data_json FROM contexts WHERE ${scope}work_id = ? AND id = ?`).get(...bind(workId, frozen.contextId));
		if (!context) throw new Error("The review's owning Work/context no longer exists.");
		const value = json(context.data_json);
		if (!Value.Check(contextSchema, value) || value.id !== frozen.contextId) throw new InvalidWorkspace("SQLite context row does not match its owner or index.");
		const row = db.prepare(`SELECT context_id FROM reviews WHERE ${scope}work_id = ? AND id = ?`).get(...bind(workId, frozen.id));
		if (row && typeof row.context_id !== "string") throw new InvalidWorkspace("invalid SQLite review owner.");
		const old = row ? readReview(db, { workId, contextId: row.context_id as string }, frozen.id, projectId) : undefined;
		if (row && !old) throw new InvalidWorkspace("missing SQLite review payload.");
		if ((old ? fingerprint(old) : null) !== expected || old && (old.contextId !== frozen.contextId || old.reportId)) throw new StaleWorkspaceWrite("The captured review changed or was already handed back.");
		if (frozen.reportId) {
			const prefix = `${frozen.reportId}:`;
			const matches = db.prepare(`SELECT id, channel, data_json FROM history WHERE ${scope}work_id = ? AND context_id = ? AND substr(id, 1, length(?)) = ?`)
				.all(...bind(workId, frozen.contextId, prefix, prefix));
			let found = false;
			for (const match of matches) {
				const entry = json(match.data_json);
				if (!Value.Check(scopedHistorySchema, entry) || entry.id !== match.id || entry.channel !== match.channel || entry.workId !== workId || entry.contextId !== frozen.contextId) throw new InvalidWorkspace("SQLite history row does not match its owner or index.");
				if (entry.report) found = true;
			}
			if (!found) throw new InvalidWorkspace("Review handback belongs to another context or is missing.");
		}
		const state = projectId === undefined ? db.prepare("SELECT id, revision FROM workspace WHERE singleton = 1").get() : db.prepare("SELECT id, revision FROM workspace WHERE project_id = ?").get(projectId);
		if (!state || !Value.Check(uuidSchema, state.id) || typeof state.revision !== "number") throw new InvalidWorkspace("missing or invalid SQLite workspace identity/revision.");
		const revision = nextRevision(state.revision);
		if (old) {
			if (!db.prepare(`SELECT 1 FROM collection_owners WHERE ${scope}kind = 'reviews' AND owner_id = ?`).get(...bind(workId))) throw new InvalidWorkspace("missing SQLite review collection owner.");
			db.prepare(`UPDATE reviews SET data_json = ? WHERE ${scope}work_id = ? AND id = ?`).run(JSON.stringify(frozen), ...bind(workId, frozen.id));
		} else {
			if (projectId === undefined) {
				db.prepare("INSERT OR IGNORE INTO collection_sections(kind) VALUES ('reviews')").run();
				db.prepare("INSERT OR IGNORE INTO collection_owners(kind, owner_id) VALUES ('reviews', ?)").run(workId);
			} else {
				db.prepare("INSERT OR IGNORE INTO collection_sections(project_id, kind) VALUES (?, 'reviews')").run(projectId);
				db.prepare("INSERT OR IGNORE INTO collection_owners(project_id, kind, owner_id) VALUES (?, 'reviews', ?)").run(projectId, workId);
			}
			const cursor = db.prepare(`SELECT MAX(ordinal) AS last FROM reviews WHERE ${scope}work_id = ?`).get(...bind(workId))?.last;
			const ordinal = cursor === null ? 0 : typeof cursor === "number" ? nextRevision(cursor) : (() => { throw new InvalidWorkspace("invalid SQLite review cursor."); })();
			const insert = projectId === undefined ? "INSERT INTO reviews (work_id, context_id, id, ordinal, data_json) VALUES (?, ?, ?, ?, ?)" : "INSERT INTO reviews (project_id, work_id, context_id, id, ordinal, data_json) VALUES (?, ?, ?, ?, ?, ?)";
			db.prepare(insert).run(...bind(workId, frozen.contextId, frozen.id, ordinal, JSON.stringify(frozen)));
		}
		if (projectId === undefined) db.prepare("UPDATE workspace SET revision = ? WHERE singleton = 1").run(revision);
		else db.prepare("UPDATE workspace SET revision = ? WHERE project_id = ?").run(revision, projectId);
		return { workspaceId: state.id, revision, value: frozen };
	});
	return { committed: true, ...receipt.value, warnings: receipt.warnings };
}
