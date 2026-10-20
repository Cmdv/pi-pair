import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createAgentSession, DefaultResourceLoader, SessionManager, SettingsManager, type ExtensionAPI, type ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import { listenBridge } from "../protocol/bridge.ts";
import pair from "../src/index.ts";
import { contractModel } from "./fixtures/contract-model.ts";

test("real Pi note replies are ordinary scoped user requests and refuse a held permission without touching its answer or draft", { timeout: 15000 }, async (t) => {
	const cwd = realpathSync.native(mkdtempSync(join(tmpdir(), "pair-note-runtime-"))); t.after(() => rmSync(cwd, { recursive: true, force: true }));
	writeFileSync(join(cwd, "a.ts"), "saved source\n");
	let owner = "", enabled = false, api!: ExtensionAPI;
	const bridge = await listenBridge({ root: cwd, editor: "fixture", noteReplies: true, onConnect: (value) => owner = value.id, onRepliesReady: () => enabled = true });
	t.after(() => bridge.dispose());
	const keys = ["PI_PAIR_BRIDGE_ENDPOINT", "PI_PAIR_BRIDGE_TOKEN", "PI_PAIR_EDITOR"], previous = keys.map((key) => process.env[key]);
	process.env.PI_PAIR_BRIDGE_ENDPOINT = bridge.endpoint; process.env.PI_PAIR_BRIDGE_TOKEN = bridge.token; delete process.env.PI_PAIR_EDITOR;
	t.after(() => keys.forEach((key, i) => { if (previous[i] === undefined) delete process.env[key]; else process.env[key] = previous[i]; }));
	const agentDir = join(cwd, "agent"); mkdirSync(agentDir);
	let calls = 0, hold = false, answer: ((value: boolean) => void) | undefined, editorWrites = 0;
	const messages: any[][] = [], errors: unknown[] = [];
	const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, retry: { enabled: false } });
	const resources = new DefaultResourceLoader({ cwd, agentDir, settingsManager, noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true,
		agentsFilesOverride: () => ({ agentsFiles: [] }), extensionFactories: [(pi) => {
			api = pi; pair(pi);
			pi.on("tool_call", async (event, ctx) => { if (event.toolName === "read" && !await ctx.ui.confirm("Fixture permission", "Read a.ts?")) return { block: true, reason: "Denied" }; });
			contractModel(pi, async (context) => {
				calls++; messages.push(context);
				if (hold) { hold = false; return [{ type: "toolCall", id: "held-read", name: "read", arguments: { path: "a.ts" } }]; }
				return [{ type: "text", text: "Fixture reply." }];
			});
		}] });
	await resources.reload();
	const { session } = await createAgentSession({ cwd, agentDir, resourceLoader: resources, settingsManager, sessionManager: SessionManager.inMemory(cwd), thinkingLevel: "off" });
	t.after(() => session.dispose());
	await session.setModel(session.modelRuntime.getModels("pair-fixture").find((model) => model.id === "fixture")!);
	await session.bindExtensions({ mode: "tui", onError: (error) => errors.push(error), uiContext: {
		setStatus() {}, setWidget() {}, notify() {}, select: async () => undefined, custom: async () => undefined,
		getEditorText: () => "unsent terminal draft", setEditorText: () => { editorWrites++; },
		confirm: async () => new Promise<boolean>((resolve) => answer = resolve),
	} as unknown as ExtensionUIContext });
	for (let i = 0; i < 100 && !enabled; i++) await new Promise((resolve) => setTimeout(resolve, 10));
	assert.equal(enabled, true);
	api.appendEntry("pi-pair-annotation", { id: "note", kind: "note", path: "a.ts", start_line: 1, end_line: 1, note: "Explain this" });
	const prepared = await bridge.noteReply(owner, { phase: "prepare", note: "note" }); assert.equal(prepared.ok, true);
	const submit = { phase: "submit" as const, note: "note", token: (prepared as { token: string }).token, text: "Explain the current range.", context: { path: "a.ts", start_line: 1, end_line: 1, text: "user attached unsaved source", unsaved: true } };
	assert.deepEqual(await bridge.noteReply(owner, submit), { ok: true });
	for (let i = 0; i < 100 && !calls; i++) await new Promise((resolve) => setTimeout(resolve, 10));
	assert.equal(calls, 1);
	assert.deepEqual(await bridge.noteReply(owner, submit), { ok: true }); assert.equal(calls, 1);
	assert.match(JSON.stringify(messages[0]), /UNSAVED/); assert.match(JSON.stringify(messages[0]), /user attached unsaved source/);
	const stale = await bridge.noteReply(owner, { phase: "prepare", note: "note" }); assert.equal(stale.ok, true);
	hold = true;
	const work = session.prompt("Hold the fixture read permission.");
	for (let i = 0; i < 100 && !answer; i++) await new Promise((resolve) => setTimeout(resolve, 10));
	assert.ok(answer); const before = calls;
	assert.equal((await bridge.noteReply(owner, { phase: "prepare", note: "note" })).ok, false);
	assert.equal((await bridge.noteReply(owner, { ...submit, token: (stale as { token: string }).token })).ok, false);
	assert.equal(calls, before); assert.equal(editorWrites, 0, "neither reply path edits the terminal composer");
	answer(true); await work;
	assert.equal((await bridge.noteReply(owner, { ...submit, token: (stale as { token: string }).token })).ok, false, "a new user request invalidates a composed reply even after work finishes");
	assert.deepEqual(errors, []);
});
