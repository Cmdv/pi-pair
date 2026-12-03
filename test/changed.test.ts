/** A check sees every file the user changed since the step was written, by git, and never Pi's own state. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { changedSince, dirtyFiles } from "../src/core/files/changed.ts";

test("files changed since a step was written come from git; files already changed then count only when they change again", async (t) => {
	const cwd = mkdtempSync(join(tmpdir(), "pair-changed-")), plain = mkdtempSync(join(tmpdir(), "pair-plain-"));
	t.after(() => { rmSync(cwd, { recursive: true, force: true }); rmSync(plain, { recursive: true, force: true }); });
	const git = (...args: string[]) => execFileSync("git", args, { cwd }), write = (path: string, text: string) => writeFileSync(join(cwd, path), text);
	write("kept.rs", "a\n"); write("dirty.rs", "b\n"); git("init", "-q"); git("add", "."); git("-c", "user.email=pair@example.com", "-c", "user.name=Pair", "commit", "-qm", "start");
	write("dirty.rs", "b2\n");
	const start = await dirtyFiles(cwd); assert.deepEqual(Object.keys(start), ["dirty.rs"]);
	mkdirSync(join(cwd, ".pi/pi-pair"), { recursive: true }); write(".pi/pi-pair/state.json", "{}"); write("binary.bin", "\0\0");
	assert.deepEqual(await changedSince(cwd, start), []);
	write("kept.rs", "a2\n"); mkdirSync(join(cwd, "src")); write("src/new.rs", "c\n");
	assert.deepEqual((await changedSince(cwd, start)).sort(), ["kept.rs", "src/new.rs"]);
	write("dirty.rs", "b3\n"); assert.ok((await changedSince(cwd, start)).includes("dirty.rs"));
	assert.deepEqual(await changedSince(plain, {}), [], "outside git nothing extra is checked");
});
