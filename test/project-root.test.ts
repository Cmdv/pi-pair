import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { resolveProjectRoot } from "../src/core/projects/root.ts";

test("project roots follow Git markers and remembered directory ancestors", (t) => {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "pair-project-root-")));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const repo = join(root, "repo"), sub = join(repo, "src", "nested"), nested = join(repo, "nested-repo");
	mkdirSync(sub, { recursive: true }); mkdirSync(join(repo, ".git")); mkdirSync(nested);
	assert.deepEqual(resolveProjectRoot(sub), { root: repo, kind: "git" });
	writeFileSync(join(nested, ".git"), "gitdir: ../worktree\n");
	assert.deepEqual(resolveProjectRoot(nested), { root: nested, kind: "git" });
	const plain = join(root, "plain"), child = join(plain, "child"), sibling = join(root, "plaintext");
	mkdirSync(child, { recursive: true }); mkdirSync(sibling);
	const remembered = [{ root: plain, kind: "directory" as const }];
	assert.deepEqual(resolveProjectRoot(child, remembered), remembered[0]);
	assert.deepEqual(resolveProjectRoot(sibling, remembered), { root: sibling, kind: "directory" });
	assert.deepEqual(resolveProjectRoot(repo, remembered), { root: repo, kind: "git" });
	const alias = join(root, "alias"); symlinkSync(child, alias, "dir");
	assert.deepEqual(resolveProjectRoot(alias, remembered), remembered[0]);
});
