import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { withFileMutationQueue, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { appendHistory, continuation, dismissThread, historyFor, type HistoryEntry } from "../src/core/history.ts";
import { addNote, setDone, updateNote } from "../src/core/notes.ts";
import { checkWork, emptyWork } from "../src/core/work.ts";
import type { Message } from "../src/core/conversation.ts";
import * as store from "../src/core/store.ts";
import { Shell } from "../src/shell.ts";

const code = { path: "a.ts", start_line: 1, end_line: 1, text: "original source" };
const noteWork = () => ({ ...emptyWork(), notes: addNote({}, { id: "n", kind: "guidance", task: "1", ...code, text: "Original explanation", code, baselines: { "a.ts": "original-digest" } }).notes });
const entry = (id: string, fields: Partial<HistoryEntry> = {}): HistoryEntry => ({ id, time: 10, channel: "work", task: "1", kind: "message", who: "Model", text: id, ...fields });

function fixture(t: TestContext) {
	const cwd = mkdtempSync(join(tmpdir(), "pair-history-"));
	t.after(() => rmSync(cwd, { recursive: true, force: true }));
	const subject = store.createWork(cwd, "History"), shell = new Shell({} as ExtensionAPI);
	shell.active = true; shell.subject = subject.id;
	const run = shell.newRun(cwd, "Request", { key: "work", place: "work", label: "Work" }, "guide", { subject: subject.id });
	shell.runs.serve(run);
	return { cwd, shell, run, subject };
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

test("revisions preserve original code, identity and baselines; Done/Reopen and Dismiss keep the two histories coherent", () => {
	let work = appendHistory(noteWork(), entry("anchor", { kind: "note", note: "n", text: "" }));
	work = appendHistory(work, entry("reply", { note: "n", who: "You", text: "Why?" }));
	work = appendHistory(work, entry("unrelated", { text: "Keep this dialogue" }));
	const original = structuredClone(work.notes.n);
	const evidence = { path: "renamed.ts", start_line: 4, end_line: 4, text: "new evidence" };
	work = { ...work, notes: updateNote(work.notes, "n", { text: "Latest explanation", path: evidence.path, start_line: 4, end_line: 4 }, evidence) };
	const revised = work.notes.n;
	assert.equal(revised.id, original.id); assert.equal(revised.task, original.task);
	assert.deepEqual(revised.code, original.code); assert.deepEqual(revised.baselines, original.baselines);
	assert.deepEqual(revised.revisions!.map((version) => [version.text, version.code.text]), [["Original explanation", "original source"], ["Latest explanation", "new evidence"]]);
	assert.equal(updateNote(work.notes, "n", { text: revised.text }, evidence).n.revisions!.length, 2);
	const history = structuredClone(work.history);
	work = { ...work, notes: setDone(work.notes, "n", true) }; assert.equal(work.notes.n.done, true);
	work = { ...work, notes: setDone(work.notes, "n", false) }; assert.equal(work.notes.n.done, undefined);
	assert.deepEqual(work.history, history);
	const context = JSON.parse(continuation(work, "work", "1"));
	assert.equal(context.notes[0].text, "Latest explanation"); assert.deepEqual(context.notes[0].originalCode, code);
	assert.equal(context.notes[0].revisions[1].code.text, "new evidence");
	work = checkWork(JSON.parse(JSON.stringify(dismissThread(work, "n"))));
	assert.equal(work.notes.n, undefined); assert.deepEqual(work.history!.map((item) => item.id), ["unrelated"]);
	assert.equal(appendHistory(work, entry("late-reply", { note: "n" })), work);
	assert.doesNotMatch(continuation(work, "work", "1"), /Latest explanation|Why\?|original source|new evidence/);
	assert.equal(continuation(work, "learn", "1"), "");
	assert.equal(continuation(work, "work", "2"), "");
});

test("capture filters operational events, keeps teaching examples, and deduplicates final delivery", async (t) => {
	const { cwd, shell, subject } = fixture(t);
	const request: Message = { role: "user", content: "Teach me", timestamp: 10 };
	await shell.captureMessage(cwd, request); await shell.captureMessage(cwd, request);
	const reply: Message = { role: "assistant", content: [{ type: "text", text: "Example: `printf hello`\n```ts\nconst value = 1;\n```" }, { type: "thinking", thinking: "PRIVATE REASONING" }],
		api: "openai-completions", provider: "fixture", model: "fixture", stopReason: "stop", timestamp: 11,
		usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } };
	await shell.captureMessage(cwd, reply); await shell.captureMessage(cwd, reply);
	for (const toolName of ["read", "bash", "pair_note"]) await shell.captureMessage(cwd, { role: "toolResult", toolName, toolCallId: toolName, content: [{ type: "text", text: "RAW OPERATIONAL OUTPUT" }], isError: true, timestamp: 12 });
	const work = store.loadWork(cwd, subject.id);
	assert.equal(work.history!.length, 2); assert.match(work.history![1].text, /printf hello/);
	assert.doesNotMatch(JSON.stringify(work.history), /PRIVATE REASONING|RAW OPERATIONAL OUTPUT/);
});

test("late report results cannot attach an old outcome to the currently serving task", async (t) => {
	const { cwd, shell, run, subject } = fixture(t);
	run.scope.task = "1";
	const report = { status: "implemented" as const, summary: "Task one outcome", checks: "Task one check", changes: [] };
	run.report = report; run.close();
	const current = shell.newRun(cwd, "New request", { key: "work", place: "work", label: "Work" }, "guide", { subject: subject.id, task: "2" });
	shell.runs.serve(current);
	const result: Message = { role: "toolResult", toolName: "pair_report", toolCallId: "old-report", isError: false,
		content: [{ type: "text", text: "Recorded for the user's review." }], details: { report }, timestamp: 20 };
	await shell.captureMessage(cwd, result); await shell.captureMessage(cwd, result);
	assert.equal(store.loadWork(cwd, subject.id).history, undefined, "report results must not create history using a later request's scope");
	assert.equal(current.open, true); assert.equal(current.report, undefined);
});

for (const invalidate of ["stop", "session", "delete"] as const) test(`queued history writes do not survive ${invalidate}`, async (t) => {
	const { cwd, shell, run, subject } = fixture(t);
	let entered!: () => void, release!: () => void;
	const ready = new Promise<void>((resolve) => { entered = resolve; }), waiting = new Promise<void>((resolve) => { release = resolve; });
	const held = withFileMutationQueue(store.workFileOf(cwd, subject.id), async () => { entered(); await waiting; });
	await ready;
	const saved = shell.remember(cwd, run, { id: "late", kind: "message", who: "Model", text: "Must not be saved" });
	if (invalidate === "delete") store.removeEntry(cwd, subject.id);
	else if (invalidate === "stop") shell.active = false;
	else shell.generation++;
	release(); await held; await saved;
	if (invalidate === "delete") assert.equal(existsSync(store.dirOf(cwd, subject.id)), false);
	else assert.equal(store.loadWork(cwd, subject.id).history, undefined);
});

test("concurrent semantic saves use their originating subject/task and do not overwrite notes or progress", async (t) => {
	const { cwd, shell, run, subject } = fixture(t), other = store.createWork(cwd, "Other");
	run.scope.task = "1"; shell.subject = other.id; shell.selection = "2";
	await Promise.all([shell.remember(cwd, run, { id: "one", kind: "message", who: "You", text: "First" }), shell.remember(cwd, run, { id: "two", kind: "message", who: "Model", text: "Second" }),
		shell.changeWork(cwd, subject.id, (work) => ({ ...work, progress: { "1": { started: true } } }))]);
	assert.deepEqual(store.loadWork(cwd, subject.id).history!.map((item) => [item.id, item.task]), [["one", "1"], ["two", "1"]]);
	assert.equal(store.loadWork(cwd, subject.id).progress["1"].started, true);
	assert.equal(store.loadWork(cwd, other.id).history, undefined);
});
