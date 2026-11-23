/** Bounded presentation reads for an already-open workspace database. No read grants authority. */
import type { DatabaseSync } from "node:sqlite";
import { Value } from "typebox/value";
import { validHistoryChange } from "../../work/history.ts";
import { checkReview, savedReviewSchema, type SavedReview } from "../../work/reviews.ts";
import { InvalidWorkspace, parseUniqueJson, planTalkSchema, scopedHistorySchema, type PlanTalk, type ScopedHistory } from "../model.ts";

type Owner = { workId: string; contextId: string };
type PageOptions = { after?: number; limit: number; projectId?: string };
export type Page<T> = { items: T[]; next?: number };

function pageBounds({ after = -1, limit }: PageOptions): { after: number; limit: number } {
	if (!Number.isSafeInteger(after) || after < -1 || !Number.isSafeInteger(limit) || limit < 1 || limit > 200) throw new RangeError("Invalid workspace page cursor or limit (1–200).");
	return { after, limit };
}
function ordinal(value: unknown): number {
	if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new InvalidWorkspace("invalid SQLite row ordinal.");
	return value;
}
function payload(value: unknown): unknown {
	if (typeof value !== "string") throw new InvalidWorkspace("invalid SQLite row payload.");
	return parseUniqueJson(value);
}
function page<T>(rows: { ordinal: unknown; value: T }[], limit: number): Page<T> {
	const visible = rows.slice(0, limit);
	return { items: visible.map((row) => row.value), ...(rows.length > limit ? { next: ordinal(visible[visible.length - 1].ordinal) } : {}) };
}

/** Delivery order, not timestamp order. Cursors are exclusive Work-local ordinals. */
export function historyPage(db: DatabaseSync, owner: Owner, channel: ScopedHistory["channel"], options: PageOptions): Page<ScopedHistory> {
	if (channel !== "work" && channel !== "learn" && channel !== "route") throw new RangeError("Invalid history channel.");
	const { after, limit } = pageBounds(options);
	const statement = db.prepare(`SELECT id, ordinal, data_json FROM history
		WHERE ${options.projectId === undefined ? "" : "project_id = ? AND "}work_id = ? AND context_id = ? AND channel = ? AND ordinal > ? ORDER BY ordinal LIMIT ?`);
	const rows = (options.projectId === undefined ? statement.all(owner.workId, owner.contextId, channel, after, limit + 1) : statement.all(options.projectId, owner.workId, owner.contextId, channel, after, limit + 1)).map((row) => {
			const index = ordinal(row.ordinal), value = payload(row.data_json);
			if (!Value.Check(scopedHistorySchema, value) || !validHistoryChange(value) || value.id !== row.id || value.workId !== owner.workId || value.contextId !== owner.contextId || value.channel !== channel) throw new InvalidWorkspace("SQLite history row does not match its owner or index.");
			return { ordinal: index, value };
		});
	return page(rows, limit);
}

/** Lists review identities without loading their potentially large snapshots. */
export function reviewPage(db: DatabaseSync, owner: Owner, options: PageOptions): Page<string> {
	const { after, limit } = pageBounds(options);
	const statement = db.prepare(`SELECT id, ordinal FROM reviews
		WHERE ${options.projectId === undefined ? "" : "project_id = ? AND "}work_id = ? AND context_id = ? AND ordinal > ? ORDER BY ordinal LIMIT ?`);
	const rows = (options.projectId === undefined ? statement.all(owner.workId, owner.contextId, after, limit + 1) : statement.all(options.projectId, owner.workId, owner.contextId, after, limit + 1)).map((row) => {
			const index = ordinal(row.ordinal);
			if (typeof row.id !== "string" || !Value.Check(savedReviewSchema.properties.id, row.id)) throw new InvalidWorkspace("invalid SQLite review identity.");
			return { ordinal: index, value: row.id };
		});
	return page(rows, limit);
}

/** Plan or task discussion in delivery order; an omitted task selects the Plan conversation. */
export function planTalkPage(db: DatabaseSync, planId: string, task: string | undefined, options: PageOptions): Page<PlanTalk> {
	const { after, limit } = pageBounds(options);
	const statement = db.prepare(`SELECT id, task_id, ordinal, data_json FROM plan_talk
		WHERE ${options.projectId === undefined ? "" : "project_id = ? AND "}plan_id = ? AND task_id IS ? AND ordinal > ? ORDER BY ordinal LIMIT ?`);
	const rows = (options.projectId === undefined ? statement.all(planId, task ?? null, after, limit + 1) : statement.all(options.projectId, planId, task ?? null, after, limit + 1)).map((row) => {
			const index = ordinal(row.ordinal), value = payload(row.data_json);
			if (!Value.Check(planTalkSchema, value) || value.id !== row.id || (value.task ?? null) !== row.task_id || value.task !== task) throw new InvalidWorkspace("SQLite discussion row does not match its owner or index.");
			return { ordinal: index, value };
		});
	return page(rows, limit);
}

/** Read-card identities in the order they were recorded; not execution authority. */
export function readCardsPage(db: DatabaseSync, workId: string, options: PageOptions): Page<string> {
	const { after, limit } = pageBounds(options);
	const statement = db.prepare(`SELECT card_id, ordinal FROM read_cards
		WHERE ${options.projectId === undefined ? "" : "project_id = ? AND "}work_id = ? AND ordinal > ? ORDER BY ordinal LIMIT ?`);
	const rows = (options.projectId === undefined ? statement.all(workId, after, limit + 1) : statement.all(options.projectId, workId, after, limit + 1)).map((row) => {
			const index = ordinal(row.ordinal);
			if (typeof row.card_id !== "string" || !row.card_id.length) throw new InvalidWorkspace("invalid SQLite read-card identity.");
			return { ordinal: index, value: row.card_id };
		});
	return page(rows, limit);
}

/** Loads and checks only the requested review. Owner/report relationships still require transaction-bound validation. */
export function readReview(db: DatabaseSync, owner: Owner, id: string, projectId?: string): SavedReview | undefined {
	const statement = db.prepare(`SELECT data_json FROM reviews WHERE ${projectId === undefined ? "" : "project_id = ? AND "}work_id = ? AND context_id = ? AND id = ?`);
	const row = projectId === undefined ? statement.get(owner.workId, owner.contextId, id) : statement.get(projectId, owner.workId, owner.contextId, id);
	if (!row) return undefined;
	const value = payload(row.data_json);
	if (!Value.Check(savedReviewSchema, value) || value.id !== id || value.contextId !== owner.contextId) throw new InvalidWorkspace("SQLite review row does not match its owner or index.");
	try { checkReview(value); } catch (error) { throw new InvalidWorkspace((error as Error).message); }
	return value;
}
