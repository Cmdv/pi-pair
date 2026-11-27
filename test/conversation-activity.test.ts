import assert from "node:assert/strict";
import test from "node:test";
import { Conversation, contentText } from "../src/app/conversation.ts";
import { TALK, type Home } from "../src/app/requests/routing.ts";
import { call, harness, KEY, until } from "./fixtures/shell.ts";

const work: Home = { key: "work", label: "Work · Fix", place: "work" };
const tool = (id = "build") => ({ type: "tool_execution_start" as const, toolCallId: id, toolName: "bash", args: { command: "npm test" } });
const result = (text: string) => ({ content: [{ type: "text" as const, text }], details: {} });
const user = (log: Conversation, home: Home) => { log.route(home); log.end({ role: "user", content: "Request", timestamp: 0 }); };

test("tool progress stays with its original Work when another home becomes current", () => {
	const log = new Conversation(); user(log, work);
	log.end({ role: "assistant", content: [{ type: "toolCall", id: "build", name: "bash", arguments: { command: "npm test" } }], timestamp: 1 } as any);
	user(log, TALK); log.toolStart(tool(), TALK);
	log.toolUpdate({ ...tool(), type: "tool_execution_update", partialResult: result("first\nsecond\n\n") });
	const row = log.all().find((item) => item.id === "build")!;
	assert.equal(row.home, work); assert.equal(row.text, "Run npm test"); assert.equal(row.progress, "second"); assert.equal(row.toolState, "running");
	assert.ok(!log.page("talk").some((item) => item.id === "build"));
	log.toolEnd({ ...tool(), type: "tool_execution_end", result: result("all passed"), isError: false });
	assert.equal(row.toolState, "success"); assert.equal(row.progress, "all passed");
	log.toolUpdate({ ...tool(), type: "tool_execution_update", partialResult: result("late") });
	assert.equal(row.progress, "all passed");
});

test("several stopped tools in one request show one short neutral notice, not repeated instructions", () => {
	const log = new Conversation(); user(log, work);
	for (const [id, name] of [["blocked-read", "read"], ["blocked-handback", "pair_report"]]) {
		log.end({ role: "assistant", content: [{ type: "toolCall", id, name, arguments: {} }], timestamp: Date.now() } as any);
		log.toolStart({ ...tool(id), toolName: name, args: {} }); log.halt(id);
		log.end({ role: "toolResult", toolCallId: id, toolName: name, content: [{ type: "text", text: "The permission request was cancelled." }], isError: true, timestamp: Date.now() } as any);
	}
	const notices = log.page("work").filter((item) => item.interruption);
	assert.equal(notices.length, 1);
	assert.match(notices[0].text, /Handback stopped/);
	assert.doesNotMatch(notices[0].text, /What would you like to do next|permission request was cancelled|who stopped/);
	assert.ok(notices[0].text.length < 180);
	user(log, work);
	log.end({ role: "assistant", content: [{ type: "toolCall", id: "later", name: "read", arguments: {} }], timestamp: Date.now() } as any);
	log.toolStart({ ...tool("later"), toolName: "read", args: {} }); log.halt("later");
	log.end({ role: "toolResult", toolCallId: "later", toolName: "read", content: [{ type: "text", text: "The Pi turn stopped before this tool could run." }], isError: true, timestamp: Date.now() } as any);
	assert.equal(log.page("work").filter((item) => item.interruption).length, 2, "a later request retains its own notice");
});

test("start fallback uses explicit ownership, deduplicates calls, and bounds output", () => {
	const log = new Conversation(); user(log, TALK);
	log.toolStart(tool(), work); log.toolStart(tool(), TALK);
	log.toolUpdate({ ...tool(), type: "tool_execution_update", partialResult: result("x".repeat(1000)) });
	assert.equal(log.page("work").length, 0, "bash is omitted from Work"); assert.equal(log.all().find((item) => item.id === "build")!.progress?.length, 240);
	log.end({ role: "assistant", content: [{ type: "toolCall", id: "build", name: "bash", arguments: { command: "npm test" } }], timestamp: 1 } as any);
	assert.equal(log.page("work").length, 0); assert.equal(log.items.filter((item) => item.id === "build").length, 1);
	log.toolEnd({ ...tool(), type: "tool_execution_end", result: result("failed"), isError: true });
	assert.equal(log.all().find((item) => item.id === "build")!.toolState, "error");
	log.toolStart({ ...tool("long"), args: { command: "x".repeat(1000) } }, work);
	assert.equal(log.all().find((item) => item.id === "long")!.text.length, 244);
});

test("settling stops unfinished activity, and other pages keep their narrow filters", () => {
	const log = new Conversation(); user(log, work); log.toolStart(tool());
	const input = log.submit("Not delivered", work, { subject: "owner" });
	log.settle(); assert.equal(input.delivery, "failed");
	log.discard(input); assert.equal(log.all().find((item) => item.id === "build")!.toolState, "cancelled");
	const first = log.submit("Repeated text", work), second = log.submit("Repeated text", work);
	assert.notEqual(first.id, second.id);
	log.identify(first, "request:one"); first.delivery = "received";
	log.end({ role: "user", content: "Repeated text", timestamp: 2 }, first.id);
	assert.equal(log.items.filter((item) => item.text === "Repeated text").length, 2, "delivery updates an echo by identity, not text");
	log.settle(); assert.equal(first.delivery, "received"); assert.equal(second.delivery, "failed");
	log.discard(first); log.discard(second);
	log.toolUpdate({ ...tool(), type: "tool_execution_update", partialResult: result("stale output") });
	assert.equal(log.all().find((item) => item.id === "build")!.progress, undefined);
	const task: Home = { key: "task:1", label: "Task 1", place: "task" }; user(log, task);
	log.toolStart(tool("task-call"));
	assert.equal(log.page("task:1").length, 1, "task text remains visible, ordinary tools do not");
	assert.ok(!log.page("work").some((item) => item.id === "task-call"));
});

test("thinking never registers in the conversation, including multiple blocks, completion and abort", () => {
	const log = new Conversation(); user(log, work);
	const message = { role: "assistant", content: Array.from({ length: 6 }, () => ({ type: "thinking", thinking: "Private reasoning" })), timestamp: 1 } as any;
	log.update(message); assert.equal(log.page("work").length, 1);
	log.end(message); log.end({ ...message, stopReason: "aborted" });
	assert.equal(log.all().some((item) => item.kind === "thinking"), false);
	assert.deepEqual(log.items.map((item) => item.interruption ? "notice" : item.who), ["You", "notice"], "only the abort leaves a notice; the thinking never does");
});

test("real Pi keeps execution noise out of Work and shows writes as file notes", async (t) => {
	let release!: () => void, entered!: () => void;
	const preflight = new Promise<void>((resolve) => { release = resolve; }), starting = new Promise<void>((resolve) => { entered = resolve; });
	const h = await harness(t, { extensions: [(pi) => { pi.on("before_agent_start", async () => { entered(); await preflight; }); }] });
	let immediateFrame = "";
	h.screen.renderNow = () => { immediateFrame = h.text(); };
	h.write("progress.sh", "printf 'STREAM_READY\\n'\nwhile [ ! -f progress-release ]; do sleep 0.01; done\nprintf 'STREAM_DONE\\n'\n");
	const running = h.say("Check the build", [call("live-progress", "bash", { command: "sh progress.sh", timeout: 5 })], [call("file-write", "write", { path: "progress.txt", content: "Visible write content\n" })], [{ type: "text", text: "Finished." }]);
	try {
		await starting;
		assert.match(immediateFrame, /Check the build/);
		assert.match(immediateFrame, /Pending delivery/);
		assert.match(h.text(), /Check the build/); assert.match(h.text(), /Pending delivery/);
		assert.equal(h.text().split("Check the build").length - 1, 1);
		assert.equal(h.session.messages.some((message) => message.role === "user" && contentText(message.content) === "Check the build"), false);
		assert.equal((h.work().history ?? []).some((item) => item.text === "Check the build"), false, "the echo is not saved history");
		release();
		await until(() => h.text().includes("bash sh progress.sh"), "live conversation activity");
		assert.equal(h.text().split("Check the build").length - 1, 1, "delivery and saving reconcile the same row");
		assert.doesNotMatch(h.text(), /Pending delivery|Not sent/);
		assert.equal(h.result("live-progress"), undefined);
		assert.equal(h.text().split("bash sh progress.sh").length - 1, 1);
		assert.match(h.draw().join("\n"), /bash sh/);
		assert.doesNotMatch(h.nativeDock(), /bash sh/); assert.match(h.nativeDock(), /working/);
		assert.doesNotMatch(h.text(), /STREAM_READY|Run sh|Thinking/);
	} finally { release(); h.write("progress-release", ""); await running; }
	assert.equal(h.result("live-progress").isError, false);
	await until(() => !h.text().includes("bash sh progress.sh"), "the activity region finishes closing");
	assert.doesNotMatch(h.text(), /STREAM_DONE|bash sh progress.sh/);
	assert.equal(h.state.workingMessage, undefined);
	assert.ok((h.work().history ?? []).every((item) => !/bash sh progress.sh|STREAM_/.test(item.text)));
	assert.match(h.text(), /Write progress.txt/); assert.doesNotMatch(h.text(), /Visible write content/);
	h.click("Write progress.txt"); assert.match(h.text(), /▌✓ Write progress\.txt/);
	h.key(KEY.enter); assert.doesNotMatch(h.text(), /Visible write content|Write progress\.txt[^\n┆]*[▸▾]|\[π\]/);
	h.click("Added progress.txt"); await h.turn(); assert.match(h.text(), /Visible write content/, "the diff opens from Changed files");
	assert.deepEqual(h.errors, []);
});
