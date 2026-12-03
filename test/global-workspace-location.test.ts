import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, realpathSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { globalWorkspaceLocation, prepareGlobalWorkspace } from "../src/core/storage/global/location.ts";
import { WorkspaceStore } from "../src/core/storage/workspace-store.ts";

test("global location remembers non-Git roots and prefers nested repositories", async (t) => {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "pair-global-location-"))); t.after(() => rmSync(root, { recursive: true, force: true }));
	const agent = join(root, "agent"), project = join(root, "project"), child = join(project, "child"), repo = join(child, "repo");
	for (const dir of [agent, project, child, repo, join(repo, ".git")]) mkdirSync(dir);
	const first = globalWorkspaceLocation(project, agent);
	assert.equal(existsSync(join(agent, "pi-pair")), false);
	const store = new WorkspaceStore(first.project.root, { global: first }); store.acquire();
	try { await store.createWork({ title: "Remember me" }); } finally { await store.release(); }
	assert.deepEqual(globalWorkspaceLocation(child, agent), first);
	const nested = globalWorkspaceLocation(repo, agent);
	assert.equal(nested.project.root, repo); assert.equal(nested.project.kind, "git"); assert.notEqual(nested.projectId, first.projectId);
});

test("preparing a project copies its local data only when needed", async (t) => {
	const temp = realpathSync(mkdtempSync(join(tmpdir(), "pair-global-prepare-"))); t.after(() => rmSync(temp, { recursive: true, force: true }));
	const agent = join(temp, "agent"), root = join(temp, "project"); mkdirSync(agent); mkdirSync(root);
	await prepareGlobalWorkspace(root, agent);
	assert.equal(existsSync(join(agent, "pi-pair")), false); assert.equal(existsSync(join(root, ".pi")), false);
	const local = new WorkspaceStore(root); local.acquire();
	try { await local.createWork({ title: "Saved" }); } finally { await local.release(); }
	const before = local.inspect();
	const { location, warnings } = await prepareGlobalWorkspace(root, agent);
	assert.deepEqual(warnings, []); assert.deepEqual(new WorkspaceStore(root, { global: location }).inspect(), before);
	assert.deepEqual(local.inspect(), before);
});
