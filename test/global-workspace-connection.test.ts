import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { openGlobalWorkspaceReader, openGlobalWorkspaceWriter } from "../src/core/storage/global/connection.ts";
import { WorkspaceStore } from "../src/core/storage/workspace-store.ts";
import { importGlobalWorkspace } from "../src/core/storage/global/import.ts";
import { saveSqliteReview } from "../src/core/storage/sqlite/review.ts";
import { readSqliteWorkspace } from "../src/core/storage/sqlite/snapshot.ts";
import { randomUUID } from "node:crypto";
import { markSqliteRead, rememberSqlitePlan } from "../src/core/storage/sqlite/append.ts";
import { planTalkPage, readCardsPage } from "../src/core/storage/sqlite/read.ts";
import { captureGlobalBinding } from "../src/core/storage/global/authority.ts";
import { appendSqliteMessages } from "../src/core/storage/sqlite/history.ts";

test("global connections leave absent data alone and recheck the writer guard", (t) => {
	const root = mkdtempSync(join(tmpdir(), "pair-global-connection-")); t.after(() => rmSync(root, { recursive: true, force: true }));
	assert.equal(openGlobalWorkspaceReader(root), undefined); assert.equal(existsSync(join(root, "pi-pair")), false);
	mkdirSync(join(root, "pi-pair")); let allowed = true, checkedInitialization = false;
	const file = join(root, "pi-pair", "workspace.sqlite");
	const writer = openGlobalWorkspaceWriter(root, () => {
		if (!allowed) throw new Error("lease lost");
		if (!checkedInitialization && existsSync(file)) {
			checkedInitialization = true;
			assert.equal(openGlobalWorkspaceReader(root), undefined, "another reader sees no data before the initial schema commits");
			assert.equal(readFileSync(file).length, 0, "inspection leaves the uninitialized file unchanged");
		}
	});
	assert.ok(checkedInitialization);
	writer.write((db) => db.prepare("INSERT INTO projects VALUES ('one', '/one', 'directory')").run());
	assert.throws(() => writer.write((db) => { db.prepare("INSERT INTO projects VALUES ('two', '/two', 'directory')").run(); allowed = false; }), /lease lost/);
	allowed = true;
	assert.equal(writer.snapshot((db) => db.prepare("SELECT count(*) AS n FROM projects").get()?.n), 1);
	writer.close();
	const reader = openGlobalWorkspaceReader(root)!;
	assert.equal(reader.snapshot((db) => db.prepare("SELECT count(*) AS n FROM projects").get()?.n), 1);
	reader.close();
});

test("global reader and writer reject unsupported or incomplete storage without changing its files", (t) => {
	const root = mkdtempSync(join(tmpdir(), "pair-global-reject-")); t.after(() => rmSync(root, { recursive: true, force: true }));
	for (const [index, sql] of ["PRAGMA user_version = 2", "DROP TABLE work_sessions"].entries()) {
		const agent = join(root, String(index)), directory = join(agent, "pi-pair"), file = join(directory, "workspace.sqlite");
		mkdirSync(directory, { recursive: true }); openGlobalWorkspaceWriter(agent, () => {}).close();
		const db = new DatabaseSync(file); try { db.exec(sql); } finally { db.close(); }
		const before = readFileSync(file), files = readdirSync(directory);
		assert.throws(() => openGlobalWorkspaceReader(agent), /Not a supported Pair global workspace database/);
		assert.deepEqual(readFileSync(file), before); assert.deepEqual(readdirSync(directory), files);
		assert.throws(() => openGlobalWorkspaceWriter(agent, () => {}), /Not (?:an empty or|a) supported Pair global workspace database/);
		assert.deepEqual(readFileSync(file), before); assert.deepEqual(readdirSync(directory), files);
	}
});

test("guarded review writes affect only their owning project", async (t) => {
	const root = mkdtempSync(join(tmpdir(), "pair-global-reviews-")); t.after(() => rmSync(root, { recursive: true, force: true }));
	const projectDir = join(root, "project"); mkdirSync(projectDir); mkdirSync(join(root, "pi-pair"));
	const store = new WorkspaceStore(projectDir); store.acquire();
	try { await store.createWork({ title: "Work" }); await store.createPlan({ title: "Plan", goal: "Goal" }); } finally { await store.release(); }
	const state = store.inspect()!, work = Object.values(state.works)[0], plan = Object.values(state.plans)[0];
	const writer = openGlobalWorkspaceWriter(root, () => {});
	try {
		writer.write((db) => { importGlobalWorkspace(db, "one", { root: store.root, kind: "directory" }, state); importGlobalWorkspace(db, "two", { root: `${store.root}-two`, kind: "directory" }, state); });
		const review = { id: randomUUID(), contextId: work.selectedContextId, request: 1, partial: true, files: [], recorded: [] };
		saveSqliteReview(writer, work.id, review, null, "one");
		markSqliteRead(writer, work.id, ["card-one", "card-one"], "one");
		const talk = { id: "talk", time: 1, who: "You" as const, text: "hello" };
		rememberSqlitePlan(writer, plan.id, [talk, talk], "one");
		const binding = writer.snapshot((db) => captureGlobalBinding(db, "one", { canonicalRoot: store.root, sessionId: "s", generation: 1, requestId: "r" }, { owner: { kind: "work", workId: work.id }, operation: "feedback" }));
		const message = { id: randomUUID(), workId: work.id, contextId: work.selectedContextId, time: 1, who: "You" as const, channel: "work" as const, kind: "message" as const, text: "only one" };
		appendSqliteMessages(writer, binding, [message], [], "one");
		assert.throws(() => appendSqliteMessages(writer, binding, [message], [], "one"), /History id already exists/);
		assert.throws(() => saveSqliteReview(writer, work.id, review, null, "one"), /captured review changed/);
		writer.snapshot((db) => {
			assert.deepEqual(readSqliteWorkspace(db, { projectId: "one" })!.reviews?.[work.id], [review]);
			assert.equal(readSqliteWorkspace(db, { projectId: "two" })!.reviews, undefined);
			assert.equal(readSqliteWorkspace(db, { projectId: "one" })!.works[work.id].history.length, 1);
			assert.equal(readSqliteWorkspace(db, { projectId: "two" })!.works[work.id].history.length, 0);
			assert.deepEqual(readCardsPage(db, work.id, { projectId: "one", limit: 10 }).items, ["card-one"]);
			assert.deepEqual(readCardsPage(db, work.id, { projectId: "two", limit: 10 }).items, []);
			assert.deepEqual(planTalkPage(db, plan.id, undefined, { projectId: "one", limit: 10 }).items, [talk]);
			assert.deepEqual(planTalkPage(db, plan.id, undefined, { projectId: "two", limit: 10 }).items, []);
		});
		// Read marks stay with their project, repeat without duplicating, and never revise the Work or its lessons.
		markSqliteRead(writer, work.id, ["card-one", "lesson-card"], "one"); markSqliteRead(writer, work.id, ["lesson-card"], "two");
		writer.snapshot((db) => {
			assert.deepEqual(readCardsPage(db, work.id, { projectId: "one", limit: 10 }).items, ["card-one", "lesson-card"]);
			assert.deepEqual(readCardsPage(db, work.id, { projectId: "two", limit: 10 }).items, ["lesson-card"]);
			for (const project of ["one", "two"]) assert.deepEqual(readSqliteWorkspace(db, { projectId: project })!.works[work.id].contexts, work.contexts);
			assert.equal(readSqliteWorkspace(db, { projectId: "two" })!.works[work.id].revision, work.revision);
		});
	} finally { writer.close(); }
});

test("global storage rejects a symlinked private directory", (t) => {
	const root = mkdtempSync(join(tmpdir(), "pair-global-unsafe-")); t.after(() => rmSync(root, { recursive: true, force: true }));
	mkdirSync(join(root, "other")); symlinkSync(join(root, "other"), join(root, "pi-pair"), "dir");
	assert.throws(() => openGlobalWorkspaceReader(root), /Unsafe workspace directory/);
});
