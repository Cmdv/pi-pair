import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { ExtensionAPI, ExtensionCommandContext, ExtensionContext, SessionStartEvent } from "@earendil-works/pi-coding-agent";
import { listenBridge } from "../protocol/bridge.ts";
import pair from "../src/index.ts";

test("a fresh connected VS Code launch opens Pair once through its command route, never on reload or over newer work", async (t) => {
	const root = realpathSync.native(mkdtempSync(join(tmpdir(), "pair-vscode-start-")));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const bridge = await listenBridge({ root, editor: "fixture" });
	t.after(() => bridge.dispose());
	const keys = ["PI_PAIR_BRIDGE_ENDPOINT", "PI_PAIR_BRIDGE_TOKEN"];
	const previous = keys.map((key) => process.env[key]);
	t.after(() => keys.forEach((key, i) => { if (previous[i] === undefined) delete process.env[key]; else process.env[key] = previous[i]; }));
	process.env.PI_PAIR_BRIDGE_ENDPOINT = bridge.endpoint;
	process.env.PI_PAIR_BRIDGE_TOKEN = bridge.token;
	const handlers = new Map<string, (...args: any[]) => any>();
	let command!: Parameters<ExtensionAPI["registerCommand"]>[1];
	const sent: unknown[][] = [];
	let tools = ["read"], savedPair = false, idle = true;
	pair({
		events: { on: () => () => {}, emit() {} },
		on(name, handler) { handlers.set(name, handler); return () => {}; },
		registerCommand(name, options) { if (name === "pair") command = options; },
		registerTool() {}, registerMessageRenderer() {},
		getActiveTools: () => tools, setActiveTools: (value) => { tools = value; },
		getAllTools: () => [{ name: "read", sourceInfo: { source: "builtin", path: "<builtin:read>" } }] as any,
		sendUserMessage(...args) { sent.push(args); }, appendEntry() {},
	} as Partial<ExtensionAPI> as ExtensionAPI);
	const ctx = {
		cwd: root, mode: "tui", hasUI: true, isIdle: () => idle,
		sessionManager: { getSessionId: () => "fixture", getBranch: () => savedPair ? [{ type: "custom", customType: "pi-pair", data: { on: true } }] : [] },
		ui: { setStatus() {}, setWidget() {}, notify() {}, select: async () => undefined },
	} as unknown as ExtensionContext;
	t.after(() => handlers.get("session_shutdown")!({}, ctx));
	const start = (reason: SessionStartEvent["reason"]) => handlers.get("session_start")!({ type: "session_start", reason }, ctx);
	const settled = () => handlers.get("before_agent_start")!({ systemPromptOptions: { selectedTools: tools } }, ctx);
	assert.equal(start("startup"), undefined, "connection and menu startup must be non-blocking");
	await settled();
	assert.deepEqual(sent, [["/pair", { expandPromptTemplates: true, deliverAs: "followUp" }]]);
	for (const reason of ["reload", "new", "resume", "fork"] as const) { start(reason); await settled(); }
	assert.equal(sent.length, 1);
	savedPair = true; start("startup"); await settled();
	assert.equal(sent.length, 1, "restored Pair state is not replaced");
	savedPair = false; idle = false; start("startup"); await settled();
	assert.equal(sent.length, 1, "busy work is not steered or queued over");
	idle = true; start("startup");
	await command.handler("", ctx as ExtensionCommandContext);
	await settled();
	assert.equal(sent.length, 1, "a user choice made during connection wins");
	process.env.PI_PAIR_BRIDGE_TOKEN = "0".repeat(64);
	start("startup"); await settled();
	assert.equal(sent.length, 1, "failed authentication never opens Pair or submits a prompt");
});
