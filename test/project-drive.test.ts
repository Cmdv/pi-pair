import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { projectAvailable, projectSelection, repository, useGlobalProject } from "../src/app/workspace/connection.ts";
import { ProjectUnavailable } from "../src/core/projects/directory.ts";
import { prepareGlobalWorkspace } from "../src/core/storage/global/location.ts";
import { WorkspaceStore } from "../src/core/storage/workspace-store.ts";
import { call, harness, KEY, until } from "./fixtures/shell.ts";

// Rename only disposable fixture directories. Pi's session files and global SQLite stay on the healthy side.
async function detached(cwd: string, check: () => Promise<void>) {
	const parked = `${cwd}-detached`;
	renameSync(cwd, parked);
	try { await check(); }
	finally { rmSync(cwd, { recursive: true, force: true }); renameSync(parked, cwd); }
}

test("a missing or replaced project is a recoverable page and native dock, not a new workspace", async (t) => {
	const h = await harness(t, { separateHome: true }), original = h.snapshot();
	h.key("m"); assert.match(h.text(), /▏ Leave/);
	await detached(h.cwd, async () => {
		assert.match(h.nativeDock(70), /Project drive unavailable/); // Native editor measurement precedes the Pair frame.
		h.resize(23); assert.match(h.text(80), /Reconnect the original project/);
		assert.equal(h.key(KEY.enter), true); assert.doesNotMatch(h.text(), /Pair error|Manage Work/);
		assert.throws(() => repository(h.cwd), ProjectUnavailable);
		assert.equal(existsSync(h.cwd), false, "painting must not recreate a lost mount point");
		mkdirSync(h.cwd); // Same spelling, different directory.
		assert.equal(projectAvailable(h.cwd), false); assert.match(h.nativeDock(), /Project drive unavailable/);
		h.key(KEY.toggle); assert.equal(h.shown(), false);
		const calls = h.state.seen.length; await h.session.prompt("Do not send this while disconnected");
		assert.equal(h.state.seen.length, calls); assert.match(h.notices.join("\n"), /Project drive unavailable/);
		h.key(KEY.toggle); assert.match(h.text(), /Project drive unavailable/);
		assert.deepEqual(readdirSync(h.cwd), [], "no settings, source or fallback SQLite written to the replacement");
	});
	assert.match(h.text(), /\[Home\]/); assert.doesNotMatch(h.text(), /Project drive unavailable|▏ Leave|Pair error/);
	assert.deepEqual(h.snapshot(), original); assert.deepEqual(h.errors, []);
});

test("a write waiting on the editor and a queued follow-up do not resume when the original directory returns", { timeout: 20000 }, async (t) => {
	const h = await harness(t, { separateHome: true, editor: true });
	let entered!: () => void, release!: () => void, armed = false;
	const waiting = new Promise<void>((resolve) => { entered = resolve; }), held = new Promise<void>((resolve) => { release = resolve; });
	h.state.gate = async (name) => { if (name === "write") armed = true; };
	h.state.bridgeGate = async (method) => { if (armed && method === "buffer_state") { entered(); await held; } };
	h.state.script = [[call("drive-write", "write", { path: "late.txt", content: "not authorized after disconnect" })]];
	const running = h.session.prompt("Write a file in this Work");
	try {
		await waiting; await h.session.prompt("A queued follow-up"); assert.match(h.text(), /Queued/);
		await detached(h.cwd, async () => {
			mkdirSync(h.cwd); assert.match(h.nativeDock(), /Project drive unavailable/);
			assert.deepEqual(readdirSync(h.cwd), []);
		});
		assert.match(h.text(), /\[Home\]/); // Return the directory before releasing the held effect.
	} finally { release(); await running; await h.turn(); }
	assert.equal(existsSync(join(h.cwd, "late.txt")), false); assert.equal(h.state.contracts.length, 1, "old queued input was not replayed");
	await h.pick("Delivery A"); await h.pick("1  First"); await h.say("A fresh write", [call("fresh-write", "write", { path: "fresh.txt", content: "new request" })]);
	assert.equal(h.read("fresh.txt"), "new request"); assert.deepEqual(h.errors, []);
});

test("losing the project dismisses an unanswered write permission without granting it on return", async (t) => {
	const h = await harness(t, { separateHome: true, permissionConfig: { permission: { "*": "allow", write: "ask" }, askEdits: "rules", showDiffs: false } });
	const request = (id: string) => { h.state.script = [[call(id, "write", { path: "consent.txt", content: "needs consent" })]]; return h.session.prompt("Write consent.txt"); };
	const pending = request("before-loss");
	try {
		await until(() => h.dialogText().includes("⚠ asking"));
		await detached(h.cwd, async () => {
			mkdirSync(h.cwd); assert.match(h.text(), /Project drive unavailable/);
			await until(() => h.dialogText() === "", "dismissed permission");
			assert.deepEqual(readdirSync(h.cwd), []);
		});
	} finally { await h.session.abort(); await pending; await h.turn(); }
	assert.equal(existsSync(join(h.cwd, "consent.txt")), false);
	await h.pick("Delivery A"); await h.pick("1  First");
	const again = request("after-return");
	try { await until(() => h.dialogText().includes("⚠ asking"), "new permission"); }
	finally { await h.session.abort(); await again; await h.turn(); }
	assert.equal(existsSync(join(h.cwd, "consent.txt")), false); assert.deepEqual(h.errors, []);
});

test("retargeting a project's starting symlink cannot publish a transaction in the surviving global database", async (t) => {
	const temp = realpathSync(mkdtempSync(join(tmpdir(), "pair-drive-pin-"))); t.after(() => rmSync(temp, { recursive: true, force: true }));
	const root = join(temp, "repo"), agent = join(temp, "agent"), child = join(root, "child"), other = join(root, "other"), alias = join(temp, "cwd");
	for (const dir of [agent, root, join(root, ".git"), child, other]) mkdirSync(dir);
	symlinkSync(child, alias, "dir");
	const { location, pin } = await prepareGlobalWorkspace(alias, agent); useGlobalProject(alias, location, pin);
	let swap = false;
	const writer = new WorkspaceStore(root, { global: location, directory: pin, fault(stage) {
		if (swap && stage === "before-replace") { rmSync(alias); symlinkSync(other, alias, "dir"); }
	} });
	writer.acquire();
	try {
		await writer.createWork({ title: "Original" }); const before = writer.inspect(); swap = true;
		await assert.rejects(writer.createWork({ title: "Must roll back" }), ProjectUnavailable);
		assert.throws(() => projectSelection(alias), ProjectUnavailable);
		assert.throws(() => useGlobalProject(alias, location), ProjectUnavailable, "explicit restart cannot adopt the replacement either");
		assert.deepEqual(readdirSync(other), []);
		rmSync(alias); symlinkSync(child, alias, "dir"); assert.equal(projectAvailable(alias), true);
		assert.deepEqual(writer.inspect(), before, "verified immediately before commit, not just before opening the database");
	} finally { await writer.release(); }
});
