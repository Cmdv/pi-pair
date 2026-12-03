import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { WorkspaceStore } from "../src/core/storage/workspace-store.ts";

const module = new URL("../src/core/storage/workspace-store.ts", import.meta.url).href;
function worker(t: TestContext, code: string) {
	const child = spawn(process.execPath, ["--input-type=module", "-e", `import { once } from "node:events"; import { WorkspaceStore } from ${JSON.stringify(module)};
		const start = once(process.stdin, "data"); console.log("READY"); await start; ${code}`], { stdio: ["pipe", "pipe", "pipe"] });
	t.after(() => { if (child.exitCode === null) child.kill("SIGKILL"); });
	let output = "", errors = "";
	child.stderr.on("data", (bytes) => { errors += bytes; });
	const ready = new Promise<void>((resolve, reject) => {
		child.stdout.on("data", (bytes) => { output += bytes; if (output.includes("READY")) resolve(); });
		child.on("error", reject); child.on("close", () => reject(new Error(errors || "Worker exited before starting")));
	});
	const done = new Promise<string>((resolve, reject) => {
		child.on("error", reject); child.on("close", (code) => code === 0 ? resolve(output) : reject(new Error(errors || `Worker exit ${code}`)));
	});
	void done.catch(() => {});
	return { ready, done, start: () => child.stdin.end("go") };
}
function setup(t: TestContext, global: boolean) {
	const temp = realpathSync(mkdtempSync(join(tmpdir(), "pair-concurrent-"))), root = join(temp, "project"), agentDirectory = join(temp, "agent");
	mkdirSync(root); mkdirSync(agentDirectory); t.after(() => rmSync(temp, { recursive: true, force: true }));
	const options = global ? { global: { agentDirectory, projectId: "shared", project: { root, kind: "directory" as const } } } : {};
	const create = `const store = new WorkspaceStore(${JSON.stringify(root)}, ${JSON.stringify(options)}); store.acquire();`;
	return { root, agentDirectory, store: new WorkspaceStore(root, options), create };
}

for (const global of [false, true]) {
	test(`${global ? "global" : "local"}: concurrent first creation and independent Work updates lose no records`, { timeout: 30000 }, async (t) => {
		const f = setup(t, global);
		const workers = Array.from({ length: 3 }, (_, i) => worker(t, `${f.create}
			try {
				let work = (await store.createWork({ title: "Worker ${i}" })).value;
				for (let n = 0; n < 12; n++) {
					work = (await store.updateWork({ workId: work.id, revision: work.revision }, { title: "Worker ${i}:" + n })).value;
					await new Promise(resolve => setTimeout(resolve, 1));
				}
			} finally { await store.release(); }
		`));
		await Promise.all(workers.map((w) => w.ready)); workers.forEach((w) => w.start()); await Promise.all(workers.map((w) => w.done));
		const state = f.store.inspect()!;
		assert.deepEqual(Object.values(state.works).map((w) => w.title).sort(), ["Worker 0:11", "Worker 1:11", "Worker 2:11"]);
		assert.equal(state.revision, 39); assert.ok(Object.values(state.works).every((w) => w.revision === 13));
		assert.equal(existsSync(join(f.store.dir, "writer.lock")), false);
	});

	test(`${global ? "global" : "local"}: concurrent stale updates reject the loser without overwriting the winner`, { timeout: 30000 }, async (t) => {
		const f = setup(t, global); f.store.acquire(); t.after(() => f.store.release());
		const work = (await f.store.createWork({ title: "Original" })).value;
		const token = JSON.stringify({ workId: work.id, revision: work.revision });
		const workers = [0, 1].map((i) => worker(t, `${f.create}
			try { await store.updateWork(${token}, { title: "Winner ${i}" }); console.log("SAVED"); }
			catch (error) { if (error.name !== "StaleWorkspaceWrite") throw error; console.log("STALE"); }
			finally { await store.release(); }
		`));
		await Promise.all(workers.map((w) => w.ready)); workers.forEach((w) => w.start());
		const outcomes = await Promise.all(workers.map((w) => w.done));
		assert.equal(outcomes.filter((s) => s.includes("SAVED")).length, 1); assert.equal(outcomes.filter((s) => s.includes("STALE")).length, 1);
		const current = f.store.inspect()!.works[work.id]; assert.equal(current.revision, 2); assert.match(current.title, /^Winner [01]$/);
	});
}
