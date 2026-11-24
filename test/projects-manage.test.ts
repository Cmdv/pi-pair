import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { WorkspaceStore } from "../src/core/storage/workspace-store.ts";
import { globalWorkspaceLocation } from "../src/core/storage/global/location.ts";
import { openGlobalWorkspaceReader } from "../src/core/storage/global/connection.ts";
import { listGlobalProjects } from "../src/core/storage/global/catalog.ts";
import { deleteSavedProject, editProjectLocation } from "../src/app/projects/manage.ts";
import { harness, KEY } from "./fixtures/shell.ts";

function setup(t: import("node:test").TestContext) {
	const temp = realpathSync(mkdtempSync(join(tmpdir(), "pair-manage-")));
	t.after(() => rmSync(temp, { recursive: true, force: true }));
	const agent = join(temp, "agent"), current = join(temp, "current"), old = join(temp, "old"), moved = join(temp, "moved");
	for (const path of [agent, current, old, moved]) mkdirSync(path);
	const here = globalWorkspaceLocation(current, agent), there = globalWorkspaceLocation(old, agent);
	const a = new WorkspaceStore(current, { global: here }), b = new WorkspaceStore(old, { global: there });
	const catalog = () => { const reader = openGlobalWorkspaceReader(agent)!; try { return reader.snapshot(listGlobalProjects); } finally { reader.close(); } };
	return { agent, current, old, moved, here, there, a, b, catalog };
}

test("editing a missing old location preserves the saved identity and data; deleting removes only saved data", async (t) => {
	const f = setup(t); f.a.acquire(); f.b.acquire();
	try {
		await f.a.createPlan({ title: "Unrelated", goal: "Keep this" });
		const work = (await f.b.createWork({ title: "Moved Work" })).value;
		await assert.rejects(editProjectLocation(f.here, f.catalog().find((item) => item.id === f.here.projectId)!, f.moved), /current project/);
		await f.b.release();
		const old = f.catalog().find((item) => item.id === f.there.projectId)!;
		rmSync(f.old, { recursive: true });
		assert.deepEqual((await editProjectLocation(f.here, old, f.moved)).warnings, []);
		assert.equal(globalWorkspaceLocation(f.moved, f.agent).projectId, f.there.projectId);
		assert.equal(new WorkspaceStore(f.moved, { global: { ...f.there, project: { ...f.there.project, root: f.moved } } }).inspect()!.works[work.id].title, "Moved Work");
		await assert.rejects(editProjectLocation(f.here, old, f.moved), /changed/);
		const moved = f.catalog().find((item) => item.id === old.id)!;
		await assert.rejects(editProjectLocation(f.here, moved, f.current), /already uses/);
		assert.deepEqual((await deleteSavedProject(f.here, moved)).warnings, []);
		assert.equal(f.catalog().some((item) => item.id === old.id), false);
		assert.equal(f.a.inspect()!.plans[Object.keys(f.a.inspect()!.plans)[0]].title, "Unrelated");
		assert.equal(existsSync(f.moved), true);
	} finally { await f.b.release(); await f.a.release(); }
});

test("project maintenance does not reserve an active peer; its next write checks project identity", async (t) => {
	const f = setup(t); f.a.acquire(); f.b.acquire();
	try {
		await f.a.createWork({ title: "Here" });
		const work = (await f.b.createWork({ title: "There" })).value;
		const selected = f.catalog().find((item) => item.id === f.there.projectId)!;
		await editProjectLocation(f.here, selected, f.moved);
		await assert.rejects(f.b.updateWork({ workId: work.id, revision: work.revision }, { title: "Stale writer" }), /project identity changed/);
		const current = new WorkspaceStore(f.moved, { global: { ...f.there, project: { ...f.there.project, root: f.moved } } });
		assert.equal(current.inspect()!.works[work.id].title, "There");
	} finally { await f.b.release(); await f.a.release(); }
});

test("Choose/Manage tabs share a project list; the standalone switch action is gone", async (t) => {
	const h = await harness(t, { seed: false });
	assert.doesNotMatch(h.text(), /Choose project/);
	const foreign = join(h.cwd, "another-project"); mkdirSync(foreign);
	const other = new WorkspaceStore(foreign, { global: globalWorkspaceLocation(foreign, realpathSync(h.agentDir)) });
	other.acquire(); try { await other.createWork({ title: "Other" }); } finally { await other.release(); }
	await h.edit((storage) => storage.createWork({ title: "Here" }));
	h.key("h"); assert.doesNotMatch(h.text(), /Switch project…/);
	h.key(KEY.up); h.key(KEY.up); h.key(KEY.enter); assert.match(h.text(), /All projects/);
	h.click("Manage"); assert.doesNotMatch(h.text(), /All projects/);
	h.click("○ Choose"); assert.match(h.text(), /All projects/);
	h.key(KEY.right); assert.match(h.text(), /Manage/); assert.doesNotMatch(h.text(), /All projects/);
	h.key(KEY.enter); assert.match(h.text(), /current project/);
	h.key(KEY.esc); h.click("Choose project"); h.key(KEY.right); h.key(KEY.left);
	assert.match(h.text(), /All projects/); h.key(KEY.esc);
	assert.deepEqual(h.errors, []);
});

test("browsing a foreign Work stays passive until typing asks to switch", async (t) => {
	const h = await harness(t, { seed: false }), foreign = join(h.cwd, "foreign-project"), agentDirectory = realpathSync(h.agentDir);
	mkdirSync(foreign);
	const location = globalWorkspaceLocation(foreign, agentDirectory), other = new WorkspaceStore(foreign, { global: location });
	other.acquire(); try { await other.createWork({ title: "Remote Work" }); } finally { await other.release(); }
	h.key("h"); h.click("Choose project"); h.click("foreign-project");
	h.key("w"); h.click("Remote Work"); assert.match(h.text(), /Remote Work/);
	assert.equal(h.state.contracts.length, 0); h.key("i"); h.key("Write here");
	assert.match(h.text(), /Switch project\?/); h.key(KEY.esc); await h.turn();
	h.key("i"); h.key("Write here"); assert.match(h.text(), /Switch project\?/);
	// Make the fixture destination unavailable so the real switch can be observed without exiting Pi.
	rmSync(foreign, { recursive: true }); h.key(KEY.enter); await h.turn();
	assert.match(h.text(), /project directory is unavailable or changed/);
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("Manage tab confirms deletion without changing the current session or source files", async (t) => {
	const h = await harness(t, { seed: false }), foreign = join(h.cwd, "foreign-project"), agentDirectory = realpathSync(h.agentDir);
	mkdirSync(foreign);
	const location = globalWorkspaceLocation(foreign, agentDirectory), other = new WorkspaceStore(foreign, { global: location });
	other.acquire(); try { await other.createWork({ title: "Keep until deletion" }); } finally { await other.release(); }
	h.key("h"); h.click("Choose project"); h.key(KEY.right);
	assert.match(h.text(), /foreign-project/); assert.doesNotMatch(h.text(), /All projects/);
	h.click(basename(foreign)); assert.match(h.text(), /Edit location/);
	const moved = join(h.cwd, "moved-project"); mkdirSync(moved);
	h.click("Edit location"); await h.turn(); assert.match(h.dialogText(), /New project directory/);
	h.key("\x15"); h.key(moved); h.key(KEY.enter); await h.turn();
	assert.match(h.text(), /Change project location/); await h.pick("Save location");
	assert.equal(globalWorkspaceLocation(moved, agentDirectory).projectId, location.projectId);
	h.click(basename(moved)); h.click("Delete project"); assert.match(h.text(), /cannot be undone/i);
	h.click("Cancel"); assert.match(h.text(), /moved-project/);
	h.click(basename(moved)); h.click("Delete project"); await h.pick("Delete saved project");
	assert.equal(existsSync(foreign), true); assert.equal(existsSync(moved), true);
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});
