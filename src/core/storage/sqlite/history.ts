/** Narrow, request-owned Work/context writes for both SQLite layouts. */
import { isDeepStrictEqual } from "node:util";
import { isProjectPath } from "../../../../protocol/paths.ts";
import { valid } from "../check.ts";
import type { RequestBinding } from "../../work/lifecycle.ts";
import { validHistoryChange } from "../../work/history.ts";
import { checkEvidence, contextSchema, InvalidWorkspace, loadWorkRecord, nextRevision, parseUniqueJson, scopedEvidenceSchema, scopedHistorySchema, type LocalContext, type ScopedEvidence, type ScopedHistory, type WorkRecord } from "../model.ts";
import { StaleWorkspaceWrite, type Commit, type LocalDelta } from "../workspace-store.ts";
import { checkSqliteBinding } from "./authority.ts";
import { WorkspaceSqliteWriter } from "./connection.ts";
import { assertSqliteRecordIds } from "./identities.ts";
import { sqliteWorkMetadataSchema } from "./snapshot.ts";
import { checkGlobalBinding } from "../global/authority.ts";
import { nextWorkspaceRevision, saveWorkspaceRevision, scopeFor } from "./scope.ts";

/** Exactly what a targeted local write stored, as a fresh read would return it. */
export type LocalPublished = { to: number; work: Omit<WorkRecord, "contexts" | "history" | "cards" | "evidence">; context?: LocalContext; history: ScopedHistory[]; evidence: ScopedEvidence[] };
const stored = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const TARGETED = new Set(["history", "evidence", "progress", "tracked", "sessionProvenance"]);
const unscoped = (entry: { workCard?: string; card?: string; pathId?: string; lesson?: string; step?: string; check?: string; attempt?: string }) => !entry.workCard && !entry.card && !entry.pathId && !entry.lesson && !entry.step && !entry.check && !entry.attempt;
const plainEvidence = (item: ScopedEvidence) => unscoped(item) && ["reasoning", "self-report", "delivery"].includes(item.kind);

/**
 * Whether a local delta touches only its own Work row, context row and new
 * unscoped history/evidence rows. Paths, cards and card-linked history need the
 * whole Work's semantic validation and use the full write.
 */
export function targetedLocal(delta: LocalDelta): boolean {
	return Object.keys(delta).every((key) => TARGETED.has(key))
		&& (delta.history ?? []).every((entry) => (entry.kind === "message" || entry.kind === "file-change") && unscoped(entry))
		&& (delta.evidence ?? []).every(plainEvidence);
}

/**
 * Save unscoped messages/file changes, their new reasoning/delivery evidence,
 * context progress, tracked files and session provenance without reading other
 * history or review payloads. The binding is checked inside this transaction.
 * The caller must hold the real lease and execution/effect guard; neither a
 * captured binding nor a SQLite lock grants that authority.
 */
export function saveSqliteLocal(writer: WorkspaceSqliteWriter, binding: RequestBinding, delta: LocalDelta, projectId?: string, published?: (change: LocalPublished) => void): Commit<{ workId: string; revision: number }> {
	const captured = structuredClone(binding), frozen = structuredClone(delta), entries = frozen.history ?? [], evidence = frozen.evidence ?? [];
	if (captured.owner.kind !== "work" || !captured.contextId) throw new Error("Local outcomes require a captured Work/context owner.");
	if (!targetedLocal(frozen)) throw new Error("This local change needs the full workspace write.");
	const owner = captured.owner.workId, contextId = captured.contextId, scope = scopeFor(projectId);
	for (const entry of entries) {
		if (entry.workId !== owner || entry.contextId !== contextId) throw new InvalidWorkspace("history belongs to a different Work/context.");
		if (!valid(scopedHistorySchema, entry) || !validHistoryChange(entry) || !unscoped(entry)) throw new InvalidWorkspace("ordinary SQLite messages cannot contain path or card references.");
	}
	for (const item of evidence) if (!valid(scopedEvidenceSchema, item) || item.workId !== owner || item.contextId !== contextId || !plainEvidence(item) || !entries.some((entry) => entry.id === item.historyId)) throw new InvalidWorkspace("SQLite message evidence must refer to a new unscoped message.");
	for (const session of frozen.sessionProvenance ?? []) if (session.contextId !== contextId) throw new Error("Session provenance belongs to another context.");
	for (const file of Object.keys(frozen.tracked ?? {})) if (!isProjectPath(file)) throw new InvalidWorkspace("tracked file must be project-relative.");
	let written: LocalPublished | undefined;
	const receipt = writer.write((db) => {
		if (projectId !== undefined) checkGlobalBinding(db, projectId, captured); else checkSqliteBinding(db, captured);
		const { workspaceId, revision } = nextWorkspaceRevision(db, scope);
		const row = db.prepare(`SELECT data_json FROM works WHERE ${scope.clause}id = ?`).get(...scope.bind(owner));
		if (!row || typeof row.data_json !== "string") throw new StaleWorkspaceWrite("The captured Work changed or was deleted; make a fresh explicit request.");
		const work = loadWorkRecord(parseUniqueJson(row.data_json));
		if (!valid(sqliteWorkMetadataSchema, work)) throw new InvalidWorkspace("invalid SQLite Work metadata.");
		const contextRow = db.prepare(`SELECT data_json FROM contexts WHERE ${scope.clause}work_id = ? AND id = ?`).get(...scope.bind(owner, contextId));
		const context = contextRow && typeof contextRow.data_json === "string" ? parseUniqueJson(contextRow.data_json) : undefined;
		if (!valid(contextSchema, context) || context.id !== contextId) throw new InvalidWorkspace("invalid SQLite message context.");
		const byId: Record<string, ScopedEvidence> = {};
		for (const item of evidence) {
			if (byId[item.id]) throw new InvalidWorkspace(`duplicate record identity ${item.id}.`);
			byId[item.id] = item;
		}
		assertSqliteRecordIds(db, Object.keys(byId), 0, scope);
		const projected: WorkRecord = { ...work, contexts: { [context.id]: context }, history: entries, cards: {}, evidence: byId };
		for (const item of evidence) checkEvidence(projected, item);
		for (const entry of entries) for (const id of entry.evidenceIds ?? []) {
			if (byId[id]) continue;
			const found = db.prepare(`SELECT context_id, data_json FROM evidence WHERE ${scope.clause}work_id = ? AND id = ?`).get(...scope.bind(owner, id));
			const existing = found && typeof found.data_json === "string" ? parseUniqueJson(found.data_json) : undefined;
			if (!valid(scopedEvidenceSchema, existing) || existing.id !== id || existing.workId !== owner || existing.contextId !== contextId || found?.context_id !== contextId) throw new InvalidWorkspace("orphaned history evidence.");
			assertSqliteRecordIds(db, [id], 1, scope);
		}
		const cursor = db.prepare(`SELECT count(*) AS count, max(ordinal) AS last FROM history WHERE ${scope.clause}work_id = ?`).get(...scope.bind(owner))!;
		let ordinal = cursor.count;
		if (typeof ordinal !== "number" || !Number.isSafeInteger(ordinal) || ordinal < 0 || (ordinal ? cursor.last !== ordinal - 1 : cursor.last !== null)) throw new InvalidWorkspace("invalid SQLite history ordering.");
		const exists = db.prepare(`SELECT 1 FROM history WHERE ${scope.clause}work_id = ? AND id = ?`);
		const insert = db.prepare(`INSERT INTO history (${scope.columns}work_id, context_id, id, ordinal, channel, data_json) VALUES (${scope.placeholders}?, ?, ?, ?, ?, ?)`);
		for (const entry of entries) {
			if (exists.get(...scope.bind(owner, entry.id))) throw new StaleWorkspaceWrite("History id already exists; do not replay an uncertain commit.");
			insert.run(...scope.bind(owner, contextId, entry.id, ordinal, entry.channel, JSON.stringify(entry))); ordinal = nextRevision(ordinal);
		}
		const saveEvidence = db.prepare(`INSERT INTO evidence (${scope.columns}work_id, context_id, id, history_id, data_json) VALUES (${scope.placeholders}?, ?, ?, ?, ?)`);
		for (const item of evidence) saveEvidence.run(...scope.bind(owner, contextId, item.id, item.historyId, JSON.stringify(item)));
		// Same bookkeeping as the full write: a changed Work record is revised and dated; history alone only revises it.
		let changed = false, changedContext = false;
		if (frozen.progress !== undefined && context.progress !== frozen.progress) {
			context.progress = frozen.progress; changed = changedContext = true;
			if (!valid(contextSchema, context)) throw new InvalidWorkspace("invalid SQLite context progress.");
			db.prepare(`UPDATE contexts SET data_json = ? WHERE ${scope.clause}work_id = ? AND id = ?`).run(JSON.stringify(context), ...scope.bind(owner, contextId));
		}
		for (const [file, fact] of Object.entries(frozen.tracked ?? {})) if (!isDeepStrictEqual(work.tracked[file], fact)) { work.tracked[file] = fact; changed = true; }
		for (const session of frozen.sessionProvenance ?? []) if (!work.sessionProvenance.some((old) => isDeepStrictEqual(old, session))) { work.sessionProvenance.push(session); changed = true; }
		if (!changed && !entries.length && !evidence.length) return { workspaceId, revision: revision - 1, value: { workId: owner, revision: work.revision } };
		const next = { ...work, revision: nextRevision(work.revision), ...(changed ? { changed: new Date().toISOString() } : {}) };
		if (!valid(sqliteWorkMetadataSchema, next)) throw new InvalidWorkspace("invalid SQLite Work metadata.");
		db.prepare(`UPDATE works SET revision = ?, data_json = ? WHERE ${scope.clause}id = ?`).run(next.revision, JSON.stringify(next), ...scope.bind(owner));
		saveWorkspaceRevision(db, scope, revision);
		written = { to: revision, work: stored(next), ...(changedContext ? { context: stored(context) } : {}), history: stored(entries), evidence: stored(evidence) };
		return { workspaceId, revision, value: { workId: owner, revision: next.revision } };
	});
	if (written) published?.(written);
	return { committed: true, ...receipt.value, warnings: receipt.warnings };
}

/** Ordinary messages and their new reasoning/delivery evidence. */
export function appendSqliteMessages(writer: WorkspaceSqliteWriter, binding: RequestBinding, entries: ScopedHistory[], evidence: ScopedEvidence[] = [], projectId?: string): Commit<{ workId: string; revision: number }> {
	if (entries.some((entry) => entry.kind !== "message")) throw new InvalidWorkspace("ordinary SQLite messages cannot contain path or card references.");
	return saveSqliteLocal(writer, binding, { history: entries, ...(evidence.length ? { evidence } : {}) }, projectId);
}
