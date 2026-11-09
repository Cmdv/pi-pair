/** Narrow, request-owned ordinary history writes. */
import { Value } from "typebox/value";
import type { RequestBinding } from "./lifecycle.ts";
import { checkEvidence, contextSchema, InvalidWorkspace, nextRevision, parseUniqueJson, scopedEvidenceSchema, scopedHistorySchema, uuidSchema, type ScopedEvidence, type ScopedHistory, type WorkRecord } from "./workspace-model.ts";
import { StaleWorkspaceWrite, type Commit } from "./workspace-store.ts";
import { checkSqliteBinding } from "./workspace-sqlite-authority.ts";
import { WorkspaceSqliteWriter } from "./workspace-sqlite-connection.ts";
import { assertSqliteRecordIds } from "./workspace-sqlite-identities.ts";
import { readSqliteWorkspace, sqliteWorkMetadataSchema } from "./workspace-sqlite-snapshot.ts";
import { checkGlobalBinding } from "./global-workspace-authority.ts";
import { publishGlobalWorkspace } from "./global-workspace-publish.ts";

/**
 * Append unscoped messages and their new reasoning/delivery evidence without
 * reading other history or review payloads. Path/card changes and scoped
 * evidence need their own semantic validation. The caller must hold the real lease and execution/effect
 * guard; neither a captured binding nor a SQLite lock grants that authority.
 */
export function appendSqliteMessages(writer: WorkspaceSqliteWriter, binding: RequestBinding, entries: ScopedHistory[], evidence: ScopedEvidence[] = [], projectId?: string): Commit<{ workId: string; revision: number }> {
	const captured = structuredClone(binding), frozen = structuredClone(entries), frozenEvidence = structuredClone(evidence);
	if (captured.owner.kind !== "work" || !captured.contextId) throw new Error("Local outcomes require a captured Work/context owner.");
	const owner = captured.owner.workId, contextId = captured.contextId;
	for (const entry of frozen) {
		if (entry.workId !== owner || entry.contextId !== contextId) throw new InvalidWorkspace("history belongs to a different Work/context.");
		if (!Value.Check(scopedHistorySchema, entry) || entry.kind !== "message" || entry.workCard || entry.card || entry.pathId || entry.step || entry.check) throw new InvalidWorkspace("ordinary SQLite messages cannot contain path or card references.");
	}
	for (const item of frozenEvidence) if (!Value.Check(scopedEvidenceSchema, item) || item.workId !== owner || item.contextId !== contextId || item.pathId || item.step || item.check || !["reasoning", "self-report", "delivery"].includes(item.kind) || !frozen.some((entry) => entry.id === item.historyId)) throw new InvalidWorkspace("SQLite message evidence must refer to a new unscoped message.");
	if (projectId !== undefined) {
		// Until the targeted global history writer is available, preserve the same
		// validations using one transaction-bound project snapshot and bridge.
		const receipt = writer.write((db) => {
			checkGlobalBinding(db, projectId, captured);
			const project = db.prepare("SELECT root, kind FROM projects WHERE id = ?").get(projectId);
			if (!project || project.root !== captured.canonicalRoot || (project.kind !== "git" && project.kind !== "directory")) throw new StaleWorkspaceWrite("The captured project changed; make a fresh explicit request.");
			const before = readSqliteWorkspace(db, { projectId, omitReviews: true });
			if (!before) throw new StaleWorkspaceWrite("The captured workspace no longer exists.");
			const state = structuredClone(before), work = state.works[owner];
			if (!work || work.status === "paused") throw new StaleWorkspaceWrite("Reopen or resume this Work before saving request-owned outcomes.");
			for (const entry of frozen) {
				if (work.history.some((old) => old.id === entry.id)) throw new StaleWorkspaceWrite("History id already exists; do not replay an uncertain commit.");
				work.history.push(entry);
			}
			for (const item of frozenEvidence) {
				if (work.evidence[item.id]) throw new InvalidWorkspace(`duplicate record identity ${item.id}.`);
				work.evidence[item.id] = item;
			}
			if (frozen.length || frozenEvidence.length) work.revision = nextRevision(work.revision);
			state.revision = nextRevision(before.revision);
			publishGlobalWorkspace(db, projectId, { root: project.root, kind: project.kind }, before, state, { preserveReviews: true });
			return { workspaceId: state.id, revision: state.revision, value: { workId: owner, revision: work.revision } };
		});
		return { committed: true, ...receipt.value, warnings: receipt.warnings };
	}
	const receipt = writer.write((db) => {
		checkSqliteBinding(db, captured);
		const root = db.prepare("SELECT id, revision FROM workspace WHERE singleton = 1").get();
		if (!root || !Value.Check(uuidSchema, root.id) || typeof root.revision !== "number") throw new InvalidWorkspace("invalid SQLite workspace identity/revision.");
		const revision = nextRevision(root.revision);
		const row = db.prepare("SELECT data_json FROM works WHERE id = ?").get(owner);
		if (!row || typeof row.data_json !== "string") throw new StaleWorkspaceWrite("The captured Work changed or was deleted; make a fresh explicit request.");
		const work = parseUniqueJson(row.data_json);
		if (!Value.Check(sqliteWorkMetadataSchema, work)) throw new InvalidWorkspace("invalid SQLite Work metadata.");
		if (work.status === "paused") throw new StaleWorkspaceWrite("Reopen or resume this Work before saving request-owned outcomes.");
		const contextRow = db.prepare("SELECT data_json FROM contexts WHERE work_id = ? AND id = ?").get(owner, contextId);
		const context = contextRow && typeof contextRow.data_json === "string" ? parseUniqueJson(contextRow.data_json) : undefined;
		if (!Value.Check(contextSchema, context) || context.id !== contextId) throw new InvalidWorkspace("invalid SQLite message context.");
		const byId: Record<string, ScopedEvidence> = {};
		for (const item of frozenEvidence) {
			if (byId[item.id]) throw new InvalidWorkspace(`duplicate record identity ${item.id}.`);
			byId[item.id] = item;
		}
		assertSqliteRecordIds(db, Object.keys(byId), 0);
		const projected: WorkRecord = { ...work, contexts: { [context.id]: context }, history: frozen, cards: {}, evidence: byId };
		for (const item of frozenEvidence) checkEvidence(projected, item);
		for (const entry of frozen) for (const id of entry.evidenceIds ?? []) {
			if (byId[id]) continue;
			const found = db.prepare("SELECT context_id, data_json FROM evidence WHERE work_id = ? AND id = ?").get(owner, id);
			const existing = found && typeof found.data_json === "string" ? parseUniqueJson(found.data_json) : undefined;
			if (!Value.Check(scopedEvidenceSchema, existing) || existing.id !== id || existing.workId !== owner || existing.contextId !== contextId || found?.context_id !== contextId) throw new InvalidWorkspace("orphaned history evidence.");
			assertSqliteRecordIds(db, [id], 1);
		}
		const cursor = db.prepare("SELECT count(*) AS count, max(ordinal) AS last FROM history WHERE work_id = ?").get(owner)!;
		let ordinal = cursor.count;
		if (typeof ordinal !== "number" || !Number.isSafeInteger(ordinal) || ordinal < 0 || (ordinal ? cursor.last !== ordinal - 1 : cursor.last !== null)) throw new InvalidWorkspace("invalid SQLite history ordering.");
		const exists = db.prepare("SELECT 1 FROM history WHERE work_id = ? AND id = ?");
		const insert = db.prepare("INSERT INTO history (work_id, context_id, id, ordinal, channel, data_json) VALUES (?, ?, ?, ?, ?, ?)");
		for (const entry of frozen) {
			if (exists.get(owner, entry.id)) throw new StaleWorkspaceWrite("History id already exists; do not replay an uncertain commit.");
			insert.run(owner, contextId, entry.id, ordinal, entry.channel, JSON.stringify(entry)); ordinal = nextRevision(ordinal);
		}
		const saveEvidence = db.prepare("INSERT INTO evidence (work_id, context_id, id, history_id, data_json) VALUES (?, ?, ?, ?, ?)");
		for (const item of frozenEvidence) saveEvidence.run(owner, contextId, item.id, item.historyId, JSON.stringify(item));
		const workRevision = frozen.length || frozenEvidence.length ? nextRevision(work.revision) : work.revision;
		if (frozen.length || frozenEvidence.length) db.prepare("UPDATE works SET revision = ?, data_json = ? WHERE id = ?").run(workRevision, JSON.stringify({ ...work, revision: workRevision }), owner);
		db.prepare("UPDATE workspace SET revision = ? WHERE singleton = 1").run(revision);
		return { workspaceId: root.id, revision, value: { workId: owner, revision: workRevision } };
	});
	return { committed: true, ...receipt.value, warnings: receipt.warnings };
}
