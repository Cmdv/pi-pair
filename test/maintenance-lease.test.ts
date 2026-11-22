import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, lstatSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { WorkspaceWriterLease } from "../src/core/storage/lease.ts";

function fixture(t: import("node:test").TestContext) {
	const dir = mkdtempSync(join(tmpdir(), "pair-maintenance-")), lease = new WorkspaceWriterLease(dir, () => true);
	t.after(async () => { try { await lease.release(); } finally { rmSync(dir, { recursive: true, force: true }); } });
	const module = new URL("../src/core/storage/lease.ts", import.meta.url).href;
	const child = (code: string) => spawnSync(process.execPath, ["--input-type=module", "-e", `import { writeFileSync } from "node:fs"; import { WorkspaceWriterLease } from ${JSON.stringify(module)}; const lease = new WorkspaceWriterLease(${JSON.stringify(dir)}, () => true); ${code}`], { encoding: "utf8", timeout: 15000 });
	return { lease, child };
}

test("maintenance remains exclusive across processes and cleans up only its own lock on exit", async (t) => {
	const { lease, child } = fixture(t); lease.acquire();
	assert.equal(lstatSync(lease.lockFile).mode & 0o777, 0o600);
	const refused = child("try { lease.acquire(); process.exit(3); } catch (error) { console.log(error.message); }");
	assert.equal(refused.status, 0, refused.stderr); assert.match(refused.stdout, /Another Pair.*saving shared Pair data/);
	await lease.release();
	assert.equal(child("lease.acquire(); process.exit(129);").status, 129); assert.equal(existsSync(lease.lockFile), false);
	assert.equal(child('lease.acquire(); writeFileSync(lease.lockFile, JSON.stringify({ nonce: "foreign", pid: 1 })); process.exit(129);').status, 129);
	assert.equal(JSON.parse(readFileSync(lease.lockFile, "utf8")).nonce, "foreign");
});

test("maintenance recovers a dead local PID, never a live, foreign-host or ambiguous lock", (t) => {
	const { lease, child } = fixture(t), killed = child('lease.acquire(); process.kill(process.pid, "SIGKILL");');
	assert.equal(killed.signal, "SIGKILL"); const left = readFileSync(lease.lockFile, "utf8");
	assert.equal(JSON.parse(left).pid, killed.pid);
	for (const text of [JSON.stringify({ nonce: "live", pid: process.pid, host: hostname() }), JSON.stringify({ nonce: "foreign", pid: killed.pid, host: `not-${hostname()}` }), ""]) {
		writeFileSync(lease.lockFile, text); assert.throws(() => lease.acquire(), /Another Pair/); assert.equal(readFileSync(lease.lockFile, "utf8"), text);
	}
	writeFileSync(lease.lockFile, left); lease.acquire(); lease.assert();
	assert.equal(JSON.parse(readFileSync(lease.lockFile, "utf8")).pid, process.pid);
});

test("maintenance nonce changes are refused and foreign locks are never unlinked", async (t) => {
	const { lease } = fixture(t); lease.acquire();
	writeFileSync(lease.lockFile, JSON.stringify({ nonce: "foreign", pid: 1 }));
	assert.throws(() => lease.assert(), /nonce\/ownership changed/);
	await assert.rejects(lease.release(), /nonce\/ownership changed/);
	assert.equal(JSON.parse(readFileSync(lease.lockFile, "utf8")).nonce, "foreign");
});
