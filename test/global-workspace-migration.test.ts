/** Current-format storage contracts, without historical migration scenarios. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { importGlobalWorkspace } from "../src/core/storage/global/import.ts";
import { initializeGlobalWorkspaceSchema } from "../src/core/storage/global/schema.ts";
import { lastSession, rememberSession } from "../src/core/storage/global/sessions.ts";
import { readSqliteWorkspace } from "../src/core/storage/sqlite/snapshot.ts";
import { initializeWorkspaceSchema } from "../src/core/storage/sqlite/schema.ts";
import { fixture, linked, richEvidence, scope } from "./workspace-fixtures.ts";

function metadata(db: DatabaseSync) { return [db.prepare("PRAGMA application_id").get()?.application_id, db.prepare("PRAGMA user_version").get()?.user_version]; }
function contents(db: DatabaseSync) {
	return db.prepare("SELECT name, sql FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all()
		.map(({ name, sql }) => ({ name, sql, rows: db.prepare(`SELECT * FROM ${name} ORDER BY rowid`).all() }));
}
async function savedWorkspace(t: TestContext) {
	const { store } = fixture(t), { plan, first } = await linked(store);
	try {
		await store.saveLocal(scope(store, first.id), richEvidence(first));
		await store.rememberPlan(plan.id, [{ id: "discussion", time: 10, who: "You", text: "Keep this discussion." }]);
		await store.markRead(first.id, ["read-card"]);
		await store.saveReview(first.id, { id: randomUUID(), contextId: first.selectedContextId, request: 1, partial: true, files: [], recorded: [] }, null);
		return store.inspect()!;
	} finally { await store.release(); }
}

test("last-session pointers are owner/project scoped metadata and cascade only on deletion", async (t) => {
	const original = await savedWorkspace(t), db = new DatabaseSync(":memory:"); t.after(() => db.close()); initializeGlobalWorkspaceSchema(db);
	db.exec("BEGIN");
	for (const id of ["one", "two"]) importGlobalWorkspace(db, id, { root: `/${id}`, kind: "directory" }, original);
	db.exec("COMMIT");
	const work = { kind: "work" as const, id: Object.keys(original.works)[0] }, plan = { kind: "plan" as const, id: Object.keys(original.plans)[0] };
	const first = { id: "native-1", file: "/sessions/one.jsonl", usedAt: "2026-11-13T14:30:00.000Z" }, second = { ...first, id: "native-2", file: "/sessions/two.jsonl" };
	rememberSession(db, "one", work, first); rememberSession(db, "one", plan, second);
	assert.deepEqual(lastSession(db, "one", work), first); assert.deepEqual(lastSession(db, "one", plan), second);
	assert.equal(lastSession(db, "two", work), undefined); assert.equal(lastSession(db, "two", plan), undefined);
	rememberSession(db, "two", work, second); rememberSession(db, "one", work, second);
	assert.deepEqual(lastSession(db, "one", work), second);
	db.exec("BEGIN");
	for (const id of ["one", "two"]) assert.deepEqual(readSqliteWorkspace(db, { projectId: id }), original, "resume metadata never changes domain revisions or authority");
	db.exec("COMMIT");
	assert.throws(() => rememberSession(db, "one", { kind: "work", id: "missing" }, first), /FOREIGN KEY/);
	assert.throws(() => rememberSession(db, "one", work, { ...first, usedAt: "invalid" }), /Invalid Pi session reference/);
	db.prepare("DELETE FROM works WHERE project_id = ? AND id = ?").run("one", work.id);
	assert.equal(lastSession(db, "one", work), undefined); assert.deepEqual(lastSession(db, "two", work), second);
	assert.deepEqual(lastSession(db, "one", plan), second);
	db.prepare("DELETE FROM projects WHERE id = ?").run("one"); assert.equal(lastSession(db, "one", plan), undefined);
	assert.deepEqual(lastSession(db, "two", work), second); assert.equal(db.prepare("PRAGMA foreign_key_check").get(), undefined);
});

test("local, unknown and future formats are never relabeled as global", () => {
	for (const setup of [
		(db: DatabaseSync) => initializeWorkspaceSchema(db),
		(db: DatabaseSync) => db.exec("CREATE TABLE unrelated (id INTEGER)"),
		(db: DatabaseSync) => { initializeGlobalWorkspaceSchema(db); db.exec("PRAGMA user_version = 3"); },
	]) {
		const db = new DatabaseSync(":memory:");
		try {
			setup(db); const before = contents(db), headers = metadata(db);
			assert.throws(() => initializeGlobalWorkspaceSchema(db), /Not an empty or supported/);
			assert.deepEqual(contents(db), before); assert.deepEqual(metadata(db), headers);
		} finally { db.close(); }
	}
});
