import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { createAgentSession, DefaultResourceLoader, SessionManager, SettingsManager, type ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import { contractModel } from "./fixtures/contract-model.ts";

// v41 reports permission-request IDs, not originating tool-call IDs. It cannot supply the required refusal contract.
for (const pairFirst of [false, true]) for (const policy of ["ask", "allow", "deny", "yolo", "none"] as const) {
	test(`real Pi leaves uncorrelated permission effects unavailable: ${policy}, Pair first=${pairFirst}`, { timeout: 20000 }, async (t) => {
		const cwd = mkdtempSync(join(tmpdir(), "pair-permission-runtime-"));
		const agentDir = join(cwd, "agent");
		const env = { PI_PAIR_EDITOR: undefined, PI_CODING_AGENT_DIR: agentDir, PI_SUBAGENT_PARENT_SESSION: undefined };
		const previous = Object.keys(env).map((key) => process.env[key]);
		for (const [key, value] of Object.entries(env)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
		t.after(() => { Object.keys(env).forEach((key, i) => { if (previous[i] === undefined) delete process.env[key]; else process.env[key] = previous[i]; }); rmSync(cwd, { recursive: true, force: true }); });
		const dir = join(agentDir, "extensions/pi-permission-system"); mkdirSync(dir, { recursive: true });
		writeFileSync(join(dir, "config.json"), JSON.stringify({ permissionReviewLog: false, yoloMode: policy === "yolo",
			permission: { "*": "allow", path_read: "allow", path_write: "allow", edit: policy === "yolo" ? "ask" : policy,
				write: policy === "yolo" ? "ask" : policy } }));
		const pairPath = fileURLToPath(new URL("../src/index.ts", import.meta.url));
		const permissionPath = fileURLToPath(new URL("../node_modules/@gotgenes/pi-permission-system", import.meta.url));
		const paths = policy === "none" ? [pairPath] : pairFirst ? [pairPath, permissionPath] : [permissionPath, pairPath];
		const manager = SessionManager.inMemory(cwd);
		manager.appendCustomEntry("pi-pair", { pair: true, activity: "pairing", loose: {
			driver: "model", assistance: "solution", checkpoint: "after_slice", learning: "off", testing: { tests: "asked", running: "never" },
		} });
		const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, retry: { enabled: false } });
		let script: any[][] = [[{ type: "toolCall", id: "write", name: "write", arguments: { path: "a.txt", content: "after\n" } }],
			[{ type: "toolCall", id: "read", name: "read", arguments: { path: "a.txt" } }]];
		const loader = new DefaultResourceLoader({ cwd, agentDir, settingsManager, noExtensions: true, noSkills: true,
			noPromptTemplates: true, noThemes: true, agentsFilesOverride: () => ({ agentsFiles: [] }), additionalExtensionPaths: paths,
			extensionFactories: [(pi) => contractModel(pi, () => script.shift() ?? [{ type: "text", text: "Finished." }])] });
		await loader.reload();
		assert.deepEqual(loader.getExtensions().errors, []);
		const { session } = await createAgentSession({ cwd, agentDir, resourceLoader: loader, settingsManager, sessionManager: manager, thinkingLevel: "off" });
		t.after(() => session.dispose());
		await session.setModel(session.modelRuntime.getModels("pair-fixture").find((model) => model.id === "fixture")!);
		let dialogs = 0;
		const errors: unknown[] = [];
		await session.bindExtensions({ mode: "rpc", onError: (error) => errors.push(error), uiContext: {
			setStatus() {}, setWidget() {}, notify() {}, input: async () => undefined,
			select: async () => { dialogs++; return undefined; }, confirm: async () => { dialogs++; return false; },
		} as unknown as ExtensionUIContext });
		writeFileSync(join(cwd, "a.txt"), "before\n");
		await session.prompt("Change a.txt.");
		assert.equal(readFileSync(join(cwd, "a.txt"), "utf8"), policy === "none" ? "after\n" : "before\n");
		const result = (id: string) => session.messages.find((message: any) => message.role === "toolResult" && message.toolCallId === id) as any;
		assert.equal(result("write").isError, policy !== "none");
		assert.equal(result("read").isError, false);
		assert.equal(dialogs, 0, "Pair neither synthesizes approval nor tries an unsupported gated effect");
		assert.deepEqual(errors, []);
	});
}
