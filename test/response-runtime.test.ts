import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createAgentSession, DefaultResourceLoader, SessionManager, SettingsManager, type ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import pair from "../src/index.ts";
import { loadSpec } from "../src/proposals.ts";
import { stateFile, writeState } from "../src/state.ts";
import { contractModel } from "./fixtures/contract-model.ts";
import { seedSpec } from "./fixtures/spec.ts";

const CHOICES = ["Continue", "Check user changes", "Explain that differently", "Show a hint", "Enter a request…"];
const text = (message: any) => typeof message.content === "string" ? message.content
	: (message.content ?? []).filter((part: any) => part.type === "text").map((part: any) => part.text).join("\n");
const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

test("real Pi response gate leaves settlement idle and loops after explanation-only continuation, saved-edit success, error, explanation, hint and final step", { timeout: 15000 }, async (t) => {
	const cwd = mkdtempSync(join(tmpdir(), "pair-response-runtime-"));
	t.after(() => rmSync(cwd, { recursive: true, force: true }));
	const editor = process.env.PI_PAIR_EDITOR;
	delete process.env.PI_PAIR_EDITOR;
	t.after(() => { if (editor !== undefined) process.env.PI_PAIR_EDITOR = editor; });
	const spec = join(cwd, ".pi/pi-pair/specs/flow.md");
	mkdirSync(join(cwd, ".pi/pi-pair/specs"), { recursive: true });
	seedSpec(spec, "# Flow\n\n## Goal\nBound retries.\n\n" + ["Backoff", "Report"].map((name, i) =>
		`## ${i + 1}: ${name}\n### Task\nHelp with ${name}.\n### Proposed solution\nOne bounded step.\n### Done when\nChecked.\n`).join("\n"));
	writeState(stateFile(spec), { ...loadSpec(spec).state, specAgreed: true,
		profile: { driver: "human", assistance: "hints", checkpoint: "after_slice", learning: "on", testing: { tests: "asked", running: "handback" } },
		tasks: Object.fromEntries(loadSpec(spec).parsed.tasks.map((task) => [task.id, "agreed"])) });
	const state = readFileSync(stateFile(spec), "utf8");
	const source = join(cwd, "retry.txt");
	writeFileSync(source, "unbounded\n");
	const calls: any[][] = [], errors: unknown[] = [], drafts: string[] = [];
	let result = "First bounded guidance.", lastRequest = "";
	const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, retry: { enabled: false } });
	const agentDir = join(cwd, "agent");
	const resourceLoader = new DefaultResourceLoader({ cwd, agentDir, settingsManager, noExtensions: true, noSkills: true,
		noPromptTemplates: true, noThemes: true, agentsFilesOverride: () => ({ agentsFiles: [] }), extensionFactories: [(pi) => {
			pair(pi);
			contractModel(pi, async (messages) => {
				calls.push(structuredClone(messages));
				const contract = messages.map(text).findLast((value) => value.startsWith("Pair request contract\n"))!;
				const request = contract.match(/^Request (\d+);/m)![1];
				if (request === lastRequest) return [{ type: "text", text: result }];
				lastRequest = request;
				const call = (name: string, args: object) => ({ type: "toolCall", id: `${name}-${request}`, name, arguments: args });
				return [call("read", { path: "retry.txt" }), ...(contract.includes("guidance-only response") ? [
					call("write", { path: "retry.txt", content: "Auto-fixed" }),
					call("pair_report", { task: "1", status: "implemented", summary: "Do not accept this." }),
					call("pair_write", { kind: "tasks", names: ["Unasked task"] }),
				] : [])];
			});
		}] });
	await resourceLoader.reload();
	const { session } = await createAgentSession({ cwd, agentDir, resourceLoader, settingsManager,
		sessionManager: SessionManager.inMemory(cwd), thinkingLevel: "off" });
	t.after(() => session.dispose());
	await session.setModel(session.modelRuntime.getModels("pair-fixture").find((model) => model.id === "fixture")!);
	let choose: ((choice?: string) => void) | undefined;
	let shown = 0;
	await session.bindExtensions({ mode: "rpc", onError: (error) => errors.push(error), uiContext: {
		setStatus() {}, setWidget() {}, notify() {}, setEditorText(value: string) { drafts.push(value); },
		input: async () => undefined,
		select: async (title: string, options: string[], opts?: { signal?: AbortSignal }) => {
			if (!title.startsWith("Pair › Learn › Respond")) return undefined;
			assert.deepEqual(options, CHOICES);
			assert.equal(session.isIdle, true, "a chooser must not hold settlement busy");
			shown++;
			return new Promise<string | undefined>((resolve) => {
				choose = (choice) => { opts?.signal?.removeEventListener("abort", cancel); choose = undefined; resolve(choice); };
				const cancel = () => choose?.();
				opts?.signal?.addEventListener("abort", cancel, { once: true });
			});
		},
	} as unknown as ExtensionUIContext });
	const waitForGate = async (count: number) => {
		for (let i = 0; i < 100 && (shown < count || !choose); i++) await tick();
		assert.equal(shown, count);
		assert.ok(choose);
		await session.waitForIdle();
	};
	await session.prompt("/pair flow");
	assert.equal(calls.length, 0);
	await session.prompt("/pair:exit"); // Retired syntax is refused, never sent to the model or treated as Exit.
	assert.equal(calls.length, 0);
	await session.prompt("Guide me through task one.");
	await waitForGate(1);
	const initial = calls.length;
	await tick();
	assert.equal(calls.length, initial);

	for (const [i, label, saved, feedback] of [
		[2, CHOICES[0], "unbounded\n", "Next explanation-only step; no edit needed."],
		[3, CHOICES[1], "bounded\n", "Correct; next bounded step in task one."],
		[4, CHOICES[1], "incorrect\n", "The bound is wrong; stay on this step."],
		[5, CHOICES[2], "incorrect\n", "The latest finding, explained differently."],
		[6, CHOICES[3], "incorrect\n", "A smaller hint for that finding."],
		[7, CHOICES[1], "final\n", "No further step in this task. You decide completion."],
	] as const) {
		writeFileSync(source, saved);
		result = feedback;
		const before: number = calls.length;
		choose!(label);
		await waitForGate(i);
		assert.equal(calls.length, before + 2, "one request plus its read/tool continuation");
		assert.equal(readFileSync(source, "utf8"), saved, "guidance never auto-fixes");
		assert.ok(session.messages.some((message) => text(message) === feedback));
		const contract = calls.at(-1)!.map(text).findLast((value) => value.startsWith("Pair request contract\n"))!;
		assert.match(contract, /Task: 1: Backoff/);
		assert.match(contract, /Original scope: Guide me through task one/);
		assert.doesNotMatch(contract, /Task: 2:/);
		if (label === "Continue") {
			assert.match(contract, /Continue from the latest explanation/);
			assert.doesNotMatch(contract, /No saved change|No saved user-code context|could not be checked/);
		}
		assert.equal(readFileSync(stateFile(spec), "utf8"), state, "approval and completion are developer-owned");
	}
	const denied = session.messages.filter((message: any) => message.role === "toolResult" && /^(write|pair_report|pair_write)-/.test(message.toolCallId)) as any[];
	assert.equal(denied.length, 18);
	assert.ok(denied.every((message) => message.isError));
	const before = calls.length;
	choose!(); // Esc: no request; the Respond control can reopen the same pending gate.
	await tick();
	const reopen = session.prompt("/pair --control respond");
	await waitForGate(8);
	assert.equal(calls.length, before);
	choose!();
	await reopen;
	assert.deepEqual(drafts, []);
	assert.deepEqual(errors, []);
});
