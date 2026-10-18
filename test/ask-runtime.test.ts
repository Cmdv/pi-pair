import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createAgentSession, DefaultResourceLoader, SessionManager, SettingsManager, type ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import pair from "../src/index.ts";
import { loadSpec } from "../src/proposals.ts";
import { emptyState, stateFile, writeState } from "../src/state.ts";
import { contractModel } from "./fixtures/contract-model.ts";

const question = { label: "Check", question: "Authorize this check only?", options: ["Run this check", "Wait"] };
const text = (message: any) => typeof message.content === "string" ? message.content
	: (message.content ?? []).filter((part: any) => part.type === "text").map((part: any) => part.text).join("\n");

for (const surface of ["sequential", "editor"] as const) test(`real Pi ${surface} Pair decisions wait for typed answers, keep the profile and cancel on newer input`, { timeout: 15000 }, async (t) => {
	const cwd = mkdtempSync(join(tmpdir(), "pair-ask-runtime-"));
	t.after(() => rmSync(cwd, { recursive: true, force: true }));
	const editor = process.env.PI_PAIR_EDITOR;
	if (surface === "editor") process.env.PI_PAIR_EDITOR = "test";
	else delete process.env.PI_PAIR_EDITOR;
	t.after(() => { if (editor === undefined) delete process.env.PI_PAIR_EDITOR; else process.env.PI_PAIR_EDITOR = editor; });
	const spec = join(cwd, ".pi/pi-pair/specs/flow.md");
	mkdirSync(join(cwd, ".pi/pi-pair/specs"), { recursive: true });
	writeFileSync(spec, "# Flow\n\n## Goal\nStay scoped.\n\n## 1: Check\n### Task\nAsk first.\n### Proposed solution\nOne decision.\n### Done when\nAnswer stays scoped.\n");
	writeState(stateFile(spec), { ...emptyState(), specAgreed: true,
		profile: { driver: "human", assistance: "solution", checkpoint: "after_slice", learning: "off", testing: "on_request" },
		tasks: { "1": { agreedHash: loadSpec(spec).parsed.tasks[0].hash, completedHash: null } } });
	const state = readFileSync(stateFile(spec), "utf8");
	const calls: any[][] = [], errors: unknown[] = [], drafts: string[] = [], shown: string[] = [];
	let ask = true;
	const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, retry: { enabled: false } });
	const agentDir = join(cwd, "agent");
	const resourceLoader = new DefaultResourceLoader({ cwd, agentDir, settingsManager, noExtensions: true, noSkills: true,
		noPromptTemplates: true, noThemes: true, agentsFilesOverride: () => ({ agentsFiles: [] }), extensionFactories: [(pi) => {
			pair(pi);
			contractModel(pi, async (messages) => {
				calls.push(structuredClone(messages));
				if (!ask) return [{ type: "text", text: "Decision handled; waiting for user instructions." }];
				ask = false;
				return [{ type: "toolCall", id: `ask-${calls.length}`, name: "pair_ask", arguments: { questions: [question] } }];
			});
		}] });
	await resourceLoader.reload();
	const { session } = await createAgentSession({ cwd, agentDir, resourceLoader, settingsManager,
		sessionManager: SessionManager.inMemory(cwd), thinkingLevel: "off" });
	t.after(() => session.dispose());
	await session.setModel(session.modelRuntime.getModels("pair-fixture").find((model) => model.id === "fixture")!);
	let release!: (value?: string) => void, entered!: () => void, signal!: AbortSignal;
	let opened = new Promise<void>((resolve) => { entered = resolve; });
	const held = (abort?: AbortSignal) => {
		signal = abort!;
		entered();
		return new Promise<string | undefined>((resolve) => { release = resolve; }); // Deliberately return late even after abort.
	};
	await session.bindExtensions({ mode: "rpc", onError: (error) => errors.push(error), uiContext: {
		setStatus() {}, setWidget() {}, notify() {}, setEditorText(value: string) { drafts.push(value); },
		select: async (title: string, options: string[]) => {
			if (!title.startsWith("Pair question\n")) return undefined;
			shown.push(title);
			assert.deepEqual(options, ["Run this check (recommended)", "Wait", "Other…"]);
			return "Other…";
		},
		input: async (title: string, body?: string, opts?: { signal?: AbortSignal }) => {
			if (title === "pi-pair:v1:handshake") return JSON.stringify({ version: 1, editor: "fixture", capabilities: ["ask"] });
			if (title === "pi-pair:v1:ask") {
				const args = JSON.parse(body!);
				assert.equal(args.title, "Pair question");
				assert.equal(args.questions[0].question, question.question);
				shown.push(args.title + "\n" + args.questions[0].question);
				const answer = await held(opts?.signal);
				return JSON.stringify({ ok: true, answers: answer ? [{ answer, typed: true }] : [null] });
			}
			return title.startsWith("Pair question\n") ? held(opts?.signal) : undefined;
		},
	} as unknown as ExtensionUIContext });
	await session.prompt("/pair flow");
	assert.equal(calls.length, 0);
	const running = session.prompt("Ask for the missing decision.");
	await opened;
	assert.equal(calls.length, 1, "dependent work waits");
	assert.equal(shown.length, 1, "one question surface, not a duplicate chat prompt");
	release("Only this check (recommended)");
	await running;
	assert.equal(calls.length, 2, "only the ordinary tool continuation");
	const answer = session.messages.find((message: any) => message.role === "toolResult" && message.toolCallId === "ask-1")!;
	assert.match(text(answer), /Only this check \(recommended\) \(typed by the user\)/);
	assert.equal(readFileSync(stateFile(spec), "utf8"), state);

	// An explicit skip is not authorization, and causes no automatic question loop.
	ask = true;
	opened = new Promise<void>((resolve) => { entered = resolve; });
	const skipped = session.prompt("Ask for another missing decision.");
	await opened;
	release();
	await skipped;
	assert.equal(calls.length, 4);
	assert.match(text(session.messages.find((message: any) => message.role === "toolResult" && message.toolCallId === "ask-3")!), /No decision or authorization was given/);

	ask = true;
	opened = new Promise<void>((resolve) => { entered = resolve; });
	const interrupted = session.prompt("Ask before proceeding.");
	await opened;
	await session.followUp("New instructions replace the old decision.");
	assert.equal(signal.aborted, true);
	release("Do not accept this late answer");
	await interrupted;
	await session.waitForIdle();
	const stale = session.messages.find((message: any) => message.role === "toolResult" && message.toolCallId === "ask-5") as any;
	assert.equal(stale.isError, true);
	assert.match(text(stale), /No answer was accepted/);
	assert.doesNotMatch(text(stale), /Do not accept this late answer/);
	assert.equal(shown.length, 3);
	assert.equal(readFileSync(stateFile(spec), "utf8"), state);
	assert.deepEqual(drafts, []);
	assert.deepEqual(errors, []);
});
