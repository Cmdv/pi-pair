import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { LearningMemory } from "../src/core/memory/memory.ts";
import { openGlobalWorkspaceReader, prepareGlobalWorkspaceDatabase } from "../src/core/storage/global/connection.ts";
import { importGlobalWorkspace } from "../src/core/storage/global/import.ts";
import { globalWorkspaceLocation, prepareGlobalWorkspace } from "../src/core/storage/global/location.ts";
import { assertGlobalWorkspaceSchema, GlobalWorkspaceMigrationRequired, initializeGlobalWorkspaceSchema } from "../src/core/storage/global/schema.ts";
import { lastSession, rememberSession } from "../src/core/storage/global/sessions.ts";
import { WorkspaceWriterLease } from "../src/core/storage/lease.ts";
import { readSqliteWorkspace } from "../src/core/storage/sqlite/snapshot.ts";
import { initializeWorkspaceSchema } from "../src/core/storage/sqlite/schema.ts";
import { WorkspaceStore } from "../src/core/storage/workspace-store.ts";
import { fixture, linked, richEvidence, scope } from "./workspace-fixtures.ts";

const legacySchema = readFileSync(new URL("./fixtures/global-workspace-ppai-v2.sql", import.meta.url), "utf8");
function legacy(db: DatabaseSync) { db.exec("PRAGMA foreign_keys = ON"); db.exec(legacySchema); }
function metadata(db: DatabaseSync) { return [db.prepare("PRAGMA application_id").get()?.application_id, db.prepare("PRAGMA user_version").get()?.user_version]; }
function contents(db: DatabaseSync) {
	return db.prepare("SELECT name, sql FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all()
		.map(({ name, sql }) => ({ name, sql, rows: db.prepare(`SELECT * FROM ${name} ORDER BY rowid`).all() }));
}
function disk(t: TestContext) {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "pair-global-migration-"))); t.after(() => rmSync(root, { recursive: true, force: true }));
	const agent = join(root, "agent"), dir = join(agent, "pi-pair"), file = join(dir, "workspace.sqlite"), lock = join(dir, "writer.lock");
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	const db = new DatabaseSync(file); try { legacy(db); } finally { db.close(); }
	return { root, agent, dir, file, lock };
}

// Exercise every owned collection, not just empty tables or a header rewritten from today's schema.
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

test("PPGW v1 upgrade preserves Work, Plan and memory, rolls back atomically and retries", async (t) => {
	const original = await savedWorkspace(t), db = new DatabaseSync(":memory:"); t.after(() => db.close());
	initializeGlobalWorkspaceSchema(db); db.exec("DROP TABLE work_sessions; DROP TABLE plan_sessions; PRAGMA user_version = 1");
	db.exec("BEGIN"); importGlobalWorkspace(db, "kept", { root: "/kept", kind: "directory" }, original); db.exec("COMMIT");
	db.exec("INSERT INTO learning_memory_settings VALUES (1, 0, 'keep-consent', 'keep-data', 8)");
	const before = contents(db);
	assert.throws(() => assertGlobalWorkspaceSchema(db), GlobalWorkspaceMigrationRequired); assert.deepEqual(contents(db), before);
	assert.throws(() => initializeGlobalWorkspaceSchema(db, () => { throw new Error("session upgrade guard failed"); }), /session upgrade guard failed/);
	assert.deepEqual(metadata(db), [0x50504757, 1]); assert.deepEqual(contents(db), before);
	initializeGlobalWorkspaceSchema(db); assertGlobalWorkspaceSchema(db);
	assert.deepEqual(contents(db).filter(({ name }) => !String(name).endsWith("_sessions")), before);
	db.exec("BEGIN"); assert.deepEqual(readSqliteWorkspace(db, { projectId: "kept" }), original); db.exec("COMMIT");
	const after = contents(db); initializeGlobalWorkspaceSchema(db); assert.deepEqual(contents(db), after);
	assert.equal(db.prepare("PRAGMA foreign_key_check").get(), undefined);
});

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

test("PPAI v2 migration preserves every project row, installs memory and is idempotent", async (t) => {
	const original = await savedWorkspace(t), db = new DatabaseSync(":memory:"); t.after(() => db.close()); legacy(db);
	db.exec("BEGIN");
	for (const id of ["one", "two"]) importGlobalWorkspace(db, id, { root: `/${id}`, kind: "directory" }, original);
	db.exec("COMMIT");
	const before = contents(db);
	assert.throws(() => assertGlobalWorkspaceSchema(db), GlobalWorkspaceMigrationRequired);
	assert.deepEqual(contents(db), before); assert.deepEqual(metadata(db), [0x50504149, 2]);
	let guarded = false;
	initializeGlobalWorkspaceSchema(db, () => { guarded = true; assert.equal(db.isTransaction, true); assertGlobalWorkspaceSchema(db); });
	assert.equal(guarded, true); assert.deepEqual(metadata(db), [0x50504757, 2]);
	assert.deepEqual(contents(db).filter(({ name }) => !String(name).startsWith("learning_") && !String(name).endsWith("_sessions")), before);
	db.exec("BEGIN");
	for (const id of ["one", "two"]) assert.deepEqual(readSqliteWorkspace(db, { projectId: id }), original);
	db.exec("COMMIT");
	const fresh = new DatabaseSync(":memory:");
	try {
		initializeGlobalWorkspaceSchema(fresh);
		assert.deepEqual(contents(db).filter(({ name }) => String(name).startsWith("learning_")), contents(fresh).filter(({ name }) => String(name).startsWith("learning_")));
	} finally { fresh.close(); }
	db.exec("INSERT INTO learning_memory_settings VALUES (1, 0, 'consent', 'content', 3)");
	const after = contents(db); initializeGlobalWorkspaceSchema(db);
	assert.deepEqual(contents(db), after); assert.equal(db.prepare("PRAGMA foreign_key_check").get(), undefined);
});

test("migration rolls back tables and both headers when the final guard fails, then retries cleanly", (t) => {
	const db = new DatabaseSync(":memory:"); t.after(() => db.close()); legacy(db);
	db.exec("INSERT INTO projects VALUES ('kept', '/kept', 'directory')"); const before = contents(db);
	assert.throws(() => initializeGlobalWorkspaceSchema(db, () => {
		assertGlobalWorkspaceSchema(db); assert.ok(db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'learning_project_links'").get());
		throw new Error("migration lease lost");
	}), /migration lease lost/);
	assert.equal(db.isTransaction, false); assert.deepEqual(metadata(db), [0x50504149, 2]); assert.deepEqual(contents(db), before);
	initializeGlobalWorkspaceSchema(db); assertGlobalWorkspaceSchema(db);
});

test("local, unknown and future formats are never relabeled as global", () => {
	for (const setup of [
		(db: DatabaseSync) => initializeWorkspaceSchema(db),
		(db: DatabaseSync) => db.exec("CREATE TABLE unrelated (id INTEGER)"),
		(db: DatabaseSync) => { legacy(db); db.exec("PRAGMA user_version = 3"); },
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

test("incomplete, conflicting and foreign-key-invalid legacy databases fail without partial upgrades", () => {
	for (const damage of [
		(db: DatabaseSync) => db.exec("DROP TABLE read_cards"),
		(db: DatabaseSync) => db.exec("CREATE TABLE learning_project_links (unrelated TEXT)"),
		(db: DatabaseSync) => db.exec("PRAGMA foreign_keys = OFF; INSERT INTO workspace VALUES ('missing', 'bad', 0, 0, '{}')"),
	]) {
		const db = new DatabaseSync(":memory:");
		try {
			legacy(db); damage(db); const before = contents(db);
			assert.throws(() => initializeGlobalWorkspaceSchema(db));
			assert.deepEqual(contents(db), before); assert.deepEqual(metadata(db), [0x50504149, 2]);
		} finally { db.close(); }
	}
});

test("explicit startup migrates before resolving remembered non-Git roots and supports memory writes", async (t) => {
	const { root, agent, file, lock } = disk(t), original = await savedWorkspace(t), project = join(root, "remembered"), child = join(project, "child");
	mkdirSync(child, { recursive: true });
	const db = new DatabaseSync(file);
	try { db.exec("PRAGMA foreign_keys = ON; BEGIN"); importGlobalWorkspace(db, "saved-identity", { root: project, kind: "directory" }, original); db.exec("COMMIT"); }
	finally { db.close(); }
	const memory = new LearningMemory(agent), bytes = readFileSync(file);
	assert.throws(() => globalWorkspaceLocation(child, agent), GlobalWorkspaceMigrationRequired);
	assert.throws(() => memory.snapshot(), GlobalWorkspaceMigrationRequired);
	assert.deepEqual(readFileSync(file), bytes); assert.equal(existsSync(lock), false);
	const { location, warnings } = await prepareGlobalWorkspace(child, agent);
	assert.deepEqual(warnings, []); assert.equal(location.project.root, project); assert.equal(location.projectId, "saved-identity");
	const store = new WorkspaceStore(project, { global: location }); assert.deepEqual(store.inspect(), original);
	assert.deepEqual(memory.snapshot().observations, []); assert.deepEqual(memory.snapshot().projectLinks, []); assert.equal(memory.snapshot().enabled, true);
	await memory.setEnabled(memory.snapshot(), false);
	assert.deepEqual(store.inspect(), original); assert.equal(existsSync(lock), false);
	// An already-current database requires no writer lease, including while another process owns it.
	writeFileSync(lock, JSON.stringify({ nonce: "active", pid: process.pid, host: hostname() }));
	assert.deepEqual((await prepareGlobalWorkspace(child, agent)).location, location); assert.equal(memory.snapshot().enabled, false);
});

test("startup refuses an active writer lock without changing the legacy database", async (t) => {
	const { agent, file, lock } = disk(t), bytes = readFileSync(file), held = JSON.stringify({ nonce: "active", pid: process.pid, host: hostname() });
	writeFileSync(lock, held);
	await assert.rejects(prepareGlobalWorkspaceDatabase(agent), /Another Pair/);
	assert.deepEqual(readFileSync(file), bytes); assert.equal(readFileSync(lock, "utf8"), held);
});

test("migration uses the shared queue and leaves another same-process owner's lease intact", async (t) => {
	const { agent, dir, lock } = disk(t), owner = new WorkspaceWriterLease(dir, () => true); owner.acquire();
	try {
		const lease = owner.assert(); let proceed!: () => void;
		lease.queue = new Promise<void>((resolve) => { proceed = resolve; });
		const migration = prepareGlobalWorkspaceDatabase(agent);
		assert.throws(() => openGlobalWorkspaceReader(agent), GlobalWorkspaceMigrationRequired);
		proceed(); await migration;
		assert.equal(existsSync(lock), true); assert.equal(owner.assert().owners.size, 1);
		const reader = openGlobalWorkspaceReader(agent)!; reader.close();
	} finally { await owner.release(); }
	assert.equal(existsSync(lock), false);
});

test("migration refuses a database replaced while waiting for the shared queue", async (t) => {
	const { agent, dir, file } = disk(t), owner = new WorkspaceWriterLease(dir, () => true); owner.acquire();
	let proceed!: () => void;
	try {
		owner.assert().queue = new Promise<void>((resolve) => { proceed = resolve; });
		const migration = prepareGlobalWorkspaceDatabase(agent);
		renameSync(file, `${file}.original`);
		const replacement = new DatabaseSync(file); try { legacy(replacement); } finally { replacement.close(); }
		const bytes = readFileSync(file);
		proceed(); await assert.rejects(migration, /Workspace storage target changed/);
		assert.deepEqual(readFileSync(file), bytes); assert.equal(owner.assert().owners.size, 1);
	} finally { proceed(); await owner.release(); }
});

test("migration never runs during a shared guarded source effect", async (t) => {
	const { agent, dir, file } = disk(t), owner = new WorkspaceWriterLease(dir, () => true); owner.acquire();
	const lease = owner.assert(), bytes = readFileSync(file);
	lease.effect = { id: "effect", workId: "work", project: "project", drained: Promise.resolve() };
	try {
		await assert.rejects(prepareGlobalWorkspaceDatabase(agent), /Stop and drain the guarded source effect/);
		assert.deepEqual(readFileSync(file), bytes); assert.equal(owner.assert().owners.size, 1);
	} finally { delete lease.effect; await owner.release(); }
});

test("SQLite busy rolls back/relinquishes the lease; a later explicit startup can retry", async (t) => {
	const { agent, file, lock } = disk(t), db = new DatabaseSync(file), bytes = readFileSync(file);
	try {
		db.exec("BEGIN IMMEDIATE");
		await assert.rejects(prepareGlobalWorkspaceDatabase(agent), /database is locked/);
		assert.equal(existsSync(lock), false); assert.deepEqual(readFileSync(file), bytes);
		db.exec("ROLLBACK"); await prepareGlobalWorkspaceDatabase(agent);
		assertGlobalWorkspaceSchema(db);
	} finally { db.close(); }
});
