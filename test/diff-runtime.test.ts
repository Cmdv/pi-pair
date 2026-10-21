import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createAgentSession, DefaultResourceLoader, SessionManager, SettingsManager, type ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import { listenBridge } from "../protocol/bridge.ts";
import { checkDiff, type Diff } from "../protocol/diff.ts";
import pair from "../src/index.ts";
import { loadSpec } from "../src/proposals.ts";
import { stateFile, writeState } from "../src/state.ts";
import { contractModel } from "./fixtures/contract-model.ts";
import { seedSpec } from "./fixtures/spec.ts";

const tick = () => new Promise((resolve) => setTimeout(resolve, 20));
test("real Pi sends only full completed reviews, preserves attribution and cancels stale presentation", { timeout: 20000 }, async (t) => {
	const cwd = realpathSync.native(mkdtempSync(join(tmpdir(), "pair-review-runtime-")));
	t.after(() => rmSync(cwd, { recursive: true, force: true }));
	const payloads: Diff[] = [], notices: string[] = [], errors: unknown[] = [];
	let mode: "ok" | "fail" | "hold" = "ok", aborted = false;
	const bridge = await listenBridge({ root: cwd, editor: "diff fixture", methods: {
		buffer_state: async (args: any) => ({ ok: true, buffers: args.paths.map((path: string) => ({ path, open: false, modified: false })) }),
		diff: async (args, owner) => {
			payloads.push(checkDiff(args));
			if (mode === "fail") return { ok: false, error: "Display failed" };
			if (mode === "hold") await new Promise<void>((resolve) => owner.signal.addEventListener("abort", () => { aborted = true; resolve(); }, { once: true }));
			return { ok: true };
		},
	} });
	t.after(() => bridge.dispose());
	const keys = ["PI_PAIR_BRIDGE_ENDPOINT", "PI_PAIR_BRIDGE_TOKEN", "PI_PAIR_EDITOR"], previous = keys.map((key) => process.env[key]);
	t.after(() => keys.forEach((key, i) => { if (previous[i] === undefined) delete process.env[key]; else process.env[key] = previous[i]; }));
	process.env.PI_PAIR_BRIDGE_ENDPOINT = bridge.endpoint; process.env.PI_PAIR_BRIDGE_TOKEN = bridge.token; delete process.env.PI_PAIR_EDITOR;
	const spec = join(cwd, ".pi/pi-pair/specs/flow.md");
	mkdirSync(join(cwd, ".pi/pi-pair/specs"), { recursive: true });
	seedSpec(spec, "# Flow\n\n## Goal\nReview.\n\n## 1: Diffs\n### Task\nReview changes.\n### Proposed solution\nShow the changes.\n");
	writeState(stateFile(spec), { ...loadSpec(spec).state, specAgreed: true,
		profile: { driver: "model", assistance: "solution", checkpoint: "after_slice", learning: "off", testing: { tests: "asked", running: "never" } },
		tasks: { "1": "agreed" } });
	const file = join(cwd, "a.txt"); writeFileSync(file, "initial\r\n");
	const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, retry: { enabled: false } }), agentDir = join(cwd, "agent");
	let script: any[][] = [], modelCalls = 0, id = 0;
	const call = (name: string, args: object) => ({ type: "toolCall", id: `call-${++id}`, name, arguments: args });
	const report = (review = true) => call("pair_report", { task: "1", status: "implemented", summary: "Fixture changes.", review });
	const write = (content: string) => call("write", { path: "a.txt", content });
	const resourceLoader = new DefaultResourceLoader({ cwd, agentDir, settingsManager, noExtensions: true, noSkills: true,
		noPromptTemplates: true, noThemes: true, agentsFilesOverride: () => ({ agentsFiles: [] }), extensionFactories: [(pi) => {
			pair(pi); contractModel(pi, async () => { modelCalls++; return script.shift() ?? [{ type: "text", text: "Finished." }]; });
		}] });
	await resourceLoader.reload();
	const { session } = await createAgentSession({ cwd, agentDir, resourceLoader, settingsManager, sessionManager: SessionManager.inMemory(cwd), thinkingLevel: "off" });
	t.after(() => session.dispose());
	await session.setModel(session.modelRuntime.getModels("pair-fixture").find((m) => m.id === "fixture")!);
	await session.bindExtensions({ mode: "tui", onError: (error) => errors.push(error), uiContext: {
		setStatus() {}, setWidget() {}, notify(message: string) { notices.push(message); }, input: async () => undefined,
		select: async () => undefined, custom: async () => undefined,
	} as unknown as ExtensionUIContext });
	await tick(); await session.prompt("/pair flow");
	const run = async (text: string, calls: any[][]) => { script = calls; await session.prompt(text); await tick(); };
	await run("No effective change.", [[write("initial\r\n")], [report()]]);
	assert.equal(payloads.length, 0);
	await run("Make an interim change.", [[write("model one\r\n")]]);
	assert.equal(payloads.length, 0, "deferred task work does not open a review");
	writeFileSync(file, "user's intervening edit\n");
	await run("Make the next change.", [[write("model two")]]);
	writeFileSync(file, "user's later edit\n");
	await run("Present the completed task.", [[report()]]);
	assert.equal(payloads.length, 1);
	const shown = payloads[0]; assert.equal(shown.phase, "review");
	assert.deepEqual(shown.files.map(({ requests, ...file }) => file), [
		{ path: "a.txt", before: "initial\r\n", after: "model one\r\n", changedSince: true },
		{ path: "a.txt", before: "user's intervening edit\n", after: "model two", changedSince: true },
	]);
	assert.equal(shown.files[0].requests?.length, 2, "contiguous evidence also retains the earlier no-op write's request id");
	assert.equal(shown.files[1].requests?.length, 1);
	assert.notDeepEqual(shown.files[0].requests, shown.files[1].requests);
	assert.equal(readFileSync(file, "utf8"), "user's later edit\n", "review never mutates source");
	await run("Return only a brief update.", [[report(false)]]);
	assert.equal(payloads.length, 1, "brief hand-back stays brief");
	mode = "fail";
	await run("Show the review again.", [[report()]]);
	assert.ok(notices.some((notice) => /Editor review unavailable.*Display failed/.test(notice)));
	mode = "hold";
	await run("Present a held review.", [[report()]]);
	await run("A new user request supersedes that presentation.", []);
	assert.ok(aborted, "new work cancels the in-flight editor request");
	const calls = modelCalls; await tick();
	assert.equal(modelCalls, calls, "presentation starts no follow-up model turn");
	assert.equal(loadSpec(spec).state.tasks["1"], "agreed");
	assert.deepEqual(errors, []);
});
