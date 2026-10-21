import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { EventEmitter, once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test, type TestContext } from "node:test";
import { createAgentSessionFromServices, createAgentSessionRuntime, createAgentSessionServices, SessionManager, SettingsManager,
	type AgentSessionRuntime, type ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import { listenBridge } from "../protocol/bridge.ts";
import { checkDiff, checkDiffClose, type Diff } from "../protocol/diff.ts";
import { loadSpec } from "../src/proposals.ts";
import { stateFile, writeState } from "../src/state.ts";
import { contractModel } from "./fixtures/contract-model.ts";
import { seedSpec } from "./fixtures/spec.ts";

type Dialog = { component: { render(width: number): string[]; handleInput(key: string): void }; closed: boolean };
async function connected(t: TestContext, policy: "ask" | "allow" | "yolo" | "none" | "no-read" = "ask", pairFirst = false) {
	const sandbox = realpathSync.native(mkdtempSync(join(tmpdir(), "pair-permission-runtime-")));
	const cwd = join(sandbox, "project"), agentDir = join(sandbox, "agent"); mkdirSync(cwd);
	const events = new EventEmitter(), diffs: Diff[] = [], dialogs: Dialog[] = [], notices: string[] = [], errors: unknown[] = [], ready: string[] = [];
	let runtime: AgentSessionRuntime | undefined, script: any[][] = [], modelCalls = 0;
	const state = { holdDiff: false, dirty: false };
	const bridge = await listenBridge({ root: cwd, editor: "permission runtime fixture", onHandshake: () => events.emit("handshake"), methods: {
		buffer_state: async (args: any) => ({ ok: true, buffers: args.paths.map((path: string) => ({ path, open: state.dirty, modified: state.dirty })) }),
		diff: async (args, owner) => {
			const diff = checkDiff(args); diffs.push(diff); events.emit(diff.phase, diff);
			if (state.holdDiff) await new Promise<void>((resolve) => owner.signal.addEventListener("abort", () => {
				events.emit("display-aborted", diff.id); resolve();
			}, { once: true }));
			return { ok: true };
		},
		diff_close: async (args) => { const { id } = checkDiffClose(args); events.emit("diff-close", id); return { ok: true }; },
	} });
	const env = { PI_PAIR_BRIDGE_ENDPOINT: bridge.endpoint, PI_PAIR_BRIDGE_TOKEN: bridge.token, PI_PAIR_EDITOR: undefined,
		PI_CODING_AGENT_DIR: agentDir, PI_SUBAGENT_PARENT_SESSION: undefined };
	const previous = Object.keys(env).map((key) => process.env[key]);
	for (const [key, value] of Object.entries(env)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
	t.after(async () => {
		try { await runtime?.dispose(); } finally {
			bridge.dispose(); Object.keys(env).forEach((key, i) => { if (previous[i] === undefined) delete process.env[key]; else process.env[key] = previous[i]; });
			rmSync(sandbox, { recursive: true, force: true });
		}
	});
	const config = join(agentDir, "extensions/pi-permission-system/config.json"); mkdirSync(join(agentDir, "extensions/pi-permission-system"), { recursive: true });
	writeFileSync(config, JSON.stringify({ permissionReviewLog: false, doublePressToConfirm: false, yoloMode: policy === "yolo",
		authorizerChain: ["pi-pair"],
		permission: { "*": "allow", path_read: policy === "no-read" ? "deny" : "allow", path_write: "allow",
			edit: policy === "allow" ? "allow" : "ask", write: policy === "allow" ? "allow" : "ask" } }));
	const spec = join(cwd, ".pi/pi-pair/specs/flow.md"); mkdirSync(join(cwd, ".pi/pi-pair/specs"), { recursive: true });
	seedSpec(spec, "# Flow\n\n## Goal\nCheck pending edits.\n\n## 1: Preview\n### Task\nPreview changes.\n### Proposed solution\nPreview the changes.\n");
	writeState(stateFile(spec), { ...loadSpec(spec).state, specAgreed: true,
		profile: { driver: "model", assistance: "solution", checkpoint: "after_slice", learning: "off", testing: { tests: "asked", running: "never" } },
		tasks: { "1": "agreed" } });
	const file = join(cwd, "a.txt"); writeFileSync(file, "before\n");
	const pairPath = fileURLToPath(new URL("../src/index.ts", import.meta.url));
	const permissionPath = policy === "none" ? undefined : fileURLToPath(new URL("../node_modules/@gotgenes/pi-permission-system", import.meta.url));
	const paths = permissionPath ? (pairFirst ? [pairPath, permissionPath] : [permissionPath, pairPath]) : [pairPath];
	const seed = (manager: SessionManager) => { manager.appendCustomEntry("pi-pair", { pair: true, activity: "pairing", spec: "flow", selection: "1" }); };
	const manager = SessionManager.inMemory(cwd); seed(manager);
	const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, retry: { enabled: false } });
	runtime = await createAgentSessionRuntime(async (target) => {
		const services = await createAgentSessionServices({ cwd: target.cwd, agentDir, settingsManager, resourceLoaderOptions: {
			noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true, additionalExtensionPaths: paths,
			extensionFactories: [(pi) => {
				pi.events.on("permissions:ready", (raw) => { ready.push((raw as { sessionId: string }).sessionId); });
				contractModel(pi, () => { modelCalls++; return script.shift() ?? [{ type: "text", text: "Finished." }]; });
			}],
		} });
		assert.deepEqual(services.resourceLoader.getExtensions().errors, []);
		const created = await createAgentSessionFromServices({ services, sessionManager: target.sessionManager, sessionStartEvent: target.sessionStartEvent, thinkingLevel: "off" });
		await created.session.setModel(created.session.modelRuntime.getModels("pair-fixture").find((model) => model.id === "fixture")!);
		return { ...created, services, diagnostics: services.diagnostics };
	}, { cwd, agentDir, sessionManager: manager });
	const ui = {
		setStatus() {}, setWidget() {}, getToolsExpanded: () => false, setToolsExpanded() {},
		notify(message: string) { notices.push(message); events.emit("notice", message); },
		select: async () => undefined, input: async () => undefined,
		custom: async (factory: any) => {
			let finish!: (answer: unknown) => void;
			const result = new Promise<unknown>((resolve) => { finish = resolve; }), dialog = { component: undefined as any, closed: false };
			dialog.component = await factory({ terminal: { write() {} }, requestRender() {} }, { fg: (_color: string, text: string) => text },
				{ matches: () => false }, (answer: unknown) => { if (!dialog.closed) { dialog.closed = true; finish(answer); } });
			assert.match(dialog.component.render(100).join("\n"), /Permission Required/);
			dialogs.push(dialog); events.emit("dialog", dialog); return result;
		},
	} as unknown as ExtensionUIContext;
	const bind = async (session: AgentSessionRuntime["session"]) => session.bindExtensions({ mode: "tui", uiContext: ui, onError: (error) => errors.push(error) });
	runtime.setRebindSession(bind);
	const handshake = once(events, "handshake"); await bind(runtime.session); await handshake;
	const run = (tool: "edit" | "write", input: object) => {
		const id = randomUUID(); script = [[{ type: "toolCall", id, name: tool, arguments: input }]];
		return { id, running: runtime!.session.prompt(`Make the requested ${tool} to a.txt.`) };
	};
	const start = (tool: "edit" | "write", input: object) => {
		const dialog = once(events, "dialog"), proposal = once(events, "proposed");
		return { ...run(tool, input), shown: Promise.all([dialog, proposal]).then(([[dialog], [diff]]) => ({ dialog: dialog as Dialog, diff: diff as Extract<Diff, { phase: "proposed" }> })) };
	};
	return { runtime, file, events, dialogs, diffs, notices, errors, ready, state, seed, run, start, get modelCalls() { return modelCalls; } };
}

test("real Pi connects pending approvals to proposals across startup order, reload and session replacement", { timeout: 60000 }, async (t) => {
	for (const pairFirst of [false, true]) await t.test(pairFirst ? "Pair first" : "permissions first", async (t) => {
		const f = await connected(t, "ask", pairFirst);
		const first = f.start("edit", { path: "a.txt", edits: [{ oldText: "before", newText: "after" }] });
		const shown = await first.shown;
		assert.equal(shown.diff.call, first.id); assert.deepEqual(shown.diff.files, [{ path: "a.txt", before: "before\n", after: "after\n" }]);
		assert.match(shown.dialog.component.render(100).join("\n"), /edit/);
		assert.equal(f.dialogs.length, 1); assert.equal(shown.dialog.closed, false);
		assert.equal(readFileSync(f.file, "utf8"), "before\n"); assert.equal(f.runtime.session.isStreaming, true);
		const closed = once(f.events, "diff-close"); shown.dialog.component.handleInput("y"); await first.running;
		assert.deepEqual(await closed, [shown.diff.id]); assert.equal(readFileSync(f.file, "utf8"), "after\n");
		const denied = f.start("write", { path: "a.txt", content: "denied\n" }); const denial = await denied.shown;
		denial.dialog.component.handleInput("n"); await denied.running;
		assert.equal(readFileSync(f.file, "utf8"), "after\n"); assert.notEqual(denial.diff.id, shown.diff.id);

		const reconnected = once(f.events, "handshake"); await f.runtime.session.reload(); await reconnected;
		const stale = f.start("write", { path: "a.txt", content: "stale proposal\n" }); const staleView = await stale.shown;
		writeFileSync(f.file, "developer's newer bytes\n"); staleView.dialog.component.handleInput("y"); await stale.running;
		assert.equal(readFileSync(f.file, "utf8"), "developer's newer bytes\n");
		assert.ok(f.runtime.session.messages.some((message) => message.role === "toolResult" && message.toolCallId === stale.id && message.isError));

		f.state.holdDiff = true;
		const cancelled = f.start("write", { path: "a.txt", content: "cancelled\n" }); const cancellation = await cancelled.shown;
		const displayAborted = once(f.events, "display-aborted");
		// The unpatched package keeps its prompt open across abort, and abort awaits the held turn;
		// the human still answers the on-screen dialog, which releases both.
		const aborting = f.runtime.session.abort();
		assert.equal(cancellation.dialog.closed, false);
		cancellation.dialog.component.handleInput("n");
		await aborting; await cancelled.running;
		assert.deepEqual(await displayAborted, [cancellation.diff.id]); assert.equal(cancellation.dialog.closed, true);
		assert.equal(readFileSync(f.file, "utf8"), "developer's newer bytes\n"); f.state.holdDiff = false;

		const previousSession = f.runtime.session.sessionManager.getSessionId(), replaced = once(f.events, "handshake");
		assert.deepEqual(await f.runtime.newSession({ setup: async (manager) => f.seed(manager) }), { cancelled: false }); await replaced;
		assert.notEqual(f.runtime.session.sessionManager.getSessionId(), previousSession);
		assert.ok(f.ready.includes(f.runtime.session.sessionManager.getSessionId()));
		const fresh = f.start("write", { path: "a.txt", content: "fresh session\n" }); const freshView = await fresh.shown;
		cancellation.dialog.component.handleInput("s"); assert.equal(freshView.dialog.closed, false);
		freshView.dialog.component.handleInput("y"); await fresh.running;
		assert.equal(readFileSync(f.file, "utf8"), "fresh session\n"); assert.notEqual(freshView.diff.id, cancellation.diff.id);
		assert.equal(f.dialogs.length, 5, "exactly one admitted dialog for each actual edit/write ask");
		assert.deepEqual(f.errors, []); assert.equal(f.notices.some((notice) => /Proposed diff (?:connection )?unavailable/.test(notice)), false);
	});
});

test("real Pi keeps approval pending but refuses a proposal without existing read authority", { timeout: 20000 }, async (t) => {
	const f = await connected(t, "no-read");
	const dialog = once(f.events, "dialog"), warning = once(f.events, "notice");
	const operation = f.run("write", { path: "a.txt", content: "not approved\n" });
	const [shown] = await dialog;
	assert.match(String((await warning)[0]), /Proposed diff unavailable.*not already allowed/);
	assert.equal(shown.closed, false); assert.equal(f.runtime.session.isStreaming, true);
	assert.equal(f.diffs.length, 0); assert.equal(readFileSync(f.file, "utf8"), "before\n");
	shown.component.handleInput("n"); await operation.running;
	assert.equal(readFileSync(f.file, "utf8"), "before\n"); assert.deepEqual(f.errors, []);
});

test("real Pi adds no proposed preview or synthetic approval for no-prompt policy or an unloaded permission extension", { timeout: 45000 }, async (t) => {
	for (const policy of ["allow", "yolo", "none"] as const) await t.test(policy, async (t) => {
		const f = await connected(t, policy);
		await f.run("write", { path: "a.txt", content: "prompt-free\n" }).running;
		assert.equal(readFileSync(f.file, "utf8"), "prompt-free\n"); assert.equal(f.dialogs.length, 0);
		assert.equal(f.diffs.filter((diff) => diff.phase === "proposed").length, 0); assert.equal(f.modelCalls, 2);
		f.state.dirty = true;
		await f.run("write", { path: "a.txt", content: "must preserve dirty buffer\n" }).running;
		assert.equal(readFileSync(f.file, "utf8"), "prompt-free\n", "editor safety remains active without permission prompts");
		assert.deepEqual(f.errors, []);
	});
});
