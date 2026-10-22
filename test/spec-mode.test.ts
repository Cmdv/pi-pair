import assert from "node:assert/strict";
import fs, { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import pair from "../src/index.ts";
import { CONTRACT, WEB_TOOLS } from "../src/contracts.ts";
import { emptyState, readState, stateFile, writeState } from "../src/state.ts";
import { loadSpec } from "../src/proposals.ts";
import { profileParameters } from "../src/settings.ts";
import { seedSpec } from "./fixtures/spec.ts";
/** The spec flow as /pair lists it: dated with the day it was created, which in a test is today. */
const FLOW = `${new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "2-digit", year: "2-digit" })} flow`;
const BACK = "← Back";
const GAP = "────────";
const SPEC_MENU = "Pair › Spec › flow";
const PAIR_MENU = "Pair › Pairing › flow tasks";
const SPEC_ROWS = ["New task", "Make changes…", "Archive spec", "Delete spec", "Show spec file", BACK];
const PAIR_ROWS = [GAP, "Make changes…", "Archive spec", "Profile", "Testing style", "Delete spec", "Show spec file", BACK];
const APPROVE_SPEC = "Approve spec & start pairing…";

process.env.PI_PAIR_EDITOR = "test";
const SPEC = "# Scope\n\n## Goal\nStay up.\n\n## 1: Backoff\n### Task\nRetry.\n### Proposed solution\nDelay.\n### Done when\nChecked.\n\n## 2: Report\n### Task\nReport.\n### Proposed solution\nShow error.\n### Done when\nVisible.\n";
const SECTIONS = { Task: "Retry gently; check that retries stop." };

function harness(t: { after: (fn: () => void) => void }, editor?: (method: string, args: any) => unknown) {
	const cwd = mkdtempSync(join(tmpdir(), "pi-pair-conversation-"));
	t.after(() => rmSync(cwd, { recursive: true, force: true }));
	const handlers = new Map<string, any>();
	const commands = new Map<string, any>();
	const tools = new Map<string, any>();
	const entries: any[] = [];
	const messages: any[] = [];
	const userMessages: string[] = [];
	const history: any[] = [];
	const notices: string[] = [];
	const widgets: (string[] | undefined)[] = [];
	const statuses: (string | undefined)[] = [];
	const sessions: any[] = [];
	const asked: string[] = [];
	const editorTexts: string[] = [];
	let active = ["read", "bash", "write", "edit", "external"];
	const foreign = new Set<string>(); // Tool names another extension has taken over.
	let answer: (question: string) => string | undefined = () => undefined;
	let timestamp = 0;
	const emit = (name: string, event: any = {}) => handlers.get(name)?.(event, ctx);
	// Pi announces each delivered message, which is when Pair learns which request the model is serving.
	const deliver = (message: any) => { history.push(message); handlers.get("message_start")?.({ message }, ctx); };
	pair({
		// As in Pi, handlers of one event compose: each sees the content the one before it returned.
		on: (name: string, handler: any) => { const first = handlers.get(name); handlers.set(name, !first ? handler : async (event: any, c: any) => {
			const before = await first(event, c);
			return (await handler(before?.content ? { ...event, content: before.content } : event, c)) ?? before;
		}); },
		events: { on: () => () => {} },
		registerCommand: (name: string, command: any) => commands.set(name, command),
		registerTool: (tool: any) => tools.set(tool.name, { ...tool, execute: async (id: string, params: any, ...args: any[]) => {
			await emit("message_end", { message: { role: "assistant", content: [{ type: "toolCall", id, name: tool.name, arguments: params }] } });
			await emit("tool_execution_start", { toolCallId: id, toolName: tool.name, args: params });
			try { return await tool.execute(id, params, ...args); }
			finally { await emit("tool_execution_end", { toolCallId: id, toolName: tool.name }); }
		} }), registerMessageRenderer() {},
		getActiveTools: () => active, setActiveTools: (names: string[]) => { active = names; },
		// As in Pi: built-ins, replaced by any extension tool of the same name, which Pair's own edit and write are.
		getAllTools: () => [...new Map([...["read", "grep", "find", "ls", "bash", "edit", "write"].map((name) => [name, { name, sourceInfo: { source: "builtin", path: `<builtin:${name}>` } }]),
			...[...tools.keys()].map((name) => [name, { name, sourceInfo: { source: "local", path: "<pi-pair>" } }]),
			...[...foreign].map((name) => [name, { name, sourceInfo: { source: "local", path: "<another-extension>" } }])] as [string, any][]).values()],
		appendEntry: (customType: string, data: any) => entries.push({ type: "custom", id: String(entries.length), customType, data }),
		sendUserMessage: (text: string) => { userMessages.push(text); },
		sendMessage: (message: any, options: any) => {
			messages.push({ message, options });
			if (options?.triggerTurn) deliver({ role: "custom", ...message, timestamp: ++timestamp });
		},
	} as unknown as ExtensionAPI);
	const ui = {
		setEditorText: (text: string) => editorTexts.push(text),
		setStatus: (_key: string, text?: string) => statuses.push(text),
		setWidget: (_key: string, lines?: string[]) => widgets.push(lines),
		notify: (text: string) => notices.push(text),
		select: async (_title: string, _options: string[]): Promise<string | undefined> => undefined,
		// One channel carries both the editor protocol and ordinary prompts, exactly as a real frontend sees them.
		input: async (title: string, body?: string) => {
			if (!title.startsWith("pi-pair:v1:")) { asked.push(title); return answer(title); }
			const reply = await editor?.(title.split(":").at(-1)!, JSON.parse(body ?? "null"));
			return reply === undefined ? undefined : JSON.stringify(reply);
		},
	};
	const ctx = {
		cwd, mode: editor ? "rpc" : "tui", hasUI: true, ui,
		isIdle: () => true, waitForIdle: async () => {}, abort() {},
		sessionManager: { getBranch: () => entries, getLeafId: () => entries.at(-1)?.id ?? null,
			getSessionId: () => "test", getSessionFile: () => "/sessions/parent.jsonl" },
		newSession: async (options: any) => { sessions.push(options); return { cancelled: false }; },
	} as unknown as ExtensionCommandContext;
	// Scenario labels name controls; all requests go through the sole registered /pair handler.
	const command = (name: string, args = "") => commands.get("pair").handler(
		name.startsWith("pair:") ? `--control ${name.slice(5)} ${args}` : args, ctx);
	const turn = async (text = "Discuss the selected task.", source = "rpc") => {
		const input = await emit("input", { text, source });
		if (input?.action === "handled") return { input };
		const prompt = await emit("before_agent_start", { prompt: text, systemPrompt: "base" });
		deliver({ role: "user", content: [{ type: "text", text }], timestamp: ++timestamp });
		return prompt;
	};
	const write = (params: any) => tools.get("pair_write").execute("write", params, undefined, undefined, ctx);
	const gate = (toolName: string, input: any = {}) => {
		emit("message_end", { message: { role: "assistant", content: [{ type: "toolCall", id: "call", name: toolName, arguments: input }] } });
		return emit("tool_call", { toolName, input, toolCallId: "call" });
	};
	const context = () => emit("context", { messages: history }).messages;
	const file = join(cwd, ".pi/pi-pair/specs/flow.md");
	const pick = (match: string) => { let used = false; ui.select = async (_title, options) => {
		const row = !used ? options.find((option) => option.startsWith(match)) : undefined;
		if (row) used = true;
		return row;
	}; };
	const choose = async (id = "1") => { pick(`${id}. `); await command("pair:tasks"); };
	const route = (...picks: (string | undefined)[]) => {
		const seen: [string, string[]][] = [];
		ui.select = async (title, options) => {
			seen.push([title, options]);
			const choice = picks.shift();
			if (choice !== undefined) assert.ok(options.includes(choice), `${title} does not offer ${choice}`);
			return choice;
		};
		return seen;
	};
	return { cwd, file, ctx, ui, entries, messages, userMessages, notices, statuses, widgets, sessions, tools, commands, history, asked, editorTexts, foreign, active: () => active, visible: () => messages.filter(({ message }) => message.display === true),
		emit, deliver, turn, write, gate, context, command, choose, pick, route,
		spec: () => loadSpec(file), answers: (fn: typeof answer) => { answer = fn; },
		settle: async () => { await emit("agent_settled"); await new Promise((resolve) => setTimeout(resolve, 10)); },
		start: () => emit("session_start"),
		init: async (tasks = false) => {
			await emit("session_start");
			await command("pair", "Flow");
			if (tasks) {
				seedSpec(file, SPEC);
				// Contract tests resume a selected writing task; menu tests choose their own route.
				entries.push({ type: "custom", customType: "pi-pair", data: { pair: true, activity: "spec", spec: "flow", selection: "1" } });
				await emit("session_tree");
			}
		},
	};
}

const taskWrite = (_h: ReturnType<typeof harness>, id = "1", sections: Record<string, string> = { Summary: "Retry gently." }) =>
	({ kind: "task", id, sections });

test("only /pair is public; malformed controls cannot open specs, change activity or start work", async (t) => {
	const h = harness(t);
	assert.deepEqual([...h.commands.keys()], ["pair", "pair:options"]);
	let waited = 0, aborted = 0;
	h.ctx.isIdle = () => false;
	h.ctx.waitForIdle = async () => { waited++; };
	h.ctx.abort = () => { aborted++; };
	for (const input of ["--control", "--control=exit", "--control unknown", "--control toString", "--control __proto__",
		"--control tasks extra", "--control exit extra", "--control profile extra", "--control approve extra",
		"--control next extra", "--control respond extra", "--control clear", "--control clear all another-id"]) {
		await h.command("pair", input);
	}
	assert.equal(h.notices.length, 13);
	assert.equal(waited, 0);
	assert.equal(aborted, 0);
	assert.equal(h.entries.length, 0);
	assert.equal(h.messages.length, 0);
	assert.equal(h.statuses.length, 0);
	assert.equal(existsSync(join(h.cwd, ".pi/pi-pair/specs")), false);
});

test("retired slash controls never reach the model or disturb a running request", async (t) => {
	const h = harness(t);
	await pairNoSpec(h, driving);
	writeFileSync(join(h.cwd, "retry.ts"), "original\n");
	await h.turn("Keep working on this request.");
	const before = pairContracts(h);
	for (const text of ["/pair:exit", "/pair:tasks", "/pair:clear all", "/pair:unknown"]) {
		assert.equal((await h.turn(text)).input.action, "handled");
		assert.deepEqual(pairContracts(h), before);
		assert.equal(h.gate("edit", { path: "retry.ts" }), undefined);
	}
	assert.match(h.notices.at(-1)!, /only \/pair/);
});

test("control routing preserves spec names and dispatches exit before waiting for idle or requiring UI", async (t) => {
	const h = harness(t);
	await h.command("pair", "Flow --control example");
	assert.ok(existsSync(join(h.cwd, ".pi/pi-pair/specs/flow-control-example.md")));
	await h.command("pair", "--controller");
	assert.ok(existsSync(join(h.cwd, ".pi/pi-pair/specs/controller.md")));
	let aborted = 0, waited = 0;
	(h.ctx as any).hasUI = false;
	h.ctx.isIdle = () => false;
	h.ctx.abort = () => { aborted++; };
	h.ctx.waitForIdle = async () => { assert.equal(aborted, 1); waited++; };
	await h.command("pair", "--control exit");
	assert.equal(aborted, 1);
	assert.equal(waited, 1);
	assert.equal(h.entries.findLast((entry) => entry.customType === "pi-pair").data.pair, false);
});

test("readable traces isolate sessions, safely name custom IDs and append on resume", async (t) => {
	const h = harness(t);
	await h.init();
	const logs = join(h.cwd, ".pi/pi-pair/logs");
	const legacy = join(h.cwd, ".pi/pi-pair/trace.log");
	writeFileSync(legacy, "Earlier shared trace.\n");
	let session = "first";
	h.ctx.sessionManager.getSessionId = () => session;
	h.ctx.sessionManager.getSessionFile = () => `/sessions/${encodeURIComponent(session)}.jsonl`;
	await h.turn("First session.");
	const first = join(logs, "first.log");
	const before = readFileSync(first, "utf8");
	const records = (text: string) => text.trim().split("\n").map((line) => JSON.parse(line.slice(line.indexOf("{"))));
	assert.deepEqual(records(before).map(({ session, transcript, text }) => ({ session, transcript, text })),
		[{ session: "first", transcript: "/sessions/first.jsonl", text: "First session." }]);
	assert.match(before, /^\d{4}-\d{2}-\d{2}T\S+ input\s+\{/);
	if (process.platform !== "win32") assert.equal(fs.statSync(first).mode & 0o077, 0);

	session = "second/../session";
	await h.start();
	await h.turn("Second session.");
	const second = join(logs, `${encodeURIComponent(session)}.log`);
	const other = readFileSync(second, "utf8");
	assert.deepEqual(records(other).map(({ session, text }) => ({ session, text })),
		[{ session, text: "Second session." }]);
	assert.equal(readFileSync(first, "utf8"), before);
	assert.ok(h.entries.some((entry) => entry.customType === "pi-pair-trace"
		&& entry.data.event === "input" && entry.data.session === session && entry.data.text === "Second session."));

	session = "first";
	await h.start();
	await h.turn("Resumed first session.");
	const resumed = readFileSync(first, "utf8");
	assert.ok(resumed.startsWith(before));
	assert.deepEqual(records(resumed).map(({ text }) => text), ["First session.", "Resumed first session."]);
	assert.equal(readFileSync(second, "utf8"), other);
	assert.equal(readFileSync(legacy, "utf8"), "Earlier shared trace.\n");
});

test("readable traces identify sessions without a persisted transcript", async (t) => {
	const h = harness(t);
	await h.init();
	h.ctx.sessionManager.getSessionFile = () => undefined;
	await h.turn("Ephemeral session.");
	const text = readFileSync(join(h.cwd, ".pi/pi-pair/logs/test.log"), "utf8");
	const entry = JSON.parse(text.slice(text.indexOf("{")));
	assert.equal(entry.session, "test");
	assert.equal(entry.transcript, null);
});

test("a failed readable trace never blocks work or loses the Pi session entry", async (t) => {
	const h = harness(t);
	await h.init();
	writeFileSync(join(h.cwd, ".pi/pi-pair/logs"), "Not a directory.");
	const prompt = await h.turn("Keep working when the log cannot be written.");
	assert.ok(prompt.message);
	const entry = h.entries.findLast((entry) => entry.customType === "pi-pair-trace");
	assert.equal(entry.data.event, "input");
	assert.equal(entry.data.session, "test");
	assert.equal(entry.data.text, "Keep working when the log cannot be written.");
});

test("New spec has a breadcrumb and save location; blank or cancelled names return to Spec", async (t) => {
	for (const answer of [undefined, "   ", "Reconnect after sleep"]) {
		const h = harness(t);
		const file = join(h.cwd, ".pi/pi-pair/specs/reconnect-after-sleep.md");
		const seen = h.route("Specs", "New spec");
		h.answers((title) => {
			assert.equal(title, "Pair › Spec › New spec\nSaved as .pi/pi-pair/specs/<name>.md");
			assert.equal(existsSync(file), false);
			return answer;
		});
		await h.command("pair");
		assert.deepEqual(seen[0], ["Pair", ["Pair", "Specs"]]);
		assert.deepEqual(seen[1], ["Pair › Spec", ["New spec", "Edit spec", "Archived specs", BACK]]);
		assert.equal(existsSync(file), !!answer?.trim());
		if (answer?.trim()) {
			assert.match(readFileSync(file, "utf8"), /^<!-- Generated by pi-pair[\s\S]*# Reconnect after sleep\n/);
			const state = loadSpec(file).state;
			assert.deepEqual(state, { ...emptyState(state.created, "# Reconnect after sleep\n\n## Goal\n"), revision: 1 });
			assert.ok(Math.abs(Date.parse(state.created) - Date.now()) < 60_000);
			assert.deepEqual(seen.at(-1), ["Pair › Spec › reconnect-after-sleep",
				["Set the goal…", "New task", GAP, "Delete spec", "Show spec file", BACK]]);
			assert.match(h.statuses.at(-1)!, /Spec: reconnect-after-sleep/);
		} else {
			assert.equal(existsSync(join(h.cwd, ".pi/pi-pair/specs")), false);

		}
		assert.equal(h.messages.some(({ options }) => options?.triggerTurn), false);
	}
});

test("creation opens the generated view once; initial model writes are restricted to outlines", async (t) => {
	const calls: string[] = [];
	const h = harness(t, (method, args) => {
		calls.push(method);
		return method === "handshake" ? { version: 1, editor: "test", capabilities: ["open", "buffer_state"] }
			: { ok: true, buffers: (args?.paths ?? []).map((path: string) => ({ path, open: false, modified: false })) };
	});
	await h.start(); await h.init();
	assert.equal(calls.filter((name) => name === "open").length, 1);
	assert.equal(h.messages.length, 0);
	const original = "Original CAPS, punctuation?!";
	const prompt = await h.turn(original);
	assert.equal(prompt.message.display, false);
	assert.match(prompt.message.content, /"phase": "outline"/);
	assert.equal(h.history.at(-1).content[0].text, original);
	await h.write({ kind: "tasks", goal: "Stay up.", names: ["Backoff", "Report"] });
	assert.equal(h.gate("pair_write", { kind: "task", id: "1", sections: SECTIONS }).block, true);
	await assert.rejects(h.write({ kind: "task", id: "1", sections: SECTIONS }), /choose Prepare task brief/);
	for (const id of ["1", "2"]) await h.write(taskWrite(h, id, { Summary: `Outcome ${id}.`, Questions: "" }));
	assert.equal(h.spec().parsed.order, "");
	assert.deepEqual(h.spec().parsed.tasks.map((task) => Object.keys(task.sections)), [["Summary", "Questions"], ["Summary", "Questions"]]);
	assert.equal(h.spec().view.agreed, 0);
	assert.equal(h.visible().length, 0);
	assert.match(h.context().at(-1).content, /"phase": "spec"/);
	let offered: string[] = [];
	h.ui.select = async (_title, options) => { offered = options; return undefined; };
	await h.settle();
	assert.deepEqual(offered, ["1. Backoff · draft", "2. Report · draft", GAP, ...SPEC_ROWS]);
	await h.choose("1");
	assert.equal(calls.filter((name) => name === "open").length, 1);
	writeFileSync(h.file, "Unsupported hand edit.");
	assert.equal(h.spec().parsed.goal, "Stay up.");
	h.route("Show spec file"); await h.command("pair:tasks");
	assert.equal(calls.filter((name) => name === "open").length, 2);
	assert.match(readFileSync(h.file, "utf8"), /^<!-- Generated by pi-pair/);
	assert.doesNotMatch(readFileSync(h.file, "utf8"), /Unsupported hand edit/);
});

test("a task opens for discussion; only explicit finalisation unlocks detail and then agreement", async (t) => {
	const h = harness(t);
	await h.init();
	await h.write({ kind: "tasks", goal: "Stay up.", names: ["Backoff"] });
	await h.write(taskWrite(h, "1", { Summary: "Retry with a growing delay.", Questions: "" }));
	const seen = h.route("1. Backoff · draft");
	await h.command("pair:tasks");
	assert.deepEqual(seen.at(-1)![1], ["Discuss task…", "Prepare task brief", BACK]);
	assert.equal(h.spec().view.agreed, 0);
	h.route("1. Backoff · draft", "Prepare task brief");
	await h.command("pair:tasks");
	assert.match(h.context().at(-1).content, /"phase": "finalise"/);
	assert.deepEqual(h.active(), ["pair_read", "pair_write"], "compilation can inspect only saved task data, not start fresh research");
	for (const tool of ["read", "grep", "find", "ls", "web_enable", "web_search", "pair_ask", "pair_show_code"]) assert.match(h.gate(tool).reason, /saved task data only/);
	assert.match((await h.tools.get("pair_read").execute("read", { id: "1" }, undefined, undefined, h.ctx)).content[0].text, /Retry with a growing delay/);
	await assert.rejects(h.tools.get("pair_ask").execute("ask", {}, undefined, undefined, h.ctx), /saved task data only/);
	const saved = await h.write(taskWrite(h, "1", { Task: "Use exponential backoff; stop after 30 seconds. Verify the wait is bounded." }));
	assert.equal(saved.terminate, true);
	assert.deepEqual(h.active(), []);
	await assert.rejects(h.write(taskWrite(h, "1", { Task: "An unnecessary second rewrite." })), /Result already saved/);
	assert.equal(h.gate("pair_read", { id: "1" }).block, true);
	assert.equal(h.spec().state.tasks[1], "finalised");
	assert.equal(h.spec().view.agreed, 0);
	const finalised = h.route(); await h.settle();
	assert.deepEqual(finalised.at(-1)![1], ["Discuss task…", "Approve task", BACK]);
	assert.match(finalised.at(-1)![0], /Use exponential backoff; stop after 30 seconds/);
	assert.match(h.context().at(-1).content, /"phase": "discuss"/);
	await h.write(taskWrite(h, "1", { Task: "Use exponential backoff; stop after 45 seconds. Verify the wait is bounded." }));
	assert.equal(h.spec().state.tasks[1], "finalised", "small edits do not require compilation again");
	h.route("1. Backoff · ready for review", "Approve task"); await h.command("pair:tasks");
	assert.equal(h.spec().state.tasks[1], "agreed");
	assert.equal(h.spec().view.approvable, true, "the startup action is available before ordering");
});

test("full and partial answers save locally without a model turn or automatic agreement", async (t) => {
	for (const partial of [false, true]) {
		const questions: any[] = [];
		const h = harness(t, (method, args) => {
			if (method === "handshake") return { version: 1, editor: "test", capabilities: ["buffer_state", "ask"] };
			if (method === "ask") {
				questions.push(...args.questions);
				return { ok: true, answers: [{ answer: "fixed", typed: false }, partial ? null : { answer: "30 seconds", typed: true }] };
			}
			return { ok: true, buffers: args.paths.map((path: string) => ({ path, open: false, modified: false })) };
		});
		await h.start(); await h.init();
		seedSpec(h.file, SPEC.replace("### Task\nRetry.", "### Summary\nRetry safely.\n### Task\nRetry.\n### Questions\n"
			+ "- [ ] Q1: Fixed or exponential?\n  - Options: fixed | exponential\n- [ ] Q2: Cap the total wait?"), { tasks: { 1: "draft", 2: "draft" } });
		h.route("1. Backoff · draft · 2 open questions", "Answer 2 open questions");
		await h.command("pair:tasks");
		assert.deepEqual(questions, [{ label: "Q1", question: "Fixed or exponential?", options: ["fixed (recommended)", "exponential"] }, { label: "Q2", question: "Cap the total wait?", options: [] }]);
		assert.deepEqual(h.spec().parsed.tasks[0].questions.map(({ checked, fields }) => [checked, fields.Answer]), [[true, "fixed"], [!partial, partial ? undefined : "30 seconds"]]);
		assert.equal(h.spec().view.agreed, 0);
		assert.equal(h.spec().state.tasks[1], partial ? "draft" : "finalised");
		assert.deepEqual(h.userMessages, []);
		assert.equal(h.messages.some(({ options }) => options?.triggerTurn), false);
		h.route(`1. Backoff · ${partial ? "draft · 1 open question" : "ready for review"}`, "Discuss task…");
		h.answers(() => "Clarify the retry outcome."); await h.command("pair:tasks");
		const prompt = await h.turn(h.userMessages.at(-1)!, "extension");
		assert.match(prompt.message.content, /"phase": "discuss"/);
		assert.match(prompt.message.content, /2: Report/, "other summaries remain visible");
		assert.match(prompt.message.content, /Answer: fixed/, "the next explicit discussion receives the saved answers");
	}
});

test("new finalisation questions return a task to discussion rather than agreeing invented decisions", async (t) => {
	const h = harness(t); await h.init();
	await h.write({ kind: "tasks", goal: "Stay up.", names: ["Backoff"] });
	await h.write(taskWrite(h, "1", { Summary: "Bound retries.", Questions: "" }));
	h.route("1. Backoff · draft", "Prepare task brief"); await h.command("pair:tasks");
	await assert.rejects(h.write(taskWrite(h, "2", { Task: "Another task." })), /Brief preparation can update only task 1/);
	const result = await h.write(taskWrite(h, "1", { Task: "Speculative attempt limit.", Questions: "How many attempts?" }));
	assert.equal(result.terminate, true);
	assert.equal(h.spec().parsed.tasks[0].sections.Task, undefined, "no speculative brief is saved");
	assert.equal(h.spec().state.tasks[1], "draft");
	const seen = h.route(); await h.settle();
	assert.deepEqual(seen.at(-1)![1], ["Answer 1 open question", "Discuss task…", BACK]);
	await h.command("pair:approve");
	assert.equal(h.spec().view.agreed, 0);
});

test("code chooses the order after all agreements, keeps IDs stable and starts the selected first task", async (t) => {
	const h = harness(t); await h.init(true);
	writeState(stateFile(h.file), { ...h.spec().state, tasks: { 1: "agreed", 2: "agreed" }, orderChosen: false });
	const count = h.messages.length;
	h.route("Change task order…", "Task 2: Report", "Task 1: Backoff", "Save order");
	await h.command("pair:tasks");
	assert.deepEqual(h.spec().parsed.tasks.map((task) => task.id), ["2", "1"]);
	assert.deepEqual(h.spec().state.tasks, { 1: "agreed", 2: "agreed" });
	assert.equal(h.spec().state.orderChosen, true);
	assert.equal(h.spec().state.specAgreed, false);
	assert.equal(h.messages.length, count, "ordering makes no model call");
	assert.match(h.spec().parsed.order, /^1\. Task 2: Report/);
	const seen = h.route(APPROVE_SPEC);
	const select = h.ui.select;
	h.ui.select = async (title, options) => title.includes(" › Profile\n") ? driving(title, options) : select(title, options);
	await h.command("pair:tasks");
	assert.ok(seen[0][1].includes(APPROVE_SPEC));
	assert.match(h.messages.at(-1).message.content, /^Pair on task 2: Report/);
});

test("all approved tasks can start through model ordering and profile selection without a manual order gate", async (t) => {
	const h = harness(t); await h.init(true);
	const text = SPEC + "\n## 3: Store\n### Summary\nPersist the retry result.\n### Task\nStore the final result.\n\n## 4: Display\n### Summary\nShow the final result.\n### Task\nDisplay the saved result.\n";
	seedSpec(h.file, text, { tasks: { 1: "agreed", 2: "agreed", 3: "agreed", 4: "agreed" }, orderChosen: false });
	h.ctx.mode = "rpc";
	await h.emit("before_agent_start", { systemPrompt: "base" });
	assert.match(h.widgets.at(-1)![0], /approve Approve spec & start pairing/);
	h.route(APPROVE_SPEC); await h.command("pair:tasks");
	assert.match(h.context().at(-1).content, /"phase": "order"/);
	assert.deepEqual(h.active(), ["pair_read", "pair_write"]);
	const before = h.spec();
	await assert.rejects(h.write({ kind: "task", id: "1", sections: { Summary: "Rewrite a task." } }), /Only task order can change/);
	await assert.rejects(h.write({ kind: "order", ids: ["1", "1", "3", "4"] }), /Invalid payload/);
	assert.deepEqual(h.spec().state, before.state);
	const saved = await h.write({ kind: "order", ids: ["3", "1", "2", "4"] });
	assert.equal(saved.terminate, true);
	assert.deepEqual(h.spec().state.tasks, before.state.tasks);
	assert.equal(h.spec().state.specAgreed, false);
	let prompts = 0;
	h.ui.select = async (title, options) => {
		if (!title.includes(" › Profile\n")) return undefined;
		prompts++;
		if (title.includes(TABS[0])) assert.match(title, /1\. Task 3: Store/);
		assert.equal(h.spec().state.specAgreed, false);
		assert.deepEqual(h.editorTexts, []);
		return driving(title, options);
	};
	await h.settle();
	for (let i = 0; i < 100 && !h.editorTexts.length; i++) await new Promise((resolve) => setTimeout(resolve, 10));
	assert.equal(prompts, 3);
	assert.equal(h.spec().view.ready, true, h.notices.join("\n"));
	assert.match(h.messages.at(-1).message.content, /^Pair on task 3: Store/);
	assert.equal(h.spec().state.profile?.driver, "model");
});

test("a newer message cancels the pending profile/start after a model order suggestion", async (t) => {
	const h = harness(t); await h.init(true);
	writeState(stateFile(h.file), { ...h.spec().state, tasks: { 1: "agreed", 2: "agreed" }, orderChosen: false });
	h.route(APPROVE_SPEC); await h.command("pair:tasks");
	await h.write({ kind: "order", ids: ["2", "1"] });
	await h.emit("input", { text: "Explain the order before starting anything.", source: "rpc" });
	h.ui.select = async (title) => { assert.ok(!title.includes(" › Profile")); return undefined; };
	await h.settle();
	assert.equal(h.spec().state.specAgreed, false);
	assert.deepEqual(h.editorTexts, []);
	assert.equal(h.messages.filter(({ options }) => options?.triggerTurn).length, 1);
});

test("cancelled or stale order selection cannot save a sequence", async (t) => {
	for (const stale of [false, true]) {
		const h = harness(t); await h.init(true);
		writeState(stateFile(h.file), { ...h.spec().state, tasks: { 1: "agreed", 2: "agreed" }, orderChosen: false });
		h.route("Change task order…", "Task 2: Report", "Task 1: Backoff", stale ? "Save order" : BACK);
		const select = h.ui.select;
		h.ui.select = async (title, options) => {
			if (stale && options.includes("Save order")) writeState(stateFile(h.file), { ...h.spec().state, tasks: { 1: "draft", 2: "agreed" } });
			return select(title, options);
		};
		await h.command("pair:tasks");
		assert.equal(h.spec().state.orderChosen, false);
		assert.deepEqual(h.spec().parsed.tasks.map((task) => task.id), ["1", "2"]);
		if (stale) assert.match(h.notices.at(-1)!, /changed while writing/);
	}
});

test("answer submission errors remain visible above the folded task and a retry can save", async (t) => {
	let modified = false;
	const h = harness(t, (method, args) => {
		if (method === "handshake") return { version: 1, editor: "test", capabilities: ["buffer_state", "ask"] };
		if (method === "ask") return { ok: true, answers: args.questions.map(() => ({ answer: "Yes", typed: true })) };
		return { ok: true, buffers: args.paths.map((path: string) => ({ path, open: true, modified })) };
	});
	await h.start(); await h.init(true);
	seedSpec(h.file, SPEC.replace("### Task\nRetry.", "### Task\nRetry.\n### Questions\n- [ ] Q1: Retry?\n- [ ] Q2: Cap the wait?"));
	const before = h.spec().text;
	modified = true;
	const failed = h.route("1. Backoff · draft · 2 open questions", "Answer 2 open questions");
	await h.command("pair:tasks");
	assert.equal(h.spec().text, before);
	assert.equal(h.spec().view.agreed, 0);
	const title = failed.at(-1)![0];
	assert.match(title.split("\n---\n")[0], /unsaved changes in the editor\. The user must save them before retrying/);
	assert.equal(failed.at(-1)![1][0], "Answer 2 open questions");
	assert.ok(h.entries.some((entry) => entry.data?.event === "menu_error" && /unsaved changes/.test(entry.data.error)));
	assert.ok(h.entries.some((entry) => entry.data?.event === "answers_received" && entry.data.answers.Q1 === "Yes"));

	modified = false;
	const retried = h.route("1. Backoff · draft · 2 open questions", "Answer 2 open questions");
	await h.command("pair:tasks");
	assert.equal(h.spec().view.agreed, 0);
	assert.deepEqual(h.spec().parsed.tasks[0].questions.map((q) => [q.checked, q.fields.Answer]), [[true, "Yes"], [true, "Yes"]]);
	assert.doesNotMatch(retried.at(-1)![0], /unsaved changes/);
	assert.deepEqual(h.userMessages, []);
	assert.equal(h.spec().state.tasks[1], "finalised");
});

test("typed changes are user messages, scoped by where they were typed, and return to the task or list after the turn", async (t) => {
	const h = harness(t);
	await h.init(true);
	for (const selected of [true, false]) {
		h.route(...(selected ? ["1. Backoff · ready for review", "Discuss task…"] : ["Make changes…"]));
		h.answers(() => "make the delay longer");
		await h.command("pair:tasks");
		assert.equal(h.userMessages.at(-1), "make the delay longer");
		const prompt = await h.turn(h.userMessages.at(-1)!, "extension");
		assert.match(prompt.message.content, selected ? /"write": "task"/ : /"write": "any"/);
		if (!selected) {
			assert.ok(prompt.message.content.includes("2: Report")); // Scope can be whole-spec without attaching every detailed plan.
			assert.ok(!prompt.message.content.includes("Show error."));
			await h.write(taskWrite(h, "2", { Summary: "Report retries too." }));
		}
		await h.write(taskWrite(h, "1", { Summary: "Retry with a longer delay." }));
		let title = "";
		h.ui.select = async (heading) => { title = heading; return undefined; };
		await h.settle();
		assert.match(title, selected ? /^Pair › Spec › flow › Task 1\n/ : /^Pair › Spec › flow$/);
	}
});

test("tasks without a Summary use the first Task paragraph; RPC titles also carry the full task", async (t) => {
	for (const rpc of [false, true]) {
		const h = harness(t);
		await h.init(true);
		if (rpc) h.ctx.mode = "rpc";
		seedSpec(h.file, SPEC.replace("Retry.", "Retry.\n\nLonger details."), { tasks: { 1: "draft", 2: "draft" } });
		let title = "";
		h.ui.select = async (heading, options) => {
			if (heading === SPEC_MENU) return options[0];
			title = heading; return undefined;
		};
		await h.command("pair:tasks");
		assert.match(title, /^Pair › Spec › flow › Task 1\nBackoff · draft\n\nRetry\./);
		assert.equal(title.includes("\n---\n## 1: Backoff"), rpc);
		assert.equal(title.includes("Longer details."), rpc);
	}
});

test("task approval returns to the list; spec startup is visible before ordering and profile cancellation starts nothing", async (t) => {
	const h = harness(t); await h.init(true);
	writeState(stateFile(h.file), { ...h.spec().state, orderChosen: false });
	const reviewed = h.route("1. Backoff · ready for review", "Approve task");
	await h.command("pair:tasks");
	assert.equal(h.spec().state.tasks[1], "agreed");
	assert.equal(reviewed.at(-1)![0], SPEC_MENU);
	assert.equal(h.spec().view.ready, false);
	const approvedList = h.route("2. Report · ready for review", "Approve task"); await h.command("pair:tasks");
	assert.equal(h.spec().view.approvable, true);
	assert.ok(approvedList.at(-1)![1].includes(APPROVE_SPEC));
	assert.ok(approvedList.at(-1)![1].includes("Change task order…"));
	h.route(); await h.command("pair:approve"); // The shortcut now targets the spec, not the previously selected approved task.
	assert.match(h.context().at(-1).content, /"phase": "order"/);
	assert.equal(h.spec().state.specAgreed, false);
	const ordered = await h.write({ kind: "order", ids: ["2", "1"] });
	assert.equal(ordered.terminate, true);
	const profile = h.route(); await h.settle(); // Cancel Profile.
	assert.ok(profile.some(([title]) => title.includes(" › Profile")));
	assert.equal(h.spec().state.specAgreed, false);
	assert.equal(h.messages.filter(({ options }) => options?.triggerTurn).length, 1, "only order suggestion ran; implementation never started");
	assert.deepEqual(h.editorTexts, []);
	const empty = harness(t); await empty.init(); await empty.command("pair:approve");
	assert.match(empty.notices.at(-1)!, /Approve every task/);
	const task = harness(t); await task.init(true);
	seedSpec(task.file, SPEC.replace("Retry.", "")); await task.command("pair:approve");
	assert.match(task.notices.at(-1)!, /Prepare the brief for task 1/);
});

test("agreement accepts settled questions and optional edge cases, preserving other task records", async (t) => {
	for (const section of ["", "### Questions\n", "### Questions\n- [x] Q1: Retry?\n  - Answer: Yes\n", "### Edge cases\n- [ ] E1: Server never answers\n"]) {
		const h = harness(t); await h.init(true);
		seedSpec(h.file, SPEC.replace("Retry.", `Retry safely.\n${section}`), { tasks: { 1: "finalised", 2: "done" } });
		const before = h.spec().state;
		const suffix = section.includes("E1") ? " · 1 open edge case" : "";
		const seen = h.route(`1. Backoff · ready for review${suffix}`, "Approve task");
		await h.command("pair:tasks");
		assert.equal(seen[2][0], SPEC_MENU);
		assert.equal(seen[2][1][0], `1. Backoff · approved${suffix}`);
		assert.ok(seen[2][1].includes(APPROVE_SPEC));
		assert.deepEqual(h.spec().state, { ...before, revision: before.revision + 1, tasks: { 1: "agreed", 2: "done" } });
		assert.equal(h.messages.some(({ options }) => options?.triggerTurn), false);
	}
});

test("unresolved questions block both finalisation and agreement, including the shortcut", async (t) => {
	const h = harness(t); await h.init(true);
	seedSpec(h.file, SPEC.replace("Retry.", "Retry.\n### Questions\n- [ ] Q1: Retry?"), { tasks: { 1: "draft", 2: "draft" } });
	const seen = h.route("1. Backoff · draft · 1 open question");
	await h.command("pair:tasks");
	assert.deepEqual(seen[1][1], ["Answer 1 open question", "Discuss task…", BACK]);
	await h.command("pair:approve");
	assert.match(h.notices.at(-1)!, /Prepare the brief for task 1 and settle its open questions/);
	assert.equal(h.spec().view.agreed, 0);
});

test("the approval shortcut agrees only finalised tasks in terminal and RPC", async (t) => {
	for (const rpc of [false, true]) for (const open of [false, true]) {
		const h = harness(t, (method, args) => method === "handshake" ? { version: 1, editor: "test", capabilities: ["buffer_state"] }
			: { ok: true, buffers: args.paths.map((path: string) => ({ path, open: false, modified: false })) });
		h.ctx.mode = rpc ? "rpc" : "tui";
		await h.start(); await h.init(true);
		if (open) seedSpec(h.file, SPEC.replace("Retry.", "Retry.\n### Questions\n- [ ] Q1: Retry?"));
		const seen = h.route(); await h.command("pair:approve");
		assert.equal(h.spec().view.agreed, open ? 0 : 1);
		if (open) assert.match(h.notices.at(-1)!, /settle its open questions/);
		else assert.equal(seen[0][0], SPEC_MENU);
		assert.equal(h.spec().state.specAgreed, false);
		assert.equal(h.messages.some(({ options }) => options?.triggerTurn), false);
	}
});

test("task agreement failures never navigate as success and can be retried", async (t) => {
	let blockedState: string | undefined;
	const rename = fs.renameSync;
	t.mock.method(fs, "renameSync", (from: fs.PathLike, to: fs.PathLike) => {
		if (to === blockedState) throw new Error("State save failed");
		return rename(from, to);
	});
	syncBuiltinESMExports();
	t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
	for (const shortcut of [false, true]) for (const failure of ["unsaved", "check", "save", "validation"]) {
		let blocked = true;
		const h = harness(t, (method, args) => {
			if (method === "handshake") return { version: 1, editor: "test", capabilities: ["buffer_state"] };
			if (blocked && failure === "check") return { ok: false, error: "Editor check failed" };
			if (blocked && failure === "validation") seedSpec(h.file, SPEC.replace("Delay.", ""));
			return { ok: true, buffers: args.paths.map((path: string) => ({ path, open: true, modified: blocked && failure === "unsaved" })) };
		});
		await h.start(); await h.init(true);
		const before = readFileSync(stateFile(h.file), "utf8");
		blockedState = failure === "save" ? stateFile(h.file) : undefined;
		const failed = h.route(...(shortcut ? [] : ["1. Backoff · ready for review", "Approve task"]));
		await h.command(shortcut ? "pair:approve" : "pair:tasks");
		if (failure !== "validation") assert.equal(readFileSync(stateFile(h.file), "utf8"), before);
		assert.match(h.notices.at(-1)!, /unsaved changes|Editor check failed|State save failed|changed while approving/);
		assert.ok(!failed.slice(1).some(([title]) => title === SPEC_MENU));
		if (!shortcut) assert.match(failed.at(-1)![0], /^Pair › Spec › flow › Task 1\n/);
		assert.equal(h.messages.some(({ message }) => /approved\./.test(message.content)), false);
		blocked = false; blockedState = undefined;
		seedSpec(h.file, SPEC);
		const retried = h.route(...(shortcut ? [] : ["1. Backoff · ready for review", "Approve task"]));
		await h.command(shortcut ? "pair:approve" : "pair:tasks");
		assert.equal(retried.at(-1)![0], SPEC_MENU);
		assert.equal(retried.at(-1)![1][0], "1. Backoff · approved");
		assert.equal(h.messages.some(({ options }) => options?.triggerTurn), false);
	}
});

test("late task agreement checks cannot save or reopen menus after exit or a session change", async (t) => {
	for (const shortcut of [false, true]) for (const change of ["exit", "session"]) {
		let hold: (() => Promise<void>) | undefined;
		const h = harness(t, async (method, args) => {
			if (method === "handshake") return { version: 1, editor: "test", capabilities: ["buffer_state"] };
			await hold?.();
			return { ok: true, buffers: args.paths.map((path: string) => ({ path, open: false, modified: false })) };
		});
		await h.start(); await h.init(true);
		const before = readFileSync(stateFile(h.file), "utf8");
		let release!: () => void, entered!: () => void;
		const waiting = new Promise<void>((resolve) => { entered = resolve; });
		hold = () => new Promise((resolve) => { release = resolve; entered(); });
		const seen = h.route(...(shortcut ? [] : ["1. Backoff · ready for review", "Approve task"]));
		const acting = h.command(shortcut ? "pair:approve" : "pair:tasks");
		await waiting;
		const visits = seen.length;
		if (change === "exit") await h.command("pair:exit"); else await h.emit("session_tree");
		release(); await acting;
		assert.equal(seen.length, visits);
		assert.equal(readFileSync(stateFile(h.file), "utf8"), before);
		assert.equal(h.messages.some(({ message }) => /approved\./.test(message.content)), false);
	}
});

test("a delayed approval cannot agree a newer revision", async (t) => {
	let update: (() => void) | undefined;
	const h = harness(t, (method, args) => {
		if (method === "handshake") return { version: 1, editor: "test", capabilities: ["buffer_state"] };
		update?.(); update = undefined;
		return { ok: true, buffers: args.paths.map((path: string) => ({ path, open: false, modified: false })) };
	});
	await h.start(); await h.init(true);
	update = () => seedSpec(h.file, SPEC.replace("Retry.", "A newer direction."), { tasks: { 1: "draft", 2: "finalised" } });
	h.route("1. Backoff · ready for review", "Approve task"); await h.command("pair:tasks");
	assert.match(h.notices.at(-1)!, /changed while approving/);
	assert.equal(h.spec().state.tasks[1], "draft");
});

test("a changed task needs agreement again without losing another task's completion", async (t) => {
	const h = harness(t); await h.init(true);
	writeState(stateFile(h.file), { ...h.spec().state, tasks: { 1: "finalised", 2: "done" }, specAgreed: false });
	const seen = h.route("1. Backoff · ready for review", "Approve task"); await h.command("pair:tasks");
	assert.equal(seen[2][0], SPEC_MENU);
	assert.deepEqual(h.spec().state.tasks, { 1: "agreed", 2: "done" });
	assert.equal(h.spec().state.specAgreed, false);
	assert.equal(h.messages.some(({ options }) => options?.triggerTurn), false);
});

test("a new task can be added from the list and is filled in like any other", async (t) => {
	const h = harness(t);
	await h.init(true);
	h.pick("New task");
	h.answers(() => "Reconnect after sleep");
	await h.command("pair:tasks");
	assert.deepEqual(h.spec().parsed.tasks.map((task) => task.name), ["Backoff", "Report", "Reconnect after sleep"]);
	assert.match(h.messages.at(-1).message.content, /^Fill in task 3: Reconnect after sleep\.$/);
});

test("Q2: a write outside the turn's scope asks the developer first, one key per write; declined or late, nothing is written", async (t) => {
	const h = harness(t);
	await h.init(true);
	assert.match((await h.turn("the reporting task needs an edge case")).message.content, /"write": "task"/);
	assert.match(h.context().at(-1).content, /Writes outside the focused task require user permission/);
	const asked: [string, string[]][] = [];
	let answer: string | undefined = "Allow this write";
	h.ui.select = async (title, options) => { asked.push([title, options]); return answer; };
	// Inside the scope: no question.
	await h.write(taskWrite(h, "1", { Summary: "Retry gently." }));
	assert.equal(asked.length, 0);
	// Another task: asked, allowed, written.
	assert.equal(h.gate("pair_write", taskWrite(h, "2", { Summary: "Report each retry." })), undefined);
	await h.write(taskWrite(h, "2", { Summary: "Report each retry." }));
	assert.equal(asked.length, 1);
	assert.match(asked[0][0], /task 2: Report.*task 1 only\.[\s\S]*Report each retry/);
	assert.deepEqual(asked[0][1], ["Allow this write", BACK]);
	assert.deepEqual(h.spec().state.tasks, { 1: "finalised", 2: "finalised" });
	assert.match(h.spec().text, /Report each retry\./);
	// The goal or a new task: asked again; Cancel refuses it and nothing changes.
	answer = BACK;
	const before = h.spec().text;
	await assert.rejects(h.write({ kind: "tasks", names: ["Sneaked in"] }),
		/^Error: The user did not allow updating the goal or task list, adding Sneaked in\. The current request covers task 1 only; this update was not saved\.$/);
	assert.match(asked.at(-1)![0], /goal or task list, adding Sneaked in/);
	assert.equal(h.spec().text, before);
	// An answer that lands after Stop allows nothing.
	let release!: (value: string) => void;
	h.ui.select = () => new Promise<string>((resolve) => { release = resolve; });
	const late = h.write(taskWrite(h, "2", { Summary: "Late." }));
	await new Promise((resolve) => setImmediate(resolve));
	await h.command("pair:exit");
	release("Allow this write");
	await assert.rejects(late, /did not allow updating task 2/);
	assert.doesNotMatch(h.spec().text, /Late\./);
});

test("saved task lookup reveals related details on demand without changing focus, state or write scope", async (t) => {
	const h = harness(t); await h.init(true);
	seedSpec(h.file, SPEC.replace("### Task\nReport.", "### Summary\nReport failures.\n### Task\nRELATED_DETAIL: preserve the exit status."));
	const prompt = await h.turn("Does retrying affect reporting?");
	assert.match(prompt.message.content, /Report failures/);
	assert.doesNotMatch(prompt.message.content, /RELATED_DETAIL/);
	const before = h.spec().state;
	const lookup = (id: string, signal?: AbortSignal) => h.tools.get("pair_read").execute("lookup", { id }, signal, undefined, h.ctx);
	assert.equal(h.gate("pair_read", { id: "2" }), undefined);
	assert.match((await lookup("2")).content[0].text, /RELATED_DETAIL: preserve the exit status/);
	assert.deepEqual(h.spec().state, before);
	assert.match(h.context().at(-1).content, /"task": "1"/);
	await assert.rejects(h.write(taskWrite(h, "2", { Task: "Change reporting." })), /did not allow updating task 2/);
	assert.deepEqual(h.spec().state, before);
	await assert.rejects(lookup("99"), /No task 99/);
	h.foreign.add("pair_read");
	assert.match(h.gate("pair_read", { id: "2" }).reason, /provided by another extension/);
	h.foreign.delete("pair_read");
	const controller = new AbortController(); controller.abort();
	await assert.rejects(lookup("2", controller.signal), /abort/i);
	await h.command("pair:exit");
	await assert.rejects(lookup("2"), /active spec is required/);
});

test("Spec plans and never implements, whatever the conversation says", async (t) => {
	const h = harness(t);
	await h.init(true);
	for (const text of ["Explain that", "Investigate the bug", "yes, but change it", "just write the code already"]) {
		const prompt = await h.turn(text);
		assert.equal(prompt.message.customType, CONTRACT);
		assert.match(prompt.message.content, /"task": "1"/);
		assert.equal(h.context().filter((message: any) => message.customType === CONTRACT).length, 1); // Never accumulated.
		for (const tool of ["read", "grep", "find", "ls", "pair_ask"]) assert.equal(h.gate(tool), undefined);
		for (const tool of ["write", "edit", "bash", "external", "subagent"]) assert.equal(h.gate(tool).block, true);
	}
	assert.match(h.gate("write").reason, /Spec plans, it never implements/);
	// The tool asks before an out-of-scope payload; unanswered, it is refused.
	await assert.rejects(h.write({ kind: "tasks", names: ["Sneaked in"] }), /The user did not allow updating the goal or task list, adding Sneaked in.*current request covers task 1 only/);
	await h.command("pair:exit");
	assert.equal(h.gate("write"), undefined);
	assert.deepEqual([h.statuses.at(-1), h.widgets.at(-1)], [undefined, undefined]);
	assert.equal(h.visible().length, 0); // Exit still clears activity and tools without another banner.
	assert.equal(h.context().filter((message: any) => message.customType === CONTRACT).length, 0);
});

test("unsaved editor buffers block every write, not just approval", async (t) => {
	let modified = true;
	let fail = false;
	const h = harness(t, (method, args) => {
		if (method === "handshake") return { version: 1, editor: "test", capabilities: ["buffer_state"] };
		if (fail) return { ok: false, error: "Editor check failed" };
		return { ok: true, buffers: args.paths.map((path: string) => ({ path, open: true, modified })) };
	});
	h.start();
	await h.init(true);
	await assert.rejects(h.write(taskWrite(h)), /unsaved changes in the editor/);
	await h.command("pair:approve");
	assert.match(h.notices.at(-1)!, /unsaved changes in the editor/);
	assert.equal(h.spec().view.agreed, 0);
	assert.equal(h.spec().text, SPEC); // Not one byte written while the developer was editing.
	fail = true;
	await assert.rejects(h.write(taskWrite(h)), /Editor check failed/);
	fail = false; modified = false;
	await h.write(taskWrite(h));
	assert.match(h.spec().text, /Retry gently\./);

	// A configured editor that never connected cannot be silently skipped.
	const absent = harness(t, () => undefined);
	absent.start();
	await absent.init(true);
	await assert.rejects(absent.write(taskWrite(absent)), /unsaved file changes cannot be checked/);
	await absent.command("pair:approve");
	assert.match(absent.notices.at(-1)!, /unsaved file changes cannot be checked/);
});

test("a stale model request cannot overwrite code-owned changes; Markdown edits are not imported", async (t) => {
	const h = harness(t); await h.init(true); await h.turn();
	const before = h.spec();
	writeState(stateFile(h.file), { ...before.state, content: SPEC.replace("Retry.", "Retry differently.") });
	await assert.rejects(h.write(taskWrite(h)), /spec changed since this request began/);
	writeFileSync(h.file, "Unsupported hand edit.");
	assert.match(h.spec().text, /Retry differently/);
	await h.turn(); await h.write(taskWrite(h));
	assert.match(readFileSync(h.file, "utf8"), /Retry gently/);
});

test("Pair restores its spec and selection, and forgets a task that no longer exists", async (t) => {
	const h = harness(t);
	await h.init(true);
	h.emit("session_tree");
	assert.match((await h.turn()).message.content, /"task": "1"/);
	seedSpec(h.file, SPEC.replace(/## 1: Backoff[\s\S]*?(?=## 2)/, ""));
	h.emit("session_tree");
	assert.match(h.statuses.at(-1)!, /Spec: flow$/); // The task it was on is gone.
	// An unreadable spec stops Pair rather than guessing.
	writeState(stateFile(h.file), { ...h.spec().state, content: "## 2: Report\n## 2: Duplicate\n" });
	h.emit("session_tree");
	assert.match(h.notices.at(-1)!, /Pair not resumed/);
	assert.equal(h.statuses.at(-1), undefined);
	assert.equal(h.gate("write"), undefined);
});

test("handoff needs an approved spec, and hands the next task over with the spec as the plan", async (t) => {
	const h = harness(t);
	await h.init(true);
	await h.command("pair:next");
	assert.match(h.notices.at(-1)!, /Approve the spec before handing off/);
	assert.equal(h.sessions.length, 0);
	approveAll(h);
	await h.command("pair:next");
	assert.equal(h.sessions.length, 1);
	assert.equal(h.sessions[0].parentSession, "/sessions/parent.jsonl");
	const sent: any[] = [];
	await h.sessions[0].withSession({ sendMessage: async (...args: any[]) => sent.push(args) });
	assert.match(sent[0][0].content, /^Pair on task 1: Backoff from .*the spec is the plan/s); // Who edits is the first request's contract.
	assert.equal(sent[0][1].triggerTurn, false);
});

test("approved pairing supplies the plan and leaves task completion to the developer", async (t) => {
	const h = harness(t);
	await h.init(true);
	seedSpec(h.file, SPEC.replace("Stay up.\n", "Stay up.\n\n## Order\n1 before 2: the report needs the retry in place.\n"));
	approveAll(h);
	await pairWithSpec(h);
	const prompt = await h.turn("let's start");
	assert.match(prompt.systemPrompt, /Goal: Stay up\./);
	assert.match(prompt.systemPrompt, /Order: 1 before 2/);
	assert.match(h.context().at(-1).content, /Task: 1: Backoff/);
	assert.equal(h.gate("read", { path: ".pi/pi-pair/specs/flow.md" }), undefined);
	await assert.rejects(h.write(taskWrite(h)), /This update can change nothing/);
	await h.settle();
	assert.equal(h.spec().view.completed, 0, "a model response never completes a task");

	const marked = h.route("1. Backoff · next", "Mark task as done");
	await h.command("pair:tasks");
	assert.deepEqual([h.spec().view.completed, h.spec().state.tasks["1"]], [1, "done"]);
	assert.ok(marked.at(-1)![1].includes("2. Report · next"), "Mark done returns to the task list");
	h.route("1. Backoff · done", "Reset task");
	await h.command("pair:tasks");
	assert.deepEqual([h.spec().view.completed, h.spec().state.tasks["1"]], [0, "agreed"]);

	h.route("2. Report", "Implement task with instructions…");
	h.answers(() => "Start with the error path.");
	await h.command("pair:tasks");
	assert.match(h.messages.at(-1).message.content, /Pair on task 2: Report.*\n\nStart with the error path\./s);
	assert.equal(h.messages.at(-1).options.triggerTurn, true);
	await h.settle();
	for (const label of ["2. Report · next", "1. Backoff · next"]) {
		h.route(label, "Mark task as done");
		await h.command("pair:tasks");
	}
	assert.equal(h.spec().view.completed, 2);
	assert.equal(h.spec().state.done, undefined, "completed tasks do not close the spec");
});

test("Spec never reads its own files: the contract carries the spec, and the files are the developer's", async (t) => {
	const h = harness(t);
	await h.init(true);
	const contract = h.context().at(-1).content;
	assert.doesNotMatch(contract, /Spec file/);
	assert.match(contract, /never read files under \.pi\/pi-pair/);
	for (const path of [".pi/pi-pair/specs/flow.md", join(h.cwd, ".pi/pi-pair/specs"), ".pi/pi-pair/../pi-pair/logs/test.log", ".pi/pi-pair"]) {
		assert.match(h.gate("read", { path }).reason, /^Nothing under \.pi\/pi-pair is read in Spec: the contract carries the spec's content/);
	}
	assert.equal(h.gate("grep", { pattern: "retry", path: ".pi/pi-pair/specs" }).block, true);
	const blocked = h.entries.findLast((entry) => entry.customType === "pi-pair-trace")!.data;
	assert.deepEqual([blocked.event, blocked.tool, blocked.path], ["read_blocked", "grep", ".pi/pi-pair/specs"]);
	// Everything else in the project is still readable, including the directory above.
	assert.equal(h.gate("ls", { path: ".pi" }), undefined);
	assert.equal(h.gate("read", { path: "src/index.ts" }), undefined);
	assert.equal(h.gate("grep", { pattern: "retry" }), undefined);
});

/** The profile dialog, one tab at a time as askEach puts it: each value picks the option it starts. Other dialogs get nothing. */
const TABS = ["Who writes the code?", "How much help should the model give while the user writes code?", "When should the model pause?"];
const profileOf = (...values: string[]) => (title: string, options: string[]) => {
	const i = TABS.findIndex((question) => title.includes(question));
	return i < 0 ? undefined : options.find((option) => option.startsWith(values[i]));
};
const guided = profileOf("Coach", "Hints", "After each small change");
const driving = profileOf("Delegate", "Solution", "After finishing the requested work");

test("spec approval always asks for the profile, then starts the first unfinished task and closes the menus", async (t) => {
	for (const entry of ["menu", "command"]) for (const driver of ["human", "model"] as const) {
		const h = harness(t); await h.init(true); approveAll(h);
		writeState(stateFile(h.file), { ...h.spec().state, specAgreed: false, tasks: { 1: "done", 2: "agreed" } });
		await h.command("pair", "flow");
		const seen = h.route(...(entry === "menu" ? ["Specs", "Edit spec", `${FLOW} · draft`, APPROVE_SPEC] : []));
		const select = h.ui.select;
		let questions = 0;
		h.ui.select = async (title, options) => {
			if (title.includes(" › Profile\n")) {
				questions++;
				if (title.includes(TABS[0])) assert.match(title, /Task order[\s\S]*Task 1: Backoff[\s\S]*Task 2: Report/);
				assert.equal(h.spec().state.specAgreed, false);
				assert.equal(h.messages.some(({ options }) => options?.triggerTurn), false);
				return (driver === "model" ? driving : guided)(title, options);
			}
			return select(title, options);
		};
		await h.command(entry === "menu" ? "pair" : "pair:approve");
		assert.equal(questions, 3);
		assert.equal(h.spec().state.profile?.driver, driver);
		assert.deepEqual(h.editorTexts, [""]);
		assert.match(h.messages.at(-1).message.content, /^Pair on task 2: Report from .*flow.md/);
		assert.equal(h.messages.at(-1).options.triggerTurn, true);
		assert.match(h.context().at(-1).content, /Task: 2: Report/);
		assert.equal(h.active().includes("edit"), driver === "model");
		const returned = h.route(); await h.settle();
		assert.match(returned[0][0], /^Pair › Pairing › flow › Task 2/);
	}
});

test("Unapprove spec preserves tasks and profile, revokes Pairing and restores Approve spec", async (t) => {
	const h = harness(t);
	await h.init(true);
	approveAll(h);
	await pairWithSpec(h, driving);
	const before = h.spec();
	const seen = h.route("Specs", "Edit spec", `${FLOW} · approved`, "Reopen spec for editing");
	await h.command("pair");
	assert.deepEqual(h.spec().state, { ...before.state, revision: before.state.revision + 1, specAgreed: false });
	assert.equal(h.spec().text, before.text);
	assert.ok(seen.at(-1)![1].includes(APPROVE_SPEC));
	assert.ok(!seen.at(-1)![1].includes("Reopen spec for editing"));
	assert.ok(!seen.at(-1)![1].includes("Pair now"));
	assert.equal(h.gate("edit").block, true);
	assert.equal(h.messages.some(({ options }) => options?.triggerTurn), false);
});

test("profile Submit is required for spec startup; cancellation, dirty buffers and intervening changes start nothing", async (t) => {
	for (const outcome of ["submit", "cancel", "unsaved", "changed"] as const) {
		let asked = false;
		const h = harness(t, (method, args) => {
			if (method === "handshake") return { version: 1, editor: "test", capabilities: ["ask", "buffer_state"] };
			if (method === "buffer_state") return { ok: true, buffers: args.paths.map((path: string) => ({ path, open: true, modified: asked && outcome === "unsaved" })) };
			if (method === "ask") {
				asked = true;
				assert.match(args.questions[0].question, /Task order[\s\S]*Task 1: Backoff/);
				assert.equal(h.spec().state.specAgreed, false);
				if (outcome === "changed") writeState(stateFile(h.file), { ...h.spec().state, orderChosen: false });
				return { ok: true, answers: args.questions.map((q: any) => outcome === "cancel" ? null : { answer: q.options[0], typed: false }) };
			}
		});
		await h.start(); await h.init(true); approveAll(h);
		writeState(stateFile(h.file), { ...h.spec().state, specAgreed: false });
		h.route(APPROVE_SPEC); await h.command("pair:tasks");
		assert.equal(asked, true);
		assert.equal(h.spec().state.specAgreed, outcome === "submit");
		assert.equal(h.messages.some(({ options }) => options?.triggerTurn), outcome === "submit");
		assert.deepEqual(h.editorTexts, outcome === "submit" ? [""] : []);
		if (outcome === "unsaved" || outcome === "changed") assert.match(h.notices.at(-1)!, /changed while approving|unsaved changes/i);
	}
});

test("approving a spec with every task done offers Unapprove spec without starting work", async (t) => {
	const h = harness(t);
	await h.init(true);
	approveAll(h);
	const state = h.spec().state;
	for (const id of Object.keys(state.tasks)) state.tasks[id] = "done";
	state.specAgreed = false;
	writeState(stateFile(h.file), state);
	const seen = h.route("Approve spec");
	await h.command("pair:tasks");
	assert.deepEqual(seen.map(([title]) => title), [SPEC_MENU, SPEC_MENU]);
	assert.ok(seen[1][1].includes("Reopen spec for editing"));
	assert.ok(!seen[1][1].includes("Pair now"));
	assert.equal(h.messages.some(({ options }) => options?.triggerTurn), false);
});

test("Pairing lists only approved specs; browsing Edit spec or a summary never withdraws approval", async (t) => {
	const h = harness(t);
	await h.init(true);
	h.route("Pair", "With a spec");
	await h.command("pair");
	assert.equal(h.spec().view.ready, false);
	assert.equal(h.gate("edit").block, true);
	approveAll(h);
	await pairWithSpec(h, driving);
	const state = readFileSync(stateFile(h.file), "utf8");
	const active = h.entries.findLast((entry) => entry.customType === "pi-pair").data;
	const tools = h.active();
	h.route("Specs", "Edit spec", `${FLOW} · approved`, "1. Backoff · approved", BACK, BACK, BACK, BACK);
	await h.command("pair");
	assert.equal(readFileSync(stateFile(h.file), "utf8"), state);
	assert.deepEqual(h.entries.findLast((entry) => entry.customType === "pi-pair").data, active);
	assert.deepEqual(h.active(), tools);
	assert.match(h.statuses.at(-1)!, /Pairing: flow.*Driver: model/);
	// The only real change here is a submitted new task; blank/cancelled prompts preserve the approval.
	for (const answer of [undefined, " "]) {
		h.answers(() => answer);
		h.route("Specs", "Edit spec", `${FLOW} · approved`, "New task");
		await h.command("pair");
		assert.equal(readFileSync(stateFile(h.file), "utf8"), state);
	}
	h.answers(() => "Reconnect");
	h.route("Specs", "Edit spec", `${FLOW} · approved`, "New task");
	await h.command("pair");
	assert.equal(h.spec().state.specAgreed, false);
	assert.equal(h.spec().parsed.tasks.at(-1)!.name, "Reconnect");
	assert.equal(h.gate("edit").block, true);
});

test("reopening discussion withdraws spec approval; saving changes reopens only the affected task", async (t) => {
	const h = harness(t); await h.init(true); approveAll(h); await pairWithSpec(h, driving);
	h.route("Specs", "Edit spec", `${FLOW} · approved`, "2. Report · approved", "Reopen discussion…");
	h.answers(() => "Change the reporting outcome."); await h.command("pair");
	assert.equal(h.spec().state.specAgreed, false);
	await h.turn(h.userMessages.at(-1)!, "extension");
	await h.write(taskWrite(h, "2", { Summary: "Show a helpful error." }));
	assert.deepEqual(h.spec().state.tasks, { 1: "agreed", 2: "finalised" });
	assert.equal(h.spec().state.orderChosen, false);
	assert.equal(h.gate("edit").block, true);
});

test("missing generated views can be listed, regenerated and deleted without losing authoritative data", async (t) => {
	const h = harness(t); await h.init(true);
	const before = h.spec().state;
	rmSync(h.file);
	h.route("Specs", "Edit spec", `${FLOW} · draft`, "Show spec file"); await h.command("pair");
	assert.match(readFileSync(h.file, "utf8"), /^<!-- Generated by pi-pair/);
	assert.deepEqual(h.spec().state, before);
	rmSync(h.file);
	h.route("Delete spec", "Delete spec"); await h.command("pair:tasks");
	assert.equal(existsSync(stateFile(h.file)), false);
});

test("dated lists sort by full creation time then name; completing and restoring preserve the spec records", async (t) => {
	const h = harness(t);
	const dir = join(h.cwd, ".pi/pi-pair/specs");
	mkdirSync(dir, { recursive: true });
	const make = (name: string, created: string, approved = false) => {
		const file = join(dir, `${name}.md`);
		seedSpec(file, SPEC, { created, tasks: { 1: approved ? "agreed" : "draft", 2: approved ? "agreed" : "draft" }, specAgreed: approved });
		return file;
	};
	make("old", "2026-01-05T12:00:00.000Z");
	const fresh = make("new", "2026-03-20T12:00:00.000Z", true);
	make("b", "2026-03-20T11:00:00.000Z");
	make("a", "2026-03-20T11:00:00.000Z");
	const run = async (...picks: string[]) => { const seen = h.route(...picks); await h.command("pair"); return seen; };
	const NEW = "20/03/26 new";
	const listed = await run("Specs", "Edit spec");
	assert.deepEqual(listed.at(-1)![1], [`${NEW} · approved`, "20/03/26 a · draft", "20/03/26 b · draft", "05/01/26 old · draft", BACK]);
	const pairing = await run("Pair", "With a spec");
	assert.deepEqual(pairing.at(-1)![1], [NEW, BACK]);
	const before = loadSpec(fresh).state;
	await run("Specs", "Edit spec", `${NEW} · approved`, "Archive spec", "Archive spec with unfinished tasks");
	assert.deepEqual(loadSpec(fresh).state, { ...before, revision: before.revision + 1, done: true });
	await run("Specs", "Archived specs", NEW, BACK);
	assert.equal(loadSpec(fresh).state.done, true);
	await run("Specs", "Archived specs", NEW, "Restore");
	assert.deepEqual(loadSpec(fresh).state, { ...before, revision: before.revision + 2, done: false });
	assert.equal(loadSpec(fresh).view.ready, true);
});

test("closing a spec requires confirmation and preserves its tasks and approval", async (t) => {
	for (const approved of [false, true]) {
		const h = harness(t);
		await h.init(true);
		if (approved) { approveAll(h); await pairWithSpec(h); }
		const before = h.spec().state;
		h.route("Archive spec");
		await h.command("pair:tasks");
		assert.deepEqual(h.spec().state, before, "cancelling confirmation keeps the spec open");
		h.route("Archive spec", "Archive spec with unfinished tasks");
		await h.command("pair:tasks");
		assert.deepEqual(h.spec().state, { ...before, revision: before.revision + 1, done: true });
		assert.deepEqual(h.entries.findLast((entry) => entry.customType === "pi-pair").data,
			{ pair: true, activity: "home", spec: undefined, selection: undefined });
		const completed = h.route("Specs", "Archived specs");
		await h.command("pair");
		assert.deepEqual(completed.at(-1)![1], [FLOW, BACK]);
	}
});

test("specs with unreadable state list by state mtime without changing either file; Markdown alone stays unlisted", async (t) => {
	const h = harness(t);
	const dir = join(h.cwd, ".pi/pi-pair/specs");
	mkdirSync(dir, { recursive: true });
	const file = join(dir, "broken.md");
	writeFileSync(file, SPEC);
	writeFileSync(stateFile(file), "{");
	writeFileSync(join(dir, "unlisted.md"), SPEC);
	const date = new Date("2026-01-05T12:00:00.000Z");
	utimesSync(stateFile(file), date, date);
	const listed: string[][] = [];
	h.ui.select = async (title, options) => {
		if (title === "Pair › Spec › Edit spec") listed.push(options);
		return title === "Pair" ? "Specs" : title === "Pair › Spec" ? "Edit spec" : undefined;
	};
	await h.command("pair");
	await h.command("pair");
	assert.deepEqual(listed, [["05/01/26 broken · draft", BACK], ["05/01/26 broken · draft", BACK]]);
	assert.equal(readFileSync(stateFile(file), "utf8"), "{");
	assert.equal(readFileSync(file, "utf8"), SPEC);
	assert.equal(existsSync(stateFile(join(dir, "unlisted.md"))), false);
});

const approveAll = (h: ReturnType<typeof harness>) => writeState(stateFile(h.file),
	{ ...h.spec().state, tasks: Object.fromEntries(h.spec().parsed.tasks.map((task) => [task.id, "agreed"])), orderChosen: true, specAgreed: true });
test("Pair reuses the saved profile untouched; Learn is a mode chosen in the profile, and entering never rewrites it", async (t) => {
	const h = harness(t);
	await h.init(true);
	approveAll(h);
	writeState(stateFile(h.file), { ...h.spec().state, profile: { driver: "model", assistance: "examples", checkpoint: "after_slice", learning: "off", testing: { tests: "asked", running: "handback" } } });
	const before = h.spec().state;
	const menus = h.route("Pair", "With a spec", FLOW);
	await h.command("pair");
	assert.deepEqual(menus[0], ["Pair", ["Pair", "Specs"]]);
	assert.equal(menus.at(-1)![0], "Pair › Pairing › flow tasks");
	assert.deepEqual(h.spec().state, before); // Entering writes nothing and asks nothing.
	assert.match(h.statuses.at(-1)!, /Driver: model.*Learning: off$/);
	assert.equal(menus.some(([title]) => title.includes("Profile")), false);
	assert.equal(h.messages.some(({ options }) => options?.triggerTurn), false);

	// Learn is chosen explicitly, and then it stays.
	h.ui.select = async (title, options) => profileOf("Learn", "Examples", "After finishing the requested work")(title, options);
	await h.command("pair:profile");
	assert.deepEqual(h.spec().state.profile, { ...before.profile, driver: "human", learning: "on" });
	assert.match(h.statuses.at(-1)!, /Driver: user.*Learning: on$/);
	h.route("2. Report", "Implement task");
	await h.command("pair:tasks");
	assert.match(pairContracts(h)[0], /Profile: user drives · examples · After finishing the requested work · learning · tests: Light/);
	await h.settle();
	await h.start();
	h.route("Pair", "With a spec", FLOW);
	await h.command("pair");
	assert.equal(h.spec().state.profile?.learning, "on"); // Entering through Pair does not turn it off.
	assert.match(h.statuses.at(-1)!, /Learning: on$/);
});

test("Without a spec Pairing starts at once and names its mode; the profile chosen later is remembered with the session", async (t) => {
	const h = harness(t);
	const seen = h.route("Pair", "Without a spec");
	await h.command("pair");
	assert.deepEqual(seen.map(([title]) => title), ["Pair", "Pair › Pairing"]); // No profile dialog.
	assert.equal(h.gate("write").block, true); // Pairing, on the starting profile.
	assert.match(h.statuses.at(-1)!, /Pairing · Driver: user · Pause: after each small change · Assistance: hints · Learning: off$/);
	assert.deepEqual(h.visible().map(({ message }) => [message.content, message.details.badge]),
		[["Coach mode; change it under Options › Profile. What should Pair work on?", "Pair"]]);

	// Learn is a profile mode; without a spec the session keeps it across Exit and re-entry.
	const choose = (...values: string[]) => { h.ui.select = async (title, options) => profileOf(...values)(title, options); return h.command("pair:profile"); };
	await choose("Learn", "Hints", "After each small change");
	assert.match(h.statuses.at(-1)!, /Driver: user.*Learning: on$/);
	await h.command("pair:exit");
	h.route("Pair", "Without a spec");
	await h.command("pair");
	assert.match(h.statuses.at(-1)!, /Learning: on$/);
	assert.deepEqual(h.visible().at(-1)!.message.content, "Learn mode; change it under Options › Profile. What should the user learn?");
	assert.equal(h.visible().at(-1)!.message.details.badge, "Learn");

	// And across a reload, which used to forget a chosen driver.
	await choose("Delegate", "Solution", "After finishing the requested work");
	await h.start();
	assert.match(h.statuses.at(-1)!, /Pairing · Driver: model · Pause: after requested work · Learning: off$/);
	assert.match(h.gate("write").reason, /active user request with Model driving/);
	assert.equal(h.messages.some((message) => message.options?.triggerTurn), false);
});

test("the Pairing menu's Profile row sends closed questions and returns on submit or cancel", async (t) => {
	const asks: any[] = [];
	let cancel = false;
	const h = harness(t, async (method, args) => {
		if (method === "handshake") return { version: 1, editor: "test", capabilities: ["ask", "buffer_state"] };
		if (method === "buffer_state") return { ok: true, buffers: args.paths.map((path: string) => ({ path, open: false, modified: false })) };
		if (method === "ask") {
			asks.push(args);
			return { ok: true, answers: args.questions.map((q: any) => cancel ? null : { answer: q.options[0], typed: false }) };
		}
	});
	await h.start();
	h.route("Pair", "Without a spec");
	await h.command("pair");
	await h.init(true);
	approveAll(h);
	h.route("Pair", "With a spec", FLOW);
	await h.command("pair");
	assert.equal(asks.length, 0); // Entering Pair asks nothing, with or without a spec.
	let saved: unknown;
	for (cancel of [false, true]) {
		const menus = h.route("Profile");
		await h.command("pair:tasks");
		assert.deepEqual(menus.map(([title]) => title), [PAIR_MENU, PAIR_MENU]);
		assert.equal(asks.at(-1).title, "Pair › Pairing › flow › Profile");
		assert.equal(asks.at(-1).questions.length, 3);
		assert.ok(asks.at(-1).questions.every((q: any) => q.closed));
		if (!cancel) saved = h.spec().state.profile; // Submitting the starting values saves them.
		assert.deepEqual(h.spec().state.profile, saved);
	}
	assert.ok(saved);
	cancel = true;
	await proposeProfile(h, { mode: "delegate", reason: "Try this." });
	assert.equal(asks.at(-1).title, "Pair › Pairing › flow › Profile");
	assert.match(asks.at(-1).questions[0].question, /The model proposes a change: Try this/);
	assert.equal(asks.at(-1).questions[0].options[0], "Delegate · the model writes, the user reviews (proposed)");
	assert.deepEqual(h.spec().state.profile, saved);
	// Testing is the developer's alone: the model has no way to propose it, and the profile dialog has no tab for it.
	assert.equal("testing" in profileParameters.properties, false);
	assert.equal(asks.every(({ questions }) => questions.every((q: any) => q.label !== "Testing")), true);
	assert.equal(h.messages.some((message) => message.options?.triggerTurn), false);
});

test("the profile is saved with the spec, the latest choice winning; it follows tasks and the next-session control", async (t) => {
	const h = harness(t);
	await h.init(true);
	approveAll(h);
	await pairWithSpec(h, profileOf("Coach", "Examples", "After each small change"));
	assert.match(h.statuses.at(-1)!, /Pairing: flow · Task: 1 \(1 of 2\) · Driver: user · Pause: after each small change · Assistance: examples · Learning: off$/);
	assert.deepEqual(h.spec().state.profile, { driver: "human", assistance: "examples", checkpoint: "each_step", learning: "off", testing: { tests: "asked", running: "handback" } });
	assert.equal(h.visible().length, 0);

	// The dialog opens on the current values, and the latest choice wins.
	const solo = { driver: "human", assistance: "solution", checkpoint: "after_slice", learning: "off", testing: { tests: "asked", running: "handback" } };
	const offered: string[][] = [];
	h.ui.select = async (title, options) => { offered.push(options); return profileOf("Coach", "Solution", "After finishing the requested work")(title, options); };
	await h.command("pair:profile");
	assert.deepEqual(offered.map((options) => options[0]), ["Coach · the user writes, the model guides (current)", "Examples (current)", "After each small change (current)"]);
	assert.deepEqual(h.spec().state.profile, solo);
	assert.match(h.statuses.at(-1)!, /Driver: user · Pause: after requested work · Assistance: solution · Learning: off$/);
	// Cancelling, or a typed answer, changes nothing.
	h.ui.select = async () => undefined;
	await h.command("pair:profile");
	h.ui.select = async (title) => title.includes(TABS[0]) ? "Other…" : undefined;
	h.answers(() => "The model");
	await h.command("pair:profile");
	h.answers(() => undefined);
	assert.deepEqual(h.spec().state.profile, solo);

	// The session carries no profile, so task changes and handoff keep the spec's without asking again.
	h.route("2. Report", "Implement task");
	await h.command("pair:tasks");
	assert.deepEqual(h.entries.findLast((entry) => entry.customType === "pi-pair").data, { pair: true, activity: "pairing", spec: "flow", selection: "2" });
	await h.command("pair:next");
	const kept: any[] = [];
	await h.sessions[0].setup({ appendCustomEntry: (_type: string, data: any) => kept.push(data) });
	assert.deepEqual(kept, [{ pair: true, activity: "pairing", spec: "flow", selection: "2" }]);
	const sessionManager = h.ctx.sessionManager as any;
	const asked: string[] = [];
	h.ui.select = async (title) => { asked.push(title); return undefined; };
	sessionManager.getBranch = () => kept.map((data) => ({ type: "custom", customType: "pi-pair", data }));
	h.start();
	assert.match(h.statuses.at(-1)!, /Driver: user · Pause: after requested work · Assistance: solution · Learning: off$/);
	assert.deepEqual(asked, []);

	// Without a saved profile the starting one applies, and grants nothing.
	const { profile: _dropped, ...unchosen } = h.spec().state;
	writeState(stateFile(h.file), unchosen);
	h.emit("session_tree");
	assert.match(h.statuses.at(-1)!, /Driver: user · Pause: after each small change · Assistance: hints · Learning: off$/);
	assert.equal(h.gate("edit", { path: "src/retry.ts" }).block, true);

	// E5: a reply that lands after Stop saves nothing.
	let release!: (value: string) => void;
	let reached!: () => void;
	const opened = new Promise<void>((resolve) => { reached = resolve; });
	h.ui.select = (title) => title.includes(TABS[0]) ? (reached(), new Promise<string>((resolve) => { release = resolve; })) : Promise.resolve(undefined);
	const late = h.command("pair:profile");
	await opened;
	await h.command("pair:exit");
	release("The model");
	await late;
	assert.equal(h.spec().state.profile, undefined);
});

test("the model driving can edit immediately; no file approval tool or dialog is needed", async (t) => {
	const h = harness(t);
	await h.init(true);
	approveAll(h);
	mkdirSync(join(h.cwd, "src"));
	await pairWithSpec(h, driving);
	const profiled = /Pairing: flow · Task: 1 \(1 of 2\) · Driver: model · Pause: after requested work · Learning: off$/;
	assert.match(h.statuses.at(-1)!, profiled);
	// Implement task starts the turn at once, without a file-approval dialog.
	const started = h.route("1. Backoff · next", "Implement task");
	await h.command("pair:tasks");
	assert.deepEqual(started.map(([title]) => title), [PAIR_MENU, "Pair › Pairing › flow › Task 1\nBackoff"]);
	assert.match(h.messages.at(-1).message.content, /^Pair on task 1: Backoff from .*settled there\.$/s);
	assert.equal(h.messages.at(-1).options.triggerTurn, true);
	assert.match(pairContracts(h)[0], /^Task: 1: Backoff\.$/m);
	assert.deepEqual(h.active(), ["read", "bash", "write", "edit", "grep", "find", "ls", "pair_ask", "pair_profile", "pair_report", "pair_read"]);
	assert.equal(h.tools.has("pair_files"), false);
	assert.equal(h.gate("edit", { path: "src/retry.ts" }), undefined);
	assert.doesNotMatch(pairContracts(h)[0], /pair_files|Confirmed files|No files confirmed/);
	assert.equal(h.gate("edit", { path: "../outside.ts" }), undefined);
	for (const path of [".pi/pi-pair/specs/flow.md", "src"]) {
		assert.equal(h.gate("edit", { path }).block, true);
	}
	await h.settle();
	assert.equal(h.spec().state.tasks["1"], "agreed");
	await h.turn("Add retry.");
	assert.equal(h.gate("edit", { path: "src/retry.ts" }), undefined);
	await h.command("pair:exit");
	assert.equal(h.gate("edit", { path: "src/retry.ts" }).block, true);
	assert.equal(h.statuses.at(-1), undefined);
});

test("pair_report hands a slice back: code returns to the task for review, and only the developer marks it done", async (t) => {
	const h = harness(t);
	await h.init(true);
	approveAll(h);
	await pairWithSpec(h, driving);
	// Implement task 1 with the model driving.
	h.route("1. Backoff · next", "Implement task");
	await h.command("pair:tasks");
	const report = (params: any) => h.tools.get("pair_report").execute("report", params, undefined, undefined, h.ctx);

	// With an approved spec the tool is available; the model's contract tells it to report when the slice is done.
	assert.ok(h.active().includes("pair_report"));
	assert.match(pairContracts(h)[0], /Call pair_report when returning task work/);

	// A report for another task is refused, and schedules no return.
	await assert.rejects(report({ task: "2", status: "implemented", summary: "done" }), /implementing task 1, not 2/);

	// The selected task: accepted, told to stop, and never marked done by the report.
	assert.match(await said(report({ task: "1", status: "implemented", summary: "Added backoff; ran the tests." })), /The model must stop here/);
	assert.equal(h.spec().state.tasks["1"], "agreed");

	// When the turn settles, the summary is announced and the task's actions open with Mark done first.
	const offered: [string, string[]][] = [];
	h.ui.select = async (title, options) => { offered.push([title, options]); return undefined; };
	const visibleBefore = h.visible().length;
	await h.settle();
	assert.equal(h.visible().length, visibleBefore); // No files changed; the task menu is the result surface.
	assert.deepEqual(offered.at(-1), ["Pair › Pairing › flow › Task 1\nBackoff", ["Mark task as done", "Implement task", "Implement task with instructions…", BACK]]);
	assert.equal(h.spec().state.tasks["1"], "agreed");

	// A blocked report returns the same way, but offers Implement + prompt first.
	offered.length = 0;
	await h.turn("Continue task 1.");
	await said(report({ task: "1", status: "blocked", summary: "The client API is missing." }));
	await h.settle();
	assert.deepEqual(offered.at(-1), ["Pair › Pairing › flow › Task 1\nBackoff", ["Implement task with instructions…", "Implement task", "Mark task as done", BACK]]);
	assert.equal(h.visible().length, visibleBefore + 1);
	assert.match(h.visible().at(-1).message.content, /work blocked\. The client API is missing.*send instructions to continue/);
	assert.deepEqual(h.messages.at(-1).message.details.summary.files, []);
	assert.doesNotMatch(h.statuses.at(-1)!, /Ready for user review/);

	// A report for a task that is already done is refused, and leaves the completion as the developer set it.
	await h.turn("Check task 1.");
	writeState(stateFile(h.file), { ...h.spec().state, tasks: { ...h.spec().state.tasks, "1": "done" } });
	await assert.rejects(report({ task: "1", status: "implemented", summary: "done" }), /no longer active/);

	// With the spec reopened for editing there is no task list to return to, so the tool refuses. (A refresh updates the cached ready flag, as a real reopen does.)
	writeState(stateFile(h.file), { ...h.spec().state, tasks: { ...h.spec().state.tasks, "1": "agreed" }, specAgreed: false });
	await h.emit("before_agent_start", { systemPrompt: "base" });
	await assert.rejects(report({ task: "1", status: "implemented", summary: "done" }), /no task to report on here/);
});

test("pair_report follows typed requests without a menu-selected task", async (t) => {
	for (const status of ["implemented", "blocked"]) {
		const h = harness(t);
		await h.init(true);
		approveAll(h);
		await pairWithSpec(h, driving);
		assert.equal(h.entries.findLast((entry) => entry.customType === "pi-pair").data.selection, undefined);
		await h.turn("Do the work and let me know when you stop.");
		assert.match(pairContracts(h)[0], /^Task: 1: Backoff\.$/m);
		assert.match(pairContracts(h)[0], /Call pair_report/);
		const before = h.spec().state;
		assert.equal(h.gate("write", { path: "retry.ts" }), undefined);
		await h.tools.get("write").execute("write", { path: "retry.ts", content: "// checked\n" }, undefined, undefined, h.ctx);
		const report = (task = "1") => h.tools.get("pair_report").execute("report", { task, status, summary: "Checked the slice." }, undefined, undefined, h.ctx);
		await assert.rejects(report("2"), /implementing task 1, not 2/);
		assert.match(await said(report()), /The model must stop/);
		const offered: [string, string[]][] = [];
		h.ui.select = async (title, options) => { offered.push([title, options]); return undefined; };
		await h.settle();
		assert.equal(h.visible().length, 1); // One action/problem notice, not another report on return to the menu.
		const notice = h.visible()[0].message;
		assert.match(notice.content, status === "blocked" ? /Task 1: Backoff — work blocked\. Checked the slice.*send instructions to continue/
			: /Task 1: Backoff — changes ready for user review\. The user marks the task complete\./);
		assert.equal(notice.details.review.partial, status === "blocked");
		assert.equal(/Ready for user review/.test(h.statuses.at(-1)!), status !== "blocked");
		assert.equal(offered.at(-1)?.[0], "Pair › Pairing › flow › Task 1\nBackoff");
		assert.equal(offered.at(-1)?.[1][0], status === "blocked" ? "Implement task with instructions…" : "Mark task as done");
		assert.deepEqual(h.spec().state, before); // Reporting never approves or completes a task.
		await assert.rejects(report(), /no longer active/);
	}
});

test("pair_report cannot report or return to a superseded request", async (t) => {
	for (const change of ["pause", "deliver", "exit"]) {
		const h = harness(t);
		await h.init(true);
		approveAll(h);
		await pairWithSpec(h, driving);
		await h.turn("Work on the first task.");
		const report = () => h.tools.get("pair_report").execute("report", { task: "1", status: "blocked", summary: "Stopped." }, undefined, undefined, h.ctx);
		await report();
		if (change === "exit") {
			await h.command("pair:exit");
		} else {
			await h.emit("input", { text: "Wait, inspect first.", source: "rpc" });
			await assert.rejects(report(), /no longer active/);
			if (change === "deliver") h.deliver(user("Wait, inspect first."));
		}
		if (change === "exit") await assert.rejects(report(), /no task to report/);
		const offered = h.route();
		await h.settle();
		assert.deepEqual(offered, []);
		assert.equal(h.visible().length, 0); // An old report must not reappear as a current problem after scope changes.
	}
});

const user = (text: string) => ({ role: "user", content: [{ type: "text", text }], timestamp: 0 });
/** The Pair contracts on one model call, as text. */
const pairContracts = (h: ReturnType<typeof harness>): string[] => h.context().filter((message: any) => message.customType === CONTRACT)
	.map((message: any) => message.content);
const requestOf = (contract: string) => Number(contract.match(/^Request (\d+);/m)![1]);
/** The text a Pair tool answered with. */
const said = async (result: Promise<any>) => (await result).content[0].text;
/** The model proposes a profile change with pair_profile. */
const proposeProfile = (h: ReturnType<typeof harness>, params: Record<string, string>) =>
	h.tools.get("pair_profile").execute("profile", params, undefined, undefined, h.ctx);
/** Entering Pair asks for no profile; one other than the starting one is submitted through the profile control, as the developer would. */
const submitProfile = async (h: ReturnType<typeof harness>, answer: (title: string, options: string[]) => string | undefined) => {
	if (answer !== guided) await h.command("pair:profile");
};
const pairNoSpec = async (h: ReturnType<typeof harness>, answer = guided) => {
	let entered = false;
	h.ui.select = async (title, options) => title === "Pair" ? "Pair" : title === "Pair › Pairing"
		? entered ? undefined : (entered = true, "Without a spec") : answer(title, options);
	await h.command("pair");
	await submitProfile(h, answer);
};
const pairWithSpec = async (h: ReturnType<typeof harness>, answer = guided) => {
	h.ui.select = async (title, options) => title === "Pair" ? "Pair" : title === "Pair › Pairing" ? "With a spec"
		: title === "Pair › Pairing › With a spec" ? FLOW : answer(title, options);
	await h.command("pair");
	await submitProfile(h, answer);
};

/** Start Pairing on the approved spec with a saved user-driving, learning-on profile. */
const pairLearning = async (h: ReturnType<typeof harness>) => {
	approveAll(h);
	const state = readState(stateFile(h.file));
	writeState(stateFile(h.file), { ...state, profile: { driver: "human", assistance: "hints", checkpoint: "each_step", learning: "on", testing: { tests: "asked", running: "handback" } } });
	await pairWithSpec(h);
};

const RESPONSE_CHOICES = ["Continue", "Check user changes", "Explain that differently", "Show a hint", "Enter a request…"];

test("automatic response gate is idle, deduplicated, cancellable and reusable with the latest step context", async (t) => {
	const h = harness(t);
	await h.init(true);
	await pairLearning(h);
	const seen: string[][] = [];
	h.ui.select = async (_title, options) => { seen.push(options); return undefined; };
	await h.turn("Help me add backoff.");
	const count = h.messages.length;
	await h.settle();
	assert.deepEqual(seen, [RESPONSE_CHOICES]);
	assert.equal(h.messages.length, count);
	assert.deepEqual(h.widgets.at(-1), ["Ctrl+Alt+O Options"]);
	await h.settle(); // Duplicate notification must not reopen a cancelled chooser.
	assert.equal(seen.length, 1);
	for (const [label, guide] of [[RESPONSE_CHOICES[0], "continue"], [RESPONSE_CHOICES[1], "review"], [RESPONSE_CHOICES[2], "explain"], [RESPONSE_CHOICES[3], "hint"]]) {
		h.ui.select = async () => label;
		const before = h.messages.length;
		await h.command("pair:respond");
		assert.equal(h.messages.length, before + 1);
		assert.equal(h.messages.at(-1).message.details.guide, guide);
		assert.match(h.context().at(-1).content, /Original scope: Help me add backoff/);
		assert.match(h.context().at(-1).content, /Task: 1: Backoff/);
		if (guide === "continue") assert.doesNotMatch(h.context().at(-1).content, /No saved user-code context/);
		for (const tool of ["edit", "write", "pair_write", "pair_report"]) assert.equal(h.gate(tool).block, true, tool);
		await assert.rejects(h.tools.get("pair_report").execute("report", { task: "1", status: "implemented", summary: "No" }, undefined, undefined, h.ctx), /Guidance cannot report/);
		h.ui.select = async (_title, options) => { seen.push(options); return undefined; };
		await h.settle();
		assert.deepEqual(seen.at(-1), RESPONSE_CHOICES);
		assert.equal(h.spec().state.tasks["1"], "agreed");
	}
});

test("saved-edit review checks only the latest code context and fails closed on unsaved, missing or unchanged edits", async (t) => {
	for (const state of ["saved", "unsaved", "unchanged", "unavailable", "missing", "unknown"] as const) {
		let modified = false, failed = false;
		const h = harness(t, (method, args) => {
			if (method === "handshake") return { version: 1, editor: "test", capabilities: ["buffer_state"] };
			if (method === "buffer_state") return failed ? { ok: false, error: "Unavailable" }
				: { ok: true, buffers: args.paths.map((path: string) => ({ path, open: true, modified })) };
		});
		await h.start();
		await h.init(true);
		await pairLearning(h);
		const file = join(h.cwd, "retry.ts");
		writeFileSync(file, "retry();\n");
		await h.turn("Help me bound retry.ts.");
		if (state !== "unknown") await h.emit("tool_result", { toolName: "read", input: { path: "retry.ts" }, content: [], isError: false });
		h.ui.select = async () => undefined;
		await h.settle();
		if (state === "saved" || state === "unsaved") writeFileSync(file, "retry(3);\n");
		if (state === "missing") rmSync(file);
		modified = state === "unsaved";
		failed = state === "unavailable";
		h.ui.select = async () => RESPONSE_CHOICES[1];
		await h.command("pair:respond");
		const contract = h.context().at(-1).content;
		if (state === "saved") assert.doesNotMatch(contract, /No saved change|has unsaved edits|could not be checked|No saved user-code context/);
		if (state === "unsaved") assert.match(contract, /has unsaved edits.*do not judge the edit/);
		if (state === "unchanged") assert.match(contract, /No saved change since the latest guidance/);
		if (state === "unavailable" || state === "missing") assert.match(contract, /could not be checked.*do not claim the edit passed/);
		if (state === "unknown") assert.match(contract, /No saved user-code context/);
		assert.equal(h.spec().state.tasks["1"], "agreed");
	}
});

test("an open chooser stays idle and duplicate reopen attempts cannot submit twice", async (t) => {
	const h = harness(t);
	await h.init(true);
	await pairLearning(h);
	let release!: (value?: string) => void;
	let opened = 0;
	h.ui.select = async () => { opened++; return new Promise((resolve) => { release = resolve; }); };
	await h.turn("Help with the first step.");
	const before = h.messages.length;
	await h.settle();
	assert.equal(opened, 1);
	await h.command("pair:respond");
	await h.settle();
	assert.equal(opened, 1);
	assert.equal(h.messages.length, before);
	release(RESPONSE_CHOICES[3]);
	await new Promise((resolve) => setTimeout(resolve, 10));
	assert.equal(h.messages.length, before + 1);
});

test("a gate defers to an already open Tasks control and presents once that control closes", async (t) => {
	const h = harness(t);
	await h.init(true);
	await pairLearning(h);
	await h.turn("Guide this step.");
	let close!: () => void;
	let gates = 0;
	h.ui.select = async (title) => {
		if (title.startsWith("Pair › Learn › Respond")) { gates++; return undefined; }
		return new Promise<undefined>((resolve) => { close = () => resolve(undefined); });
	};
	const tasks = h.command("pair:tasks");
	await h.settle();
	assert.equal(gates, 0);
	close();
	await tasks;
	await new Promise((resolve) => setTimeout(resolve, 10));
	assert.equal(gates, 1);
});

test("guidance actions stay read-only after a submitted increase to model-driving", async (t) => {
	for (const choice of RESPONSE_CHOICES.slice(0, 4)) {
		const h = harness(t);
		await h.init(true);
		await pairLearning(h);
		await h.turn("Guide this step.");
		h.ui.select = async () => undefined;
		await h.settle();
		h.ui.select = async () => choice;
		await h.command("pair:respond");
		h.ui.select = async (title, options) => driving(title, options);
		await h.command("pair:profile");
		for (const name of ["edit", "write", "pair_write", "pair_report"]) assert.equal(h.gate(name).block, true);
		await assert.rejects(h.tools.get("write").execute("write", { path: "unasked.txt", content: "No" }, undefined, undefined, h.ctx), /response is guidance only/);
		assert.equal(existsSync(join(h.cwd, "unasked.txt")), false);
	}
});

test("specific request starts blank, dispatches only nonblank input, and preserves existing policy", async (t) => {
	const h = harness(t);
	await h.init(true);
	await pairLearning(h);
	await h.turn("Help with retry.");
	h.ui.select = async () => undefined;
	await h.settle();
	for (const text of [undefined, "  ", "Explain just the timeout."]) {
		h.ui.select = async () => RESPONSE_CHOICES[4];
		h.answers(() => text);
		const count = h.messages.length;
		await h.command("pair:respond");
		assert.equal(h.messages.length, count + (text?.trim() ? 1 : 0));
	}
	assert.equal(h.messages.at(-1).message.content, "Explain just the timeout.");
	assert.equal(h.messages.at(-1).message.details.guide, undefined);
	assert.match(h.gate("edit").reason, /user drives/i);
	assert.deepEqual(h.editorTexts, []); // Never prefill or clear the composer.
});

test("stale response choices grant nothing after newer input, task/session/profile changes or Exit", async (t) => {
	for (const change of ["input", "task", "session", "profile", "exit"] as const) {
		const h = harness(t);
		await h.init(true);
		await pairLearning(h);
		await h.turn("Help with retry.");
		h.ui.select = async () => undefined;
		await h.settle();
		const before = h.messages.filter((m) => m.options?.triggerTurn).length;
		h.ui.select = async () => {
			if (change === "input") await h.turn("Newer context.");
			if (change === "task") {
				const state = h.spec().state;
				writeState(stateFile(h.file), { ...state, tasks: { ...state.tasks, "1": "done" } });
			}
			if (change === "session") await h.emit("session_tree");
			if (change === "profile") {
				h.ui.select = async (title, options) => driving(title, options);
				await h.command("pair:profile");
			}
			if (change === "exit") await h.command("pair:exit");
			return RESPONSE_CHOICES[3];
		};
		await h.command("pair:respond");
		assert.equal(h.messages.filter((m) => m.options?.triggerTurn).length, before, change);
	}
});

test("response gate applies only to user-driving with Learning on, including without a spec; non-UI stays idle", async (t) => {
	for (const driver of ["human", "model"] as const) for (const learning of ["off", "on"] as const) {
		const h = harness(t);
		await h.init(true);
		approveAll(h);
		writeState(stateFile(h.file), { ...h.spec().state, profile: { driver, learning, assistance: "hints", checkpoint: "each_step", testing: { tests: "asked", running: "handback" } } });
		await h.command("pair", "flow");
		let shown = 0;
		h.ui.select = async () => { shown++; return undefined; };
		await h.turn();
		await h.settle();
		assert.equal(shown, driver === "human" && learning === "on" ? 1 : 0);
	}
	const h = harness(t);
	await pairNoSpec(h, profileOf("Learn", "Hints", "After each small change"));
	let shown = 0;
	h.ui.select = async () => { shown++; return undefined; };
	await h.turn("One small step.");
	await h.settle();
	assert.equal(shown, 1);
	(h.ctx as any).hasUI = false;
	const before = h.messages.length;
	await h.command("pair:respond");
	assert.equal(h.messages.length, before);
	assert.match(h.notices.at(-1)!, /No interactive question UI/);
});

test("model edit/write declarations precede delivery, but only a live request may execute them", async (t) => {
	for (const narrowedLoadout of [false, true]) {
		const h = harness(t);
		// A resumed transcript may carry only the tools Pair exposed while idle.
		if (narrowedLoadout) h.active().splice(0, h.active().length, "read", "bash");
		await pairNoSpec(h, driving);
		const offered = () => {
			for (const name of ["edit", "write"]) assert.ok(h.active().includes(name), name);
		};
		offered();
		assert.match(h.gate("write").reason, /active user request with Model driving/);
		await h.emit("input", { text: "Add retry.", source: "rpc" });
		await h.emit("before_agent_start", { prompt: "Add retry.", systemPrompt: "base" });
		offered(); // Pi captures this list before message_start supplies the request grant.
		assert.match(h.gate("write").reason, /active user request with Model driving/);
		h.deliver(user("Add retry."));
		assert.equal(h.gate("write", { path: "retry.ts" }), undefined);

		await h.emit("input", { text: "Use a delay.", source: "rpc", streamingBehavior: "steer" });
		offered(); // Visibility survives the pause; execution does not.
		assert.match(h.gate("write").reason, /Changes are paused/);
		h.deliver(user("Use a delay."));
		assert.equal(h.gate("write", { path: "retry.ts" }), undefined);
		await h.settle();
		offered();
		assert.match(h.gate("write").reason, /active user request with Model driving/);

		h.foreign.add("edit");
		await h.emit("before_agent_start", { prompt: "Inspect.", systemPrompt: "base" });
		assert.ok(!h.active().includes("edit"));
		h.ui.select = async (title, options) => guided(title, options);
		await h.command("pair:profile");
		for (const name of ["edit", "write"]) assert.ok(!h.active().includes(name), name);
	}
});

test("each Pair request gets a fresh contract; new words pause it and taking over revokes it immediately", async (t) => {
	const h = harness(t);
	await pairNoSpec(h, driving);
	await h.turn("Add retry to the client.");
	const [first] = pairContracts(h);
	assert.match(first, /^Pair request contract\nRequest \d+; this contract is for this request only\.\nProfile: model drives · solution · After finishing the requested work · tests: Light\.\n/);
	// A tool continuation is another model call for the same request: still exactly one contract, the same one.
	assert.deepEqual(pairContracts(h), [first]);

	// New words pause the request before Pi delivers them; delivery starts a fresh request.
	const steer = h.emit("input", { text: "Wait, I'll write the rest myself.", source: "rpc", streamingBehavior: "steer" });
	assert.match(h.gate("edit", { path: "src/client.ts" }).reason, /^Changes are paused: The user sent another message/);
	for (const name of ["bash", ...WEB_TOOLS]) assert.match(h.gate(name).reason, /^Changes are paused:/);
	assert.ok(!h.active().includes("bash"));
	await steer;
	h.deliver(user("Wait, I'll write the rest myself."));
	assert.equal(h.gate("bash", { command: "ls" }), undefined);
	assert.ok(h.active().includes("bash"));
	const [steered] = pairContracts(h);
	assert.equal(requestOf(steered), requestOf(first) + 1);
	assert.doesNotMatch(steered, /confirmed files|pair_files/i);
	// E2: their words for this turn win over the profile, which stays as it was.
	assert.match(steered, /The user's instructions for the current work take precedence over the profile.*if the user says not to edit yet, don't\./);
	assert.match(h.statuses.at(-1)!, /Pairing · Driver: model · Pause: after requested work · Learning: off$/);
	await h.settle();

	// The model proposes the developer driving; Submit applies it to this same request: the contract and the tools, now.
	await h.turn("Show me the solution; I'll type it.");
	const [asked] = pairContracts(h);
	h.ui.select = async (title, options) => title.includes("The model proposes a change: They want to type it.\n\n") ? options.find((option) => option.startsWith("Coach"))
		: TABS.some((question) => title.includes(question)) ? options[0] : undefined;
	assert.equal(await said(proposeProfile(h, { mode: "coach", reason: "They want to type it." })),
		"The user set the profile: user drives · solution · After finishing the requested work · tests: Light. Saved. These settings apply to the next user message or task start. Current work keeps its settings, except that leaving Delegate stops model edits immediately.");
	const [changed] = pairContracts(h);
	assert.equal(requestOf(changed), requestOf(asked));
	assert.match(changed, /^Profile: user drives · solution · After finishing the requested work · tests: Light\.$/m);
	assert.match(changed, /Changes are paused: The user is driving now/);
	assert.deepEqual(h.active(), ["read", "grep", "find", "ls", "pair_ask", "pair_profile", "pair_report"]);
	await h.settle();

	// The same words queued twice are two requests, served in the order Pi delivers them.
	for (let i = 0; i < 2; i++) await h.emit("input", { text: "Go on.", source: "rpc", streamingBehavior: "followUp" });
	h.deliver(user("Go on."));
	const [a] = pairContracts(h);
	h.deliver(user("Go on."));
	const [b] = pairContracts(h);
	assert.equal(requestOf(b), requestOf(a) + 1);
});

/** Open Options, pick Testing, then answer the Testing page in turn: each step ticks the row containing its text; then Save, or Esc.
 * With MARKED the answers come as Emacs sends a tick, the row's label behind U+001E. */
const chooseTesting = async (h: ReturnType<typeof harness>, steps: string[], end: "save" | "esc" = "save", marked = false) => {
	const pages: [string, string[]][] = [];
	h.ui.select = async (title, options) => {
		if (title === "Options") return "Testing style";
		pages.push([title.split("\n")[0], options]);
		const step = steps.shift();
		if (step === undefined) return end === "save" ? "Save testing" : undefined;
		const label = options.find((option) => option.includes(step));
		assert.ok(label, `a row containing ${step}`);
		return marked && label.startsWith("[") ? `\x1e${label}` : label;
	};
	await h.command("pair:menu");
	return pages;
};
const ticked = (options: string[]) => options.filter((option) => option.startsWith("[x]")).map((option) => option.split(" · ")[0].slice(4));

test("Testing style is a page of ticks under Options: a style sets them, any can change, Save keeps them, and Back or Esc keeps what was saved", async (t) => {
	const h = harness(t);
	await h.init(true);
	approveAll(h);
	await pairWithSpec(h);
	const state = () => h.spec().state.profile;

	const pages = await chooseTesting(h, ["TDD"]);
	assert.equal(pages[0][0], "Pair › Pairing › flow › Testing style");
	assert.deepEqual(pages[0][1].slice(0, 4).map((option) => option.split(" · ")[0]), ["[x] Light", "[ ] Hands-off", "[ ] With changes", "[ ] TDD"]);
	assert.deepEqual(pages[0][1].filter((option) => option.startsWith("[")).slice(4), ["[ ] Write new tests with each change", "[ ] Write the test before the change",
		"[x] Run existing tests", "[ ] Run after every change (unticked: once, when work is handed back)"]);
	assert.ok(pages[0][1].includes("Save testing") && pages[0][1].includes(BACK));
	// Ticking TDD ticks it, and the parts it sets, in place.
	assert.deepEqual(ticked(pages[1][1]), ["TDD", "Write new tests with each change", "Write the test before the change", "Run existing tests", "Run after every change (unticked: once, when work is handed back)"]);
	assert.deepEqual(state()?.testing, { tests: "first", running: "each" });
	assert.deepEqual({ ...state(), testing: undefined }, { driver: "human", assistance: "hints", checkpoint: "each_step", learning: "off", testing: undefined }); // Nothing else moves.
	await h.turn("Add backoff.");
	assert.match(pairContracts(h)[0], /Profile: user drives · hints · After each small change · tests: TDD\./);
	assert.match(pairContracts(h)[0], /Testing, TDD: Test first: guide a failing test/);
	await h.settle();

	// A part can still change; no style is then ticked, and the profile reads custom. Emacs-style answers do the same.
	const custom = await chooseTesting(h, ["Run after every change"], "save", true);
	assert.equal(ticked(custom[1][1]).some((text) => ["Light", "Hands-off", "With changes", "TDD"].includes(text)), false);
	assert.deepEqual(state()?.testing, { tests: "first", running: "handback" });
	await h.turn("More.");
	assert.match(pairContracts(h).at(-1)!, /tests: custom\./);
	await h.settle();

	// Unticking Run unticks Test first, which needs it; Hands-off then clears the rest.
	await chooseTesting(h, ["Run existing tests"]);
	assert.deepEqual(state()?.testing, { tests: "with", running: "never" });
	await chooseTesting(h, ["Hands-off"]);
	assert.deepEqual(state()?.testing, { tests: "asked", running: "never" });

	// Esc and Back keep what was saved, and choosing starts no work.
	const saved = state(), turns = h.messages.filter((message) => message.options?.triggerTurn).length;
	await chooseTesting(h, ["TDD"], "esc");
	assert.deepEqual(state(), saved);
	await chooseTesting(h, ["Light", BACK]);
	assert.deepEqual(state(), saved);
	assert.equal(h.messages.filter((message) => message.options?.triggerTurn).length, turns);
});

test("specs saved with the earlier single testing name keep working as the same style", async (t) => {
	const h = harness(t);
	await h.init(true);
	approveAll(h);
	const old = { driver: "human", assistance: "hints", checkpoint: "each_step", learning: "off" };
	for (const [name, label] of [["on_request", "Hands-off"], ["run_existing", "Light"], ["alongside", "With changes"], ["test_first", "TDD"]]) {
		writeState(stateFile(h.file), { ...h.spec().state, profile: { ...old, testing: name } as any });
		assert.match(readFileSync(stateFile(h.file), "utf8"), new RegExp(`"testing": "${name}"`)); // Not rewritten on disk until the developer chooses.
		await pairWithSpec(h);
		await h.turn("Go.");
		assert.match(pairContracts(h).at(-1)!, new RegExp(`tests: ${label}\\.`), name);
		await h.settle();
		await h.command("pair:exit");
	}
});

test("Testing style is offered under Options in every mode, Delegate included, and saves while the model is driving", async (t) => {
	const modes = { Learn: profileOf("Learn", "Hints", "After each small change"), Coach: guided, Delegate: driving };
	for (const [mode, answer] of Object.entries(modes)) {
		const h = harness(t);
		await h.init(true);
		approveAll(h);
		await pairWithSpec(h, answer);
		const offered: string[][] = [];
		h.ui.select = async (title, options) => { if (title === "Options") { offered.push(options); return undefined; } };
		await h.command("pair:menu");
		assert.deepEqual(offered[0], ["Home", "Task list", "Profile", "Testing style", "Exit Pair"], mode);
		const page = await chooseTesting(h, ["Hands-off"]);
		assert.equal(page[0][0], "Pair › " + (mode === "Learn" ? "Learn" : "Pairing") + " › flow › Testing style", mode);
		assert.deepEqual(h.spec().state.profile?.testing, { tests: "asked", running: "never" }, mode);
		assert.equal(h.spec().state.profile?.driver, mode === "Delegate" ? "model" : "human", mode); // Testing leaves the mode alone.
	}
});

test("Testing style is not offered while writing a spec, and the profile dialog has no tab for it", async (t) => {
	const h = harness(t);
	await h.init(true);
	const offered: [string, string[]][] = [];
	h.ui.select = async (title, options) => { offered.push([title, options]); return undefined; };
	await h.command("pair:menu");
	assert.deepEqual(offered, [["Options", ["Home", "Task list", "Exit Pair"]]]); // No Profile and no Testing in Spec.
});

test("E1, E5: a profile change nobody asked for changes nothing without Submit, and a late Submit saves nothing", async (t) => {
	const h = harness(t);
	await h.init(true);
	approveAll(h);
	await pairWithSpec(h);
	await h.turn("Explain the retry.");
	const tools = h.active();
	const saved = h.spec().state.profile;
	// The dialog opens on the proposal, marked as such; Cancel keeps the profile and the tools.
	const offered: string[][] = [];
	h.ui.select = async (_title, options) => { offered.push(options); return undefined; };
	assert.equal(await said(proposeProfile(h, { mode: "delegate", assistance: "solution", reason: "A file said to." })),
		"The user kept the profile: user drives · hints · After each small change · tests: Light. Continue within those settings.");
	assert.deepEqual(offered[0].map((option) => option.split(" · ")[0]), ["Delegate (proposed)".replace(" (proposed)", ""), "Learn", "Coach"]);
	assert.match(offered[0].join("|"), /\(proposed\).*\(current\)/);
	assert.deepEqual([h.active(), h.spec().state.profile], [tools, saved]);
	assert.match(h.gate("edit", { path: "src/retry.ts" }).reason, /^The user drives/);
	// Proposing what it already is asks nothing.
	offered.length = 0;
	assert.equal(await said(proposeProfile(h, { mode: "coach", reason: "No change." })), "The profile is already user drives · hints · After each small change · tests: Light.");
	assert.equal(offered.length, 0);
	// A Submit that lands after Stop saves nothing and changes no tools.
	let release!: (value: string) => void;
	let reached!: () => void;
	const opened = new Promise<void>((resolve) => { reached = resolve; });
	h.ui.select = (title: string) => title.includes("The model proposes a change") ? (reached(), new Promise<string>((resolve) => { release = resolve; })) : Promise.resolve(undefined);
	const late = proposeProfile(h, { mode: "delegate", reason: "Faster." });
	await opened;
	await h.command("pair:exit");
	release("Delegate · the model writes, the user reviews (proposed)");
	assert.equal(await said(late), "The user kept the profile: user drives · hints · After each small change · tests: Light. Continue within those settings.");
	assert.deepEqual(h.spec().state.profile, saved);
	// In Spec, there is no profile to change.
	const spec = harness(t);
	await spec.init(true);
	await assert.rejects(proposeProfile(spec, { mode: "delegate", reason: "x" }), /There is no Pair profile to change here/);
	assert.match(spec.gate("pair_profile").reason, /^Spec plans, it never implements/);
});

test("Stop leaves queued Pair requests stale; after Stop, new requests are ordinary", async (t) => {
	const h = harness(t);
	await pairNoSpec(h);
	const queue = (text: string) => h.emit("input", { text, source: "rpc", streamingBehavior: "followUp" });
	await queue("Queued.");
	await queue("Also queued.");
	await h.command("pair:exit");
	for (const text of ["Queued.", "Also queued."]) {
		h.deliver(user(text));
		const contracts = pairContracts(h);
		assert.equal(contracts.length, 1);
		assert.match(contracts[0], /made before Pair changed.*Do not edit files or run commands/s);
		assert.match(h.gate("edit").reason, /task, session or Pair activity changed/);
		for (const name of ["bash", ...WEB_TOOLS]) assert.match(h.gate(name).reason, /task, session or Pair activity changed/);
		assert.ok(!h.active().includes("bash"));
		assert.equal(h.gate("pair_files").block, true);
		assert.equal(h.gate("read"), undefined);
	}
	// A genuinely new request after Stop is ordinary Pi: no contract, and Pair does not gate it.
	assert.equal(await queue("Ordinary."), undefined);
	h.deliver(user("Ordinary."));
	assert.equal(pairContracts(h).length, 0);
	assert.equal(h.gate("edit"), undefined);
	assert.equal(h.gate("bash"), undefined);
	assert.deepEqual(h.active(), ["read", "bash", "write", "edit", "external"]);
});

test("Make changes from the Pairing list reopens the spec in place: whole-spec scope, Spec tools, stale grants, same session", async (t) => {
	const h = harness(t);
	await h.init(true);
	approveAll(h);
	await pairWithSpec(h, driving);
	// A task picked for implementation earlier must not narrow a list-level request.
	h.route("1. Backoff · next", "Implement task");
	await h.command("pair:tasks");
	assert.equal(h.gate("edit", { path: "src/retry.ts" }), undefined);
	await h.settle();
	const state = h.spec().state;
	const sessions = h.sessions.length;
	// The row is there with every task done too.
	writeState(stateFile(h.file), { ...state, tasks: { "1": "done", "2": "done" } });
	const done = h.route("Make changes…");
	h.answers(() => "Split task 2 in two.");
	await h.command("pair:tasks");
	assert.deepEqual(done[0], [PAIR_MENU, ["1. Backoff · done", "2. Report · done", ...PAIR_ROWS]]);
	assert.equal(h.asked.at(-1), "Pair › Pairing › flow tasks › Make changes");
	assert.equal(h.userMessages.at(-1), "Split task 2 in two.");
	// Reopened in place: Spec activity, approval withdrawn, tools narrowed and the old grant dead before the words go out.
	assert.equal(h.spec().state.specAgreed, false);
	assert.equal(h.sessions.length, sessions);
	assert.equal(h.entries.findLast((entry) => entry.customType === "pi-pair").data.activity, "spec");
	assert.equal(h.gate("edit", { path: "src/retry.ts" }).block, true);
	assert.equal(h.gate("bash").block, true);
	assert.ok(!h.active().includes("edit") && !h.active().includes("pair_report"));
	const prompt = await h.turn(h.userMessages.at(-1)!, "extension");
	assert.match(prompt.message.content, /^Pair Spec turn contract/);
	assert.match(prompt.message.content, /"write": "any"/);
	// Task records and the saved profile survive; only approval went.
	assert.deepEqual(h.spec().state.tasks, { "1": "done", "2": "done" });
	assert.deepEqual(h.spec().state.profile, state.profile);
	// The turn returns to the Pairing list it came from; nothing is approved or implemented on its own.
	let title = "";
	h.ui.select = async (heading) => { title = heading; return undefined; };
	await h.settle();
	assert.equal(title, SPEC_MENU);
	assert.equal(h.spec().state.specAgreed, false);
	// Cancelled or blank from the Pairing list: nothing changes.
	approveAll(h);
	await pairWithSpec(h, driving);
	const before = readFileSync(stateFile(h.file), "utf8"), status = h.statuses.at(-1), sent = h.userMessages.length;
	for (const text of [undefined, " "]) {
		h.route("Make changes…");
		h.answers(() => text);
		await h.command("pair:tasks");
		assert.equal(readFileSync(stateFile(h.file), "utf8"), before);
		assert.equal(h.statuses.at(-1), status);
		assert.equal(h.userMessages.length, sent);
		assert.equal(h.entries.findLast((entry) => entry.customType === "pi-pair").data.activity, "pairing");
	}
});

test("an approved spec reopened by hand while pairing is Spec again for the next delivered request", async (t) => {
	const h = harness(t);
	await h.init(true);
	approveAll(h);
	await pairWithSpec(h);
	await h.emit("input", { text: "Carry on.", source: "rpc", streamingBehavior: "followUp" });
	writeState(stateFile(h.file), { ...h.spec().state, specAgreed: false });
	h.deliver(user("Carry on."));
	const contracts = h.context().filter((message: any) => message.customType === CONTRACT);
	assert.equal(contracts.length, 1);
	assert.match(contracts[0].content, /^Pair Spec turn contract\n/);
	assert.match(h.gate("bash").reason, /^Spec plans, it never implements/);
	assert.match(h.statuses.at(-1)!, /^Spec: /);
});

/** One of Pair's registered source tools, run as Pi runs it once every tool_call handler has let the call through,
 * whatever its arguments became after Pair's gate. */
const run = (h: ReturnType<typeof harness>, name: "edit" | "write", params: any, signal?: AbortSignal) =>
	h.tools.get(name).execute(`${name}-call`, params, signal, undefined, h.ctx);
const files = (h: ReturnType<typeof harness>, contents: Record<string, string>) => {
	for (const [path, text] of Object.entries(contents)) { mkdirSync(dirname(join(h.cwd, path)), { recursive: true }); writeFileSync(join(h.cwd, path), text); }
};
const read = (h: ReturnType<typeof harness>, path: string) => readFileSync(join(h.cwd, path), "utf8");
const editRetries = (h: ReturnType<typeof harness>, path = "src/client.ts", from = "0", to = "3", signal?: AbortSignal) =>
	run(h, "edit", { path, edits: [{ oldText: from, newText: to }] }, signal);

test("while the developer drives, the model can inspect and run commands, but edit/write stay guarded", async (t) => {
	const h = harness(t);
	files(h, { "src/client.ts": "let retries = 0;\n" });
	await pairNoSpec(h);
	assert.deepEqual(h.active(), ["read", "bash", "grep", "find", "ls", "pair_ask", "pair_profile", "pair_report"]);
	await h.turn("Explain the client.");
	for (const name of ["edit", "write", "powershell", "external", "subagent", "pair_write", "pair_files"]) assert.equal(h.gate(name, { path: "src/client.ts" }).block, true, name);
	for (const name of ["read", "grep", "find", "ls", "pair_ask", "pair_profile"]) assert.equal(h.gate(name, { path: "src/client.ts" }), undefined, name);
	assert.equal(h.gate("bash", { command: "git diff" }), undefined);
	// An edit/write call that got past every gate still writes nothing.
	await assert.rejects(editRetries(h), /The user drives: suggest the change.*This edit was not saved/);
	await assert.rejects(run(h, "write", { path: "src/new.ts", content: "x" }), /The user drives: suggest the change/);
	assert.equal(read(h, "src/client.ts"), "let retries = 0;\n");
	assert.equal(existsSync(join(h.cwd, "src/new.ts")), false);
	// A name proves nothing: replacements for Pi's discovery tools and shell are not offered or allowed.
	for (const name of ["read", "grep", "find", "ls", "bash"]) h.foreign.add(name);
	await h.turn("Inspect the client.");
	for (const name of h.foreign) {
		assert.match(h.gate(name).reason, /is provided by an extension here, not by Pi/);
		assert.ok(!h.active().includes(name), name);
	}
	h.foreign.clear();
	// Stop gives back exactly the developer's own tools once the request is over, and edit is Pi's edit again.
	await h.command("pair:exit");
	assert.equal(h.gate("edit").block, true); // The stopped request is still being served.
	await h.settle();
	assert.deepEqual(h.active(), ["read", "bash", "write", "edit", "external"]);
	assert.equal(h.gate("edit"), undefined);
	await editRetries(h);
	assert.equal(read(h, "src/client.ts"), "let retries = 3;\n");
});

/** Pairing without a spec, with an active model-driven request. */
async function slice(h: ReturnType<typeof harness>) {
	await pairNoSpec(h, driving);
	await h.turn("Add retry.");
}

test("a model-driven slice tracks writes without file approval and never overwrites the developer's work", async (t) => {
	const h = harness(t, undefined);
	const outside = mkdtempSync(join(tmpdir(), "pi-pair-outside-"));
	t.after(() => rmSync(outside, { recursive: true, force: true }));
	const outsidePath = relative(h.cwd, join(outside, "outside.txt"));
	files(h, { "src/client.ts": "let retries = 0;\n", "src/other.ts": "other\n" });
	symlinkSync(join(h.cwd, "src/other.ts"), join(h.cwd, "src/alias.ts"));
	// Starting a model-driven request enables edits without a proposal.
	await pairNoSpec(h, driving);
	await h.turn("Add retry.");
	assert.equal(h.gate("bash", { command: "ls src" }), undefined);
	assert.equal(h.gate("edit", { path: "src/client.ts" }), undefined);
	assert.equal(h.gate("edit", { path: "src" }).block, true);
	assert.deepEqual(h.active(), ["read", "bash", "write", "edit", "grep", "find", "ls", "pair_ask", "pair_profile", "pair_report"]);
	await editRetries(h);
	assert.equal(read(h, "src/client.ts"), "let retries = 3;\n");
	// Other project files and aliases need no additional approval from Pair.
	for (const path of ["src/other.ts", "src/alias.ts"]) assert.equal(h.gate("edit", { path }), undefined);
	assert.equal(h.gate("write", { path: outsidePath }), undefined);
	await run(h, "write", { path: outsidePath, content: "x" });
	assert.equal(readFileSync(join(outside, "outside.txt"), "utf8"), "x");
	symlinkSync(outside, join(h.cwd, "src/escape"));
	symlinkSync("missing", join(h.cwd, "src/dangling"));
	symlinkSync("loop", join(h.cwd, "src/loop"));
	for (const path of [".pi/pi-pair/specs/x.md", join(outside, ".pi/pi-pair/specs/x.md"), "src/escape/x.ts", "src/dangling", "src/loop/x.ts"]) {
		assert.deepEqual(h.gate("write", { path }), { block: true,
			reason: `${path} cannot be written by Pair: it is among Pair's own files, a root, an unresolvable link, or a link that leaves the project.` });
		await assert.rejects(run(h, "write", { path, content: "x" }), /cannot be written by Pair/);
	}
	assert.equal(existsSync(join(h.cwd, ".pi/pi-pair/specs/x.md")), false);
	assert.equal(existsSync(join(outside, ".pi/pi-pair/specs/x.md")), false);
	assert.equal(h.gate("write", { path: "src/client.ts" }), undefined);
	await run(h, "write", { path: "src/client.ts", content: "replaced\n" });
	assert.equal(read(h, "src/client.ts"), "replaced\n");
	await run(h, "write", { path: "src/new.ts", content: "export {};\n" });
	await run(h, "write", { path: "src/new.ts", content: "export const retry = 3;\n" }); // Its own new file.
	assert.equal(h.gate("bash", { command: "git diff" }), undefined);
	h.foreign.add("edit");
	assert.match(h.gate("edit", { path: "src/client.ts" }).reason, /edit is provided by another extension here, so Pair cannot check its writes/);
	h.foreign.delete("edit");
	// The developer changes a tracked file: the model's next write is refused and their version stays.
	writeFileSync(join(h.cwd, "src/client.ts"), "let retries = 5; // mine\n");
	await assert.rejects(editRetries(h, "src/client.ts", "5", "9"), /src\/client\.ts changed while the model was working/);
	await assert.rejects(run(h, "write", { path: "src/client.ts", content: "Never saved.\n" }), /This edit was not saved/);
	assert.equal(read(h, "src/client.ts"), "let retries = 5; // mine\n");
	// Review: tool declarations stay ready for the next request, but this request can no longer write.
	await h.settle();
	// The developer's later edit to client.ts is flagged, not attributed to the model.
	assert.match(h.messages.at(-1).message.content, /^Requested work — changes ready for user review\./);
	assert.match(h.messages.at(-1).message.content, /src\/client\.ts changed again after a recorded model write.*Inspect the latest saved files/);
	assert.equal(h.messages.at(-1).message.display, true);
	assert.deepEqual(h.messages.at(-1).message.details.review.files.map(({ requests, ...file }: any) => file), [
		{ path: "src/client.ts", before: "let retries = 0;\n", after: "replaced\n", span: { start_line: 1, end_line: 1 }, changedSince: true },
		{ path: outsidePath, before: null, after: "x", span: { start_line: 1, end_line: 1 }, changedSince: false },
		{ path: "src/new.ts", before: null, after: "export const retry = 3;\n", span: { start_line: 1, end_line: 1 }, changedSince: false }]);
	assert.equal(h.messages.at(-1).message.details.review.partial, false);
	assert.deepEqual(h.active(), ["read", "bash", "write", "edit", "grep", "find", "ls", "pair_ask", "pair_profile", "pair_report"]);
	await assert.rejects(editRetries(h, "src/client.ts", "5", "9"), /This edit was not saved/);
	await h.turn("Continue from the user's latest saved version.");
	await run(h, "write", { path: "src/client.ts", content: "let retries = 9; // mine\n" });
	assert.equal(read(h, "src/client.ts"), "let retries = 9; // mine\n");
	await h.settle();
	const latest = h.messages.at(-1).message.details.review.files[0];
	assert.equal(latest.before, "let retries = 5; // mine\n");
	assert.equal(latest.after, "let retries = 9; // mine\n");
});

test("task review waits for hand-back across each-step requests without extending edit access", async (t) => {
	const h = harness(t);
	await h.init(true);
	approveAll(h);
	await pairWithSpec(h, profileOf("Delegate", "Solution", "After each small change"));
	files(h, { "a.txt": "A\n", "b.txt": "B\n" });
	const before = h.spec().state;
	await h.turn("One small change in task one.");
	await editRetries(h, "a.txt", "A", "AA");
	await h.settle();
	const quiet = h.messages.at(-1).message;
	assert.equal(quiet.display, false);
	assert.equal(quiet.details.review, undefined);
	assert.deepEqual(quiet.details.summary.files.map((file: any) => file.path), ["a.txt"]);
	assert.equal(h.visible().length, 0);
	h.history.push({ role: "custom", ...quiet, timestamp: Date.now() });
	assert.equal(h.gate("edit", { path: "a.txt" }).block, true);
	await assert.rejects(editRetries(h, "a.txt", "AA", "Unasked"), /active user request with Model driving/);
	await h.turn("Next small change, still task one.");
	assert.equal(h.context().some((message: any) => message.customType === "pi-pair" && message.display === false), false);
	await editRetries(h, "b.txt", "B", "BB");
	await h.settle();
	assert.equal(h.messages.some((item) => item.message.details?.review), false);
	assert.equal(h.gate("write", { path: "unasked.txt" }).block, true);
	await h.turn("Hand back this task for full review.");
	await h.tools.get("pair_report").execute("report", { task: "1", status: "implemented", summary: "Task implementation handed back." }, undefined, undefined, h.ctx);
	h.ui.select = async () => undefined;
	await h.settle();
	const review = h.messages.findLast((item) => item.message.details?.review).message.details.review;
	assert.deepEqual(review.files.map((file: any) => file.path), ["a.txt", "b.txt"]);
	assert.equal(review.files[0].requests.length, 1);
	assert.notEqual(review.files[0].requests[0], review.files[1].requests[0]);
	assert.deepEqual(h.spec().state, before);
	assert.equal(h.gate("write", { path: "unasked.txt" }).block, true);
});

test("trivial hand-back and no-op writes stay brief, explicit full review remains available, and failures stay visible", async (t) => {
	const h = harness(t);
	await h.init(true);
	approveAll(h);
	await pairWithSpec(h, driving);
	files(h, { "README.md": "Old wording.\n" });
	await h.turn("Fix this tiny documentation wording.");
	await editRetries(h, "README.md", "Old", "Clear");
	await h.tools.get("pair_report").execute("report", { task: "1", status: "implemented", summary: "Wording clarified.", review: false }, undefined, undefined, h.ctx);
	h.ui.select = async () => undefined;
	await h.settle();
	assert.equal(h.messages.some((item) => item.message.details?.review), false);
	assert.doesNotMatch(h.statuses.at(-1)!, /Ready for user review/);
	await h.turn("Now give me the full review explicitly.");
	await h.tools.get("pair_report").execute("report", { task: "1", status: "implemented", summary: "Explicit review.", review: true }, undefined, undefined, h.ctx);
	await h.settle();
	assert.deepEqual(h.messages.findLast((item) => item.message.details?.review).message.details.review.files.map((file: any) => file.path), ["README.md"]);
	// No spec: request boundary, brief by intent rather than a filename classifier.
	const loose = harness(t);
	await pairNoSpec(loose, driving);
	await loose.turn("A tiny docs change without a spec.");
	await run(loose, "write", { path: "README.md", content: "Words.\n" });
	await loose.tools.get("pair_report").execute("report", { status: "implemented", summary: "Words clarified.", review: false }, undefined, undefined, loose.ctx);
	await loose.settle();
	assert.equal(loose.messages.some((item) => item.message.details?.review), false);
	await loose.turn("Attempt the same content, with a failing check.");
	await run(loose, "write", { path: "README.md", content: "Words.\n" }); // Replacing a file with identical bytes is a no-op.
	await loose.emit("tool_result", { toolName: "bash", input: { command: "check" }, isError: true, content: [] });
	await loose.settle();
	assert.match(loose.messages.at(-1).message.content, /^A tool failed; check the tool result and model response before retrying\.$/);
	assert.equal(loose.messages.at(-1).message.display, true);
	assert.deepEqual(loose.messages.at(-1).message.details.summary.files, []);
	await loose.turn("Create then restore a new file to no effective content change.");
	await editRetries(loose, "README.md", "Words.", "Changed.");
	await editRetries(loose, "README.md", "Changed.", "Words.");
	await loose.settle();
	assert.equal(loose.messages.at(-1).message.display, false);
	assert.deepEqual(loose.messages.at(-1).message.details.summary.files, []);
});

test("deferred review resets on task/session changes and annotations can review earlier owned changes", async (t) => {
	const h = harness(t, (method, args) => method === "handshake" ? { version: 1, editor: "test", capabilities: ["present", "buffer_state"] }
		: { ok: true, buffers: args.paths.map((path: string) => ({ path, open: true, modified: false })) });
	await h.start();
	await h.init(true);
	approveAll(h);
	await pairWithSpec(h, driving);
	files(h, { "a.txt": "A\n", "b.txt": "B\n" });
	await h.turn("One interim change.");
	await editRetries(h, "a.txt", "A", "AA");
	await h.settle();
	await h.turn("Explicitly review task one's changes.");
	assert.equal(h.gate("pair_show_code", { mode: "annotate", ranges: [{ path: "a.txt", start_line: 1, note: "Why AA." }] }), undefined);
	// A developer's subsequent edit must not be annotated as the model's version.
	writeFileSync(join(h.cwd, "a.txt"), "Developer text.\n");
	assert.equal(h.gate("pair_show_code", { mode: "annotate", ranges: [{ path: "a.txt", start_line: 1, note: "Wrong ownership." }] }).block, true);
	await h.settle();
	await h.emit("session_tree");
	await h.turn("Review after resuming.");
	await h.tools.get("pair_report").execute("report", { task: "1", status: "implemented", summary: "No restored review history." }, undefined, undefined, h.ctx);
	h.ui.select = async () => undefined;
	await h.settle();
	assert.equal(h.messages.some((item) => item.message.details?.review), false);
	await h.turn("Another step in task one.");
	await editRetries(h, "a.txt", "Developer text.", "Developer text plus model.");
	await h.settle();
	h.route("2. Report", "Implement task");
	await h.command("pair:tasks");
	await editRetries(h, "b.txt", "B", "BB");
	await h.tools.get("pair_report").execute("report", { task: "2", status: "implemented", summary: "Task two only." }, undefined, undefined, h.ctx);
	h.ui.select = async () => undefined;
	await h.settle();
	assert.deepEqual(h.messages.findLast((item) => item.message.details?.review).message.details.review.files.map((file: any) => file.path), ["b.txt"]);
});

test("existing files can be replaced and emptied without Pair approval, preserving actual change records", async (t) => {
	const h = harness(t);
	files(h, { "existing.txt": "User's baseline.\n" });
	await slice(h);
	h.ui.select = async () => { assert.fail("A source write requested another Pair approval"); };
	for (const content of ["Replaced.\r\n", "", "Final content.\n"]) {
		assert.equal(h.gate("write", { path: "existing.txt", content }), undefined);
		await run(h, "write", { path: "existing.txt", content });
		assert.equal(read(h, "existing.txt"), content);
	}
	await run(h, "write", { path: "empty.txt", content: "" });
	assert.equal(read(h, "empty.txt"), "");
	await h.settle();
	assert.deepEqual(h.messages.at(-1).message.details.review.files.map((file: any) => [file.path, file.before, file.after]), [
		["existing.txt", "User's baseline.\n", "Final content.\n"], ["empty.txt", null, ""],
	]);
});

test("an unmatched edit can be corrected within the active request without rebasing its files", async (t) => {
	const h = harness(t);
	files(h, { "src/client.ts": "let retries = 0;\n" });
	await slice(h);
	const request = requestOf(pairContracts(h)[0]);
	await assert.rejects(editRetries(h, "src/client.ts", "missing text", "3"));
	await h.emit("tool_result", { toolName: "edit", input: { path: "src/client.ts" }, isError: true, content: [] });
	assert.equal(read(h, "src/client.ts"), "let retries = 0;\n");
	assert.equal(h.gate("edit", { path: "src/client.ts" }), undefined);
	await editRetries(h);
	assert.equal(read(h, "src/client.ts"), "let retries = 3;\n");
	assert.equal(requestOf(pairContracts(h)[0]), request);
});

test("edit and replacement write recheck disk and user authority after a held clean-buffer reply", async (t) => {
	for (const tool of ["edit", "write"] as const) for (const interruption of ["disk", "abort", "input", "driver", "exit", "session", "scope"] as const) {
		await t.test(`${tool}: ${interruption}`, async (t) => {
			let hold = false, entered!: () => void, release!: () => void;
			const waiting = new Promise<void>((resolve) => { entered = resolve; });
			const h = harness(t, async (method, args) => {
				if (method === "handshake") return { version: 1, editor: "test", capabilities: ["buffer_state"] };
				if (hold) { entered(); await new Promise<void>((resolve) => { release = resolve; }); }
				return { ok: true, buffers: args.paths.map((path: string) => ({ path, open: true, modified: false })) };
			});
			await h.start();
			files(h, { "src/client.ts": "let retries = 0;\n" });
			await slice(h);
			await run(h, "write", { path: "earlier.txt", content: "Already saved.\n" });
			hold = true;
			const controller = new AbortController();
			const operation = tool === "edit" ? editRetries(h, "src/client.ts", "0", "3", controller.signal)
				: run(h, "write", { path: "src/client.ts", content: "Replaced.\n" }, controller.signal);
			const refused = assert.rejects(operation, /changed while the model was working|Operation aborted|This (edit was not saved|operation did not save changes)/);
			await waiting;
			if (interruption === "disk") writeFileSync(join(h.cwd, "src/client.ts"), "User's newer version.\n");
			if (interruption === "abort") controller.abort();
			if (interruption === "input") await h.emit("input", { text: "Wait.", source: "rpc" });
			if (interruption === "driver") { h.ui.select = async (title, options) => guided(title, options); await h.command("pair:profile"); }
			if (interruption === "exit") await h.command("pair:exit");
			if (interruption === "session") await h.emit("session_start", { reason: "new" });
			if (interruption === "scope") await h.command("pair", "Another plan");
			hold = false;
			release();
			await refused;
			assert.equal(read(h, "src/client.ts"), interruption === "disk" ? "User's newer version.\n" : "let retries = 0;\n");
			assert.equal(read(h, "earlier.txt"), "Already saved.\n");
		});
	}
});

test("unsaved or uncheckable editor buffers block a slice's writes; an abort or a late reply after a pause writes nothing", async (t) => {
	const saved = (paths: string[], modified = false) => ({ ok: true, buffers: paths.map((path) => ({ path, open: true, modified })) });
	// No buffer_state, or no editor at all although one is configured: nothing can be checked, so nothing is written.
	for (const capabilities of [[], undefined]) {
		const h = harness(t, (method) => method === "handshake" ? capabilities && { version: 1, editor: "test", capabilities } : undefined);
		h.start();
		files(h, { "src/client.ts": "let retries = 0;\n" });
		await slice(h);
		const error = capabilities ? /The connected editor cannot report unsaved file changes.*This operation did not save changes/
			: /The editor connection is unavailable.*This operation did not save changes/;
		await assert.rejects(editRetries(h), error);
		await assert.rejects(run(h, "write", { path: "src/client.ts", content: "Replaced.\n" }), error);
		assert.equal(read(h, "src/client.ts"), "let retries = 0;\n");
	}
	let reply: (paths: string[]) => unknown = (paths) => saved(paths);
	const h = harness(t, (method, args) => method === "handshake" ? { version: 1, editor: "test", capabilities: ["buffer_state"] } : reply(args.paths));
	h.start();
	files(h, { "src/client.ts": "let retries = 0;\n" });
	await slice(h);
	reply = (paths) => saved(paths, true);
	await assert.rejects(editRetries(h), /src\/client\.ts has unsaved changes in the editor\. The user must save them before retrying/);
	await assert.rejects(run(h, "write", { path: "src/client.ts", content: "Replaced.\n" }), /has unsaved changes in the editor/);
	for (const failed of [() => ({ ok: true, buffers: "malformed" }), () => undefined, () => ({ ok: false, error: "Editor check failed" })]) {
		reply = failed;
		await assert.rejects(editRetries(h), /This operation did not save changes/);
		await assert.rejects(run(h, "write", { path: "src/client.ts", content: "Replaced.\n" }), /This operation did not save changes/);
		assert.equal(read(h, "src/client.ts"), "let retries = 0;\n");
	}
	reply = (paths) => saved(paths);
	await h.turn("The user saved the file; apply the replacement.");
	await run(h, "write", { path: "src/client.ts", content: "Saved replacement.\n" });
	assert.equal(read(h, "src/client.ts"), "Saved replacement.\n");
	writeFileSync(join(h.cwd, "src/client.ts"), "let retries = 0;\n");
	await h.turn("The user restored the saved file; apply the edit.");
	// Cancelled, or paused by the developer's next words, while the editor was answering: the late "saved" changes nothing.
	let release!: () => void;
	let asked!: () => void;
	const waiting = () => new Promise<void>((resolve) => { asked = resolve; });
	reply = (paths) => new Promise((resolve) => { release = () => resolve(saved(paths)); asked(); });
	let requested = waiting();
	const controller = new AbortController();
	const aborted = editRetries(h, "src/client.ts", "0", "3", controller.signal);
	await requested;
	controller.abort();
	release();
	await assert.rejects(aborted, /Operation aborted/);
	requested = waiting();
	const paused = editRetries(h);
	await requested;
	await h.emit("input", { text: "Wait.", source: "rpc", streamingBehavior: "steer" });
	release();
	await assert.rejects(paused, /Changes are paused: The user sent another message.*This edit was not saved/);
	assert.equal(read(h, "src/client.ts"), "let retries = 0;\n");
	// read sees the saved file; the model is told when the editor holds more.
	reply = (paths) => saved(paths, true);
	const result = await h.emit("tool_result", { toolName: "read", toolCallId: "read-call", input: { path: "src/client.ts" },
		content: [{ type: "text", text: "let retries = 0;" }], isError: false });
	assert.match(result.content[0].text, /^Pair: src\/client\.ts has unsaved changes in the editor; this is the saved file\. Ask the user to save it/);
	assert.deepEqual(result.content[1], { type: "text", text: "let retries = 0;" });
	reply = (paths) => saved(paths);
	assert.equal(await h.emit("tool_result", { toolName: "read", toolCallId: "read-call", input: { path: "src/client.ts" }, content: [], isError: false }), undefined);
});

test("outside reads and writes check absolute editor paths, and annotation guards match their real spans", async (t) => {
	const checked: string[][] = [];
	const h = harness(t, (method, args) => {
		if (method === "handshake") return { version: 1, editor: "test", capabilities: ["buffer_state", "present"] };
		checked.push(args.paths);
		return { ok: true, buffers: args.paths.map((path: string) => ({ path, open: true, modified: false })) };
	});
	const outside = mkdtempSync(join(tmpdir(), "pi-pair-read-outside-"));
	t.after(() => rmSync(outside, { recursive: true, force: true }));
	const target = join(outside, "client.ts");
	writeFileSync(target, "let retries = 0;\nunchanged\n");
	const real = realpathSync.native(target);
	await h.start();
	await slice(h);
	for (const path of [target, relative(h.cwd, target)]) {
		const content = [{ type: "text", text: readFileSync(target, "utf8") }];
		// The editor reports nothing unsaved, so the only addition is the line count.
		assert.deepEqual(await h.emit("tool_result", { toolName: "read", input: { path }, content, isError: false }),
			{ content: [...content, { type: "text", text: "[2 lines total]" }] });
		assert.deepEqual(checked.at(-1), [real]);
	}
	assert.equal(h.gate("edit", { path: target }), undefined);
	await editRetries(h, target);
	assert.deepEqual(checked.at(-1), [real]);
	assert.equal(readFileSync(target, "utf8"), "let retries = 3;\nunchanged\n");
	// The span guard uses real paths; the editor protocol still restricts which paths can be shown.
	for (const path of [target, relative(h.cwd, target)]) {
		assert.equal(h.gate("pair_show_code", { mode: "annotate", ranges: [{ path, start_line: 1 }] }), undefined);
		assert.match(h.gate("pair_show_code", { mode: "annotate", ranges: [{ path, start_line: 2 }] }).reason, /Notes explaining the model's changes go only on the changed lines/);
	}
});

test("a slice's notes go only on lines it changed; its hand-back names the real spans and says when it was cut short", async (t) => {
	const saved = (paths: string[]) => ({ ok: true, buffers: paths.map((path) => ({ path, open: true, modified: false })) });
	const h = harness(t, (method, args) => method === "handshake" ? { version: 1, editor: "test", capabilities: ["show", "present", "buffer_state"] }
		: saved(args.paths));
	h.start();
	files(h, { "src/client.ts": "one\ntwo\nthree\nfour\n", "src/old.ts": "gone\n", "src/other.ts": "other\n" });
	await slice(h);
	const note = (path: string, start_line: number, end_line = start_line) =>
		h.gate("pair_show_code", { mode: "annotate", ranges: [{ path, start_line, end_line, note: "Why it changed." }] });
	assert.equal(note("src/client.ts", 2), undefined); // No model changes yet.
	await editRetries(h, "src/client.ts", "two\nthree", "TWO\nthree\nTHREE");
	await editRetries(h, "src/old.ts", "gone\n", "");
	await run(h, "write", { path: "src/new.ts", content: "fresh\n" });
	// Inside the actual changed span, which honestly includes the unchanged "three" between the changes: fine.
	assert.equal(note("src/client.ts", 2, 4), undefined);
	assert.equal(note("src/new.ts", 1), undefined);
	// Unchanged lines, files the slice never touched, and an emptied file with no lines left are cited in text instead.
	for (const [path, line] of [["src/client.ts", 1], ["src/client.ts", 5], ["src/other.ts", 1], ["src/old.ts", 1]] as const) {
		assert.match(note(path, line).reason, /\(src\/client\.ts:2-4, src\/new\.ts:1-1\); .* is not one of them\. Cite other code as path:line in text\.$/, `${path}:${line}`);
	}
	assert.equal(h.gate("pair_show_code", { mode: "show", ranges: [{ path: "src/other.ts", start_line: 1 }] }), undefined); // Pointing is not a note.
	// The developer types mid-slice: it pauses, and the hand-back says what changed, where, and that it may be partial.
	await h.emit("input", { text: "Wait.", source: "rpc", streamingBehavior: "steer" });
	await h.settle();
	assert.match(h.messages.at(-1).message.content, /Work was interrupted or blocked; some saved changes may be incomplete.*Inspect the saved changes before continuing/);
	assert.doesNotMatch(h.messages.at(-1).message.content, /ready for user review/i);
	assert.doesNotMatch(h.statuses.at(-1)!, /Ready for user review/);
	assert.equal(h.messages.at(-1).message.details.review.partial, true);
	assert.deepEqual(h.messages.at(-1).message.details.review.files.map((file: any) => [file.path, file.span]),
		[["src/client.ts", { start_line: 2, end_line: 4 }], ["src/old.ts", null], ["src/new.ts", { start_line: 1, end_line: 1 }]]);
	// Driving again: notes are the developer's guidance and may go anywhere.
	await h.turn("Explain the client.");
	assert.equal(note("src/other.ts", 1), undefined);
});

/** The developer takes the keyboard back: no edit access outlives the profile change. */
test("choosing to drive in the profile pauses a live slice at once", async (t) => {
	const h = harness(t, undefined);
	files(h, { "src/client.ts": "let retries = 0;\n" });
	await slice(h);
	h.ui.select = async (title, options) => guided(title, options);
	await h.command("pair:profile");
	assert.match(h.gate("edit", { path: "src/client.ts" }).reason, /^Changes are paused: The user is driving now\./);
	assert.match(h.gate("bash").reason, /^Changes are paused: The user is driving now\./);
	assert.ok(!h.active().includes("bash"));
	await assert.rejects(editRetries(h), /Changes are paused: The user is driving now/);
	assert.equal(read(h, "src/client.ts"), "let retries = 0;\n");
});

test("/pair turns on at home before the first choice; home adds presentation without changing ordinary Pi tools, prompts or writes", async (t) => {
	for (const showWhenOff of [false, true]) {
		const checked: string[] = [];
		const h = harness(t, (method) => {
			checked.push(method);
			return method === "handshake" ? { version: 1, editor: "test", capabilities: ["present", "buffer_state"], showWhenOff } : undefined;
		});
		await h.start();
		assert.equal(await h.turn("Before Pair."), undefined);
		const ordinary = h.active();
		const showing = h.gate("pair_show_code");
		const home = [...new Set([...ordinary, "pair_show_code"])];
		h.ui.select = async (title) => {
			assert.equal(title, "Pair");
			assert.deepEqual(h.widgets.at(-1), ["/pair --control menu Options · /pair --control profile Profile · /pair --control exit Exit Pair"]);
			assert.deepEqual(h.active(), home);
			return undefined;
		};
		await h.command("pair");
		assert.deepEqual(h.entries.findLast((entry) => entry.customType === "pi-pair").data,
			{ pair: true, activity: "home", spec: undefined, selection: undefined });
		assert.equal(await h.turn("Still ordinary."), undefined);
		assert.equal(pairContracts(h).length, 0);
		assert.deepEqual(h.active(), home);
		assert.equal(h.gate("pair_show_code"), undefined);
		for (const tool of ["read", "edit", "write", "bash", "external", "subagent"]) assert.equal(h.gate(tool), undefined);
		files(h, { "src/client.ts": "let retries = 0;\n" });
		await editRetries(h);
		await run(h, "write", { path: "src/client.ts", content: "Ordinary Pi can replace a file.\n" });
		assert.equal(read(h, "src/client.ts"), "Ordinary Pi can replace a file.\n");
		// Home adds the line count that pair_show_code needs, but no unsaved-changes note.
		assert.deepEqual(await h.emit("tool_result", { toolName: "read", input: { path: "src/client.ts" }, content: [], isError: false }),
			{ content: [{ type: "text", text: "[1 line total]" }] });
		assert.deepEqual(checked, ["handshake"]); // Home never adds buffer checks or other Pair gates.
		const offered: [string, string[]][] = [];
		h.ui.select = async (title, options) => { offered.push([title, options]); return undefined; };
		await h.command("pair:menu");
		assert.deepEqual(offered, [["Options", ["Home", "Profile", "Testing style", "Exit Pair"]]]);
		await h.command("pair:profile");
		assert.match(offered.at(-1)![0], /^Pair › Profile\n/);
		assert.equal(h.notices.length, 0);
		assert.equal(h.messages.length, 0);
		await assert.rejects(proposeProfile(h, { mode: "delegate", reason: "not started" }), /no Pair profile/);
		await h.command("pair:exit");
		assert.equal(h.statuses.at(-1), undefined);
		assert.equal(h.widgets.at(-1), undefined);
		assert.deepEqual(h.active(), ordinary);
		assert.deepEqual(h.gate("pair_show_code"), showing);
	}
});

test("home survives resume and fork without a menu, profile or contract", async (t) => {
	const h = harness(t);
	await h.command("pair");
	const saved = JSON.parse(JSON.stringify(h.entries.findLast((entry) => entry.customType === "pi-pair")));
	h.ctx.sessionManager.getBranch = () => [saved];
	h.ui.select = async () => { assert.fail("restore opened a menu"); };
	for (const event of ["session_start", "session_tree"]) {
		await h.emit(event);
		assert.equal(await h.turn(), undefined);
		assert.equal(pairContracts(h).length, 0);
		assert.equal(h.gate("write"), undefined);
	}
});

test("legacy entries retain off, Pairing without a spec, Spec and approved Pairing meanings", async (t) => {
	for (const mode of ["off", "no-spec", "draft", "approved"]) {
		const h = harness(t);
		await h.init(true);
		if (mode === "approved") approveAll(h);
		const data = { pair: mode !== "off", ...(mode === "draft" || mode === "approved" ? { spec: "flow", selection: "1" } : {}) };
		h.entries.push({ type: "custom", customType: "pi-pair", data });
		h.ui.select = async () => { assert.fail("restore opened a menu"); };
		await h.start();
		if (mode === "off") assert.equal(h.statuses.at(-1), undefined);
		else assert.match(h.statuses.at(-1)!, mode === "draft" ? /Spec: flow/ : /Pairing/);
		const prompt = await h.turn();
		if (mode === "off") { assert.equal(prompt, undefined); assert.equal(h.gate("write"), undefined); }
		else if (mode === "draft") { assert.match(prompt.message.content, /"task": "1"/); assert.equal(h.gate("bash").block, true); }
		else { assert.match(prompt.systemPrompt, mode === "no-spec" ? /without a spec/ : /approved spec/); assert.equal(h.gate("edit").block, true); }
	}
});

test("an explicit Spec activity does not become Pairing just because its spec is approved", async (t) => {
	const h = harness(t);
	await h.init(true);
	approveAll(h);
	h.entries.push({ type: "custom", customType: "pi-pair", data: { pair: true, activity: "spec", spec: "flow" } });
	await h.start();
	assert.match((await h.turn()).message.content, /^Pair Spec turn contract/);
	assert.equal(h.gate("bash").block, true);
	assert.ok(!h.active().includes("pair_profile"));
});

test("opening /pair and cancelling keeps an existing activity and selection", async (t) => {
	for (const mode of ["spec", "pairing", "no-spec"]) {
		const h = harness(t);
		if (mode === "no-spec") await pairNoSpec(h);
		else {
			await h.init(true);
			if (mode === "pairing") { approveAll(h); await h.command("pair", "flow"); }
		}
		const saved = h.entries.findLast((entry) => entry.customType === "pi-pair").data;
		const status = h.statuses.at(-1);
		const tools = h.active();
		h.ui.select = async () => undefined;
		await h.command("pair");
		assert.deepEqual(h.entries.findLast((entry) => entry.customType === "pi-pair").data, saved);
		assert.equal(h.statuses.at(-1), status);
		assert.deepEqual(h.active(), tools);
	}
});

test("/pair waits for idle and a stale picker cannot act after Exit or a session change", async (t) => {
	for (const change of ["exit", "session"]) {
		const h = harness(t);
		let release!: (choice: string) => void;
		h.ui.select = () => new Promise((resolve) => { release = resolve; });
		const opened = h.command("pair");
		if (change === "exit") await h.command("pair:exit");
		else await h.emit("session_tree");
		release("New spec");
		await opened;
		assert.deepEqual(h.asked, []);
		assert.equal(existsSync(join(h.cwd, ".pi/pi-pair/specs")), false);
	}
	const h = harness(t);
	let idle!: () => void;
	let opened = false;
	h.ctx.isIdle = () => false;
	h.ctx.waitForIdle = () => new Promise((resolve) => { idle = resolve; });
	h.ui.select = async () => { opened = true; return undefined; };
	const waiting = h.command("pair");
	assert.equal(opened, false);
	idle();
	await waiting;
	assert.equal(opened, true);
});

test("an unreadable approved plan revokes Pairing and fails closed", async (t) => {
	const h = harness(t);
	await h.init(true);
	approveAll(h);
	h.ui.select = async (title, options) => driving(title, options);
	await h.command("pair", "flow");
	await h.command("pair:profile"); // Entering asks nothing; Delegate is chosen under Options.
	await h.turn("Implement the task.");
	assert.equal(h.gate("edit", { path: "src/client.ts" }), undefined);
	writeState(stateFile(h.file), { ...h.spec().state, content: "## 1: Duplicate\n## 1: Duplicate\n" });
	const prompt = await h.emit("before_agent_start", { systemPrompt: "base" });
	assert.match(prompt.message.content, /Pair has no readable spec/);
	assert.equal(h.entries.findLast((entry) => entry.customType === "pi-pair").data.activity, "spec");
	assert.equal(h.gate("edit").block, true);
	assert.equal(h.gate("bash").block, true);
	assert.ok(!h.active().includes("pair_profile"));
});

test("approval, changes, Mark done and Delete cannot act after a late saved-buffer reply", async (t) => {
	for (const action of ["approve", "unapprove", "reopen", "done", "delete"]) {
		let block: (() => Promise<void>) | undefined;
		const h = harness(t, async (method, args) => {
			if (method === "handshake") return { version: 1, editor: "test", capabilities: ["buffer_state"] };
			await block?.();
			return { ok: true, buffers: args.paths.map((path: string) => ({ path, open: false, modified: false })) };
		});
		await h.start();
		await h.init(true);
		approveAll(h);
		if (action === "approve") writeState(stateFile(h.file), { ...h.spec().state, specAgreed: false });
		await h.command("pair:tasks");
		const before = readFileSync(stateFile(h.file), "utf8");
		let release!: () => void;
		let entered!: () => void;
		const waiting = new Promise<void>((resolve) => { entered = resolve; });
		block = () => new Promise((resolve) => { release = resolve; entered(); });
		h.answers(() => "Revise the goal.");
		h.route(...(action === "approve" ? [] : ["Specs", "Edit spec", `${FLOW} · approved`,
			...(action === "unapprove" ? ["Reopen spec for editing"] : action === "reopen" ? ["Make changes…"] : action === "done" ? ["Archive spec", "Archive spec with unfinished tasks"] : ["Delete spec", "Delete spec"])]));
		const select = h.ui.select;
		h.ui.select = async (title, options) => title.includes(" › Profile\n") ? guided(title, options) : select(title, options);
		const acting = h.command(action === "approve" ? "pair:approve" : "pair");
		await waiting;
		await h.command("pair:exit");
		release();
		await acting;
		assert.equal(readFileSync(stateFile(h.file), "utf8"), before, action);
		assert.equal(h.statuses.at(-1), undefined, action);
		assert.equal(h.entries.findLast((entry) => entry.customType === "pi-pair").data.pair, false, action);
	}
});

test("a model spec write cannot outlive its saved-buffer check, scope or newer user instructions", async (t) => {
	for (const change of ["exit", "input"]) {
		let block: (() => Promise<void>) | undefined;
		const h = harness(t, async (method, args) => {
			if (method === "handshake") return { version: 1, editor: "test", capabilities: ["buffer_state"] };
			await block?.();
			return { ok: true, buffers: args.paths.map((path: string) => ({ path, open: false, modified: false })) };
		});
		await h.start(); await h.init(true); await h.turn();
		const original = h.spec().text;
		let release!: () => void, entered!: () => void;
		const waiting = new Promise<void>((resolve) => { entered = resolve; });
		block = () => new Promise((resolve) => { release = resolve; entered(); });
		const writing = h.write(taskWrite(h)); await waiting;
		if (change === "exit") await h.command("pair:exit");
		else await h.emit("input", { text: "New instructions.", source: "rpc" });
		block = undefined; release();
		await assert.rejects(writing, /task or Pair activity changed while checking the spec.*This update was not saved/);
		assert.equal(h.spec().text, original);
		if (change === "input") {
			await assert.rejects(h.write(taskWrite(h)), /spec changed since this request began/);
			h.deliver(user("New instructions."));
			await h.write(taskWrite(h));
			assert.match(h.spec().text, /Retry gently/);
		}
	}
});

test("empty specs ask for a goal explicitly; New task collects goal and name before writing", async (t) => {
	for (const name of [undefined, "", "Backoff"]) {
		const h = harness(t);
		await h.init();
		const original = h.spec().text;
		h.route("New task");
		h.answers((title) => title.endsWith("What should this spec solve?") ? "Stay up." : name);
		await h.command("pair:tasks");
		assert.deepEqual(h.asked, [`${SPEC_MENU} › New task\nWhat should this spec solve?`, `${SPEC_MENU} › New task`]);
		if (!name) {
			assert.equal(h.spec().text, original);
			assert.equal(h.messages.some(({ options }) => options?.triggerTurn), false);
		} else {
			assert.equal(h.spec().parsed.goal, "Stay up.");
			assert.equal(h.spec().parsed.tasks[0].name, name);
			assert.match(h.messages.at(-1).message.content, /^Fill in task 1: Backoff/);
			assert.equal(h.messages.at(-1).options.triggerTurn, true);
		}
	}
	const h = harness(t);
	await h.init();
	h.route("Set the goal…");
	h.answers(() => "  Stay up, exactly as typed.  ");
	await h.command("pair:tasks");
	assert.equal(h.userMessages.at(-1), "  Stay up, exactly as typed.  ");
	assert.equal(h.spec().parsed.goal, ""); // The request asks the model to record it, not an implicit frontend write.
	await h.turn(h.userMessages.at(-1)!, "extension");
	const returned = h.route();
	await h.settle();
	assert.equal(returned[0][0], SPEC_MENU); // Even a turn that wrote nothing returns to its origin.
});

test("Delete requires confirmation, removes both files and preserves unrelated activity", async (t) => {
	for (const kind of ["empty", "draft", "approved", "completed", "broken", "pairing"]) {
		for (const active of kind === "pairing" ? [true] : [false, true]) {
			const h = harness(t);
			await h.init(kind !== "empty");
			if (kind === "approved" || kind === "pairing") approveAll(h);
			if (kind === "completed") writeState(stateFile(h.file), { ...h.spec().state, done: true });
			if (kind === "broken") writeFileSync(stateFile(h.file), "{");
			if (kind === "pairing") await pairWithSpec(h);
			else if (!active) await h.command("pair", "Other");
			const status = h.statuses.at(-1);
			const path = kind === "pairing" ? [] : ["Specs", kind === "completed" ? "Archived specs" : "Edit spec",
				kind === "completed" ? FLOW : `${FLOW} · ${kind === "approved" ? "approved" : "draft"}`];
			const command = kind === "pairing" ? "pair:tasks" : "pair";
			h.route(...path, "Delete spec", BACK);
			await h.command(command);
			assert.ok(existsSync(h.file));
			assert.ok(existsSync(stateFile(h.file)));
			assert.equal(h.statuses.at(-1), status);
			h.route(...path, "Delete spec", "Delete spec");
			await h.command(command);
			assert.equal(existsSync(h.file), false);
			assert.equal(existsSync(stateFile(h.file)), false);
			if (active) assert.equal(h.entries.findLast((entry) => entry.customType === "pi-pair").data.activity, "home");
			else assert.equal(h.statuses.at(-1), status);
			assert.ok(h.entries.some((entry) => entry.customType === "pi-pair-trace" && entry.data.event === "spec_deleted"));
		}
	}
});

test("Delete checks both editor buffers and refuses unsaved or uncheckable files before removing either", async (t) => {
	for (const blocked of ["flow.md", "flow.state.json", "unavailable"]) {
		const checked: string[][] = [];
		const h = harness(t, (method, args) => {
			if (method === "handshake") return { version: 1, editor: "test", capabilities: ["buffer_state"] };
			checked.push(args.paths);
			return blocked === "unavailable" ? { ok: false, error: "Editor unavailable" }
				: { ok: true, buffers: args.paths.map((path: string) => ({ path, open: true, modified: path.endsWith(blocked) })) };
		});
		await h.start();
		await h.init(true);
		const state = readFileSync(stateFile(h.file), "utf8"), text = readFileSync(h.file, "utf8");
		h.route("Delete spec", "Delete spec");
		await h.command("pair:tasks");
		assert.deepEqual(checked.at(-1), [".pi/pi-pair/specs/flow.md", ".pi/pi-pair/specs/flow.state.json"]);
		assert.equal(readFileSync(h.file, "utf8"), text);
		assert.equal(readFileSync(stateFile(h.file), "utf8"), state);
		assert.match(h.notices.at(-1)!, /unsaved changes|Editor unavailable/);
	}
});

test("stale Delete confirmation and cancelled change requests preserve files, approval and activity", async (t) => {
	for (const change of ["exit", "session"]) {
		const h = harness(t);
		await h.init(true);
		h.ui.select = async (title) => {
			if (title === SPEC_MENU) return "Delete spec";
			if (change === "exit") await h.command("pair:exit"); else await h.emit("session_tree");
			return "Delete spec";
		};
		await h.command("pair:tasks");
		assert.ok(existsSync(h.file));
		assert.ok(existsSync(stateFile(h.file)));
	}
	const h = harness(t);
	await h.init(true);
	approveAll(h);
	await pairWithSpec(h, driving);
	const state = readFileSync(stateFile(h.file), "utf8"), status = h.statuses.at(-1);
	for (const text of [undefined, "   "]) {
		h.route("Specs", "Edit spec", `${FLOW} · approved`, "Make changes…");
		h.answers(() => text);
		await h.command("pair");
		assert.equal(readFileSync(stateFile(h.file), "utf8"), state);
		assert.equal(h.statuses.at(-1), status);
		assert.equal(h.userMessages.length, 0);
	}
});

test("busy Tasks browsing preserves an in-flight write and the active task", async (t) => {
	let release!: () => void;
	let entered!: () => void;
	const held = new Promise<void>((resolve) => { entered = resolve; });
	const h = harness(t, async (method, args) => {
		if (method === "handshake") return { version: 1, editor: "test", capabilities: ["buffer_state"] };
		if (args.paths.includes("src/client.ts")) { entered(); await new Promise<void>((resolve) => { release = resolve; }); }
		return { ok: true, buffers: args.paths.map((path: string) => ({ path, open: false, modified: false })) };
	});
	await h.start();
	await h.init(true);
	approveAll(h);
	await pairWithSpec(h, driving);
	files(h, { "src/client.ts": "let retries = 0;\n" });
	await h.turn("Implement the retry.");
	const contract = pairContracts(h)[0];
	const state = readFileSync(stateFile(h.file), "utf8");
	const status = h.statuses.at(-1), active = h.active(), entries = h.entries.filter((entry) => entry.customType === "pi-pair").length;
	h.ctx.isIdle = () => false;
	h.ctx.waitForIdle = async () => { throw new Error("Browsing must not wait"); };
	const write = editRetries(h);
	await held;
	h.route("2. Report", BACK);
	await h.command("pair:tasks");
	assert.equal(pairContracts(h)[0], contract);
	assert.equal(h.statuses.at(-1), status);
	assert.deepEqual(h.active(), active);
	assert.equal(h.entries.filter((entry) => entry.customType === "pi-pair").length, entries);
	assert.equal(readFileSync(stateFile(h.file), "utf8"), state);
	assert.equal(h.messages.some(({ options }) => options?.triggerTurn), false);
	release();
	await write;
	assert.equal(read(h, "src/client.ts"), "let retries = 3;\n");
});

test("busy Profile preserves request settings; increases wait, reductions revoke immediately", async (t) => {
	const h = harness(t);
	await pairNoSpec(h);
	await h.turn("Explain retry.");
	const original = pairContracts(h)[0];
	h.ctx.isIdle = () => false;
	h.ctx.waitForIdle = async () => { throw new Error("Profile must not wait"); };
	const messagesBefore = h.messages.length;
	h.ui.select = async (title, options) => profileOf("Delegate", "Solution", "After finishing the requested work")(title, options);
	await h.command("pair:profile");
	assert.equal(pairContracts(h)[0], original);
	assert.match(h.gate("edit").reason, /user drives/i);
	assert.equal(h.messages.length, messagesBefore);
	assert.match(h.statuses.at(-1)!, /Driver: model/); // Saved settings change; the active request retains User driving.
	h.ctx.isIdle = () => true;
	await h.settle();
	await h.turn("Now implement retry.");
	assert.match(pairContracts(h)[0], /Profile: model drives · solution · After finishing the requested work · tests: Light/);
	assert.equal(h.gate("edit", { path: "client.ts" }), undefined);
	h.ui.select = async (title, options) => guided(title, options);
	await h.command("pair:profile");
	assert.match(h.gate("edit").reason, /user is driving now/);
	const paused = pairContracts(h)[0];
	assert.match(paused, /Profile: user drives · solution · After finishing the requested work · tests: Light/); // Other settings retain the request snapshot.
	h.ui.select = async (title, options) => driving(title, options);
	await h.command("pair:profile");
	assert.match(h.gate("edit").reason, /user is driving now/); // Switching back does not revive it.
});

test("busy explicit task actions queue once, revalidate, and dispatch only after settlement", async (t) => {
	for (const invalidate of ["none", "plan", "session", "profile", "request", "exit"]) {
		const h = harness(t);
		await h.init(true);
		approveAll(h);
		await pairWithSpec(h, driving);
		await h.turn("Work on task one.");
		h.ctx.isIdle = () => false;
		h.route("2. Report", "Implement task");
		await h.command("pair:tasks");
		assert.equal(h.messages.some(({ options }) => options?.triggerTurn), false);
		assert.match(pairContracts(h)[0], /Task: 1: Backoff/);
		assert.match(h.notices.at(-1)!, /Implement flow task 2 will run after the current work finishes/);
		h.route("2. Report", "Implement task");
		await h.command("pair:tasks");
		assert.ok(h.notices.some((text) => /already queued/.test(text)));
		if (invalidate === "plan") writeState(stateFile(h.file), { ...h.spec().state, content: h.spec().text.replace("Report.", "Changed report.") });
		if (invalidate === "session") await h.emit("session_tree");
		if (invalidate === "profile") {
			h.ui.select = async (title, options) => guided(title, options);
			await h.command("pair:profile");
		}
		if (invalidate === "request") await h.emit("input", { text: "New request.", source: "rpc" });
		if (invalidate === "exit") {
			h.ctx.abort = () => { h.ctx.isIdle = () => true; };
			await h.command("pair:exit");
		}
		h.ctx.isIdle = () => true;
		h.ui.select = async () => undefined;
		await h.settle();
		const started = h.messages.filter(({ options }) => options?.triggerTurn);
		assert.equal(started.length, invalidate === "none" ? 1 : 0, invalidate);
		if (invalidate === "none") assert.match(pairContracts(h)[0], /Task: 2: Report/);
		else assert.ok(h.notices.some((text) => /Cancelled queued/.test(text)), invalidate);
		assert.equal(h.spec().state.tasks["2"], "agreed");
	}
});

test("an unreadable queued action reports one failure and releases its pending slot", async (t) => {
	const h = harness(t);
	await h.init(true);
	approveAll(h);
	await pairWithSpec(h, driving);
	await h.turn("Work on task one.");
	h.ctx.isIdle = () => false;
	h.route("2. Report", "Implement task");
	await h.command("pair:tasks");
	const before = readFileSync(stateFile(h.file), "utf8");
	writeFileSync(stateFile(h.file), "{");
	h.notices.length = 0;
	h.ctx.isIdle = () => true;
	h.ui.select = async () => undefined;
	await h.settle();
	assert.equal(h.notices.length, 1);
	assert.match(h.notices[0], /Could not run queued Implement flow task 2/);
	assert.equal(h.messages.some(({ options }) => options?.triggerTurn), false);
	writeFileSync(stateFile(h.file), before);
	assert.equal(h.gate("write").block, true); // Repairing the file cannot revive the finished request.
	await h.turn("Try this work again with the repaired spec.");
	h.ctx.isIdle = () => false;
	h.route("2. Report", "Implement task");
	await h.command("pair:tasks");
	assert.match(h.notices.at(-1)!, /Implement flow task 2 will run after the current work finishes/);
	await h.command("pair:exit");
});

test("a saved plan edit invalidates active grants without redirecting them into Spec writes", async (t) => {
	const h = harness(t);
	await h.init(true);
	approveAll(h);
	await pairWithSpec(h, driving);
	await h.turn("Implement task one.");
	writeState(stateFile(h.file), { ...h.spec().state, content: h.spec().text.replace("Report.", "Changed report.") });
	for (const name of ["edit", "write", "bash", "pair_write"]) assert.match(h.gate(name).reason, /task, session or Pair activity changed/);
	assert.match(pairContracts(h)[0], /Task: 1: Backoff/);
	assert.match(pairContracts(h)[0], /before Pair changed/);
});

test("without a UI /pair keeps its notice and leaves Pair off", async (t) => {
	const h = harness(t);
	h.ctx.hasUI = false;
	await h.command("pair");
	assert.deepEqual(h.notices, ["Pair needs a UI for explicit choices."]);
	assert.equal(h.entries.length, 0);
	assert.equal(h.gate("write"), undefined);
});

test("status identifies the selected task without changing approval or write lifetime", async (t) => {
	const h = harness(t);
	await h.init(true);
	seedSpec(h.file, SPEC.replace("## 1:", "## 7:").replace("## 2:", "## 11:"));
	approveAll(h);
	writeState(stateFile(h.file), { ...h.spec().state, profile: { driver: "model", assistance: "solution", checkpoint: "after_slice", learning: "on", testing: { tests: "asked", running: "handback" } } });
	await pairWithSpec(h);
	const before = readFileSync(stateFile(h.file), "utf8");
	assert.match(h.statuses.at(-1)!, /Task: 7 \(1 of 2\)/);
	h.route("11. Report", "Implement task");
	await h.command("pair:tasks");
	assert.match(h.statuses.at(-1)!, /Task: 11 \(2 of 2\)/);
	assert.equal(readFileSync(stateFile(h.file), "utf8"), before);
	assert.equal(h.gate("edit", { path: "client.ts" }), undefined);
	await h.settle();
	assert.equal(h.gate("edit", { path: "client.ts" }).block, true);
	assert.equal(readFileSync(stateFile(h.file), "utf8"), before);
});

test("task completion, pending review and spec closure remain independent", async (t) => {
	const h = harness(t);
	await h.init(true);
	approveAll(h);
	writeState(stateFile(h.file), { ...h.spec().state, profile: { driver: "model", assistance: "solution", checkpoint: "after_slice", testing: { tests: "asked", running: "handback" } } });
	await pairWithSpec(h);
	await h.turn("Implement task one.");
	await run(h, "write", { path: "client.ts", content: "retry();\n" });
	await h.tools.get("pair_report").execute("report", { task: "1", status: "implemented", summary: "Review the retry." }, undefined, undefined, h.ctx);
	const state = h.spec().state;
	for (const id of Object.keys(state.tasks)) state.tasks[id] = "done";
	writeState(stateFile(h.file), state); // Developer-owned completion, not inferred from review.
	const before = readFileSync(stateFile(h.file), "utf8");
	h.ui.select = async () => undefined;
	await h.settle();
	assert.match(h.statuses.at(-1)!, /Tasks: all marked done/);
	assert.doesNotMatch(h.statuses.at(-1)!, /Ready for user review/);
	assert.equal(h.messages.at(-1).message.details.review.partial, true);
	assert.equal(h.spec().state.done, undefined); // Task completion never closes the spec.
	assert.equal(readFileSync(stateFile(h.file), "utf8"), before);
	await h.turn("Inspect the saved work.");
	assert.doesNotMatch(h.statuses.at(-1)!, /awaiting review/);
	assert.match(h.statuses.at(-1)!, /Tasks: all marked done/);
	assert.equal(readFileSync(stateFile(h.file), "utf8"), before);
	await h.settle();
	h.route("Archive spec");
	await h.command("pair:tasks");
	assert.equal(h.spec().state.done, true); // A separate developer action closes the spec.
	assert.deepEqual(h.spec().state.tasks, state.tasks);
});

const decision = { questions: [{ label: "Checks", question: "Authorize the required check?", options: ["Run this check", "Wait"] }] };

test("model decisions use an explicit Pair question in terminal, sequential and editor UI; no-UI fallback is honest", async (t) => {
	for (const surface of ["sequential", "terminal", "editor", "text"] as const) await t.test(surface, async (t) => {
		const shown: any[] = [];
		const h = harness(t, surface === "editor" ? (method, args) => {
			if (method === "handshake") return { version: 1, editor: "test", capabilities: ["ask"] };
			shown.push(args);
			return { ok: true, answers: [{ answer: "Only this check", typed: true }] };
		} : undefined);
		if (surface === "editor") await h.start();
		await h.init(true);
		await h.turn("Resolve this decision.");
		const ask = h.tools.get("pair_ask");
		assert.equal(ask.label, "Pair question");
		const state = readFileSync(stateFile(h.file), "utf8"), before = h.messages.length;
		(h.ctx as any).hasUI = surface !== "text";
		h.ui.select = async (title, options) => { shown.push([title, options]); return "Other…"; };
		h.answers(() => "Only this check");
		if (surface === "terminal") (h.ui as any).custom = (build: any) => new Promise((done) => {
			const component = build({ terminal: { rows: 30 }, requestRender() {} },
				{ fg: (_: string, text: string) => text, bg: (_: string, text: string) => text, bold: (text: string) => text }, {}, done);
			shown.push(component.render(40).join("\n"));
			component.handleInput("\x1b[B"); component.handleInput("\x1b[B"); component.handleInput("\r");
			component.handleInput("Only this check"); component.handleInput("\r");
		});
		const pending = ask.execute("decision", decision, undefined, undefined, h.ctx);
		if (surface === "text") {
			await assert.rejects(pending, /No interactive Pair question UI.*clearly labelled Pair question in text.*do not claim a dialog or banner appeared/);
			assert.deepEqual(shown, []);
		} else {
			const result = await pending;
			assert.deepEqual(result.details.answers, [{ answer: "Only this check", typed: true }]);
			assert.match(result.content[0].text, /Authorize the required check\?\n→ Only this check \(typed by the user\)/);
			assert.match(JSON.stringify(shown), /Pair question/);
			assert.match(JSON.stringify(shown), /Authorize the required check/);
			assert.match(JSON.stringify(shown), /Run this check \(recommended\)/);
			if (surface === "editor") assert.equal(shown[0].title, "Pair question");
		}
		assert.equal(h.messages.length, before, "no duplicate question message or extra model dispatch");
		assert.equal(readFileSync(stateFile(h.file), "utf8"), state, "an answer changes no agreement or profile");
	});
});

test("late Pair answers belong only to their captured request, task, profile and session", async (t) => {
	for (const change of ["input", "exit", "session", "profile", "task", "abort", "settled", "saved plan"] as const) await t.test(change, async (t) => {
		const h = harness(t);
		await h.init(true);
		approveAll(h);
		await pairWithSpec(h, driving);
		await h.turn("Decide before editing client.ts.");
		files(h, { "client.ts": "User content\n" });
		let release!: (value: string) => void, entered!: () => void, signal!: AbortSignal;
		const opened = new Promise<void>((resolve) => { entered = resolve; });
		h.ui.select = (_title, _options, opts?: { signal?: AbortSignal }) => {
			signal = opts!.signal!;
			entered();
			return new Promise<string>((resolve) => { release = resolve; });
		};
		const controller = new AbortController();
		const pending = h.tools.get("pair_ask").execute("old", decision, controller.signal, undefined, h.ctx);
		const refused = assert.rejects(pending, /No answer was accepted; wait for fresh user instructions/);
		await opened;
		if (change === "input") await h.turn("New user instructions.");
		if (change === "exit") await h.command("pair:exit");
		if (change === "session") { (h.ctx.sessionManager as any).getSessionId = () => "replacement"; await h.emit("session_tree"); }
		if (change === "profile") { h.ui.select = async (title, options) => profileOf("Coach", "Solution", "After finishing the requested work")(title, options); await h.command("pair:profile"); }
		if (change === "task") {
			h.route("2. Report", "Implement task"); await h.command("pair:tasks");
			assert.equal(signal.aborted, false, "queued work does not replace the current question");
			await h.settle();
		}
		if (change === "abort") controller.abort();
		if (change === "settled") await h.settle();
		if (change === "saved plan") writeState(stateFile(h.file), { ...h.spec().state, content: h.spec().text.replace("Stay up.", "Changed goal.") });
		if (change !== "saved plan") assert.equal(signal.aborted, true, "the displayed question receives cancellation");
		release("Run this check (recommended)");
		await refused;
		assert.equal(read(h, "client.ts"), "User content\n");
		assert.equal(h.spec().view.completed, 0);
	});
});

test("a declined related-task write closes only that target, even when rephrased", async (t) => {
	const h = harness(t);
	await h.init(true);
	await h.turn("Update the selected task only.");
	let shown = 0;
	h.ui.select = async () => { shown++; return undefined; };
	await assert.rejects(h.write(taskWrite(h, "2")), /did not allow/);
	await assert.rejects(h.write(taskWrite(h, "2", { Summary: "Rephrased proposal." })), /already has a decision/);
	assert.equal(shown, 1);
	await h.write(taskWrite(h, "1"));
	assert.match(h.spec().text, /Retry gently/);
	assert.doesNotMatch(h.spec().text, /Rephrased proposal/);
});

test("skipped Pair decisions return no authorization and never dispatch a second question", async (t) => {
	const h = harness(t);
	await h.init(true);
	await h.turn("Resolve a decision.");
	let shown = 0;
	h.ui.select = async () => { shown++; return undefined; };
	const result = await h.tools.get("pair_ask").execute("skip", decision, undefined, undefined, h.ctx);
	assert.deepEqual(result.details.answers, [null]);
	assert.match(result.content[0].text, /No decision or authorization was given/);
	assert.match(result.content[0].text, /specific blocked action and wait for fresh user instructions/);
	assert.equal(shown, 1);
	assert.equal(h.userMessages.length, 0);
});
