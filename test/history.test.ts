import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { appendHistory, continuation, dismissThread, historyFor, type HistoryEntry } from "../src/core/history.ts";
import { addNote, setDone, updateNote } from "../src/core/notes.ts";
import { checkWork, emptyWork } from "../src/core/work.ts";
import type { Message } from "../src/core/conversation.ts";
import { WorkspaceStore } from "../src/core/workspace-store.ts";
import { Shell } from "../src/shell.ts";

const code = { path: "a.ts", start_line: 1, end_line: 1, text: "original source" };
const noteWork = () => ({ ...emptyWork(), notes: addNote({}, { id: "n", kind: "guidance", task: "1", ...code, text: "Original explanation", code, baselines: { "a.ts": "original-digest" } }).notes });
const entry = (id: string, fields: Partial<HistoryEntry> = {}): HistoryEntry => ({ id, time: 10, channel: "work", task: "1", kind: "message", who: "Model", text: id, ...fields });
async function fixture(t: TestContext) {
	const cwd = mkdtempSync(join(tmpdir(), "pair-history-")), storage = new WorkspaceStore(cwd), shell = new Shell({} as ExtensionAPI);
	t.after(async () => { await shell.dispose(); await storage.release(); rmSync(cwd, { recursive: true, force: true }); });
	storage.acquire(); const subject = (await storage.createWork({ title: "History" })).value;
	shell.active = true; shell.subject = subject.id;
	const run = await shell.newRun(cwd, "Request", { key: "work", place: "work", label: "Work" }, "work", { subject: subject.id });
	shell.runs.serve(run); return { cwd, shell, run, subject, storage };
}

test("semantic history has stable delivery order, identity, scope and strict persistence", () => {
	let work = noteWork();
	for (const item of [entry("first", { time: 20 }), entry("anchor", { kind: "note", note: "n", text: "", time: 1 }), entry("reply", { kind: "answer", note: "n" }), entry("other", { task: "2" }), entry("lesson", { channel: "learn" })]) work = appendHistory(work, item) as typeof work;
	assert.equal(appendHistory(work, entry("first")), work);
	assert.equal(appendHistory(work, entry("second-anchor", { kind: "note", note: "n" })), work);
	assert.deepEqual(historyFor(work, "work", "1").map((item) => item.id), ["first", "anchor", "reply"]);
	assert.deepEqual(historyFor(work, "work", "1", "n").map((item) => item.id), ["anchor", "reply"]);
	assert.deepEqual(checkWork(JSON.parse(JSON.stringify(work))), work);
	for (const bad of [entry("bad", { kind: "note" }), entry("bad", { note: "missing" }), entry("bad", { note: "n", task: "2" })]) assert.throws(() => checkWork({ ...work, history: [bad] }), /Orphaned|scoped/);
	assert.throws(() => checkWork({ ...work, history: [entry("same"), entry("same")] }), /Duplicate/);
	assert.throws(() => checkWork({ ...work, history: [{ ...entry("bad"), runtime: { open: true } }] }), /Work state/);
	assert.throws(() => checkWork({ ...work, history: [{ ...entry("bad"), kind: "tool" }] }), /Work state/);
});

test("pure note revisions and dismissal retain coherent semantic dialogue", () => {
	let work = appendHistory(noteWork(), entry("anchor", { kind: "note", note: "n", text: "" }));
	work = appendHistory(work, entry("reply", { note: "n", who: "You", text: "Why?" }));
	work = appendHistory(work, entry("unrelated", { text: "Keep this dialogue" }));
	const original = structuredClone(work.notes.n), evidence = { path: "renamed.ts", start_line: 4, end_line: 4, text: "new evidence" };
	work = { ...work, notes: updateNote(work.notes, "n", { text: "Latest explanation", path: evidence.path, start_line: 4, end_line: 4 }, evidence) };
	assert.equal(work.notes.n.id, original.id); assert.deepEqual(work.notes.n.code, original.code); assert.deepEqual(work.notes.n.baselines, original.baselines);
	assert.deepEqual(work.notes.n.revisions!.map((version) => version.text), ["Original explanation", "Latest explanation"]);
	const history = structuredClone(work.history);
	work = { ...work, notes: setDone(work.notes, "n", true) }; assert.equal(work.notes.n.done, true);
	work = { ...work, notes: setDone(work.notes, "n", false) }; assert.deepEqual(work.history, history);
	assert.equal(JSON.parse(continuation(work, "work", "1")).notes[0].text, "Latest explanation");
	work = checkWork(JSON.parse(JSON.stringify(dismissThread(work, "n"))));
	assert.equal(work.notes.n, undefined); assert.deepEqual(work.history!.map((item) => item.id), ["unrelated"]);
	assert.equal(appendHistory(work, entry("late-reply", { note: "n" })), work);
});

test("captured Work stores delivered dialogue, not operational output or reasoning", async (t) => {
	const { cwd, shell, subject, storage } = await fixture(t);
	const request: Message = { role: "user", content: "Teach me", timestamp: 10 };
	await shell.captureMessage(cwd, request); await shell.captureMessage(cwd, request);
	const reply: Message = { role: "assistant", content: [{ type: "text", text: "Example: `printf hello`" }, { type: "thinking", thinking: "PRIVATE REASONING" }], api: "openai-completions", provider: "fixture", model: "fixture", stopReason: "stop", timestamp: 11, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } };
	await shell.captureMessage(cwd, reply); await shell.captureMessage(cwd, reply);
	await shell.captureMessage(cwd, { role: "toolResult", toolName: "bash", toolCallId: "tool", content: [{ type: "text", text: "RAW OUTPUT" }], isError: false, timestamp: 12 });
	const history = storage.inspect()!.works[subject.id].history;
	assert.equal(history.length, 2); assert.match(history[1].text, /printf hello/);
	assert.doesNotMatch(JSON.stringify(history), /PRIVATE REASONING|RAW OUTPUT/);
});

for (const invalidate of ["stop", "session", "delete"] as const) test(`pending history cannot survive ${invalidate}`, async (t) => {
	const { cwd, shell, run, subject, storage } = await fixture(t);
	const saved = shell.remember(cwd, run, { id: "late", kind: "message", who: "Model", text: "Must not be saved" });
	if (invalidate === "stop") shell.active = false;
	else if (invalidate === "session") shell.generation++;
	else { run.close(); const work = storage.inspect()!.works[subject.id]; await storage.deleteWork({ workId: work.id, revision: work.revision }); }
	await saved.catch(() => {});
	assert.equal(storage.inspect()!.works[subject.id]?.history.length ?? 0, 0);
});

test("concurrent request-owned history merges without following the displayed subject", async (t) => {
	const { cwd, shell, run, subject, storage } = await fixture(t), other = (await storage.createWork({ title: "Other" })).value;
	shell.subject = other.id;
	await Promise.all([shell.remember(cwd, run, { id: "one", kind: "message", who: "You", text: "First" }), shell.remember(cwd, run, { id: "two", kind: "message", who: "Model", text: "Second" })]);
	assert.deepEqual(storage.inspect()!.works[subject.id].history.map((item) => item.id), ["one", "two"]);
	assert.deepEqual(storage.inspect()!.works[other.id].history, []);
});
