/** Tool calls the model sends together in one message share Pair's source lock without refusing one another. */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { call, harness, textOf } from "./fixtures/shell.ts";

test("Bash, edit and write sent in one model message run one at a time, in order, and none is refused", async (t) => {
	const h = await harness(t);
	writeFileSync(join(h.cwd, "b.txt"), "second\n");
	// The slow command holds the source lock; run alongside it, the edits and the write would be refused.
	await h.say("Change three files", [
		call("slow", "bash", { command: "sleep 0.3; cat a.txt" }),
		call("first", "edit", { path: "a.txt", oldText: "before", newText: "after" }),
		call("second", "edit", { path: "b.txt", oldText: "second", newText: "changed" }),
		call("third", "write", { path: "c.txt", content: "new\n" }),
	], [{ type: "text", text: "Done." }]);
	for (const id of ["slow", "first", "second", "third"]) assert.equal(h.result(id).isError, false, `${id}: ${textOf(h.result(id))}`);
	assert.match(textOf(h.result("slow")), /before/, "the command ran before the edit sent after it");
	assert.equal(readFileSync(join(h.cwd, "a.txt"), "utf8"), "after\n");
	assert.equal(readFileSync(join(h.cwd, "b.txt"), "utf8"), "changed\n");
	assert.equal(readFileSync(join(h.cwd, "c.txt"), "utf8"), "new\n");
	assert.deepEqual(h.errors, []);
});
