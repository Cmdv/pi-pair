/** Full, validated inspection for diagnostics and cold paths, not a hot-path query. */
import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import { Type } from "typebox";
import { valid as check } from "../check.ts";
import { profileSchema } from "../../work/profile.ts";
import { savedReviewSchema } from "../../work/reviews.ts";
import {
	checkWorkspace, checkContextLearningFormat, contextSchema, InvalidWorkspace, loadPlanRecord, loadWorkRecord, parseUniqueJson, planRecordSchema, planTalkSchema,
	scopedCardSchema, scopedEvidenceSchema, scopedHistorySchema, uuidSchema, workRecordSchema,
	type WorkRecord, type Workspace,
} from "../model.ts";
import { WorkspaceSqliteReader } from "./connection.ts";

// Large/owned collections live in their own rows; the Work row holds only metadata.
export const sqliteWorkMetadataSchema = Type.Omit(workRecordSchema, ["contexts", "history", "cards", "evidence"]);
type Row = Record<string, SQLOutputValue>;
function requireRow(value: unknown, message: string): asserts value { if (!value) throw new InvalidWorkspace(message); }
function id(value: unknown): string { requireRow(check(uuidSchema, value), "invalid SQLite owner identity."); return value; }
function checkedJson(value: unknown): unknown { requireRow(typeof value === "string", "invalid SQLite row payload."); return parseUniqueJson(value); }
function plainJson(value: unknown): unknown { requireRow(typeof value === "string", "invalid SQLite row payload."); return JSON.parse(value); }
function ordinal(value: unknown): void { requireRow(typeof value === "number" && Number.isSafeInteger(value) && value >= 0, "invalid SQLite row ordinal."); }
function rows(db: DatabaseSync, table: string, order = "rowid", projectId?: string): Row[] {
	return projectId === undefined ? db.prepare(`SELECT * FROM ${table} ORDER BY ${order}`).all() : db.prepare(`SELECT * FROM ${table} WHERE project_id = ? ORDER BY ${order}`).all(projectId);
}

/** Read the project root without fetching history. Missing must mean empty, not orphaned rows. */
export function readWorkspaceRoot(db: DatabaseSync, projectId?: string) {
	if (!db.isTransaction) throw new Error("Reading the workspace root requires a SQLite transaction.");
	requireRow(!db.prepare("PRAGMA foreign_key_check").get(), "SQLite foreign key violation.");
	const root = projectId === undefined ? db.prepare("SELECT * FROM workspace WHERE singleton = 1").get() : db.prepare("SELECT * FROM workspace WHERE project_id = ?").get(projectId);
	if (!root) {
		const occupied = ["plans", "works", "contexts", "history", "cards", "evidence", "reviews", "plan_talk", "read_cards", "collection_sections", "collection_owners"]
			.some((table) => projectId === undefined ? !!db.prepare(`SELECT 1 FROM ${table} LIMIT 1`).get() : !!db.prepare(`SELECT 1 FROM ${table} WHERE project_id = ? LIMIT 1`).get(projectId));
		requireRow(!occupied, "SQLite rows exist without a workspace.");
	}
	return root;
}

/**
 * Reconstruct and validate a complete workspace from one transaction snapshot.
 * This deliberately reads all review payloads and should not serve UI hot paths
 * or be used as a substitute for transaction-bound authority validation.
 */
export function inspectSqliteWorkspace(reader: WorkspaceSqliteReader): Workspace | undefined {
	return reader.snapshot(readSqliteWorkspace);
}

/**
 * The caller must keep an existing transaction open for the entire read.
 * `trusted` skips payload validation; use it only to compare against a state already checked (after publication).
 */
export function readSqliteWorkspace(db: DatabaseSync, options: { omitReviews?: boolean; projectId?: string; trusted?: boolean } = {}): Workspace | undefined {
		if (!db.isTransaction) throw new Error("A full workspace read requires a SQLite transaction.");
		const valid = options.trusted ? (() => true) as unknown as typeof check : check, json = options.trusted ? plainJson : checkedJson;
		const { projectId } = options;
		const root = readWorkspaceRoot(db, projectId);
		if (!root) return undefined;
		const profile = json(root.defaults_json);
		requireRow(valid(profileSchema, profile), "invalid SQLite defaults.");
		const state: Workspace = { version: 1, id: id(root.id), revision: Number(root.revision), defaults: { revision: Number(root.defaults_revision), profile }, plans: {}, works: {} };
		for (const row of rows(db, "plans", "rowid", projectId)) {
			const value = loadPlanRecord(json(row.data_json)); requireRow(valid(planRecordSchema, value) && value.id === row.id && value.revision === row.revision, "SQLite Plan row does not match its index.");
			state.plans[value.id] = value;
		}
		for (const row of rows(db, "works", "rowid", projectId)) {
			const value = loadWorkRecord(json(row.data_json));
			requireRow(valid(sqliteWorkMetadataSchema, value) && value.id === row.id && value.revision === row.revision && value.authorityEpoch === row.authority_epoch && (value.planId ?? null) === row.plan_id && value.selectedContextId === row.selected_context_id, "SQLite Work row does not match its index.");
			state.works[value.id] = { ...value, contexts: {}, history: [], cards: {}, evidence: {} };
		}
		const owner = (row: Row): WorkRecord => { const work = state.works[id(row.work_id)]; requireRow(work, "SQLite row belongs to a missing Work."); return work; };
		for (const row of rows(db, "contexts", "rowid", projectId)) {
			const work = owner(row), value = json(row.data_json); checkContextLearningFormat(value, work.id); requireRow(valid(contextSchema, value) && value.id === row.id, "SQLite context row does not match its index.");
			work.contexts[value.id] = value;
		}
		for (const row of rows(db, "history", "work_id, ordinal", projectId)) {
			const work = owner(row), value = json(row.data_json); ordinal(row.ordinal);
			requireRow(valid(scopedHistorySchema, value) && value.id === row.id && value.workId === work.id && value.contextId === row.context_id && value.channel === row.channel && row.ordinal === work.history.length, "SQLite history row does not match its index."); work.history.push(value);
		}
		for (const row of rows(db, "cards", "rowid", projectId)) {
			const work = owner(row), value = json(row.data_json);
			requireRow(valid(scopedCardSchema, value) && value.id === row.id && value.workId === work.id && value.contextId === row.context_id, "SQLite card row does not match its index."); work.cards[value.id] = value;
		}
		for (const row of rows(db, "evidence", "rowid", projectId)) {
			const work = owner(row), value = json(row.data_json);
			requireRow(valid(scopedEvidenceSchema, value) && value.id === row.id && value.workId === work.id && value.contextId === row.context_id && value.historyId === row.history_id, "SQLite evidence row does not match its index."); work.evidence[value.id] = value;
		}
		for (const row of rows(db, "collection_sections", "rowid", projectId)) {
			if (row.kind === "talk") state.talk = {};
			else if (row.kind === "read") state.read = {};
			else if (row.kind === "reviews") state.reviews = {};
			else throw new InvalidWorkspace("unknown SQLite collection section.");
		}
		for (const row of rows(db, "collection_owners", "rowid", projectId)) {
			const key = id(row.owner_id);
			if (row.kind === "talk") { requireRow(state.talk && state.plans[key], "invalid SQLite Plan discussion owner."); state.talk[key] = []; }
			else if (row.kind === "read") { requireRow(state.read && state.works[key], "invalid SQLite read-card owner."); state.read[key] = []; }
			else if (row.kind === "reviews") { requireRow(state.reviews && state.works[key], "invalid SQLite review owner."); state.reviews[key] = []; }
			else throw new InvalidWorkspace("unknown SQLite collection owner.");
		}
		for (const row of rows(db, "plan_talk", "plan_id, ordinal", projectId)) {
			const key = id(row.plan_id), value = json(row.data_json); ordinal(row.ordinal);
			requireRow(state.talk?.[key] && valid(planTalkSchema, value) && value.id === row.id && (value.task ?? null) === row.task_id && row.ordinal === state.talk[key].length, "SQLite discussion row does not match its owner or index."); state.talk[key].push(value);
		}
		for (const row of rows(db, "read_cards", "work_id, ordinal", projectId)) {
			const key = id(row.work_id); ordinal(row.ordinal);
			requireRow(state.read?.[key] && typeof row.card_id === "string" && row.card_id.length > 0 && row.ordinal === state.read[key].length, "invalid SQLite read-card row."); state.read[key].push(row.card_id);
		}
		for (const row of options.omitReviews ? [] : rows(db, "reviews", "work_id, ordinal", projectId)) {
			const key = id(row.work_id), value = json(row.data_json); ordinal(row.ordinal);
			requireRow(state.reviews?.[key] && valid(savedReviewSchema, value) && value.id === row.id && value.contextId === row.context_id && row.ordinal === state.reviews[key].length, "SQLite review row does not match its owner or index."); state.reviews[key].push(value);
		}
		return options.trusted ? state : checkWorkspace(state);
}
