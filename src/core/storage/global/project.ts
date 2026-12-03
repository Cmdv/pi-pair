/** Check a caller's project identity inside its SQLite transaction. */
import type { DatabaseSync } from "node:sqlite";
import type { ProjectRoot } from "../../projects/root.ts";

export function assertGlobalProject(db: DatabaseSync, id: string, expected: ProjectRoot, allowMissing = false): void {
	const row = db.prepare("SELECT root, kind FROM projects WHERE id = ?").get(id);
	if (!row && allowMissing) return;
	if (!row || row.root !== expected.root || row.kind !== expected.kind) throw new Error("The captured project identity changed; make a fresh explicit request.");
}
