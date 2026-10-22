import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createAgentSession, DefaultResourceLoader, SessionManager, SettingsManager, type ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import { documentMethods } from "../editors/vscode/src/documents.ts";
import { listenBridge } from "../protocol/bridge.ts";
import pair from "../src/index.ts";
import { seedPlan } from "./fixtures/shell.ts";
import { contractModel } from "./fixtures/contract-model.ts";

/** A real Pi session talking to a real bridge that answers with VS Code's own buffer checks. With an editor expected, a write that
 * cannot be checked against its unsaved buffers is refused, whatever has gone wrong: a dirty buffer, a lost connection, a bad token. */
test("real Pi terminal mode starts Pair itself and never loses expected-editor write safety", { timeout: 15000 }, async (t) => {
	for (const setup of ["working", "no-capability", "bad-token", "missing-token"] as const) await t.test(setup, async (t) => {
		const cwd = realpathSync.native(mkdtempSync(join(tmpdir(), "pair-bridge-runtime-")));
		t.after(() => rmSync(cwd, { recursive: true, force: true }));
		let hold = false, connected = 0, modelCalls = 0;
		const documents: any[] = [];
		const methods = documentMethods({ workspace: { isTrusted: true, textDocuments: documents } } as unknown as Parameters<typeof documentMethods>[0]);
		const bridge = await listenBridge({ root: cwd, editor: "fixture", onConnect: () => { connected++; }, methods: setup === "no-capability" ? {} : {
			buffer_state: async (args, owner) => {
				if (hold) bridge.dispose(); // Disappear while a guarded write is waiting.
				return methods.buffer_state(args, owner);
			},
		} });
		t.after(() => bridge.dispose());
		const env = ["PI_PAIR_BRIDGE_ENDPOINT", "PI_PAIR_BRIDGE_TOKEN", "PI_PAIR_EDITOR"];
		const previous = env.map((key) => process.env[key]);
		t.after(() => env.forEach((key, i) => { if (previous[i] === undefined) delete process.env[key]; else process.env[key] = previous[i]; }));
		process.env.PI_PAIR_BRIDGE_ENDPOINT = bridge.endpoint;
		process.env.PI_PAIR_BRIDGE_TOKEN = setup === "bad-token" ? "0".repeat(64) : bridge.token;
		if (setup === "missing-token") delete process.env.PI_PAIR_BRIDGE_TOKEN;
		delete process.env.PI_PAIR_EDITOR;
		mkdirSync(join(cwd, ".pi", "pi-pair", "specs"), { recursive: true });
		seedPlan(cwd);
		let attempt: string | undefined;
		const errors: unknown[] = [], notices: string[] = [];
		const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, retry: { enabled: false } });
		const agentDir = join(cwd, "agent");
		const resourceLoader = new DefaultResourceLoader({ cwd, agentDir, settingsManager, noExtensions: true, noSkills: true,
			noPromptTemplates: true, noThemes: true, agentsFilesOverride: () => ({ agentsFiles: [] }), extensionFactories: [(pi) => {
				pair(pi);
				contractModel(pi, async () => {
					modelCalls++;
					const file = attempt; attempt = undefined;
					return file ? [{ type: "toolCall", id: file, name: "write", arguments: { path: file, content: "Fixture" } }] : [{ type: "text", text: "Fixture finished." }];
				});
			}] });
		await resourceLoader.reload();
		const { session } = await createAgentSession({ cwd, agentDir, resourceLoader, settingsManager, sessionManager: SessionManager.inMemory(cwd), thinkingLevel: "off" });
		t.after(() => session.dispose());
		await session.setModel(session.modelRuntime.getModels("pair-fixture").find((m) => m.id === "fixture")!);
		await session.bindExtensions({ mode: "tui", onError: (error) => errors.push(error), uiContext: {
			setStatus() {}, setWidget() {}, notify(message: string) { notices.push(message); }, select: async () => undefined, input: async () => undefined, custom: async () => undefined,
		} as unknown as ExtensionUIContext });
		if (["working", "no-capability"].includes(setup)) {
			for (let i = 0; i < 100 && !(session.sessionManager.getBranch() as any[]).some((entry) => entry.customType === "pi-pair" && entry.data?.on); i++) await new Promise((resolve) => setTimeout(resolve, 10));
			assert.ok((session.sessionManager.getBranch() as any[]).some((entry) => entry.customType === "pi-pair" && entry.data?.on === true), "a fresh launch turns Pair on through its command");
			assert.equal(modelCalls, 0, "automatic Pair startup is a command, not a model request");
		}
		await session.prompt("/pair flow");
		attempt = "initial.txt";
		await session.prompt("Write a new file for this task.");
		assert.equal(existsSync(join(cwd, "initial.txt")), setup === "working");
		assert.equal(connected, ["working", "no-capability"].includes(setup) ? 1 : 0);
		if (setup === "working") {
			const file = join(cwd, "dirty.txt"); writeFileSync(file, "developer saved\n");
			const source = { uri: { scheme: "file", fsPath: file, authority: "" }, isDirty: true, isClosed: false };
			documents.push(source);
			attempt = "dirty.txt"; await session.prompt("Write while a hidden source buffer is dirty.");
			assert.equal(readFileSync(file, "utf8"), "developer saved\n");
			source.isDirty = false;
			attempt = "dirty.txt"; await session.prompt("Write once it is saved.");
			assert.equal(readFileSync(file, "utf8"), "developer saved\n", "replacing a file the model never read is refused even when it is saved");
			attempt = "fresh.txt"; await session.prompt("Write a new file once it is saved.");
			assert.equal(readFileSync(join(cwd, "fresh.txt"), "utf8"), "Fixture");
			hold = true;
			attempt = "pending.txt";
			await session.prompt("Write during disconnect.");
			assert.equal(existsSync(join(cwd, "pending.txt")), false);
			attempt = "disconnected.txt";
			await session.prompt("Write after disconnect.");
			assert.equal(existsSync(join(cwd, "disconnected.txt")), false);
			assert.ok(notices.some((notice) => /Editor disconnected.*cannot safely edit files/i.test(notice)));
		}
		if (["bad-token", "missing-token"].includes(setup)) assert.ok(notices.some((notice) => /Editor connection failed.*cannot safely edit files/i.test(notice)));
		assert.deepEqual(errors, []);
	});
});
