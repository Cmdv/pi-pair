/** One transient final conversation row, alongside Pi's native prompt loader, never durable history. */
import assert from "node:assert/strict";
import test from "node:test";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { Conversation } from "../src/app/conversation.ts";
import type { Scope } from "../src/app/requests/run.ts";
import { liveActivity } from "../src/view/conversation/activity.ts";
import { TALK, type Home } from "../src/app/requests/routing.ts";
import type { Ctx } from "../src/view/shell/state.ts";
import { call, harness, KEY } from "./fixtures/shell.ts";

const work: Home = { key: "work", place: "work", label: "Work" };
const assistant = (content: any[]) => ({ role: "assistant", content, timestamp: 1 }) as any;
const start = (id: string, toolName: string, args: Record<string, unknown> = {}) => ({ type: "tool_execution_start" as const, toolCallId: id, toolName, args });
const end = (id: string, isError = false) => ({ type: "tool_execution_end" as const, toolCallId: id, toolName: "read", result: { content: [{ type: "text" as const, text: "Private output" }], details: {} }, isError });
const waiting = () => {
	let entered!: () => void, release!: () => void;
	const ready = new Promise<void>((resolve) => { entered = resolve; }), done = new Promise<void>((resolve) => { release = resolve; });
	return { ready, release, gate: async () => { entered(); await done; } };
};

test("generated calls do not displace the tool that is actually executing; only one activity is returned", () => {
	const log = new Conversation(); log.route(work); log.end({ role: "user", content: "Go", timestamp: 0 });
	log.end(assistant([call("first", "read", { path: "a.ts" }), call("later", "bash", { command: "npm test" })]));
	assert.equal(log.activity(work), undefined, "generation is not execution");
	log.toolStart(start("first", "read", { path: "a.ts" })); assert.equal(log.activity(work)?.text, "Reading a.ts");
	log.toolUpdate({ ...start("first", "read"), type: "tool_execution_update", partialResult: end("first").result });
	assert.equal(log.activity(work)?.text, "Reading a.ts", "never echo output into the dock");
	log.toolStart(start("later", "bash", { command: "npm test" })); assert.equal(log.activity(work)?.text, "Running npm test");
	log.toolEnd(end("later", true)); assert.equal(log.activity(work)?.text, "Reading a.ts", "resume an earlier still-running parallel call");
	log.toolEnd(end("first")); assert.equal(log.activity(work), undefined);
	assert.deepEqual(log.page("work").map((item) => item.interruption ? "notice" : item.who), ["You"], "activities are not transcript entries, and a failed command is the model's to handle");
});

test("thinking, replying and preparing are transient generic descriptions, not private content", () => {
	const log = new Conversation(); log.route(work); log.end({ role: "user", content: "Go", timestamp: 0 });
	log.update(assistant(Array.from({ length: 6 }, () => ({ type: "thinking", thinking: "Private reasoning" }))));
	assert.equal(log.activity(work)?.text, "Thinking…"); assert.equal(log.page("work").length, 1);
	log.update(assistant([{ type: "text", text: "Public reply" }])); assert.equal(log.activity(work)?.text, "Replying…");
	log.update(assistant([call("save", "pair_plan_write", { op: "task" })])); assert.equal(log.activity(work)!.text, "Updating plan…");
	log.update(assistant([call("cards", "pair_lesson", { action: "teach" })])); assert.equal(log.activity(work)!.text, "Writing cards…");
	log.update(assistant([call("file", "write", { path: "a.ts" })])); assert.equal(log.activity(work)!.text, "Preparing · Write a.ts");
	log.end(assistant([])); assert.equal(log.activity(work), undefined);
	assert.equal(log.items.length, 1);
});

test("activity is owned by the original home and exact request scope; settle/restore clear it", () => {
	const log = new Conversation(), scope: Scope = { subject: "flow", task: "1" };
	log.scope = scope; log.toolStart(start("read", "read", { path: "a.ts" }), work, scope);
	log.route(TALK); log.end({ role: "user", content: "Elsewhere", timestamp: 2 });
	assert.equal(log.activity(work, scope)?.text, "Reading a.ts");
	assert.equal(log.activity(TALK, scope), undefined); assert.equal(log.activity(work, { ...scope }), undefined);
	log.settle(); assert.equal(log.activity(work, scope), undefined);
	log.toolUpdate({ ...start("read", "read"), type: "tool_execution_update", partialResult: end("read").result });
	assert.equal(log.activity(work, scope), undefined);
	log.toolStart(start("new", "read"), work, scope); log.restore([]); assert.equal(log.activity(work, scope), undefined);
});

function fixture() {
	const log = new Conversation(), scope: Scope = { subject: "flow", task: "1" };
	const run = { home: { ...work }, scope, open: true, purpose: "work" };
	const c = { s: { place: "work", workTask: true, listing: {}, task: "1" }, ctx: { cwd: "." }, shell: {
		subject: "flow", conversation: log, selectedTask: () => ({ id: "1" }), entry: () => ({ id: "flow", kind: "work", onPlan: true }), runs: { serving: run, pending: [] },
	} } as unknown as Ctx;
	log.scope = scope; log.toolStart(start("unsafe", "bash", { command: "echo\n\u001b[31mhello\u001b[0m\tthere" }), work, scope);
	return { c, log, run };
}

test("conversation activity is sanitized and scoped to the visible work task in either mode, never a listing or pending run", () => {
	const { c, run } = fixture();
	assert.equal(liveActivity(c), "Running echo hello there");
	c.s.place = "learn"; assert.equal(liveActivity(c), "Running echo hello there", "the task page in Learning shows the same activity");
	for (const place of ["home", "talk", "plan", "task"] as const) { c.s.place = place; assert.equal(liveActivity(c), undefined); }
	c.s.place = "work"; c.s.workTask = undefined; assert.equal(liveActivity(c), undefined);
	c.s.workTask = true; c.s.listing.work = true; assert.equal(liveActivity(c), undefined);
	c.s.listing.work = false; run.open = false; assert.equal(liveActivity(c), undefined);
	run.open = true; run.scope.task = "2"; assert.equal(liveActivity(c), undefined);
	run.scope.task = "1"; run.scope.subject = "other"; assert.equal(liveActivity(c), undefined);
	c.shell.runs.pending = [run as any]; c.shell.runs.serving = undefined; assert.equal(liveActivity(c), undefined);
});

test("Plan and task share live activity and approval fallback, not other tasks or stale scopes", () => {
	const { c, log, run } = fixture(); log.settle(); run.purpose = "plan"; run.scope.step = "approve";
	Object.assign(c.shell, { entry: () => ({ id: "flow", kind: "plan", onPlan: true }) });
	for (const [place, key] of [["plan", "plan"], ["task", "task:1"]] as const) {
		c.s.place = place; Object.assign(run.home, { key, place });
		assert.equal(liveActivity(c), "Building task…");
		log.toolStart(start(key, "pair_plan_write", { op: "task" }), run.home, run.scope);
		assert.equal(liveActivity(c), "Updating plan…"); log.settle();
	}
	c.s.task = "2"; assert.equal(liveActivity(c), undefined);
});

for (const task of [false, true]) test(`real Pi shows one transient conversation activity in ${task ? "task" : "Plan"}, alongside the native prompt loader`, async (t) => {
	const h = await harness(t, { place: "plan" }); if (task) h.click("1  First");
	const gate = waiting(); h.state.gate = async (name) => { if (name === "read") await gate.gate(); };
	const running = h.say("Read the context", [call("context", "read", { path: "a.txt" })], [{ type: "text", text: "Context checked." }]);
	try {
		await gate.ready; assert.equal(h.state.workingMessage, undefined);
		assert.equal(h.text().split("Reading a.txt").length - 1, 1);
		assert.match(h.draw().map(stripTerminalSequences).join("\n"), /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] Reading a.txt/);
		assert.doesNotMatch(h.nativeDock(), /Reading/); assert.match(h.nativeDock(), /working/);
		for (const width of [38, 64, 130]) {
			assert.ok(h.text(width).split("\n").every((line) => visibleWidth(line) <= width));
			assert.equal(h.draw(width).filter((line) => /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/.test(stripTerminalSequences(line))).length, 1);
		}
		h.key("h"); assert.doesNotMatch(h.text(), /Reading a.txt/, "Home never borrows the activity");
		h.key("p"); if (h.text().includes("Opening starts nothing")) h.click("Flow");
		if (task && !h.text().includes("Task 1")) h.click("1  First"); assert.match(h.text(), /Reading a.txt/);
	} finally { gate.release(); await running; }
	assert.equal(h.state.workingMessage, undefined); assert.doesNotMatch(h.text(), /Reading a.txt/);
	assert.equal(Object.keys(h.snapshot().works).length, 0, "Plan-only activity creates no Work or semantic history");
	assert.match(h.text(), /Context checked/); assert.deepEqual(h.errors, []);
});

test("Work clears/restores its conversation row on navigation and native-chat detours; abort removes it", async (t) => {
	const h = await harness(t), block = h.block("abort"); h.state.script = [block.step];
	const running = h.session.prompt("Take a look"); await block.entered;
	try {
		assert.match(h.text(), /Working…/); assert.match(h.nativeDock(), /working/);
		h.key(KEY.toggle); assert.equal(h.shown(), false); assert.match(h.nativeDock(), /working/);
		h.key(KEY.toggle); assert.match(h.text(), /Working…/); assert.match(h.nativeDock(), /working/);
		h.key("h"); assert.doesNotMatch(h.text(), /Working…/);
		h.key("w"); assert.match(h.text(), /Working…/);
	} finally { await h.session.abort(); await running; await h.turn(); }
	assert.doesNotMatch(h.text(), /Working…/); assert.doesNotMatch(h.nativeDock(), /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/);
	assert.equal(h.state.workingMessage, undefined); assert.deepEqual(h.errors, []);
});

test("Learning describes what Pair is doing, like Work, and the native status stays generic", async (t) => {
	const h = await harness(t); await h.setSettings({ learning: "explain" });
	h.key("l");
	const gate = waiting(); h.state.gate = async (name) => { if (name === "read") await gate.gate(); };
	const running = h.say("Explain this", [call("look", "read", { path: "a.txt" })], [{ type: "text", text: "Explained." }]);
	try { await gate.ready; assert.equal(h.state.workingMessage, undefined); assert.match(h.text(), /Reading a\.txt/); assert.doesNotMatch(h.nativeDock(), /Reading/); }
	finally { gate.release(); await running; }
	assert.doesNotMatch(h.text(), /Reading a\.txt/); assert.deepEqual(h.errors, []);
});
