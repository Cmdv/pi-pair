/** Internal full-model bridge. This is not a hot-path API or an authority boundary. */
import { isDeepStrictEqual } from "node:util";
import type { DatabaseSync } from "node:sqlite";
import { checkWorkspace, nextRevision, type Workspace } from "../model.ts";
import { StaleWorkspaceWrite } from "../workspace-store.ts";
import { readSqliteWorkspace } from "./snapshot.ts";

function syncMap<T>(before: Record<string, T>, after: Record<string, T>, remove: (key: string) => void, save: (key: string, value: T) => void): void {
	for (const key of Object.keys(before)) if (!(key in after)) remove(key);
	for (const [key, value] of Object.entries(after)) if (!isDeepStrictEqual(before[key], value)) save(key, value);
}
function prefix<T>(before: T[], after: T[]): boolean { return before.length <= after.length && before.every((item, i) => isDeepStrictEqual(item, after[i])); }

/**
 * Apply a previously guarded domain change inside an existing writer transaction.
 * The caller must enforce its lease, captured tokens and source-effect rules.
 * It checks a complete base and result; this intentionally expensive bridge is
 * unsuitable for interactive hot paths and must not be used to bypass guards.
 */
export function publishSqliteWorkspace(db: DatabaseSync, before: Workspace | undefined, state: Workspace, options: { preserveReviews?: boolean; current?: boolean } = {}): void {
	if (!db.isTransaction) throw new Error("Publishing a workspace requires a SQLite transaction.");
	// `current`: the caller read `before` earlier in this same write transaction and has checked `state`.
	if (!options.current && !isDeepStrictEqual(readSqliteWorkspace(db, { omitReviews: options.preserveReviews }), before)) throw new StaleWorkspaceWrite("Authoritative workspace changed before publication.");
	if (!options.current) checkWorkspace(state);
	if (options.preserveReviews && before) {
		// Untouched snapshots were validated on their own writes. Preserve every context
		// and existing history entry for surviving Works, so their report links stay valid
		// without loading or hashing unrelated review contents on each control action.
		for (const [id, old] of Object.entries(before.works)) {
			const current = state.works[id]; if (!current) continue;
			if (!Object.keys(old.contexts).every((key) => current.contexts[key]) || !prefix(old.history, current.history)) throw new Error("A review-preserving write cannot remove contexts or rewrite history.");
		}
		for (const [id, reviews] of Object.entries(state.reviews ?? {})) if (reviews.length || !before.reviews || !(id in before.reviews)) throw new Error("Review snapshots require a separate guarded write.");
		for (const id of Object.keys(before.reviews ?? {})) if (state.works[id] && !(id in (state.reviews ?? {}))) throw new Error("A review-preserving write cannot remove saved reviews.");
	}
	if (before && state.id !== before.id || state.revision !== nextRevision(before?.revision ?? 0)) throw new StaleWorkspaceWrite("Workspace identity or revision changed.");
	if (!before) db.prepare("INSERT INTO workspace (singleton, id, revision, defaults_revision, defaults_json) VALUES (1, ?, ?, ?, ?)")
		.run(state.id, state.revision, state.defaults.revision, JSON.stringify(state.defaults.profile));

	for (const [id, plan] of Object.entries(state.plans)) if (!isDeepStrictEqual(before?.plans[id], plan)) db.prepare(`INSERT INTO plans (id, revision, data_json) VALUES (?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET revision = excluded.revision, data_json = excluded.data_json`).run(id, plan.revision, JSON.stringify(plan));
	for (const [id, work] of Object.entries(state.works)) {
		const { contexts: _contexts, history: _history, cards: _cards, evidence: _evidence, ...metadata } = work;
		const old = before?.works[id];
		if (!old || !isDeepStrictEqual(old, work)) db.prepare(`INSERT INTO works (id, revision, authority_epoch, plan_id, selected_context_id, data_json) VALUES (?, ?, ?, ?, ?, ?)
			ON CONFLICT(id) DO UPDATE SET revision = excluded.revision, authority_epoch = excluded.authority_epoch, plan_id = excluded.plan_id, selected_context_id = excluded.selected_context_id, data_json = excluded.data_json`)
			.run(id, work.revision, work.authorityEpoch, work.planId ?? null, work.selectedContextId, JSON.stringify(metadata));
	}
	for (const [workId, work] of Object.entries(state.works)) {
		const old = before?.works[workId];
		syncMap(old?.contexts ?? {}, work.contexts,
			(id) => { db.prepare("DELETE FROM contexts WHERE work_id = ? AND id = ?").run(workId, id); },
			(id, value) => { db.prepare(`INSERT INTO contexts (work_id, id, data_json) VALUES (?, ?, ?)
				ON CONFLICT(work_id, id) DO UPDATE SET data_json = excluded.data_json`).run(workId, id, JSON.stringify(value)); });
		const oldHistory = old?.history ?? [];
		if (!isDeepStrictEqual(oldHistory, work.history)) {
			const append = prefix(oldHistory, work.history);
			if (!append) db.prepare("DELETE FROM history WHERE work_id = ?").run(workId);
			const insert = db.prepare("INSERT INTO history (work_id, context_id, id, ordinal, channel, data_json) VALUES (?, ?, ?, ?, ?, ?)");
			for (let i = append ? oldHistory.length : 0; i < work.history.length; i++) { const value = work.history[i]; insert.run(workId, value.contextId, value.id, i, value.channel, JSON.stringify(value)); }
		}
		syncMap(old?.cards ?? {}, work.cards,
			(id) => { db.prepare("DELETE FROM cards WHERE work_id = ? AND id = ?").run(workId, id); },
			(id, value) => { db.prepare(`INSERT INTO cards (work_id, context_id, id, data_json) VALUES (?, ?, ?, ?)
				ON CONFLICT(work_id, id) DO UPDATE SET context_id = excluded.context_id, data_json = excluded.data_json`).run(workId, value.contextId, id, JSON.stringify(value)); });
		syncMap(old?.evidence ?? {}, work.evidence,
			(id) => { db.prepare("DELETE FROM evidence WHERE work_id = ? AND id = ?").run(workId, id); },
			(id, value) => { db.prepare(`INSERT INTO evidence (work_id, context_id, id, history_id, data_json) VALUES (?, ?, ?, ?, ?)
				ON CONFLICT(work_id, id) DO UPDATE SET context_id = excluded.context_id, history_id = excluded.history_id, data_json = excluded.data_json`).run(workId, value.contextId, id, value.historyId, JSON.stringify(value)); });
	}
	for (const id of Object.keys(before?.works ?? {})) if (!state.works[id]) db.prepare("DELETE FROM works WHERE id = ?").run(id);

	// Markers retain absent sections and empty owner arrays independently of rows.
	for (const kind of ["talk", "read", "reviews"] as const) {
		const previous = before?.[kind], current = state[kind];
		const table = kind === "talk" ? "plan_talk" : kind === "read" ? "read_cards" : "reviews", ownerColumn = kind === "talk" ? "plan_id" : "work_id";
		if (current) db.prepare("INSERT OR IGNORE INTO collection_sections (kind) VALUES (?)").run(kind);
		for (const id of Object.keys(previous ?? {})) if (!current || !(id in current)) {
			db.prepare(`DELETE FROM ${table} WHERE ${ownerColumn} = ?`).run(id);
			db.prepare("DELETE FROM collection_owners WHERE kind = ? AND owner_id = ?").run(kind, id);
		}
		for (const id of Object.keys(current ?? {})) db.prepare("INSERT OR IGNORE INTO collection_owners (kind, owner_id) VALUES (?, ?)").run(kind, id);
		if (!current && previous) db.prepare("DELETE FROM collection_sections WHERE kind = ?").run(kind);
	}
	for (const [planId, talk] of Object.entries(state.talk ?? {})) {
		const old = before?.talk?.[planId] ?? []; if (isDeepStrictEqual(old, talk)) continue;
		const append = prefix(old, talk); if (!append) db.prepare("DELETE FROM plan_talk WHERE plan_id = ?").run(planId);
		const insert = db.prepare("INSERT INTO plan_talk (plan_id, id, task_id, ordinal, data_json) VALUES (?, ?, ?, ?, ?)");
		for (let i = append ? old.length : 0; i < talk.length; i++) { const value = talk[i]; insert.run(planId, value.id, value.task ?? null, i, JSON.stringify(value)); }
	}
	for (const [workId, read] of Object.entries(state.read ?? {})) {
		const old = before?.read?.[workId] ?? []; if (isDeepStrictEqual(old, read)) continue;
		const append = prefix(old, read); if (!append) db.prepare("DELETE FROM read_cards WHERE work_id = ?").run(workId);
		const insert = db.prepare("INSERT INTO read_cards (work_id, card_id, ordinal) VALUES (?, ?, ?)");
		for (let i = append ? old.length : 0; i < read.length; i++) insert.run(workId, read[i], i);
	}
	for (const [workId, reviews] of Object.entries(state.reviews ?? {})) {
		const old = before?.reviews?.[workId] ?? []; if (isDeepStrictEqual(old, reviews)) continue;
		const stable = old.length <= reviews.length && old.every((value, i) => value.id === reviews[i].id);
		if (!stable) db.prepare("DELETE FROM reviews WHERE work_id = ?").run(workId);
		const save = db.prepare(`INSERT INTO reviews (work_id, context_id, id, ordinal, data_json) VALUES (?, ?, ?, ?, ?)
			ON CONFLICT(work_id, id) DO UPDATE SET context_id = excluded.context_id, ordinal = excluded.ordinal, data_json = excluded.data_json`);
		for (let i = 0; i < reviews.length; i++) if (!stable || !isDeepStrictEqual(old[i], reviews[i])) { const value = reviews[i]; save.run(workId, value.contextId, value.id, i, JSON.stringify(value)); }
	}
	for (const id of Object.keys(before?.plans ?? {})) if (!state.plans[id]) db.prepare("DELETE FROM plans WHERE id = ?").run(id);
	if (before) db.prepare("UPDATE workspace SET revision = ?, defaults_revision = ?, defaults_json = ? WHERE singleton = 1")
		.run(state.revision, state.defaults.revision, JSON.stringify(state.defaults.profile));
	if (!isDeepStrictEqual(readSqliteWorkspace(db, { omitReviews: options.preserveReviews, trusted: true }), state)) throw new Error("SQLite workspace publication did not preserve the validated state.");
}
