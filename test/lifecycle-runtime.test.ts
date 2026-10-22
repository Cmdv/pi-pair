import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { createAgentSession, DefaultResourceLoader, SessionManager, SettingsManager, type ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import pair from "../src/index.ts";
import { active, authority, beginDecision, close, consume, decide } from "../src/lifecycle.ts";
import { contractModel } from "./fixtures/contract-model.ts";

const call = (id: string, name: string, args: object = {}) => ({ type: "toolCall", id, name, arguments: args });
async function fixture(t: TestContext) {
	const cwd = mkdtempSync(join(tmpdir(), "pair-lifecycle-"));
	const editor = process.env.PI_PAIR_EDITOR;
	process.env.PI_PAIR_EDITOR = "lifecycle fixture";
	t.after(() => { if (editor === undefined) delete process.env.PI_PAIR_EDITOR; else process.env.PI_PAIR_EDITOR = editor; rmSync(cwd, { recursive: true, force: true }); });
	const manager = SessionManager.inMemory(cwd);
	manager.appendCustomEntry("pi-pair", { pair: true, activity: "pairing", loose: {
		driver: "model", assistance: "solution", checkpoint: "after_slice", learning: "off", testing: { tests: "asked", running: "never" },
	} });
	const state = { dirty: false, scope: "Change a.txt only.", questions: 0, script: [] as any[][],
		buffer: async () => {}, gate: async (_name: string) => {} };
	const errors: unknown[] = [];
	const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, retry: { enabled: false } });
	const agentDir = join(cwd, "agent");
	const loader = new DefaultResourceLoader({ cwd, agentDir, settingsManager, noExtensions: true, noSkills: true,
		noPromptTemplates: true, noThemes: true, agentsFilesOverride: () => ({ agentsFiles: [] }), extensionFactories: [(pi) => {
			pair(pi);
			contractModel(pi, () => state.script.shift() ?? [{ type: "text", text: "Finished." }]);
			pi.on("tool_call", async (event) => { await state.gate(event.toolName); });
		}] });
	await loader.reload();
	const { session } = await createAgentSession({ cwd, agentDir, resourceLoader: loader, settingsManager, sessionManager: manager, thinkingLevel: "off" });
	t.after(() => session.dispose());
	await session.setModel(session.modelRuntime.getModels("pair-fixture").find((model) => model.id === "fixture")!);
	await session.bindExtensions({ mode: "rpc", onError: (error) => errors.push(error), uiContext: {
		setStatus() {}, setWidget() {}, notify() {},
		select: async (title: string) => { if (title.startsWith("Pair question")) state.questions++; return undefined; },
		input: async (title: string, body?: string) => {
			if (title === "Pair › Start work") return state.scope;
			if (title === "pi-pair:v1:handshake") return JSON.stringify({ version: 1, editor: "fixture", capabilities: ["buffer_state", "present"] });
			if (title === "pi-pair:v1:buffer_state") {
				await state.buffer();
				return JSON.stringify({ ok: true, buffers: JSON.parse(body!).paths.map((path: string) => ({ path, open: true, modified: state.dirty })) });
			}
			if (title === "pi-pair:v1:present") throw new Error("Unexpected presentation");
			return undefined;
		},
	} as unknown as ExtensionUIContext });
	writeFileSync(join(cwd, "a.txt"), "before\n");
	const run = async (...script: any[][]) => { state.script = script; await session.prompt("Change a.txt only."); };
	const result = (id: string) => session.messages.find((message: any) => message.role === "toolResult" && message.toolCallId === id) as any;
	return { cwd, session, state, errors, run, result, bytes: () => readFileSync(join(cwd, "a.txt"), "utf8") };
}

test("hand-back closes writes, dialogs and duplicate reports even within the same batch", async (t) => {
	const f = await fixture(t);
	await f.run([call("first", "write", { path: "a.txt", content: "saved\n" }),
		call("report", "pair_report", { status: "implemented", summary: "Saved; no tests run." }),
		call("late", "write", { path: "late/new.txt", content: "forbidden" }),
		call("repeat", "pair_report", { status: "implemented", summary: "Again" }),
		call("ask", "pair_ask", { questions: [{ label: "More", question: "Continue?", options: ["Yes", "No"] }] }),
		call("read", "read", { path: "a.txt" })]);
	assert.equal(f.bytes(), "saved\n");
	assert.equal(existsSync(join(f.cwd, "late")), false);
	for (const id of ["late", "repeat", "ask"]) assert.equal(f.result(id).isError, true, id);
	assert.equal(f.result("read").isError, false);
	assert.equal(f.state.questions, 0);
	assert.deepEqual(f.errors, []);
});

test("safety refusal is recorded without a model report, blocks every effect, and discussion cannot restart work", async (t) => {
	const f = await fixture(t);
	f.state.dirty = true;
	await f.run([call("dirty", "write", { path: "a.txt", content: "lost" })], [
		call("alternate", "edit", { path: "a.txt", edits: [{ oldText: "before", newText: "lost" }] }),
		call("shell", "bash", { command: "touch escaped" }),
		call("web", "web_enable"),
		call("profile", "pair_profile", { mode: "coach", reason: "Try another route" }),
		call("present", "pair_show_code", { mode: "annotate", ranges: [{ path: "a.txt", start_line: 1, note: "Do not present" }] }),
		call("read-blocked", "read", { path: "a.txt" }),
	]);
	assert.equal(f.bytes(), "before\n");
	for (const id of ["dirty", "alternate", "shell", "web", "profile", "present"]) assert.equal(f.result(id).isError, true, id);
	assert.equal(f.result("read-blocked").isError, false);
	assert.ok(f.session.sessionManager.getBranch().some((entry: any) => entry.customType === "pi-pair-trace" && entry.data.event === "request_blocked"));
	f.state.dirty = false;
	await f.run([call("chat-retry", "write", { path: "a.txt", content: "still forbidden" })]);
	assert.equal(f.result("chat-retry").isError, true);
	f.state.script = [[call("fresh", "write", { path: "a.txt", content: "fresh\n" })]];
	await f.session.prompt("/pair --control start");
	await f.session.waitForIdle();
	assert.equal(f.result("fresh").isError, false);
	assert.equal(f.bytes(), "fresh\n");
	assert.deepEqual(f.errors, []);
});

test("ordinary input errors and optional skipped questions preserve unrelated active authority", async (t) => {
	const f = await fixture(t);
	const questions = [{ label: "Optional", question: "Which explanation?", options: ["Short", "Long"] }];
	await f.run([call("bad-input", "edit", { path: "a.txt", edits: [{ oldText: "not present", newText: "unused" }] })],
		[call("skip", "pair_ask", { questions })], [call("reopen", "pair_ask", { questions })],
		[call("corrected", "edit", { path: "a.txt", edits: [{ oldText: "before", newText: "after" }] })]);
	assert.equal(f.result("bad-input").isError, true);
	assert.equal(f.result("reopen").isError, true);
	assert.equal(f.result("corrected").isError, false);
	assert.equal(f.state.questions, 1);
	assert.equal(f.bytes(), "after\n");
	assert.deepEqual(f.errors, []);
});

for (const wait of ["gate", "buffer"] as const) test(`an in-flight ${wait} wait cannot transfer a write to newer input`, async (t) => {
	const f = await fixture(t);
	let entered!: () => void, release!: () => void;
	const waiting = new Promise<void>((resolve) => { entered = resolve; });
	const hold = new Promise<void>((resolve) => { release = resolve; });
	if (wait === "gate") f.state.gate = async (name) => { if (name === "write") { entered(); await hold; } };
	else f.state.buffer = async () => { entered(); await hold; };
	const running = f.run([call("old", "write", { path: "new/old.txt", content: "forbidden" })]);
	await waiting;
	await f.session.followUp("Only explain; do not continue that edit.");
	release();
	await running;
	await f.session.waitForIdle();
	assert.equal(existsSync(join(f.cwd, "new")), false);
	assert.equal(f.result("old").isError, true);
	assert.deepEqual(f.errors, []);
});

test("workflow authorization belongs to one live action and decline leaves unrelated actions active", () => {
	const owner = authority();
	beginDecision(owner, "task:2"); decide(owner, "task:2", false);
	assert.throws(() => beginDecision(owner, "task:2"));
	assert.throws(() => consume(owner, "task:2"));
	assert.equal(active(owner), true);
	beginDecision(owner, "task:3"); decide(owner, "task:3", true); consume(owner, "task:3");
	assert.throws(() => consume(owner, "task:3"));
	beginDecision(owner, "task:4"); close(owner, "ended");
	assert.throws(() => decide(owner, "task:4", true));
	assert.equal(close(owner, "blocked"), false);
});
