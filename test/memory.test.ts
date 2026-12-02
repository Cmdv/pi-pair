import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test, { type TestContext } from "node:test";
import { LearningMemory, type ObservationDraft } from "../src/core/memory/memory.ts";
import { globalWorkspaceLocation } from "../src/core/storage/global/location.ts";
import { WorkspaceStore } from "../src/core/storage/workspace-store.ts";
import { defaultProfile } from "../src/core/work/profile.ts";
import { workspaceLeaseAt } from "../src/core/storage/lease.ts";

function fixture(t: TestContext) {
	const home = realpathSync(mkdtempSync(join(tmpdir(), "pair-memory-")));
	t.after(() => rmSync(home, { recursive: true, force: true }));
	const memory = new LearningMemory(join(home, "agent"));
	return { memory, home, root: dirname(memory.database), data: memory.database };
}
const project = { id: "c".repeat(64), name: "Example" };
const draft = (change: Partial<ObservationDraft> = {}): ObservationDraft => ({ concept: "Closures", context: "JavaScript lexical scope", summary: "Explained why a captured binding changes across calls.", kind: "reasoning", outcome: "demonstrated", assistance: "independent", observedAt: "2026-10-01T09:00:00.000Z", project, source: { lesson: "a".repeat(64), evidence: "b".repeat(64) }, ...change });

test("read-only inspection is default-on and creates no database or directory", (t) => {
	const { memory, root } = fixture(t);
	assert.equal(memory.snapshot().enabled, true); assert.deepEqual(memory.readEnabled(memory.snapshot()).observations, []); assert.equal(existsSync(root), false);
});
test("preferences and project evidence persist in the private shared SQLite database, not JSON files", async (t) => {
	const { memory, root, data } = fixture(t);
	const saved = await memory.approve(memory.snapshot(), draft());
	assert.deepEqual(new LearningMemory(memory.agentDirectory).snapshot(), saved);
	assert.deepEqual(saved.observations[0].project, project);
	if (process.platform !== "win32") for (const [path, mode] of [[root, 0o700], [data, 0o600]] as const) assert.equal(statSync(path).mode & 0o777, mode);
	for (const file of ["learning-memory.json", "learning-preferences.json", "writer.lock"]) assert.equal(existsSync(join(root, file)), false);
	const db = new DatabaseSync(data, { readOnly: true });
	try { assert.equal(db.prepare("SELECT project_name FROM learning_observations").get()?.project_name, "Example"); assert.equal(db.prepare("SELECT enabled FROM learning_memory_settings").get()?.enabled, 1); }
	finally { db.close(); }
});
test("self-report, assisted demonstration and contrary evidence stay distinct and dated", async (t) => {
	const { memory } = fixture(t); let s = memory.snapshot();
	s = await memory.approve(s, draft({ kind: "self-report", outcome: "reported", assistance: "unknown" }));
	s = await memory.approve(s, draft({ assistance: "assisted", source: { lesson: "c".repeat(64), evidence: "d".repeat(64) } }));
	s = await memory.approve(s, draft({ outcome: "difficulty", context: "Python lexical scope", source: { lesson: "e".repeat(64), evidence: "f".repeat(64) } }));
	assert.deepEqual(new Set(s.observations.map((o) => o.outcome)), new Set(["reported", "demonstrated", "difficulty"]));
	assert.throws(() => memory.approve(s, draft({ kind: "self-report" })), /Self-reported/);
});
test("reviewed evidence deduplicates, refuses overwrite and separates projects with the same name", async (t) => {
	const { memory } = fixture(t); let s = await memory.approve(memory.snapshot(), draft());
	s = await memory.approve(s, Object.fromEntries(Object.entries(draft()).reverse()) as ObservationDraft); assert.equal(s.observations.length, 1);
	await assert.rejects(memory.approve(s, draft({ summary: "A different claim." })), /correct it explicitly/);
	s = await memory.approve(s, draft({ project: { ...project, id: "d".repeat(64) } })); assert.equal(s.observations.length, 2);
});
for (const change of [
	{ code: "private code" }, { summary: "private\nconversation" }, { context: "/Users/me/client/src" },
	{ summary: "See https://private.example/repo" }, { summary: "```source```" }, { summary: "token ghp_1234567890abcdef" },
	{ source: { lesson: "client-project", evidence: "raw-question" } }, { observedAt: "2026-02-31T09:00:00.000Z" }, { confidence: 0.9 },
	{ project: { ...project, name: "/private/client" } },
]) test(`strict validation refuses ${Object.keys(change).join(",")} without changing evidence`, async (t) => {
	const { memory } = fixture(t); const s = await memory.approve(memory.snapshot(), draft());
	assert.throws(() => memory.approve(s, { ...draft(), ...change } as ObservationDraft)); assert.deepEqual(memory.snapshot(), s);
});
test("correction retains identity, provenance and date; forgetting retains a protective revision", async (t) => {
	const { memory } = fixture(t); const before = await memory.approve(memory.snapshot(), draft()), old = before.observations[0];
	const corrected = await memory.correct(before, old.id, { summary: "Needed a hint to identify the binding.", assistance: "assisted" });
	const o = corrected.observations[0]; assert.equal(o.id, old.id); assert.equal(o.observedAt, old.observedAt); assert.deepEqual(o.source, old.source); assert.deepEqual(o.project, project); assert.ok(o.correctedAt);
	assert.throws(() => memory.correct(corrected, old.id, { project: { ...project, name: "Other" } } as never), /Only conceptual/);
	const after = await memory.forget(corrected, "Closures"); assert.equal(after.observations.length, 0); assert.ok(after.revision > corrected.revision);
	await assert.rejects(memory.approve(before, draft()), /changed/);
});
test("legacy Off cannot disable learning memory or erase notes; stale revisions still fail closed", async (t) => {
	const { memory } = fixture(t); const s = await memory.approve(memory.snapshot(), draft());
	const db = new DatabaseSync(memory.database);
	try { db.exec("UPDATE learning_memory_settings SET enabled = 0, preferences_revision = 'legacy-off', revision = revision + 1 WHERE id = 1"); } finally { db.close(); }
	const current = new LearningMemory(memory.agentDirectory).snapshot();
	assert.equal(current.enabled, true); assert.deepEqual(current.observations, s.observations);
	await assert.rejects(memory.approve(s, draft()), /changed/);
	const saved = await memory.approve(current, draft({ concept: "Promises" })); assert.equal(saved.observations.length, 2);
	const corrected = await memory.correct(saved, saved.observations[0].id, { summary: "Corrected with automatic memory." });
	assert.equal((await memory.forgetObservation(corrected, corrected.observations[0].id)).observations.length, 1);
});
test("cancellation at the transaction's final guard rolls back data and releases the shared lease", async (t) => {
	const { memory, root } = fixture(t); const s = await memory.approve(memory.snapshot(), draft());
	await assert.rejects(memory.forget(s, undefined, () => false), /cancelled/);
	let afterMutation = false;
	// Detect the uncommitted mutation on the guard's connection-independent call schedule.
	let calls = 0; await memory.correct(s, s.observations[0].id, { summary: "Count guards." }, () => { calls++; return true; });
	const now = memory.snapshot(), total = calls; calls = 0;
	await assert.rejects(memory.forget(now, undefined, () => { afterMutation = ++calls === total; return !afterMutation; }), /cancelled/);
	assert.ok(afterMutation); assert.deepEqual(memory.snapshot(), now); assert.equal(existsSync(join(root, "writer.lock")), false);
});
test("portable JSON import/export is private, reviewed, idempotent and preserves project metadata", async (t) => {
	const { memory, home } = fixture(t); const original = await memory.approve(memory.snapshot(), draft()), path = join(home, "backup.json"); memory.export(original, path);
	const other = new LearningMemory(join(home, "second-user")), imported = await other.importReviewed(other.snapshot(), other.readImport(path));
	assert.equal(imported.enabled, true); assert.equal(imported.observations.length, 1); assert.ok(imported.observations[0].importedAt); assert.deepEqual(imported.observations[0].project, project);
	assert.equal((await other.importReviewed(imported, other.readImport(path))).observations.length, 1);
	assert.throws(() => memory.export(original, path), /EEXIST/);
	for (const reserved of [memory.database, memory.database + "-wal", join(dirname(memory.database), "writer.lock")]) assert.throws(() => memory.export(original, reserved), /separate/);
	await assert.rejects(other.importReviewed(other.snapshot(), [{ ...original.observations[0], summary: "Conflicting evidence." }]), /conflicts/);
});
test("invalid imports, corrupt databases and symlinks fail closed", async (t) => {
	const { memory, home, data } = fixture(t); const s = await memory.approve(memory.snapshot(), draft()), path = join(home, "bad.json");
	for (const body of ["{", JSON.stringify({ version: 1, observations: s.observations, transcript: "private" }), " ".repeat(1024 * 1024 + 1)]) {
		writeFileSync(path, body, { mode: 0o600 }); assert.throws(() => memory.readImport(path)); assert.deepEqual(memory.snapshot(), s);
	}
	const sym = join(home, "symlink.json"); symlinkSync(path, sym); assert.throws(() => memory.readImport(sym));
	const raw = readFileSync(data); writeFileSync(data, "bad"); assert.throws(() => memory.snapshot()); writeFileSync(data, raw);
	rmSync(data); symlinkSync(path, data); assert.throws(() => memory.snapshot(), /Unsafe/);
});
test("ambiguous locks are not stolen and same-process queued writers cannot lose updates", async (t) => {
	const { memory, root } = fixture(t); const before = memory.snapshot(), lock = join(root, "writer.lock"); mkdirSync(root, { recursive: true, mode: 0o700 }); writeFileSync(lock, "", { mode: 0o600 });
	await assert.rejects(memory.approve(before, draft()), /Another Pair/); rmSync(lock);
	const other = new LearningMemory(memory.agentDirectory), results = await Promise.allSettled([memory.approve(before, draft()), other.approve(before, draft({ concept: "Promises" }))]);
	assert.equal(results.filter((r) => r.status === "fulfilled").length, 1); assert.equal(memory.snapshot().observations.length, 1);
});
test("memory has an independent short-lived queue and revisions, and survives project deletion", { timeout: 5000 }, async (t) => {
	const { memory, home, root } = fixture(t); mkdirSync(memory.agentDirectory); const cwd = join(home, "project"); mkdirSync(cwd);
	const location = globalWorkspaceLocation(cwd, memory.agentDirectory), store = new WorkspaceStore(cwd, { global: location }); store.acquire();
	try {
		assert.equal(workspaceLeaseAt(root), undefined, "a project runtime does not reserve the global memory lease");
		const before = memory.snapshot(), observation = draft({ project: memory.project(cwd) });
		let release!: () => void;
		store.coordination.queue = new Promise<void>((resolve) => { release = resolve; });
		t.after(() => release());
		assert.equal(existsSync(memory.database), false);
		// Memory must finish without waiting for the project's runtime queue.
		const saved = await memory.approve(before, observation).finally(() => release());
		assert.equal(workspaceLeaseAt(root), undefined, "the memory save releases its global lease");
		assert.equal(existsSync(join(root, "projects", location.projectId, "writer.lock")), false); assert.deepEqual(saved.observations[0].project, { id: location.projectId, name: "project" });
		// A real workspace publication must preserve memory and its independent revisions.
		const work = (await store.createWork({ title: "Local Work", profile: defaultProfile() })).value;
		assert.equal(memory.available(saved), true); assert.deepEqual(memory.snapshot(), saved);
		const corrected = await memory.correct(saved, saved.observations[0].id, { summary: "A separate reviewed correction." });
		assert.deepEqual(store.inspect()!.works[work.id], work);
		// Project deletion cannot cascade into memory.
		const db = new DatabaseSync(memory.database);
		try { db.exec("PRAGMA foreign_keys = ON"); db.prepare("DELETE FROM projects WHERE id = ?").run(location.projectId); }
		finally { db.close(); }
		assert.equal(store.inspect(), undefined); assert.deepEqual(memory.snapshot(), corrected);
	} finally { await store.release(); }
});
test("memory uses the catalog's project identity and resolves remembered roots from subdirectories", async (t) => {
	const { memory, home } = fixture(t); mkdirSync(memory.agentDirectory);
	const cwd = join(home, "catalog-project"), child = join(cwd, "src"); mkdirSync(child, { recursive: true });
	const store = new WorkspaceStore(cwd, { global: { agentDirectory: memory.agentDirectory, projectId: "catalog-identity", project: { root: cwd, kind: "directory" } } }); store.acquire();
	try { await store.createWork({ title: "Local Work", profile: defaultProfile() }); } finally { await store.release(); }
	const project = memory.project(child); assert.deepEqual(project, { id: "catalog-identity", name: "catalog-project" });
	assert.deepEqual((await memory.approve(memory.snapshot(), draft({ project }))).observations[0].project, project);
});
test("simultaneous processes serialize shared persistence without lost observations", async (t) => {
	const { memory } = fixture(t);
	const url = new URL("../src/core/memory/memory.ts", import.meta.url).href;
	const script = `import {LearningMemory} from ${JSON.stringify(url)}; const m=new LearningMemory(process.argv[1]), s=m.snapshot(); process.send('ready'); process.on('message', async d=>{try {await m.approve(s,d);process.send('saved')}catch(e){process.send(e.message)}finally{process.disconnect()}});`;
	const children = [0, 1].map(() => spawn(process.execPath, ["--input-type=module", "-e", script, memory.agentDirectory], { stdio: ["ignore", "pipe", "pipe", "ipc"] }));
	t.after(() => children.forEach((child) => { if (child.exitCode === null) child.kill(); }));
	await Promise.all(children.map((child) => new Promise<void>((resolve, reject) => { child.once("error", reject); child.once("message", () => resolve()); })));
	const results = children.map((child) => new Promise<string>((resolve, reject) => { child.once("error", reject); child.once("message", (message) => resolve(String(message))); }));
	children.forEach((child, i) => child.send(draft({ concept: `Concept ${i}` })));
	const outcomes = await Promise.all(results);
	assert.equal(outcomes.filter((o) => o === "saved").length, 1); assert.match(outcomes.find((o) => o !== "saved")!, /changed|Another Pair|database is locked/); assert.equal(memory.snapshot().observations.length, 1);
});
