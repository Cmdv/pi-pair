/** Insert a validated workspace into a new global project, within the caller's guarded transaction. */
import type { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import { checkWorkspace, type Workspace } from "./workspace-model.ts";
import { readSqliteWorkspace } from "./workspace-sqlite-snapshot.ts";
import type { ProjectRoot } from "./project-root.ts";

/** No files are opened, moved or deleted here. Callers must own the lease and verify the source before commit. */
export function importGlobalWorkspace(db: DatabaseSync, projectId: string, project: ProjectRoot, input: Workspace): void {
	if (!db.isTransaction) throw new Error("A global workspace import requires a transaction.");
	const state = checkWorkspace(structuredClone(input));
	if (!projectId || !project.root) throw new Error("A project identity and root are required.");
	if (db.prepare("SELECT 1 FROM projects WHERE id = ? OR root = ?").get(projectId, project.root)) throw new Error("This project already exists in the global database; nothing was imported.");
	db.prepare("INSERT INTO projects (id, root, kind) VALUES (?, ?, ?)").run(projectId, project.root, project.kind);
	db.prepare("INSERT INTO workspace (project_id, id, revision, defaults_revision, defaults_json) VALUES (?, ?, ?, ?, ?)")
		.run(projectId, state.id, state.revision, state.defaults.revision, JSON.stringify(state.defaults.profile));
	for (const plan of Object.values(state.plans)) db.prepare("INSERT INTO plans (project_id, id, revision, data_json) VALUES (?, ?, ?, ?)")
		.run(projectId, plan.id, plan.revision, JSON.stringify(plan));
	for (const work of Object.values(state.works)) {
		const { contexts, history, cards, evidence, ...metadata } = work;
		db.prepare("INSERT INTO works (project_id, id, revision, authority_epoch, plan_id, selected_context_id, data_json) VALUES (?, ?, ?, ?, ?, ?, ?)")
			.run(projectId, work.id, work.revision, work.authorityEpoch, work.planId ?? null, work.selectedContextId, JSON.stringify(metadata));
		for (const context of Object.values(contexts)) db.prepare("INSERT INTO contexts (project_id, work_id, id, data_json) VALUES (?, ?, ?, ?)")
			.run(projectId, work.id, context.id, JSON.stringify(context));
		for (const [ordinal, entry] of history.entries()) db.prepare("INSERT INTO history (project_id, work_id, context_id, id, ordinal, channel, data_json) VALUES (?, ?, ?, ?, ?, ?, ?)")
			.run(projectId, work.id, entry.contextId, entry.id, ordinal, entry.channel, JSON.stringify(entry));
		for (const card of Object.values(cards)) db.prepare("INSERT INTO cards (project_id, work_id, context_id, id, data_json) VALUES (?, ?, ?, ?, ?)")
			.run(projectId, work.id, card.contextId, card.id, JSON.stringify(card));
		for (const item of Object.values(evidence)) db.prepare("INSERT INTO evidence (project_id, work_id, context_id, id, history_id, data_json) VALUES (?, ?, ?, ?, ?, ?)")
			.run(projectId, work.id, item.contextId, item.id, item.historyId, JSON.stringify(item));
	}
	for (const kind of ["talk", "read", "reviews"] as const) {
		const collection = state[kind]; if (!collection) continue;
		db.prepare("INSERT INTO collection_sections (project_id, kind) VALUES (?, ?)").run(projectId, kind);
		for (const owner of Object.keys(collection)) db.prepare("INSERT INTO collection_owners (project_id, kind, owner_id) VALUES (?, ?, ?)").run(projectId, kind, owner);
	}
	for (const [planId, entries] of Object.entries(state.talk ?? {})) for (const [ordinal, entry] of entries.entries())
		db.prepare("INSERT INTO plan_talk (project_id, plan_id, id, task_id, ordinal, data_json) VALUES (?, ?, ?, ?, ?, ?)").run(projectId, planId, entry.id, entry.task ?? null, ordinal, JSON.stringify(entry));
	for (const [workId, entries] of Object.entries(state.read ?? {})) for (const [ordinal, id] of entries.entries())
		db.prepare("INSERT INTO read_cards (project_id, work_id, card_id, ordinal) VALUES (?, ?, ?, ?)").run(projectId, workId, id, ordinal);
	for (const [workId, entries] of Object.entries(state.reviews ?? {})) for (const [ordinal, review] of entries.entries())
		db.prepare("INSERT INTO reviews (project_id, work_id, context_id, id, ordinal, data_json) VALUES (?, ?, ?, ?, ?, ?)").run(projectId, workId, review.contextId, review.id, ordinal, JSON.stringify(review));
	if (!isDeepStrictEqual(readSqliteWorkspace(db, { projectId }), state)) throw new Error("Global import did not preserve the validated workspace.");
}
