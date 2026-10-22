import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createAgentSession, DefaultResourceLoader, SessionManager, SettingsManager, type ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import { listenBridge } from "../protocol/bridge.ts";
import pair from "../src/index.ts";
import { loadSpec } from "../src/proposals.ts";
import { stateFile, writeState } from "../src/state.ts";
import { contractModel } from "./fixtures/contract-model.ts";
import { seedSpec } from "./fixtures/spec.ts";
import { documentMethods } from "../editors/vscode/src/documents.ts";
import { KeybindingsManager, TUI_KEYBINDINGS } from "@earendil-works/pi-tui";

test("real Pi terminal mode negotiates off-terminal and never loses expected-editor write safety", { timeout: 15000 }, async (t) => {
	for (const setup of ["working", "no-capability", "bad-token", "missing-token"] as const) await t.test(setup, async (t) => {
		const cwd = realpathSync.native(mkdtempSync(join(tmpdir(), "pair-bridge-runtime-")));
		t.after(() => rmSync(cwd, { recursive: true, force: true }));
		let hold = false, connected = 0, submitProfile = false;
		const documents: any[] = [];
		const editor = { workspace: { isTrusted: true, textDocuments: documents } } as unknown as Parameters<typeof documentMethods>[0];
		const methods = documentMethods(editor);
		const bridge = await listenBridge({ root: cwd, editor: "fixture", onConnect: (owner) => {
			assert.equal(owner.root, cwd); connected++;
		}, methods: setup === "no-capability" ? {} : {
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
		const spec = join(cwd, ".pi/pi-pair/specs/flow.md");
		mkdirSync(join(cwd, ".pi/pi-pair/specs"), { recursive: true });
		seedSpec(spec, "# Flow\n\n## Goal\nConnect.\n\n## 1: Bridge\n### Task\nConnect.\n### Proposed solution\nConnect the bridge.\n");
		writeState(stateFile(spec), { ...loadSpec(spec).state, specAgreed: true,
			profile: { driver: "model", assistance: "solution", checkpoint: "after_slice", learning: "off", testing: { tests: "first", running: "each" } },
			tasks: { "1": "agreed" } });
		const agentDir = join(cwd, "agent");
		const errors: unknown[] = [], notices: string[] = [], dialogs: string[] = [];
		let attempt: string | undefined;
		let modelCalls = 0;
		const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, retry: { enabled: false } });
		const resourceLoader = new DefaultResourceLoader({ cwd, agentDir, settingsManager, noExtensions: true, noSkills: true,
			noPromptTemplates: true, noThemes: true, agentsFilesOverride: () => ({ agentsFiles: [] }), extensionFactories: [(pi) => {
				pair(pi);
				contractModel(pi, async () => {
					modelCalls++;
					const file = attempt; attempt = undefined;
					return file ? [{ type: "toolCall", id: file, name: "write", arguments: { path: file, content: "Fixture" } }]
						: [{ type: "text", text: "Fixture finished." }];
				});
			}] });
		await resourceLoader.reload();
		const { session } = await createAgentSession({ cwd, agentDir, resourceLoader, settingsManager,
			sessionManager: SessionManager.inMemory(cwd), thinkingLevel: "off" });
		t.after(() => session.dispose());
		await session.setModel(session.modelRuntime.getModels("pair-fixture").find((m) => m.id === "fixture")!);
		await session.bindExtensions({ mode: "tui", onError: (error) => errors.push(error), uiContext: {
			setStatus() {}, setWidget() {}, notify(message: string) { notices.push(message); },
			input: async (title: string) => { dialogs.push(title); return title === "Pair › Start work" ? "Write the requested file after checking saved buffers." : undefined; },
			select: async (title: string) => { dialogs.push(title); return undefined; },
			custom: async (factory: any) => {
				dialogs.push("custom-menu");
				if (!submitProfile) return undefined;
				submitProfile = false;
				return new Promise((resolve) => {
					const theme = { fg: (_color: string, text: string) => text, bg: (_color: string, text: string) => text, bold: (text: string) => text };
					const component = factory({ terminal: { rows: 50, columns: 120 }, requestRender() {} }, theme, new KeybindingsManager(TUI_KEYBINDINGS), resolve);
					assert.match(component.render(120).join("\n"), /Task order[\s\S]*Task 1: Bridge/);
					for (let i = 0; i < 3; i++) component.handleInput("\t");
					component.handleInput("\r"); // Explicitly submit the saved profile before starting work.
				});
			},
		} as unknown as ExtensionUIContext });
		if (["working", "no-capability"].includes(setup)) {
			for (let i = 0; i < 100 && !dialogs.includes("custom-menu"); i++) await new Promise((resolve) => setTimeout(resolve, 10));
			assert.ok(dialogs.includes("custom-menu"), "a real Pi TUI session requests its custom menu without terminal input");
			assert.ok(session.sessionManager.getBranch().some((entry) => entry.type === "custom" && entry.customType === "pi-pair" && (entry.data as any)?.activity === "home"));
			assert.equal(modelCalls, 0, "automatic Pair startup is a command, not a model request");
		}
		await session.prompt("/pair flow");
		attempt = "initial.txt";
		await session.prompt("Write a new file for this task.");
		assert.equal(existsSync(join(cwd, "initial.txt")), setup === "working");
		assert.equal(connected, ["working", "no-capability"].includes(setup) ? 1 : 0);
		assert.equal(dialogs.some((title) => title.startsWith("pi-pair:v1:")), false);
		if (setup === "working") {
			const file = join(cwd, "dirty.txt"); writeFileSync(file, "developer saved\n");
			const source = { uri: { scheme: "file", fsPath: file, authority: "" }, isDirty: true, isClosed: false };
			documents.push(source);
			attempt = "dirty.txt"; await session.prompt("Write while a hidden source buffer is dirty.");
			assert.equal(readFileSync(file, "utf8"), "developer saved\n");
			source.isDirty = false;
			attempt = "dirty.txt"; await session.prompt("/pair --control start"); await session.waitForIdle();
			assert.equal(readFileSync(file, "utf8"), "Fixture");
			for (const path of [spec, stateFile(spec)]) {
				writeState(stateFile(spec), { ...loadSpec(spec).state, specAgreed: false });
				await session.prompt("/pair flow");
				const doc = { uri: { scheme: "file", fsPath: path, authority: "" }, isDirty: true, isClosed: false };
				documents.push(doc);
				submitProfile = true;
				await session.prompt("/pair --control approve");
				assert.equal(loadSpec(spec).state.specAgreed, false, "dirty spec/state prevents approval through the bridge");
				doc.isDirty = false;
				submitProfile = true;
				await session.prompt("/pair --control approve");
				assert.equal(loadSpec(spec).state.specAgreed, true, "a clean buffer permits the existing approval checks");
			}
			await session.prompt("/pair flow");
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
