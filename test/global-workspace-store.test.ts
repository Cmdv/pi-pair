import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, realpathSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WorkspaceStore } from "../src/core/storage/workspace-store.ts";

test("global stores share a lease but keep projects isolated", async (t) => {
	const temp = realpathSync(mkdtempSync(join(tmpdir(), "pair-global-store-"))); t.after(() => rmSync(temp, { recursive: true, force: true }));
	const agentDirectory = join(temp, "agent"), first = join(temp, "one"), second = join(temp, "two");
	for (const path of [agentDirectory, first, second]) mkdirSync(path);
	const one = new WorkspaceStore(first, { global: { agentDirectory, projectId: "one", project: { root: first, kind: "directory" } } });
	const two = new WorkspaceStore(second, { global: { agentDirectory, projectId: "two", project: { root: second, kind: "directory" } } });
	assert.equal(one.inspect(), undefined); assert.equal(existsSync(join(agentDirectory, "pi-pair")), false);
	one.acquire(); two.acquire();
	try {
		const [a, b] = await Promise.all([one.createWork({ title: "First" }), two.createWork({ title: "Second" })]);
		assert.equal(one.inspect()!.works[a.value.id].title, "First");
		assert.equal(two.inspect()!.works[b.value.id].title, "Second");
		assert.equal(one.inspect()!.works[b.value.id], undefined);
		assert.equal(two.inspect()!.works[a.value.id], undefined);
		const wrong = new WorkspaceStore(second, { global: { agentDirectory, projectId: "one", project: { root: second, kind: "directory" } } });
		assert.throws(() => wrong.inspect(), /captured project identity changed/);
		wrong.acquire();
		try { await assert.rejects(wrong.markRead(a.value.id, ["card"]), /captured project identity changed/); } finally { await wrong.release(); }
		assert.equal(one.stateFile, two.stateFile);
		assert.equal(existsSync(join(first, ".pi")), false);
		assert.equal(existsSync(join(second, ".pi")), false);
	} finally { await two.release(); await one.release(); }
});

test("local import preserves its source and never replaces an existing global project", async (t) => {
	const temp = realpathSync(mkdtempSync(join(tmpdir(), "pair-global-import-"))); t.after(() => rmSync(temp, { recursive: true, force: true }));
	const agentDirectory = join(temp, "agent"), root = join(temp, "project"); mkdirSync(agentDirectory); mkdirSync(root);
	const local = new WorkspaceStore(root), global = new WorkspaceStore(root, { global: { agentDirectory, projectId: "project", project: { root, kind: "directory" } } });
	local.acquire(); global.acquire();
	try {
		const work = await local.createWork({ title: "Original" }), before = local.inspect();
		const other = new WorkspaceStore(root); other.acquire();
		try { await assert.rejects(global.importLocal(local), /Stop and drain/); } finally { await other.release(); }
		assert.deepEqual(await global.importLocal(local), { imported: true, warnings: [] });
		assert.deepEqual(global.inspect(), before); assert.deepEqual(local.inspect(), before);
		await global.updateWork({ workId: work.value.id, revision: global.inspect()!.works[work.value.id].revision }, { title: "Global" });
		assert.deepEqual(await global.importLocal(local), { imported: false, warnings: [] });
		assert.equal(global.inspect()!.works[work.value.id].title, "Global");
		assert.deepEqual(local.inspect(), before);
	} finally { await global.release(); await local.release(); }
});
