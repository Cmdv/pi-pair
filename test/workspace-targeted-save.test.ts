import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { WorkspaceRuntime } from "../src/app/workspace-runtime.ts";
import { ProjectDirectory } from "../src/core/projects/directory.ts";
import { localEvidence, type WorkRecord } from "../src/core/storage/model.ts";
import { targetedLocal } from "../src/core/storage/sqlite/history.ts";
import { WorkspaceStore, type LocalDelta, type StoreOptions } from "../src/core/storage/workspace-store.ts";
import { linked, scope } from "./workspace-fixtures.ts";

async function fixture(t: TestContext, global: boolean) {
	const temp = realpathSync(mkdtempSync(join(tmpdir(), "pair-targeted-"))), root = join(temp, "project"), agentDirectory = join(temp, "agent");
	mkdirSync(root); mkdirSync(agentDirectory);
	const location = global ? { agentDirectory, projectId: randomUUID(), project: { root, kind: "directory" as const } } : undefined;
	const options: StoreOptions = location ? { global: location } : {}, storage = new WorkspaceStore(root, options);
	const { first, second } = await linked(storage);
	const runtime = new WorkspaceRuntime(root, randomUUID(), () => true, () => 0, location, location ? new ProjectDirectory(root, root) : undefined);
	t.after(async () => { await runtime.dispose(); await storage.release(); rmSync(temp, { recursive: true, force: true }); });
	return { storage, runtime, a: first.id, b: second.id };
}
/** One request's ordinary outcome: two messages, plain evidence, progress, a tracked file and a Pi session. */
function delta(work: WorkRecord): LocalDelta {
	const owner = { workId: work.id, contextId: work.selectedContextId }, asked = randomUUID();
	return {
		history: [{ ...owner, id: asked, time: 1, channel: "learn", kind: "message", who: "You", text: "Make the save narrow." }, { ...owner, id: randomUUID(), time: 2, channel: "work", kind: "message", who: "Model", text: "Done." }],
		evidence: [localEvidence({ ...owner, historyId: asked, kind: "reasoning", outcome: "demonstrated" })],
		progress: "handed-back", tracked: { "src/a.ts": { mtimeMs: 1, size: 2 } }, sessionProvenance: [{ sessionId: "pi-session", entryId: "entry", contextId: owner.contextId }],
	};
}
/** What a save changed in a Work, without its identities or time. */
const outcome = (before: WorkRecord, after: WorkRecord) => ({
	revision: after.revision - before.revision, changed: after.changed !== before.changed,
	history: after.history.slice(before.history.length).map(({ who, text, kind, channel }) => ({ who, text, kind, channel })),
	evidence: Object.values(after.evidence).map(({ kind, outcome }) => ({ kind, outcome })),
	progress: after.contexts[after.selectedContextId].progress, tracked: after.tracked, sessionProvenance: after.sessionProvenance.map(({ sessionId, entryId }) => ({ sessionId, entryId })),
});

for (const global of [false, true]) test(`${global ? "global" : "local"} targeted request saves match the full write and keep the cached presentation exact`, async (t) => {
	const { storage, runtime, a, b } = await fixture(t, global);
	const start = storage.inspect()!, binding = runtime.capture({ owner: { kind: "work", workId: a }, operation: "progress" });
	const targeted = delta(start.works[a]), full = delta(start.works[b]);
	assert.ok(targetedLocal(targeted));
	runtime.store.inspect({ presentation: true }); // Warm the cache the targeted save advances.
	await runtime.local(binding, targeted);
	const middle = storage.inspect()!;
	assert.equal(middle.revision, start.revision + 1, "one workspace revision per save");
	assert.deepEqual(runtime.store.inspect({ presentation: true }), middle, "the advanced presentation equals a fresh read");
	await storage.saveLocal(scope(storage, b), full);
	const end = storage.inspect()!;
	assert.deepEqual(outcome(start.works[a], end.works[a]), outcome(start.works[b], end.works[b]), "the targeted save records what the full write records");
	assert.equal(runtime.store.inspect({ presentation: true })!.revision, end.revision, "another writer's save is read, not patched");
	assert.deepEqual(runtime.store.inspect({ presentation: true }), end);
	const unchanged = storage.inspect()!.revision;
	await runtime.local(runtime.capture({ owner: { kind: "work", workId: a }, operation: "progress" }), { progress: "handed-back" });
	assert.equal(storage.inspect()!.revision, unchanged, "an idempotent save writes nothing");
});

test("targeted saves are refused once their request authority changes", async (t) => {
	const { storage, runtime, a } = await fixture(t, true);
	const binding = runtime.capture({ owner: { kind: "work", workId: a }, operation: "progress" }), work = storage.inspect()!.works[a];
	await storage.saveLocal(scope(storage, a), { progress: "handed-back" }); // Same authority: still allowed.
	await runtime.local(binding, { history: [{ workId: a, contextId: work.selectedContextId, id: randomUUID(), time: 1, channel: "work", kind: "message", who: "Model", text: "Still mine" }] });
	const current = storage.inspect()!.works[a];
	await storage.setParticipation({ workId: a, revision: current.revision }, current.selectedContextId, true);
	const before = storage.inspect()!;
	await assert.rejects(runtime.local(binding, { progress: "active" }), /changed|fresh/);
	assert.deepEqual(storage.inspect(), before, "nothing from a refused save is written");
	assert.deepEqual(runtime.store.inspect({ presentation: true }), before);
});
