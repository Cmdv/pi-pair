/** Global record identity checks for incremental SQLite operations. */
import type { DatabaseSync } from "node:sqlite";
import { Value } from "typebox/value";
import { InvalidWorkspace, uuidSchema } from "./workspace-model.ts";

/** Checks touched identities without loading unrelated history or review payloads. */
export function assertSqliteRecordIds(db: DatabaseSync, ids: Iterable<string>, expected: 0 | 1): void {
	if (!db.isTransaction) throw new Error("SQLite identity validation requires a transaction.");
	const count = db.prepare(`SELECT count(*) AS matches FROM (
		SELECT id FROM workspace WHERE id = ? UNION ALL SELECT id FROM plans WHERE id = ? UNION ALL SELECT id FROM works WHERE id = ?
		UNION ALL SELECT id FROM contexts WHERE id = ? UNION ALL SELECT id FROM cards WHERE id = ? UNION ALL SELECT id FROM evidence WHERE id = ?
		UNION ALL SELECT json_extract(data_json, '$.path.id') FROM contexts WHERE json_extract(data_json, '$.path.id') = ?
		UNION ALL SELECT json_extract(g.value, '$.id') FROM works w, json_each(w.data_json, '$.learningGoals') g WHERE json_extract(g.value, '$.id') = ? LIMIT 2)`);
	for (const id of ids) {
		if (!Value.Check(uuidSchema, id)) throw new InvalidWorkspace("invalid SQLite record identity.");
		if (count.get(...Array(8).fill(id))?.matches !== expected) throw new InvalidWorkspace(`duplicate or missing record identity ${id}.`);
	}
}
