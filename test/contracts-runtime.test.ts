import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createAgentSession, DefaultResourceLoader, SessionManager, SettingsManager, type ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import pair from "../src/index.ts";
import { loadSpec } from "../src/proposals.ts";
import { contractModel } from "./fixtures/contract-model.ts";

const text = (message: any) => typeof message.content === "string" ? message.content : (message.content ?? []).filter((p: any) => p.type === "text").map((p: any) => p.text).join("\n");
const contracts = (messages: any[]) => messages.map(text).filter((content) => content.includes("Pair Spec turn contract\n"));

test("real Pi carries one live contract, blocks effects, writes only through pair_write and stops cleanly", async (t) => {
	const cwd = mkdtempSync(join(tmpdir(), "pair-contract-runtime-"));
	t.after(() => rmSync(cwd, { recursive: true, force: true }));
	// No editor here: an inherited PI_PAIR_EDITOR (e.g. running inside Emacs) would rightly refuse every write.
	const editor = process.env.PI_PAIR_EDITOR;
	delete process.env.PI_PAIR_EDITOR;
	t.after(() => { if (editor !== undefined) process.env.PI_PAIR_EDITOR = editor; });
	const agentDir = join(cwd, "agent");
	const spec = join(cwd, ".pi/pi-pair/specs/runtime.md");
	const requests: any[][] = [];
	const errors: unknown[] = [];
	const notices: string[] = [];
	let attempt: any[] | undefined;
	let respond: (messages: any[], signal?: AbortSignal) => Promise<any[]> = async () => [{ type: "text", text: "Fixture response." }];
	const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, retry: { enabled: false } });
	const resourceLoader = new DefaultResourceLoader({ cwd, agentDir, settingsManager, noExtensions: true, noSkills: true,
		noPromptTemplates: true, noThemes: true, agentsFilesOverride: () => ({ agentsFiles: [] }), extensionFactories: [(pi) => {
			pair(pi);
			contractModel(pi, async (messages, signal) => {
				requests.push(structuredClone(messages));
				const once = attempt;
				attempt = undefined;
				return once ?? respond(messages, signal);
			});
		}] });
	await resourceLoader.reload();
	const { session } = await createAgentSession({ cwd, agentDir, resourceLoader, settingsManager,
		sessionManager: SessionManager.inMemory(cwd), thinkingLevel: "off", tools: ["read", "write", "edit", "bash", "grep", "find", "ls", "pair_write", "pair_ask"] });
	t.after(() => session.dispose());
	const model = session.modelRuntime.getModels("pair-fixture").find((m) => m.id === "fixture");
	assert.ok(model);
	await session.setModel(model);
	await session.bindExtensions({ mode: "rpc", onError: (error) => errors.push(error), uiContext: {
		setStatus() {}, notify: (message: string) => { notices.push(message); }, select: async () => undefined,
		input: async (title: string) => title === "Pair › Start work" ? "Break it down." : undefined,
	} as unknown as ExtensionUIContext });

	await session.prompt("/pair runtime");
	assert.equal(requests.length, 0); // Choosing a spec costs nothing.
	await session.prompt("Original CAPS, untouched?!");
	assert.equal(requests.length, 1);
	assert.ok(requests[0].some((m) => m.role === "user" && text(m) === "Original CAPS, untouched?!"));
	assert.equal(contracts(requests[0]).length, 1);
	assert.match(contracts(requests[0])[0], /"phase": "outline"/);
	assert.ok(session.messages.some((m) => m.role === "custom" && m.customType === "pi-pair-contract" && m.display === false));

	attempt = [{ type: "toolCall", id: "forbidden-write", name: "write", arguments: { path: "forbidden.txt", content: "Never written" } }];
	await session.prompt("Try the forbidden tool.");
	assert.equal(existsSync(join(cwd, "forbidden.txt")), false);
	assert.ok(session.messages.some((m) => m.role === "toolResult" && m.toolCallId === "forbidden-write" && m.isError));
	assert.equal(contracts(requests.at(-1)!).length, 0); // Blocked work gets the read-only lifecycle contract instead.

	// The one write that is allowed goes through code, and lands without anyone approving it.
	attempt = [{ type: "toolCall", id: "write-tasks", name: "pair_write", arguments: { kind: "tasks", goal: "Stay up.", names: ["Backoff", "Report"] } }];
	await session.prompt("/pair --control start");
	await session.waitForIdle();
	assert.match(readFileSync(spec, "utf8"), /## Goal\nStay up\.[\s\S]*## 1: Backoff[\s\S]*## 2: Report/);
	assert.equal(JSON.parse(readFileSync(join(cwd, ".pi/pi-pair/specs/runtime.state.json"), "utf8").trim()).specAgreed, false);
	assert.ok(session.messages.some((m) => m.role === "toolResult" && m.toolCallId === "write-tasks" && !m.isError));

	// Queued replies are ordinary messages; each request carries exactly one, current contract.
	let release!: () => void;
	let started!: () => void;
	const entered = new Promise<void>((resolve) => { started = resolve; });
	let first = true;
	respond = async () => {
		if (first) { first = false; started(); await new Promise<void>((resolve) => { release = resolve; }); }
		return [{ type: "text", text: "Queued fixture response." }];
	};
	const running = session.prompt("Start a bounded discussion.");
	await entered;
	await session.followUp("Follow-up original.");
	await session.steer("Steering original.");
	release();
	await running;
	for (const original of ["Follow-up original.", "Steering original."]) {
		const delivered = requests.find((messages) => {
			const users = messages.filter((m) => m.role === "user" && !text(m).includes("Pair Spec turn contract"));
			return text(users.at(-1) ?? {}) === original;
		});
		assert.ok(delivered, original);
		assert.equal(contracts(delivered).length, 1, original);
	}

	// An unreadable spec stops the conversation instead of guessing at it.
	const count = requests.length;
	writeFileSync(join(cwd, ".pi/pi-pair/specs/runtime.state.json"), "{");
	await session.prompt("Invalid state must fail closed.");
	assert.equal(requests.length, count);
	assert.ok(notices.some((notice) => /State is not valid JSON.*Nothing was sent to the model/s.test(notice)));
	assert.equal(session.messages.some((m) => m.role === "user" && text(m) === "Invalid state must fail closed."), false);

	await session.prompt("/pair --control exit");
	respond = async () => [{ type: "text", text: "Ordinary fixture response." }];
	await session.prompt("Ordinary Pi after a clean stop.");
	assert.equal(contracts(requests.at(-1)!).length, 0);
	assert.equal(session.pendingMessageCount, 0);
	assert.equal(existsSync(join(cwd, "forbidden.txt")), false);
	assert.deepEqual(errors, []);
});

test("real Pi keeps finalisation separate from conversation, agreement and code-owned ordering", async (t) => {
	const cwd = mkdtempSync(join(tmpdir(), "pair-stages-runtime-"));
	t.after(() => rmSync(cwd, { recursive: true, force: true }));
	const editor = process.env.PI_PAIR_EDITOR; delete process.env.PI_PAIR_EDITOR;
	t.after(() => { if (editor !== undefined) process.env.PI_PAIR_EDITOR = editor; });
	const agentDir = join(cwd, "agent"), file = join(cwd, ".pi/pi-pair/specs/stages.md");
	const errors: unknown[] = [], dialogs: string[] = [], toolsets: string[][] = [];
	let script: any[][] = [], picks: string[] = [], calls = 0, profileQuestions = 0;
	const call = (id: string, args: object, name = "pair_write") => ({ type: "toolCall", id, name, arguments: args });
	const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, retry: { enabled: false } });
	const resourceLoader = new DefaultResourceLoader({ cwd, agentDir, settingsManager, noExtensions: true, noSkills: true,
		noPromptTemplates: true, noThemes: true, agentsFilesOverride: () => ({ agentsFiles: [] }), extensionFactories: [(pi) => {
			pair(pi); contractModel(pi, async (_messages, _signal, tools) => { calls++; toolsets.push(tools); return script.shift() ?? [{ type: "text", text: "Waiting for the user." }]; });
		}] });
	await resourceLoader.reload();
	const { session } = await createAgentSession({ cwd, agentDir, resourceLoader, settingsManager,
		sessionManager: SessionManager.inMemory(cwd), thinkingLevel: "off" });
	t.after(() => session.dispose());
	await session.setModel(session.modelRuntime.getModels("pair-fixture").find((model) => model.id === "fixture")!);
	await session.bindExtensions({ mode: "rpc", onError: (error) => errors.push(error), uiContext: {
		setStatus() {}, setWidget() {}, setEditorText() {}, notify() {}, select: async (title: string, options: string[]) => {
			dialogs.push(title);
			if (title.includes(" › Profile\n")) {
				profileQuestions++;
				assert.equal(loadSpec(file).state.specAgreed, false);
				if (title.includes("Who writes the code?")) assert.match(title, /Task order[\s\S]*Task 1: Backoff/);
				return options[0];
			}
			const pick = picks.shift();
			if (pick) assert.ok(options.includes(pick), `${title} does not offer ${pick}`);
			return pick;
		},
	} as unknown as ExtensionUIContext });
	const idle = async () => { await session.waitForIdle(); await new Promise((resolve) => setTimeout(resolve, 20)); };
	const failed = (id: string) => session.messages.some((message) => message.role === "toolResult" && message.toolCallId === id && message.isError);
	await session.prompt("/pair stages");
	script = [[call("titles", { kind: "tasks", goal: "Bound retries.", names: ["Backoff"] })],
		[call("outline", { kind: "task", id: "1", sections: { Summary: "Bound retries.", Questions: "- [ ] Q1: Maximum?\n  - Options: Three | Five" } })],
		[call("premature", { kind: "task", id: "1", sections: { Task: "Too soon." } })]];
	await session.prompt("Discuss bounded retries."); await idle();
	assert.equal(loadSpec(file).state.tasks[1], "draft");
	assert.equal(loadSpec(file).parsed.tasks[0].sections.Task, undefined);
	assert.ok(failed("premature"));

	const beforeAnswers = calls;
	picks = ["1. Backoff · draft · 1 open question", "Answer 1 open question", "Three (recommended)"];
	await session.prompt("/pair --control tasks"); await idle();
	assert.equal(calls, beforeAnswers, "saving answers makes no model request");
	assert.equal(loadSpec(file).parsed.tasks[0].questions[0].fields.Answer, "Three");
	picks = ["1. Backoff · draft", "Prepare task brief"];
	script = [[call("forbidden-research", { path: "src/index.ts" }, "read")],
		[call("details", { kind: "task", id: "1", sections: { Task: "Use exponential backoff; stop after three failed attempts." } })]];
	const beforeCompile = calls;
	await session.prompt("/pair --control tasks"); await idle();
	assert.ok(failed("forbidden-research"));
	assert.equal(calls, beforeCompile + 2, "compilation stops after the brief is saved");
	assert.deepEqual(toolsets.slice(-2).map((tools) => tools.toSorted()), [["pair_read", "pair_write"], ["pair_read", "pair_write"]]);
	assert.equal(loadSpec(file).state.tasks[1], "finalised");
	assert.equal(loadSpec(file).view.agreed, 0);
	assert.ok(dialogs.some((title) => title.includes("stop after three failed attempts")), "the user reviews the final detail");

	script = [[call("patch", { kind: "task", id: "1", sections: { Task: "Use exponential backoff; stop after four failed attempts." } })]];
	await session.prompt("Use four attempts instead."); await idle();
	assert.equal(failed("patch"), false);
	assert.equal(loadSpec(file).state.tasks[1], "finalised", "a local edit needs agreement, not compilation");
	assert.match(loadSpec(file).text, /stop after four failed attempts/);
	assert.equal(loadSpec(file).parsed.tasks[0].sections["Proposed solution"], undefined);
	const before = calls;
	picks = ["1. Backoff · ready for review", "Approve task"];
	await session.prompt("/pair --control tasks");
	assert.equal(loadSpec(file).state.tasks[1], "agreed");
	assert.equal(loadSpec(file).view.approvable, true);
	assert.equal(loadSpec(file).state.orderChosen, false);
	assert.equal(calls, before, "task approval makes no model call");
	picks = ["Approve spec & start pairing…"];
	script = [[call("suggest-order", { kind: "order", ids: ["1"] })]];
	await session.prompt("/pair --control tasks"); await idle();
	for (let i = 0; i < 100 && calls < before + 2; i++) await new Promise((resolve) => setTimeout(resolve, 10));
	await session.waitForIdle();
	assert.equal(profileQuestions, 3);
	assert.equal(loadSpec(file).view.ready, true);
	assert.equal(calls, before + 2, "one model order suggestion, followed by the first implementation request");
	assert.deepEqual(errors, []);
});
