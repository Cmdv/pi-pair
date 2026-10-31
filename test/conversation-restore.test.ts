import assert from "node:assert/strict";
import test from "node:test";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { Conversation, ROUTE } from "../src/core/conversation.ts";
import { Shell } from "../src/shell.ts";
import { call, harness, KEY } from "./fixtures/shell.ts";

const work = { key: "work", place: "work", label: "Work" };
const said = (text: string) => ({ type: "text", text });
let serial = 0;
const entry = (type: string, fields: object) => ({ type, id: `restore:${++serial}`, timestamp: "2026-01-01T00:00:00.000Z", ...fields });
const message = (role: string, content: any, timestamp = 1) => entry("message", { message: { role, content, timestamp } });
const saved = (subject: string, selection?: string) => entry("custom", { customType: "pi-pair", data: { on: true, subject, selection } });
const route = (data: object = work) => entry("custom", { customType: ROUTE, data });
const result = (id: string, name = "write") => entry("message", { message: { role: "toolResult", toolCallId: id, toolName: name, content: [said("Saved")], isError: false, timestamp: 3 } });

function legacyBranch() {
	return [saved("plan:flow", "1"), route(), message("user", "Change the first task"),
		message("assistant", [call("restored-write", "write", { path: "first.txt", content: "First task code\n" })], 2),
		saved("plan:other", "2"), result("restored-write")] as SessionEntry[];
}

test("restored file changes retain their request's display scope, not later browsing state or execution authority", async (t) => {
	const h = await harness(t), shell = new Shell({} as any);
	shell.restore({ cwd: h.cwd, sessionManager: { getBranch: () => legacyBranch(), getSessionFile: () => undefined } } as any);
	shell.subject = "plan:flow"; shell.selection = "1";
	const changes = shell.page(h.cwd, "work").filter((item) => item.kind === "tool");
	assert.equal(changes.length, 1, "a restart must not silently discard the first task's file changes");
	assert.deepEqual(changes[0].scope, { subject: "plan:flow", task: "1" });
	assert.equal(changes[0].toolState, "success"); assert.equal(changes[0].input?.content, "First task code\n");
	shell.selection = "2"; assert.ok(!shell.page(h.cwd, "work").some((item) => item.id === "restored-write"));
	assert.equal(shell.active, false); assert.equal(shell.runs.serving, undefined); assert.deepEqual(shell.runs.pending, []);
	assert.equal(shell.runs.ownerOf("restored-write"), undefined); assert.equal(shell.conversation.activity(work as any), undefined);
	assert.equal(shell.conversation.scope, undefined, "display provenance must not become the next request's scope");
});

test("explicit display scope survives queued delivery and ignores saved approval/authority fields", () => {
	const log = new Conversation();
	log.restore([saved("plan:other", "2"), route({ ...work, scope: { subject: "plan:flow", task: "1", note: "n1", step: "approve", approvalRevision: 99 } }),
		message("user", "Queued for the first task"), message("assistant", [call("queued", "edit", { path: "a.txt", oldText: "a", newText: "b" })]), result("queued", "edit")] as SessionEntry[]);
	assert.deepEqual(log.page("work").find((item) => item.id === "queued")?.scope, { subject: "plan:flow", task: "1", note: "n1" });
	assert.equal(log.scope, undefined); assert.equal(log.activity(work as any), undefined);
	log.restore([saved("plan:flow", "1"), route({ ...work, scope: { subject: 42, task: "1" } }), message("user", "Unverifiable"),
		message("assistant", [call("unknown", "write", { path: "b.txt", content: "b" })]), result("unknown")] as SessionEntry[]);
	assert.equal(log.page("work").find((item) => item.id === "unknown")?.scope, undefined);
});

test("restored unfinished calls stay stopped and unrouted Chat never inherits Work's display scope", () => {
	const log = new Conversation();
	log.restore([saved("work:solo"), route(), message("user", "Standalone work"),
		message("assistant", [call("interrupted", "write", { path: "unfinished.txt", content: "pending" })]),
		entry("custom", { customType: "pi-pair", data: { on: false, subject: "work:solo" } }), message("user", "Ordinary Chat"),
		message("assistant", [call("chat-write", "write", { path: "chat.txt", content: "Chat only" })]), result("chat-write")] as SessionEntry[]);
	const stopped = log.page("work").find((item) => item.id === "interrupted")!;
	assert.deepEqual(stopped.scope, { subject: "work:solo" }); assert.equal(stopped.toolState, "cancelled");
	assert.ok(!log.page("work").some((item) => item.id === "chat-write"));
	assert.equal(log.all().find((item) => item.id === "chat-write")?.scope, undefined);
	assert.equal(log.scope, undefined); assert.equal(log.activity(work as any), undefined);
});

async function resume(h: Awaited<ReturnType<typeof harness>>, task = "1  First") {
	await h.runtime.switchSession(h.session.sessionFile!); assert.equal(h.shown(), false);
	await h.command("/pair:start"); h.key(KEY.focus); h.key("w"); await h.pick(task);
}

test("real Pi restores expandable writes after restarting and still shows one transient loader for new work", async (t) => {
	const h = await harness(t);
	await h.say("Save this file", [call("before-resume", "write", { path: "restored.txt", content: "Literal restored code\n" })],
		[call("edit-before-resume", "edit", { path: "restored.txt", oldText: "Literal restored code", newText: "Corrected code" })], [said("Saved the file.")]);
	assert.equal(h.result("before-resume").isError, false); assert.match(h.text(), /Write restored.txt/);
	const history = structuredClone(h.work().history);
	await resume(h);
	assert.match(h.text(), /Write restored.txt/, "completed changes should survive session restoration");
	assert.match(h.text(), /Edit restored.txt/); assert.equal(h.read("restored.txt"), "Corrected code\n");
	h.click("Write restored.txt"); assert.match(h.text(), /Literal restored code/);
	h.click("Edit restored.txt"); assert.match(h.text(), /Corrected code/);
	assert.deepEqual(h.work().history, history, "restoration must not import operational traces into semantic history");
	let entered!: () => void, release!: () => void;
	const ready = new Promise<void>((resolve) => { entered = resolve; }), gate = new Promise<void>((resolve) => { release = resolve; });
	t.after(() => release()); h.state.gate = async (name) => { if (name === "write") { entered(); await gate; } };
	const running = h.say("Save another file", [call("after-resume", "write", { path: "later.txt", content: "Later code\n" })], [said("Saved another file.")]);
	try {
		await ready; assert.match(h.text(), /Working…|Writing later.txt|Preparing · Write later.txt/);
		assert.match(h.nativeDock(), /working/);
		assert.equal(h.draw().filter((line) => /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/.test(line)).length, 1);
	} finally { release(); await running; }
	assert.match(h.text(), /Write later.txt/); assert.doesNotMatch(h.text(), /Working…|Writing later.txt/);
	assert.ok(h.work().history!.every((item) => !/Working…|Writing later.txt/.test(item.text)));
	assert.deepEqual(h.errors, []);
});

test("queued Work edits keep their originating task after browsing and restoration", async (t) => {
	const h = await harness(t), block = h.block("release", [said("First response")]); t.after(() => block.release());
	h.state.script = [block.step, [call("queued-first", "write", { path: "queued-first.txt", content: "First task\n" })], [said("Queued first finished")], []];
	const running = h.session.prompt("First request"); await block.entered;
	await h.session.prompt("Queued for First", { streamingBehavior: "steer" });
	h.click("Choose task"); h.click("2  Second"); block.release(); await running; await h.turn();
	assert.equal(h.result("queued-first").isError, false);
	await h.say("Save second task", [call("second", "write", { path: "second.txt", content: "Second task\n" })], [said("Second finished")]);
	await resume(h, "2  Second");
	assert.match(h.text(), /Write second.txt/); assert.doesNotMatch(h.text(), /Write queued-first.txt/);
	h.click("Choose task"); await h.pick("1  First");
	assert.match(h.text(), /Write queued-first.txt/); assert.doesNotMatch(h.text(), /Write second.txt/);
	assert.deepEqual(h.errors, []);
});
