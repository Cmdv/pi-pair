/** Transaction-bound validation of one selected learning path. */
import type { DatabaseSync } from "node:sqlite";
import type { Static } from "typebox";
import { valid } from "../check.ts";
import { checkCard } from "../../work/cards.ts";
import { contextPath, checkEvidence, checkPath, InvalidWorkspace, parseUniqueJson, scopedCardSchema, scopedEvidenceSchema, scopedHistorySchema, type LocalContext, type ScopedCard, type ScopedEvidence, type ScopedHistory, type WorkRecord } from "../model.ts";
import { sqliteWorkMetadataSchema } from "./snapshot.ts";
import { scopeFor, type Scope } from "./scope.ts";

type Metadata = Static<typeof sqliteWorkMetadataSchema>;
function json(value: unknown): unknown {
	if (typeof value !== "string") throw new InvalidWorkspace("invalid SQLite path payload.");
	return parseUniqueJson(value);
}

/** Caller must keep one transaction open; validates only this path and its referenced rows. */
export function checkSqlitePath(db: DatabaseSync, metadata: Metadata, context: LocalContext, scope: Scope = scopeFor()): string[] {
	if (!db.isTransaction) throw new Error("SQLite path validation requires a transaction.");
	const path = contextPath(context); if (!path) return [];
	const nativeSteps = context.lessonPath?.lessons.flatMap((lesson) => lesson.steps);
	const evidenceIds = new Set([...path.evidence, ...nativeSteps?.flatMap((step) => step.kind === "question" ? step.question.attempt?.evidence ?? [] : step.kind === "try" ? step.check.attempts.flatMap((attempt) => attempt.evidence) : []) ?? []]);
	const history: ScopedHistory[] = [], seen = new Set<string>(), cards: Record<string, ScopedCard> = {}, evidence: Record<string, ScopedEvidence> = {};
	const historyRow = (row: Record<string, unknown>) => {
		const entry = json(row.data_json);
		if (!valid(scopedHistorySchema, entry) || entry.id !== row.id || entry.workId !== metadata.id || entry.contextId !== context.id || entry.channel !== row.channel || typeof row.ordinal !== "number" || !Number.isSafeInteger(row.ordinal) || row.ordinal < 0) throw new InvalidWorkspace("invalid SQLite path history row.");
		if (!seen.has(entry.id)) { seen.add(entry.id); history.push(entry); }
	};
	for (const row of db.prepare(`SELECT id, ordinal, channel, data_json FROM history WHERE ${scope.clause}work_id = ? AND context_id = ? AND json_extract(data_json, '$.pathId') = ? ORDER BY ordinal`).all(...scope.bind(metadata.id, context.id, path.id))) historyRow(row);
	for (const id of evidenceIds) {
		const row = db.prepare(`SELECT id, context_id, history_id, data_json FROM evidence WHERE ${scope.clause}work_id = ? AND id = ?`).get(...scope.bind(metadata.id, id));
		if (!row) throw new InvalidWorkspace("missing SQLite path evidence.");
		const item = json(row.data_json);
		if (!valid(scopedEvidenceSchema, item) || item.id !== row.id || item.workId !== metadata.id || item.contextId !== context.id || item.contextId !== row.context_id || item.historyId !== row.history_id) throw new InvalidWorkspace("invalid SQLite path evidence row.");
		evidence[item.id] = item;
		const source = db.prepare(`SELECT id, ordinal, channel, data_json FROM history WHERE ${scope.clause}work_id = ? AND context_id = ? AND id = ?`).get(...scope.bind(metadata.id, context.id, item.historyId));
		if (!source) throw new InvalidWorkspace("missing SQLite evidence history.");
		historyRow(source);
	}
	for (const id of new Set(nativeSteps ? nativeSteps.flatMap((step) => step.kind === "try" ? [step.check.card] : []) : context.path!.steps.flatMap((step) => step.code ? [step.code.card] : []))) {
		const row = db.prepare(`SELECT id, context_id, data_json FROM cards WHERE ${scope.clause}work_id = ? AND id = ?`).get(...scope.bind(metadata.id, id));
		if (!row) continue; // Dismissed cards may leave historical assessments.
		const card = json(row.data_json);
		if (!valid(scopedCardSchema, card) || card.id !== row.id || card.workId !== metadata.id || card.contextId !== row.context_id) throw new InvalidWorkspace("invalid SQLite path card row.");
		try { checkCard(card); } catch (error) { throw new InvalidWorkspace((error as Error).message); }
		cards[card.id] = card;
	}
	const work: WorkRecord = { ...metadata, contexts: { [context.id]: context }, history, cards, evidence };
	for (const item of Object.values(evidence)) checkEvidence(work, item);
	checkPath(work, context);
	return [path.id, ...Object.keys(evidence), ...Object.keys(cards)];
}
