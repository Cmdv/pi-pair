/** Global record identity checks for incremental SQLite operations. */
import type { DatabaseSync } from "node:sqlite";
import { valid } from "../check.ts";
import { InvalidWorkspace, uuidSchema } from "../model.ts";
import { scopeFor, type Scope } from "./scope.ts";

/** Checks touched identities without loading unrelated history or review payloads. Identities are unique per workspace (project). */
export function assertSqliteRecordIds(db: DatabaseSync, ids: Iterable<string>, expected: 0 | 1, scope: Scope = scopeFor()): void {
	if (!db.isTransaction) throw new Error("SQLite identity validation requires a transaction.");
	const c = scope.clause, w = scope.projectId === undefined ? "" : "w.project_id = ? AND ";
	const count = db.prepare(`SELECT count(*) AS matches FROM (
		SELECT id FROM workspace WHERE ${c}id = ? UNION ALL SELECT id FROM plans WHERE ${c}id = ? UNION ALL SELECT id FROM works WHERE ${c}id = ?
		UNION ALL SELECT id FROM contexts WHERE ${c}id = ? UNION ALL SELECT id FROM cards WHERE ${c}id = ? UNION ALL SELECT id FROM evidence WHERE ${c}id = ?
		UNION ALL SELECT json_extract(data_json, '$.path.id') FROM contexts WHERE ${c}json_extract(data_json, '$.path.id') = ?
		UNION ALL SELECT json_extract(data_json, '$.lessonPath.id') FROM contexts WHERE ${c}json_extract(data_json, '$.lessonPath.id') = ?
		UNION ALL SELECT json_extract(g.value, '$.id') FROM works w, json_each(w.data_json, '$.learningGoals') g WHERE ${w}json_extract(g.value, '$.id') = ? LIMIT 2)`);
	for (const id of ids) {
		if (!valid(uuidSchema, id)) throw new InvalidWorkspace("invalid SQLite record identity.");
		if (count.get(...Array.from({ length: 9 }, () => scope.bind(id)).flat())?.matches !== expected) throw new InvalidWorkspace(`duplicate or missing record identity ${id}.`);
	}
}
