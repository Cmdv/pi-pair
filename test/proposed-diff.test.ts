import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { randomUUID } from "node:crypto";
import { test, type TestContext } from "node:test";
import { createEditTool, createWriteTool } from "@earendil-works/pi-coding-agent";
import { assertProposal, proposedDiff, type PromptObservation } from "../src/proposed-diff.ts";

function project(t: TestContext) {
	const root = realpathSync.native(mkdtempSync(join(tmpdir(), "pair-proposed-")));
	t.after(() => rmSync(root, { recursive: true, force: true })); return root;
}
const permissions = { checkPermission: () => ({ state: "allow" }) };
const saved = async () => {};
function prompt(root: string, toolName: string, input: Record<string, unknown>): PromptObservation {
	return { version: 1, id: randomUUID(), sessionId: "session", cwd: root, requestIds: ["edit-ask"],
		toolCallId: randomUUID(), toolName, agentName: null, input, signal: new AbortController().signal };
}

test("proposed snapshots use Pi's actual edit/write bytes without modifying source", async (t) => {
	const root = project(t), file = join(root, "source.txt");
	for (const [before, input] of [
		["\uFEFFone\r\ntwo\r\nthree\r\n", { path: "source.txt", edits: [{ oldText: "one", newText: "first" }, { oldText: "three", newText: "last" }] }],
		["smart ‘quotes’\nno final newline", { path: "source.txt", edits: [{ oldText: "smart 'quotes'", newText: "plain" }] }],
	] as const) {
		writeFileSync(file, before);
		const observation = prompt(root, "edit", input), proposed = await proposedDiff(root, observation, permissions, saved, observation.signal);
		assert.ok(proposed); assert.equal(readFileSync(file, "utf8"), before);
		await createEditTool(root).execute("actual", structuredClone(input) as any);
		assert.equal(readFileSync(file, "utf8"), proposed.after);
	}
	for (const [path, content] of [["new.txt", ""], ["source.txt", ""], ["source.txt", "\uFEFFwrite\r\n"]]) {
		const observation = prompt(root, "write", { path, content });
		const proposed = await proposedDiff(root, observation, permissions, saved, observation.signal);
		assert.ok(proposed); if (path === "new.txt") assert.equal(proposed.before, null);
		await createWriteTool(root).execute("actual", { path, content });
		assert.equal(readFileSync(join(root, path), "utf8"), proposed.after);
	}
});

test("proposals refuse unauthorized reads, dirty/stale files, unsupported text and escaping paths", async (t) => {
	const root = project(t), file = join(root, "a.txt"); writeFileSync(file, "before");
	const observation = prompt(root, "write", { path: "a.txt", content: "after" });
	let checked = false;
	await assert.rejects(proposedDiff(root, observation, { checkPermission: () => ({ state: "ask" }) }, async () => { checked = true; }, observation.signal), /not already allowed/);
	assert.equal(checked, false, "no editor check or source capture follows denied read authority");
	await assert.rejects(proposedDiff(root, observation, permissions, async () => { throw new Error("dirty"); }, observation.signal), /dirty/);
	let calls = 0;
	await assert.rejects(proposedDiff(root, observation, permissions, async () => { if (++calls === 2) writeFileSync(file, "user's newer bytes"); }, observation.signal), /file changed/);
	assert.equal(readFileSync(file, "utf8"), "user's newer bytes");
	for (const text of ["\0binary", "x".repeat(256 * 1024 + 1)]) {
		writeFileSync(file, text);
		await assert.rejects(proposedDiff(root, observation, permissions, saved, observation.signal), /lossless UTF-8/);
	}
	if (process.platform !== "win32") {
		symlinkSync(dirname(root), join(root, "escape"));
		const escaped = prompt(root, "write", { path: "escape/out.txt", content: "bad" });
		await assert.rejects(proposedDiff(root, escaped, permissions, saved, escaped.signal), /project-only/);
	}
	const controller = new AbortController(); controller.abort();
	await assert.rejects(proposedDiff(root, observation, permissions, saved, controller.signal), /abort/i);
});

test("execution must match the preview's arguments and saved version", async (t) => {
	const root = project(t), file = join(root, "a.txt"); writeFileSync(file, "before");
	const observation = prompt(root, "write", { path: "a.txt", content: "after" });
	const proposal = (await proposedDiff(root, observation, permissions, saved, observation.signal))!;
	assertProposal(proposal, observation.input);
	assert.throws(() => assertProposal(proposal, { ...observation.input, content: "different" }), /arguments changed/);
	writeFileSync(file, "user's later edit");
	assert.throws(() => assertProposal(proposal), /file changed/);
	assert.equal(readFileSync(file, "utf8"), "user's later edit");
});
