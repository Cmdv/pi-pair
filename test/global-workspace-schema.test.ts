import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { assertGlobalWorkspaceSchema, initializeGlobalWorkspaceSchema } from "../src/core/storage/global/schema.ts";
import { initializeWorkspaceSchema } from "../src/core/storage/sqlite/schema.ts";
import { emptyWorkspace } from "../src/core/storage/model.ts";
import { readSqliteWorkspace } from "../src/core/storage/sqlite/snapshot.ts";
import { importGlobalWorkspace } from "../src/core/storage/global/import.ts";
import { listGlobalProjects } from "../src/core/storage/global/catalog.ts";
import { WorkspaceStore } from "../src/core/storage/workspace-store.ts";
import { catalogPage } from "../src/core/storage/sqlite/catalog.ts";
import { publishGlobalWorkspace } from "../src/core/storage/global/publish.ts";
import { captureGlobalBinding, checkGlobalBinding } from "../src/core/storage/global/authority.ts";
import { historyPage, readCardsPage } from "../src/core/storage/sqlite/read.ts";

function metadata(db: DatabaseSync) { return [db.prepare("PRAGMA application_id").get()?.application_id, db.prepare("PRAGMA user_version").get()?.user_version]; }
function contents(db: DatabaseSync) {
	return db.prepare("SELECT name, sql FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all()
		.map(({ name, sql }) => ({ name, sql, rows: db.prepare(`SELECT * FROM ${name} ORDER BY rowid`).all() }));
}

test("global v1 includes memory and session tables from initialization and reopens without changes", (t) => {
	const db = new DatabaseSync(":memory:"); t.after(() => db.close()); initializeGlobalWorkspaceSchema(db);
	assert.deepEqual(metadata(db), [0x50504757, 1]);
	for (const table of ["learning_memory_settings", "learning_observations", "learning_project_links", "work_sessions", "plan_sessions"]) {
		assert.equal(db.prepare("SELECT type FROM sqlite_schema WHERE name = ?").get(table)?.type, "table");
	}
	db.exec("INSERT INTO learning_memory_settings VALUES (1, 0, 'preferences', 'data', 7)");
	const before = contents(db); let checked = false;
	initializeGlobalWorkspaceSchema(db, () => { checked = true; });
	assert.ok(checked); assertGlobalWorkspaceSchema(db);
	assert.deepEqual(metadata(db), [0x50504757, 1]); assert.deepEqual(contents(db), before);
});

test("global v1 refuses other application IDs and unsupported versions without relabeling or changing data", () => {
	for (const setup of [
		(db: DatabaseSync) => initializeWorkspaceSchema(db),
		(db: DatabaseSync) => db.exec("CREATE TABLE unrelated (id INTEGER)"),
		...[0, 2, 99].map((version) => (db: DatabaseSync) => { initializeGlobalWorkspaceSchema(db); db.exec(`PRAGMA user_version = ${version}`); }),
	]) {
		const db = new DatabaseSync(":memory:");
		try {
			setup(db); const before = contents(db), headers = metadata(db);
			assert.throws(() => assertGlobalWorkspaceSchema(db), /Not a supported Pair global workspace database/);
			assert.throws(() => initializeGlobalWorkspaceSchema(db), /Not an empty or supported Pair global workspace database/);
			assert.deepEqual(metadata(db), headers); assert.deepEqual(contents(db), before);
		} finally { db.close(); }
	}
});

test("a v1 header never makes incomplete or malformed storage valid, and initialization does not repair it", () => {
	const memoryAndSessions = ["learning_memory_settings", "learning_observations", "learning_project_links", "work_sessions", "plan_sessions"];
	for (const sql of [...memoryAndSessions.map((table) => `DROP TABLE ${table}`), "ALTER TABLE learning_observations RENAME COLUMN source_lesson TO wrong"]) {
		const db = new DatabaseSync(":memory:");
		try {
			initializeGlobalWorkspaceSchema(db); db.exec(sql);
			const before = contents(db), headers = metadata(db);
			assert.throws(() => assertGlobalWorkspaceSchema(db), /Not a supported Pair global workspace database/);
			assert.throws(() => initializeGlobalWorkspaceSchema(db), /Not a supported Pair global workspace database/);
			assert.deepEqual(metadata(db), headers); assert.deepEqual(contents(db), before);
		} finally { db.close(); }
	}
});

test("global schema isolates identically named records by project", (t) => {
	const db = new DatabaseSync(":memory:"); t.after(() => db.close()); initializeGlobalWorkspaceSchema(db); assertGlobalWorkspaceSchema(db);
	for (const project of ["one", "two"]) {
		db.prepare("INSERT INTO projects VALUES (?, ?, 'directory')").run(project, `/${project}`);
		db.prepare("INSERT INTO workspace VALUES (?, 'same', 1, 0, '{}')").run(project);
		db.exec("BEGIN");
		db.prepare("INSERT INTO works VALUES (?, 'work', 1, 0, NULL, 'context', '{}')").run(project);
		db.prepare("INSERT INTO contexts VALUES (?, 'work', 'context', '{}')").run(project);
		db.exec("COMMIT");
	}
	db.prepare("INSERT INTO history VALUES ('one', 'work', 'context', 'entry', 0, 'work', '{}')").run();
	assert.throws(() => db.prepare("INSERT INTO evidence VALUES ('two', 'work', 'context', 'evidence', 'entry', '{}')").run(), /FOREIGN KEY/);
	db.prepare("DELETE FROM projects WHERE id = 'one'").run();
	assert.deepEqual(db.prepare("SELECT project_id FROM works").all().map((row) => row.project_id), ["two"]);
	assert.equal(db.prepare("SELECT count(*) AS count FROM history").get()?.count, 0);
});

test("full snapshots only load the selected project", (t) => {
	const db = new DatabaseSync(":memory:"); t.after(() => db.close()); initializeGlobalWorkspaceSchema(db);
	const first = emptyWorkspace(), second = { ...emptyWorkspace(), revision: 3 };
	for (const [id, state] of [["one", first], ["two", second]] as const) {
		db.prepare("INSERT INTO projects VALUES (?, ?, 'directory')").run(id, `/${id}`);
		db.prepare("INSERT INTO workspace VALUES (?, ?, ?, ?, ?)").run(id, state.id, state.revision, state.defaults.revision, JSON.stringify(state.defaults.profile));
	}
	db.exec("BEGIN");
	assert.deepEqual(readSqliteWorkspace(db, { projectId: "one" }), first);
	assert.deepEqual(readSqliteWorkspace(db, { projectId: "two" }), second);
	assert.equal(readSqliteWorkspace(db, { projectId: "missing" }), undefined);
	db.exec("ROLLBACK");
});

test("import preserves a validated project and refuses replacement", async (t) => {
	const directory = mkdtempSync(join(tmpdir(), "pair-global-import-")); t.after(() => rmSync(directory, { recursive: true, force: true }));
	const store = new WorkspaceStore(directory); store.acquire();
	try { await store.createWork({ title: "One Work" }); } finally { await store.release(); }
	const original = store.inspect()!;
	const db = new DatabaseSync(":memory:"); t.after(() => db.close()); initializeGlobalWorkspaceSchema(db);
	const other = structuredClone(original); Object.values(other.works)[0].title = "Other project";
	db.exec("BEGIN"); importGlobalWorkspace(db, "one", { root: store.root, kind: "directory" }, original);
	importGlobalWorkspace(db, "two", { root: join(store.root, "other"), kind: "directory" }, other); db.exec("COMMIT");
	db.exec("BEGIN"); assert.deepEqual(readSqliteWorkspace(db, { projectId: "one" }), original);
	assert.deepEqual(listGlobalProjects(db), [{ id: "one", root: store.root, kind: "directory", works: 1, plans: 0 }, { id: "two", root: join(store.root, "other"), kind: "directory", works: 1, plans: 0 }]);
	assert.equal(catalogPage(db, "work", { projectId: "one", limit: 10 }).items[0].title, "One Work");
	assert.equal(catalogPage(db, "work", { projectId: "two", limit: 10 }).items[0].title, "Other project");
	const work = Object.values(original.works)[0], owner = { workId: work.id, contextId: work.selectedContextId };
	for (const project of ["one", "two"]) {
		const entry = { id: "same", ...owner, time: 1, who: "You", channel: "work", kind: "message", text: project };
		db.prepare("INSERT INTO history VALUES (?, ?, ?, 'same', 0, 'work', ?)").run(project, owner.workId, owner.contextId, JSON.stringify(entry));
		db.prepare("INSERT INTO read_cards VALUES (?, ?, ?, 0)").run(project, owner.workId, project);
	}
	assert.equal(historyPage(db, owner, "work", { projectId: "one", limit: 10 }).items[0].text, "one");
	assert.equal(historyPage(db, owner, "work", { projectId: "two", limit: 10 }).items[0].text, "two");
	assert.deepEqual(readCardsPage(db, owner.workId, { projectId: "one", limit: 10 }).items, ["one"]);
	assert.deepEqual(readCardsPage(db, owner.workId, { projectId: "two", limit: 10 }).items, ["two"]);
	assert.throws(() => importGlobalWorkspace(db, "three", { root: store.root, kind: "directory" }, original), /already exists/);
	db.exec("ROLLBACK");
	assert.deepEqual(store.inspect(), original);
});

test("global publication changes only its project and rejects stale bases", async (t) => {
	const directory = mkdtempSync(join(tmpdir(), "pair-global-publish-")); t.after(() => rmSync(directory, { recursive: true, force: true }));
	const store = new WorkspaceStore(directory); store.acquire();
	try { await store.createWork({ title: "Before" }); } finally { await store.release(); }
	const before = store.inspect()!, one = { root: store.root, kind: "directory" as const }, two = { root: join(store.root, "other"), kind: "directory" as const };
	const db = new DatabaseSync(":memory:"); t.after(() => db.close()); initializeGlobalWorkspaceSchema(db);
	db.exec("BEGIN"); importGlobalWorkspace(db, "one", one, before); importGlobalWorkspace(db, "two", two, before); db.exec("COMMIT");
	const after = structuredClone(before), changed = Object.values(after.works)[0]; changed.title = "After"; changed.revision++; after.revision++;
	db.exec("BEGIN"); publishGlobalWorkspace(db, "one", one, before, after); db.exec("COMMIT");
	db.exec("BEGIN"); assert.deepEqual(readSqliteWorkspace(db, { projectId: "one" }), after); assert.deepEqual(readSqliteWorkspace(db, { projectId: "two" }), before);
	assert.throws(() => publishGlobalWorkspace(db, "one", one, before, after), /changed before publication/);
	assert.throws(() => publishGlobalWorkspace(db, "one", two, after, { ...after, revision: after.revision + 1 }), /Project identity or root changed/);
	db.exec("ROLLBACK");
});

test("global authority binds a project root and revalidates the Work epoch", async (t) => {
	const directory = mkdtempSync(join(tmpdir(), "pair-global-authority-")); t.after(() => rmSync(directory, { recursive: true, force: true }));
	const store = new WorkspaceStore(directory); store.acquire();
	try { await store.createWork({ title: "Work" }); } finally { await store.release(); }
	const before = store.inspect()!, work = Object.values(before.works)[0], project = { root: store.root, kind: "directory" as const };
	const db = new DatabaseSync(":memory:"); t.after(() => db.close()); initializeGlobalWorkspaceSchema(db);
	db.exec("BEGIN"); importGlobalWorkspace(db, "one", project, before); importGlobalWorkspace(db, "two", { ...project, root: join(project.root, "other") }, before); db.exec("COMMIT");
	db.exec("BEGIN");
	const binding = captureGlobalBinding(db, "one", { canonicalRoot: project.root, sessionId: "session", generation: 1, requestId: "request" }, { owner: { kind: "work", workId: work.id }, operation: "feedback" });
	checkGlobalBinding(db, "one", binding); assert.throws(() => checkGlobalBinding(db, "two", binding), /project root changed/); db.exec("COMMIT");
	const after = structuredClone(before); after.revision++; after.works[work.id].revision++; after.works[work.id].authorityEpoch++;
	db.exec("BEGIN"); publishGlobalWorkspace(db, "one", project, before, after); db.exec("COMMIT");
	db.exec("BEGIN"); assert.throws(() => checkGlobalBinding(db, "one", binding), /authority changed/); db.exec("ROLLBACK");
});

test("initialization rolls back and refuses other databases", (t) => {
	const db = new DatabaseSync(":memory:"); t.after(() => db.close());
	assert.throws(() => initializeGlobalWorkspaceSchema(db, () => { throw new Error("guard lost"); }), /guard lost/);
	assert.equal(db.prepare("SELECT count(*) AS count FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%'").get()?.count, 0);
	db.exec("CREATE TABLE unrelated (id INTEGER)");
	assert.throws(() => initializeGlobalWorkspaceSchema(db), /Not an empty or supported/);
});
