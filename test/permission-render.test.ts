import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as store from "../src/core/store.ts";
import { call, harness, until } from "./fixtures/shell.ts";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function reviewing(t: TestContext) {
	const h = await harness(t, { editor: true, permissionConfig: { permission: { "*": "allow" }, yoloMode: false, reviewEdits: true } });
	store.saveWork(h.cwd, "plan:flow", { ...h.work(), history: Array.from({ length: 100 }, (_, i) => ({
		id: `render-${i}`, time: i, channel: "work" as const, task: "1", kind: "message" as const, who: i % 2 ? "Model" as const : "You" as const,
		text: `Reasoning ${i}. ` + "A saved conversation stays readable behind the native permission prompt. ".repeat(4),
	})) });
	h.state.script = [[call("review-render", "edit", { path: "a.txt", oldText: "before", newText: "after" })]];
	const pending = h.session.prompt("Replace before with after in a.txt.");
	await until(() => h.dialogText().includes("⚠ asking"), "native permission dialog");
	return { h, async close() { h.finishDialog(); await pending; await h.turn(); } };
}

test("native permission dialogs retain the Pair underlay across loader renders and animation ticks", async (t) => {
	const { h, close } = await reviewing(t);
	try {
		const first = h.pair!.render(130);
		assert.strictEqual(h.pair!.render(130), first, "a loader redraw must not rebuild the background page");
		const requests = h.state.renders;
		await sleep(300); // More than two Pair animation ticks, while Pi's native loader keeps running.
		assert.ok(h.state.renders > requests, "the native loader still owns its redraws");
		assert.strictEqual(h.pair!.render(130), first, "Pair's hidden animation must not invalidate the native dialog underlay");
		assert.match(h.dialogText(), /⚠ asking/);
		assert.equal(h.read("a.txt"), "before\n");
	} finally { await close(); }
	assert.equal(h.result("review-render").isError, true, "closing without approval remains a refusal");
	assert.equal(h.read("a.txt"), "before\n");
	const phases = readFileSync(join(h.agentDir, "extensions/pi-pair/logs/pi-pair-review.jsonl"), "utf8").trim().split("\n")
		.map((line) => JSON.parse(line)).filter((event) => event.call === "review-render" && event.phase);
	assert.deepEqual(phases.map((event) => event.phase), ["preview:start", "preview:end", "prompt:rendered", "preview:closing", "preview:closed"], "first paint is logged once, not once per native loader redraw");
	for (const event of phases) {
		assert.equal(event.tool, "edit"); assert.equal(event.session, h.session.sessionId);
		assert.ok(Object.keys(event).every((key) => ["time", "call", "tool", "session", "phase", "elapsedMs", "shown"].includes(key)), "timings add no tool input, source, or terminal data");
		if ("elapsedMs" in event) assert.ok(Number.isFinite(event.elapsedMs) && event.elapsedMs >= 0);
	}
	h.key("k");
	assert.match(h.text(), /Keys/, "Pair navigation resumes after the native dialog closes");
	assert.deepEqual(h.errors, []);
});

test("a native dialog's cached underlay still follows width and external saved-history changes", async (t) => {
	const { h, close } = await reviewing(t);
	try {
		const first = h.pair!.render(130), narrow = h.pair!.render(80);
		assert.notStrictEqual(narrow, first);
		assert.strictEqual(h.pair!.render(80), narrow);
		const work = h.work();
		store.saveWork(h.cwd, "plan:flow", { ...work, history: [...work.history!, {
			id: "external-render", time: Date.now(), channel: "work", task: "1", kind: "message", who: "You", text: "Externally saved discussion remains visible.",
		}] });
		const changed = h.pair!.render(80);
		assert.notStrictEqual(changed, narrow, "stat-validated work changes invalidate the cache without a UI event");
		assert.match(changed.map(stripTerminalSequences).join("\n"), /Externally saved discussion/);
		assert.strictEqual(h.pair!.render(80), changed);
		assert.match(h.dialogText(), /⚠ asking/, "background updates do not replace the native prompt");
	} finally { await close(); }
	assert.deepEqual(h.errors, []);
});
