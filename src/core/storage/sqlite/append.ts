/** Transaction-bound append operations. The caller supplies the live execution guard. */
import type { DatabaseSync } from "node:sqlite";
import { Value } from "typebox/value";
import { InvalidWorkspace, loadPlanRecord, loadWorkRecord, nextRevision, parseUniqueJson, planRecordSchema, planTalkSchema, uuidSchema, type PlanTalk } from "../model.ts";
import type { Commit } from "../workspace-store.ts";
import { WorkspaceSqliteWriter } from "./connection.ts";
import type { ProjectRoot } from "../../projects/root.ts";
import { assertGlobalProject } from "../global/project.ts";
import { sqliteWorkMetadataSchema } from "./snapshot.ts";
import { rememberSession, type SessionOwner, type SessionReference } from "../global/sessions.ts";

type Scope = { clause: string; bind: (...values: (string | number | null)[]) => (string | number | null)[]; projectId?: string; project?: ProjectRoot };
function scopeFor(projectId?: string, project?: ProjectRoot): Scope { return { clause: projectId === undefined ? "" : "project_id = ? AND ", bind: (...values) => projectId === undefined ? values : [projectId, ...values], projectId, project }; }
function workspace(db: DatabaseSync, scope: Scope): { workspaceId: string; revision: number } {
	const row = scope.projectId === undefined ? db.prepare("SELECT id, revision FROM workspace WHERE singleton = 1").get() : db.prepare("SELECT id, revision FROM workspace WHERE project_id = ?").get(scope.projectId);
	if (!row || !Value.Check(uuidSchema, row.id) || typeof row.revision !== "number") throw new InvalidWorkspace("missing or invalid SQLite workspace identity/revision.");
	return { workspaceId: row.id, revision: nextRevision(row.revision) };
}
function verifyPlan(db: DatabaseSync, id: string, scope: Scope): void {
	const row = db.prepare(`SELECT id, revision, data_json FROM plans WHERE ${scope.clause}id = ?`).get(...scope.bind(id));
	if (!row) throw new Error("This Plan is no longer here.");
	if (typeof row.data_json !== "string") throw new InvalidWorkspace("invalid SQLite Plan payload.");
	const value = loadPlanRecord(parseUniqueJson(row.data_json));
	if (!Value.Check(planRecordSchema, value) || value.id !== row.id || value.revision !== row.revision) throw new InvalidWorkspace("SQLite Plan row does not match its index.");
}
function verifyWork(db: DatabaseSync, id: string, scope: Scope): void {
	const row = db.prepare(`SELECT id, revision, authority_epoch, plan_id, selected_context_id, data_json FROM works WHERE ${scope.clause}id = ?`).get(...scope.bind(id));
	if (!row) throw new Error("This Work is no longer here.");
	if (typeof row.data_json !== "string") throw new InvalidWorkspace("invalid SQLite Work payload.");
	const value = loadWorkRecord(parseUniqueJson(row.data_json));
	if (!Value.Check(sqliteWorkMetadataSchema, value) || value.id !== row.id || value.revision !== row.revision || value.authorityEpoch !== row.authority_epoch || (value.planId ?? null) !== row.plan_id || value.selectedContextId !== row.selected_context_id) throw new InvalidWorkspace("SQLite Work row does not match its index.");
}
/** Verify existing owner markers and contiguous ordering without loading existing payloads. */
function collection(db: DatabaseSync, kind: "talk" | "read", owner: string, scope: Scope): number {
	const table = kind === "talk" ? "plan_talk" : "read_cards", column = kind === "talk" ? "plan_id" : "work_id";
	const row = db.prepare(`SELECT count(*) AS count, max(ordinal) AS last FROM ${table} WHERE ${scope.clause}${column} = ?`).get(...scope.bind(owner))!;
	const count = row.count, last = row.last;
	if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0 || (count === 0 ? last !== null : last !== count - 1)) throw new InvalidWorkspace("invalid SQLite collection ordering.");
	const marked = db.prepare(`SELECT 1 FROM collection_owners WHERE ${scope.clause}kind = ? AND owner_id = ?`).get(...scope.bind(kind, owner));
	const section = db.prepare(`SELECT 1 FROM collection_sections WHERE ${scope.clause}kind = ?`).get(...scope.bind(kind));
	if (count && (!marked || !section) || marked && !section) throw new InvalidWorkspace("missing SQLite collection owner or section.");
	if (scope.projectId === undefined) {
		db.prepare("INSERT OR IGNORE INTO collection_sections(kind) VALUES (?)").run(kind);
		db.prepare("INSERT OR IGNORE INTO collection_owners(kind, owner_id) VALUES (?, ?)").run(kind, owner);
	} else {
		db.prepare("INSERT OR IGNORE INTO collection_sections(project_id, kind) VALUES (?, ?)").run(scope.projectId, kind);
		db.prepare("INSERT OR IGNORE INTO collection_owners(project_id, kind, owner_id) VALUES (?, ?, ?)").run(scope.projectId, kind, owner);
	}
	return count;
}
function committed<T>(writer: WorkspaceSqliteWriter, scope: Scope, change: (db: DatabaseSync) => { workspaceId: string; revision: number; value: T }): Commit<T> {
	const receipt = writer.write((db) => {
		if (scope.projectId !== undefined && scope.project) assertGlobalProject(db, scope.projectId, scope.project);
		const result = change(db);
		if (scope.projectId === undefined) db.prepare("UPDATE workspace SET revision = ? WHERE singleton = 1").run(result.revision);
		else db.prepare("UPDATE workspace SET revision = ? WHERE project_id = ?").run(result.revision, scope.projectId);
		return result;
	});
	return { committed: true, ...receipt.value, warnings: receipt.warnings };
}

/** Update resume metadata without revising the Work or Plan. */
export function rememberSqliteSession(writer: WorkspaceSqliteWriter, owner: SessionOwner, session: SessionReference, projectId: string, project: ProjectRoot): Commit<SessionReference> {
	const scope = scopeFor(projectId, project);
	return committed(writer, scope, (db) => {
		const state = workspace(db, scope);
		if (owner.kind === "work") verifyWork(db, owner.id, scope); else verifyPlan(db, owner.id, scope);
		rememberSession(db, projectId, owner, session);
		return { ...state, value: session };
	});
}

/** Append deduplicated discussion in delivery order without revising the Plan. */
export function rememberSqlitePlan(writer: WorkspaceSqliteWriter, planId: string, entries: PlanTalk[], projectId?: string, project?: ProjectRoot): Commit<number> {
	const frozen = structuredClone(entries), scope = scopeFor(projectId, project);
	return committed(writer, scope, (db) => {
		const state = workspace(db, scope); verifyPlan(db, planId, scope); let count = collection(db, "talk", planId, scope);
		const exists = db.prepare(`SELECT 1 FROM plan_talk WHERE ${scope.clause}plan_id = ? AND id = ?`);
		const insert = db.prepare(projectId === undefined ? "INSERT INTO plan_talk (plan_id, id, task_id, ordinal, data_json) VALUES (?, ?, ?, ?, ?)" : "INSERT INTO plan_talk (project_id, plan_id, id, task_id, ordinal, data_json) VALUES (?, ?, ?, ?, ?, ?)");
		for (const entry of frozen) {
			if (!entry || typeof entry.id !== "string" || !entry.id.length) throw new InvalidWorkspace("invalid Plan discussion identity.");
			if (exists.get(...scope.bind(planId, entry.id))) continue;
			if (!Value.Check(planTalkSchema, entry)) throw new InvalidWorkspace("invalid Plan discussion entry.");
			insert.run(...scope.bind(planId, entry.id, entry.task ?? null, count, JSON.stringify(entry))); count = nextRevision(count);
		}
		return { ...state, value: count };
	});
}

/** Mark cards read without revising the Work or granting request authority. */
export function markSqliteRead(writer: WorkspaceSqliteWriter, workId: string, ids: string[], projectId?: string, project?: ProjectRoot): Commit<number> {
	const frozen = [...ids], scope = scopeFor(projectId, project);
	return committed(writer, scope, (db) => {
		const state = workspace(db, scope); verifyWork(db, workId, scope); let count = collection(db, "read", workId, scope);
		const exists = db.prepare(`SELECT 1 FROM read_cards WHERE ${scope.clause}work_id = ? AND card_id = ?`);
		const insert = db.prepare(projectId === undefined ? "INSERT INTO read_cards (work_id, card_id, ordinal) VALUES (?, ?, ?)" : "INSERT INTO read_cards (project_id, work_id, card_id, ordinal) VALUES (?, ?, ?, ?)");
		for (const id of frozen) {
			if (typeof id !== "string" || !id.length) throw new InvalidWorkspace("invalid read card identity.");
			if (exists.get(...scope.bind(workId, id))) continue;
			insert.run(...scope.bind(workId, id, count)); count = nextRevision(count);
		}
		return { ...state, value: count };
	});
}
