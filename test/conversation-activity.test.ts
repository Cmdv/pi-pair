import assert from "node:assert/strict";
import test from "node:test";
import { Conversation } from "../src/core/conversation.ts";
import { TALK, type Home } from "../src/view/routing.ts";
import { call, harness, until } from "./fixtures/shell.ts";

const work: Home = { key: "work", label: "Work · Fix", place: "work" };
const tool = (id = "build") => ({ type: "tool_execution_start" as const, toolCallId: id, toolName: "bash", args: { command: "npm test" } });
const result = (text: string) => ({ content: [{ type: "text" as const, text }], details: {} });
const user = (log: Conversation, home: Home) => { log.route(home); log.end({ role: "user", content: "Request", timestamp: 0 }); };

test("tool progress stays with its original Work when another home becomes current", () => {
	const log = new Conversation(); user(log, work);
	log.end({ role: "assistant", content: [{ type: "toolCall", id: "build", name: "bash", arguments: { command: "npm test" } }], timestamp: 1 } as any);
	user(log, TALK); log.toolStart(tool(), TALK);
	log.toolUpdate({ ...tool(), type: "tool_execution_update", partialResult: result("first\nsecond\n\n") });
	const row = log.page("work").find((item) => item.id === "build")!;
	assert.equal(row.home, work); assert.equal(row.text, "Run npm test"); assert.equal(row.progress, "second"); assert.equal(row.toolState, "running");
	assert.ok(!log.page("talk").some((item) => item.id === "build"));
	log.toolEnd({ ...tool(), type: "tool_execution_end", result: result("all passed"), isError: false });
	assert.equal(row.toolState, "success"); assert.equal(row.progress, "all passed");
	log.toolUpdate({ ...tool(), type: "tool_execution_update", partialResult: result("late") });
	assert.equal(row.progress, "all passed");
});

test("start fallback uses explicit ownership, deduplicates calls, and bounds output", () => {
	const log = new Conversation(); user(log, TALK);
	log.toolStart(tool(), work); log.toolStart(tool(), TALK);
	log.toolUpdate({ ...tool(), type: "tool_execution_update", partialResult: result("x".repeat(1000)) });
	assert.equal(log.page("work").length, 1); assert.equal(log.page("work")[0].progress?.length, 240);
	log.end({ role: "assistant", content: [{ type: "toolCall", id: "build", name: "bash", arguments: { command: "npm test" } }], timestamp: 1 } as any);
	assert.equal(log.page("work").length, 1); assert.equal(log.items.filter((item) => item.id === "build").length, 1);
	log.toolEnd({ ...tool(), type: "tool_execution_end", result: result("failed"), isError: true });
	assert.equal(log.page("work")[0].toolState, "error");
	log.toolStart({ ...tool("long"), args: { command: "x".repeat(1000) } }, work);
	assert.equal(log.page("work").find((item) => item.id === "long")!.text.length, 244);
});

test("settling stops unfinished activity, and other pages keep their narrow filters", () => {
	const log = new Conversation(); user(log, work); log.toolStart(tool());
	log.settle(); assert.equal(log.page("work").find((item) => item.id === "build")!.toolState, "cancelled");
	log.toolUpdate({ ...tool(), type: "tool_execution_update", partialResult: result("stale output") });
	assert.equal(log.page("work").find((item) => item.id === "build")!.progress, undefined);
	const task: Home = { key: "task:1", label: "Task 1", place: "task" }; user(log, task);
	log.toolStart(tool("task-call"));
	assert.equal(log.page("task:1").length, 1, "task text remains visible, ordinary tools do not");
	assert.ok(!log.page("work").some((item) => item.id === "task-call"));
});

test("thinking is live only while streaming, then settles or stops", () => {
	const log = new Conversation(); user(log, work);
	const message = { role: "assistant", content: [{ type: "thinking", thinking: "Private reasoning" }], timestamp: 1 } as any;
	log.update(message); assert.equal(log.page("work").at(-1)!.toolState, "running");
	log.end(message); assert.equal(log.page("work").at(-1)!.toolState, "success");
	log.end({ ...message, stopReason: "aborted" }); assert.equal(log.page("work").at(-1)!.toolState, "cancelled");
});

test("real Pi tool updates reach Work before completion and its activity opens native Chat", async (t) => {
	const h = await harness(t);
	h.write("progress.sh", "printf 'STREAM_READY\\n'\nwhile [ ! -f progress-release ]; do sleep 0.01; done\nprintf 'STREAM_DONE\\n'\n");
	const running = h.say("Check the build", [call("live-progress", "bash", { command: "sh progress.sh", timeout: 5 })], [{ type: "text", text: "Finished." }]);
	try {
		await until(() => h.text().includes(" · STREAM_READY"), "live Work output");
		assert.equal(h.result("live-progress"), undefined, "progress appears before the tool result");
		h.click("STREAM_READY"); assert.match(h.text(), /\[Chat\]/);
		h.key("w"); assert.match(h.text(), / · STREAM_READY/);
	} finally { h.write("progress-release", ""); await running; }
	assert.equal(h.result("live-progress").isError, false); assert.match(h.text(), / · STREAM_DONE/);
	assert.deepEqual(h.errors, []);
});
