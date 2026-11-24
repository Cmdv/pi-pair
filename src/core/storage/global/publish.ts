/** Guarded full-model bridge for one project. The caller owns the lease and transaction. */
import type { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import type { ProjectRoot } from "../../projects/root.ts";
import { checkWorkspace, nextRevision, type Workspace } from "../model.ts";
import { readSqliteWorkspace } from "../sqlite/snapshot.ts";
import { StaleWorkspaceWrite } from "../workspace-store.ts";
import { importGlobalWorkspace } from "./import.ts";

function syncMap<T>(before: Record<string, T>, after: Record<string, T>, remove: (key: string) => void, save: (key: string, value: T) => void): void {
	for (const key of Object.keys(before)) if (!(key in after)) remove(key);
	for (const [key, value] of Object.entries(after)) if (!isDeepStrictEqual(before[key], value)) save(key, value);
}
function prefix<T>(before: T[], after: T[]): boolean { return before.length <= after.length && before.every((item, i) => isDeepStrictEqual(item, after[i])); }

/** Full validation is a cold path. Unrelated review payloads can be preserved without loading them. */
export function publishGlobalWorkspace(db: DatabaseSync, projectId: string, project: ProjectRoot, before: Workspace | undefined, state: Workspace, options: { preserveReviews?: boolean; current?: boolean } = {}): void {
	if (!db.isTransaction) throw new Error("Publishing a global workspace requires a transaction.");
	// `current`: the caller read `before` earlier in this same write transaction and has checked `state`.
	if (!options.current && !isDeepStrictEqual(readSqliteWorkspace(db, { projectId, omitReviews: options.preserveReviews }), before)) throw new StaleWorkspaceWrite("Authoritative project workspace changed before publication.");
	if (!options.current) checkWorkspace(state);
	if (before && state.id !== before.id || state.revision !== nextRevision(before?.revision ?? 0)) throw new StaleWorkspaceWrite("Workspace identity or revision changed.");
	if (!before) { importGlobalWorkspace(db, projectId, project, state); return; }
	const root = db.prepare("SELECT root, kind FROM projects WHERE id = ?").get(projectId);
	if (!root || root.root !== project.root || root.kind !== project.kind) throw new StaleWorkspaceWrite("Project identity or root changed.");
	if (options.preserveReviews) {
		for (const [id, old] of Object.entries(before.works)) {
			const current = state.works[id]; if (!current) continue;
			if (!Object.keys(old.contexts).every((key) => current.contexts[key]) || !prefix(old.history, current.history)) throw new Error("A review-preserving write cannot remove contexts or rewrite history.");
		}
		for (const [id, reviews] of Object.entries(state.reviews ?? {})) if (reviews.length || !before.reviews || !(id in before.reviews)) throw new Error("Review snapshots require a separate guarded write.");
		for (const id of Object.keys(before.reviews ?? {})) if (state.works[id] && !(id in (state.reviews ?? {}))) throw new Error("A review-preserving write cannot remove saved reviews.");
	}
	for (const [id, plan] of Object.entries(state.plans)) if (!isDeepStrictEqual(before.plans[id], plan)) db.prepare(`INSERT INTO plans (project_id, id, revision, data_json) VALUES (?, ?, ?, ?)
		ON CONFLICT(project_id, id) DO UPDATE SET revision = excluded.revision, data_json = excluded.data_json`).run(projectId, id, plan.revision, JSON.stringify(plan));
	for (const [id, work] of Object.entries(state.works)) {
		const { contexts: _contexts, history: _history, cards: _cards, evidence: _evidence, ...metadata } = work;
		if (!before.works[id] || !isDeepStrictEqual(before.works[id], work)) db.prepare(`INSERT INTO works (project_id, id, revision, authority_epoch, plan_id, selected_context_id, data_json) VALUES (?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT(project_id, id) DO UPDATE SET revision = excluded.revision, authority_epoch = excluded.authority_epoch, plan_id = excluded.plan_id, selected_context_id = excluded.selected_context_id, data_json = excluded.data_json`)
			.run(projectId, id, work.revision, work.authorityEpoch, work.planId ?? null, work.selectedContextId, JSON.stringify(metadata));
	}
	for (const [workId, work] of Object.entries(state.works)) {
		const old = before.works[workId];
		syncMap(old?.contexts ?? {}, work.contexts,
			(id) => { db.prepare("DELETE FROM contexts WHERE project_id = ? AND work_id = ? AND id = ?").run(projectId, workId, id); },
			(id, value) => { db.prepare(`INSERT INTO contexts (project_id, work_id, id, data_json) VALUES (?, ?, ?, ?)
				ON CONFLICT(project_id, work_id, id) DO UPDATE SET data_json = excluded.data_json`).run(projectId, workId, id, JSON.stringify(value)); });
		const history = old?.history ?? [];
		if (!isDeepStrictEqual(history, work.history)) {
			const append = prefix(history, work.history);
			if (!append) db.prepare("DELETE FROM history WHERE project_id = ? AND work_id = ?").run(projectId, workId);
			const insert = db.prepare("INSERT INTO history (project_id, work_id, context_id, id, ordinal, channel, data_json) VALUES (?, ?, ?, ?, ?, ?, ?)");
			for (let i = append ? history.length : 0; i < work.history.length; i++) { const value = work.history[i]; insert.run(projectId, workId, value.contextId, value.id, i, value.channel, JSON.stringify(value)); }
		}
		syncMap(old?.cards ?? {}, work.cards,
			(id) => { db.prepare("DELETE FROM cards WHERE project_id = ? AND work_id = ? AND id = ?").run(projectId, workId, id); },
			(id, value) => { db.prepare(`INSERT INTO cards (project_id, work_id, context_id, id, data_json) VALUES (?, ?, ?, ?, ?)
				ON CONFLICT(project_id, work_id, id) DO UPDATE SET context_id = excluded.context_id, data_json = excluded.data_json`).run(projectId, workId, value.contextId, id, JSON.stringify(value)); });
		syncMap(old?.evidence ?? {}, work.evidence,
			(id) => { db.prepare("DELETE FROM evidence WHERE project_id = ? AND work_id = ? AND id = ?").run(projectId, workId, id); },
			(id, value) => { db.prepare(`INSERT INTO evidence (project_id, work_id, context_id, id, history_id, data_json) VALUES (?, ?, ?, ?, ?, ?)
				ON CONFLICT(project_id, work_id, id) DO UPDATE SET context_id = excluded.context_id, history_id = excluded.history_id, data_json = excluded.data_json`).run(projectId, workId, value.contextId, id, value.historyId, JSON.stringify(value)); });
	}
	for (const id of Object.keys(before.works)) if (!state.works[id]) db.prepare("DELETE FROM works WHERE project_id = ? AND id = ?").run(projectId, id);
	for (const kind of ["talk", "read", "reviews"] as const) {
		const previous = before[kind], current = state[kind];
		const table = kind === "talk" ? "plan_talk" : kind === "read" ? "read_cards" : "reviews", owner = kind === "talk" ? "plan_id" : "work_id";
		if (current) db.prepare("INSERT OR IGNORE INTO collection_sections (project_id, kind) VALUES (?, ?)").run(projectId, kind);
		for (const id of Object.keys(previous ?? {})) if (!current || !(id in current)) {
			db.prepare(`DELETE FROM ${table} WHERE project_id = ? AND ${owner} = ?`).run(projectId, id);
			db.prepare("DELETE FROM collection_owners WHERE project_id = ? AND kind = ? AND owner_id = ?").run(projectId, kind, id);
		}
		for (const id of Object.keys(current ?? {})) db.prepare("INSERT OR IGNORE INTO collection_owners (project_id, kind, owner_id) VALUES (?, ?, ?)").run(projectId, kind, id);
		if (!current && previous) db.prepare("DELETE FROM collection_sections WHERE project_id = ? AND kind = ?").run(projectId, kind);
	}
	for (const [planId, talk] of Object.entries(state.talk ?? {})) {
		const old = before.talk?.[planId] ?? []; if (isDeepStrictEqual(old, talk)) continue;
		const append = prefix(old, talk); if (!append) db.prepare("DELETE FROM plan_talk WHERE project_id = ? AND plan_id = ?").run(projectId, planId);
		const insert = db.prepare("INSERT INTO plan_talk (project_id, plan_id, id, task_id, ordinal, data_json) VALUES (?, ?, ?, ?, ?, ?)");
		for (let i = append ? old.length : 0; i < talk.length; i++) { const value = talk[i]; insert.run(projectId, planId, value.id, value.task ?? null, i, JSON.stringify(value)); }
	}
	for (const [workId, read] of Object.entries(state.read ?? {})) {
		const old = before.read?.[workId] ?? []; if (isDeepStrictEqual(old, read)) continue;
		const append = prefix(old, read); if (!append) db.prepare("DELETE FROM read_cards WHERE project_id = ? AND work_id = ?").run(projectId, workId);
		const insert = db.prepare("INSERT INTO read_cards (project_id, work_id, card_id, ordinal) VALUES (?, ?, ?, ?)");
		for (let i = append ? old.length : 0; i < read.length; i++) insert.run(projectId, workId, read[i], i);
	}
	for (const [workId, reviews] of Object.entries(state.reviews ?? {})) {
		const old = before.reviews?.[workId] ?? []; if (isDeepStrictEqual(old, reviews)) continue;
		const stable = old.length <= reviews.length && old.every((value, i) => value.id === reviews[i].id);
		if (!stable) db.prepare("DELETE FROM reviews WHERE project_id = ? AND work_id = ?").run(projectId, workId);
		const save = db.prepare(`INSERT INTO reviews (project_id, work_id, context_id, id, ordinal, data_json) VALUES (?, ?, ?, ?, ?, ?)
			ON CONFLICT(project_id, work_id, id) DO UPDATE SET context_id = excluded.context_id, ordinal = excluded.ordinal, data_json = excluded.data_json`);
		for (let i = 0; i < reviews.length; i++) if (!stable || !isDeepStrictEqual(old[i], reviews[i])) { const value = reviews[i]; save.run(projectId, workId, value.contextId, value.id, i, JSON.stringify(value)); }
	}
	for (const id of Object.keys(before.plans)) if (!state.plans[id]) db.prepare("DELETE FROM plans WHERE project_id = ? AND id = ?").run(projectId, id);
	db.prepare("UPDATE workspace SET revision = ?, defaults_revision = ?, defaults_json = ? WHERE project_id = ?").run(state.revision, state.defaults.revision, JSON.stringify(state.defaults.profile), projectId);
	if (!isDeepStrictEqual(readSqliteWorkspace(db, { projectId, omitReviews: options.preserveReviews, trusted: true }), state)) throw new Error("Global workspace publication did not preserve the validated state.");
}
