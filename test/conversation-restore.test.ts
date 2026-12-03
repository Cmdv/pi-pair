import assert from "node:assert/strict";
import test from "node:test";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import { Conversation, ROUTE } from "../src/app/conversation.ts";
import { call, harness, KEY, until } from "./fixtures/shell.ts";

const work = { key: "work", place: "work", label: "Work" };
const said = (text: string) => ({ type: "text", text });
let serial = 0;
const entry = (type: string, fields: object) => ({ type, id: `restore:${++serial}`, timestamp: "2026-01-01T00:00:00.000Z", ...fields });
const message = (role: string, content: any, timestamp = 1) => entry("message", { message: { role, content, timestamp } });
const route = (data: object = work) => entry("custom", { customType: ROUTE, data });
const result = (id: string, name = "write") => entry("message", { message: { role: "toolResult", toolCallId: id, toolName: name, content: [said("Saved")], isError: false, timestamp: 3 } });
const scope = { subject: "work-identity", workId: "work-identity", contextId: "context-one", planId: "plan-identity", task: "1", workCard: "n1" };

test("restored operations retain owner/context display provenance but no planning, approval or execution grant", () => {
	const log = new Conversation();
	log.restore([route({ ...work, scope: { ...scope, step: "approve", approvalRevision: 99 } }), message("user", "First context"),
		message("assistant", [call("restored-write", "write", { path: "first.txt", content: "First context code\n" })]),
		route({ ...work, scope: { ...scope, contextId: "context-two", task: "2" } }), result("restored-write")] as SessionEntry[]);
	const change = log.page("work").find((item) => item.id === "restored-write")!;
	assert.deepEqual(change.scope, scope); assert.equal(change.toolState, "success"); assert.equal(change.input?.content, "First context code\n");
	assert.equal(log.scope, undefined); assert.equal(log.activity(work as any), undefined);
});

test("invalid display metadata cannot acquire an owner or source authority", () => {
	const log = new Conversation();
	for (const invalid of [{ subject: 42, task: "1" }, { ...scope, contextId: 42 }, { ...scope, task: "not-a-task" }]) {
		log.restore([route({ ...work, scope: invalid }), message("user", "Unverifiable"), message("assistant", [call("unknown", "write", { path: "b.txt", content: "b" })]), result("unknown")] as SessionEntry[]);
		assert.equal(log.page("work").find((item) => item.id === "unknown")?.scope, undefined); assert.equal(log.scope, undefined);
	}
});

test("restored unfinished calls stay stopped and unrouted Chat never inherits Work provenance", () => {
	const log = new Conversation();
	log.restore([route({ ...work, scope }), message("user", "Standalone work"),
		message("assistant", [call("interrupted", "write", { path: "unfinished.txt", content: "pending" })]), message("user", "Ordinary Chat"),
		message("assistant", [call("chat-write", "write", { path: "chat.txt", content: "Chat only" })]), result("chat-write")] as SessionEntry[]);
	const stopped = log.all().find((item) => item.id === "interrupted")!;
	assert.deepEqual(stopped.scope, scope); assert.equal(stopped.toolState, "cancelled");
	assert.ok(!log.page("work").some((item) => item.id === "interrupted"), "an interrupted write stays out of Pair chat after restore");
	assert.ok(!log.page("work").some((item) => item.id === "chat-write")); assert.equal(log.all().find((item) => item.id === "chat-write")?.scope, undefined);
	assert.equal(log.scope, undefined); assert.equal(log.activity(work as any), undefined);
});

async function resume(h: Awaited<ReturnType<typeof harness>>, task = "1  First") {
	await h.runtime.switchSession(h.session.sessionFile!); assert.equal(h.shown(), false);
	await h.command("/pair:start"); h.key(KEY.focus); h.key("w"); await h.pick(task);
}

test("real Pi restores one-line file notes without importing operational traces or reviving old execution", async (t) => {
	const h = await harness(t);
	await h.say("Save this file", [call("before-resume", "write", { path: "restored.txt", content: "Literal restored code\n" })],
		[call("edit-before-resume", "edit", { path: "restored.txt", oldText: "Literal restored code", newText: "Corrected code" })], [said("Saved the file.")]);
	assert.equal(h.result("before-resume").isError, false); assert.match(h.text(), /Write restored.txt/);
	const record = structuredClone(h.record()), count = h.state.contracts.length;
	await resume(h);
	assert.match(h.text(), /Write restored.txt/); assert.match(h.text(), /Edit restored.txt/); assert.equal(h.read("restored.txt"), "Corrected code\n");
	for (const verb of ["Write", "Edit"]) {
		h.click(`${verb} restored.txt`); h.key(KEY.enter);
		assert.match(h.text(), new RegExp(`▌✓ ${verb} restored\\.txt`)); assert.doesNotMatch(h.text(), /Literal restored code|Corrected code/);
	}
	assert.deepEqual(h.record(), record); assert.equal(h.state.contracts.length, count, "restore and passive opening issue no request");
	let entered!: () => void, release!: () => void;
	const ready = new Promise<void>((resolve) => { entered = resolve; }), gate = new Promise<void>((resolve) => { release = resolve; });
	t.after(() => release()); h.state.gate = async (name) => { if (name === "write") { entered(); await gate; } };
	const running = h.say("Save another file", [call("after-resume", "write", { path: "later.txt", content: "Later code\n" })], [said("Saved another file.")]);
	try {
		await ready;
		await until(() => /Working…|write later.txt/.test(h.text()), "restored task's activity region opens");
		assert.match(h.nativeDock(), /working/);
		assert.equal(h.draw().map(stripTerminalSequences).filter((line) => /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/.test(line.split("┆")[1] ?? "")).length, 0, "the centre Activity has no spinner; the task rail retains its Running glyph");
	} finally { release(); await running; }
	await until(() => !/Working…|write later.txt/.test(h.text()), "restored task's activity region closes");
	assert.match(h.text(), /Write later.txt/); assert.doesNotMatch(h.text(), /Working…|write later.txt/);
	assert.ok(h.work().history!.every((item) => !/Working…|write later.txt/.test(item.text))); assert.deepEqual(h.errors, []);
});

test("queued edits retain their captured context across passive Plan browsing and stopped restoration", async (t) => {
	const h = await harness(t), block = h.block("release", [said("First response")]); t.after(() => block.release());
	h.state.script = [block.step, [call("queued-first", "write", { path: "queued-first.txt", content: "First task\n" })], [said("Queued first finished")], []];
	const running = h.session.prompt("First request");
	// Submit again before the first input handler finishes preparing, not only once the model is running.
	await h.session.prompt("Queued for First", { streamingBehavior: "steer" }); await block.entered;
	h.key(KEY.focus);
	assert.equal(h.text().split("Queued for First").length - 1, 1, `queued input is not also echoed as sent\n${h.text()}`);
	assert.doesNotMatch(h.text(), /Pending delivery/);
	h.key("p"); h.click("2  Second"); block.release(); await running; await h.turn();
	assert.equal(h.result("queued-first").isError, false); assert.equal(h.work().selection, "1");
	assert.equal(h.work().history!.filter((item) => item.text === "Queued for First").length, 1);
	h.key("w"); await h.pick("2  Second");
	await h.say("Save second task", [call("second", "write", { path: "second.txt", content: "Second task\n" })], [said("Second finished")]);
	await resume(h, "2  Second"); assert.match(h.text(), /Write second.txt/); assert.doesNotMatch(h.text(), /Write queued-first.txt/);
	await h.pick("1  First"); assert.match(h.text(), /Write queued-first.txt/); assert.doesNotMatch(h.text(), /Write second.txt/);
	assert.equal(h.text().split("Queued for First").length - 1, 1, "restore does not revive the local echo");
	assert.deepEqual(h.errors, []);
});
