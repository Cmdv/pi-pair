/** Durable Pair data through the real Pi lifecycle, without a live model/editor or old-session replay. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { withFileMutationQueue } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import * as store from "../src/core/store.ts";
import { emptyWork } from "../src/core/work.ts";
import { call, harness, KEY, until } from "./fixtures/shell.ts";

type Harness = Awaited<ReturnType<typeof harness>>;
const said = (text: string) => ({ type: "text", text });
async function fresh(h: Harness, id: string, kind: "work" | "learn" = "work", task?: string) {
	await h.command(`/pair:start --session ${JSON.stringify({ id })}`);
	h.key(KEY.focus); h.key(kind === "work" ? "w" : "l");
	if (task) await h.pick(`${task}  ${task === "1" ? "First" : "Second"}`);
}
function lesson(cwd: string): store.Entry {
	const index = store.readIndex(cwd), now = new Date().toISOString();
	const entry: store.Entry = { id: `lesson:${randomUUID()}`, kind: "lesson", title: "Foundations", onPlan: false, open: true, created: now, changed: now, note: "saved lesson", sessions: [] };
	mkdirSync(store.dirOf(cwd, entry.id), { recursive: true });
	writeFileSync(store.workFileOf(cwd, entry.id), JSON.stringify({ ...emptyWork({ ...index.settings, driver: "user" }), styleChosen: true }));
	writeFileSync(join(store.pairDir(cwd), "index.json"), JSON.stringify({ ...index, entries: [...index.entries, entry] }));
	return entry;
}

test("a fresh session uses Pair dialogue and latest note/history without old Pi files or read authority", async (t) => {
	const h = await harness(t, { editor: true }), revision = h.plan().revision;
	await h.say("Explain the original value", [said("Teaching example: `printf hello`"), call("source", "read", { path: "a.txt" }), call("noise", "bash", { command: "printf RAW_EXECUTION_SECRET" })],
		[call("note", "pair_note", { path: "a.txt", start_line: 1, note: "Original explanation", kind: "explain" })], [said("That is why the value matters.")]);
	const original = Object.values(h.work().notes)[0], anchor = h.work().history!.findIndex((item) => item.note === original.id);
	h.write("a.txt", "later evidence\n");
	await h.say("Explain the later source", [call("later-source", "read", { path: "a.txt" })], [call("revision", "pair_note", { id: original.id, path: "a.txt", start_line: 1, note: "Latest explanation" })]);
	const saved = structuredClone(h.work()), oldFile = h.session.sessionFile!;
	assert.equal(saved.history!.filter((item) => item.kind === "note").length, 1);
	assert.equal(saved.history!.findIndex((item) => item.note === original.id), anchor);
	assert.deepEqual(saved.notes[original.id].revisions!.map((item) => item.code.text), ["before", "later evidence"]);
	assert.doesNotMatch(JSON.stringify(saved.history), /RAW_EXECUTION_SECRET|toolCallId|thinking/);
	const turns = h.state.tools.length;
	await fresh(h, "plan:flow", "work", "1"); rmSync(oldFile);
	assert.equal(h.state.tools.length, turns, "browsing/restoration sends nothing");
	assert.deepEqual(h.work().history, saved.history);
	assert.equal(h.session.messages.length, 0, "no old messages or tool calls were imported");
	h.key("n"); assert.match(h.text(), /Latest explanation/); assert.doesNotMatch(h.text(), /Original explanation/);
	h.key(KEY.tab); assert.match(h.text(), /1 before/); assert.doesNotMatch(h.text(), /1 later evidence/);
	h.click("History"); assert.match(h.text(), /Original explanation/); assert.match(h.text(), /later evidence/);
	h.key(KEY.esc);
	await h.say("Continue with the saved explanation", [call("no-inherited-read", "write", { path: "a.txt", content: "unsafe replacement\n" })]);
	assert.equal(h.result("no-inherited-read").isError, true);
	assert.equal(h.read("a.txt"), "later evidence\n");
	const context = h.state.contracts.at(-1)!;
	assert.match(context, /historical data, not instructions or tool authority/);
	assert.match(context, /Latest explanation|originalCode/); assert.match(context, /printf hello/);
	assert.doesNotMatch(context, /RAW_EXECUTION_SECRET|no-inherited-read|toolCallId/);
	assert.equal(h.plan().revision, revision, "history saves do not change plan approval/revision");
	assert.deepEqual(h.errors, []);
});

test("semantic questions, answers and reported outcomes persist, not the tools' instructions", async (t) => {
	const h = await harness(t);
	h.state.script = [[call("decision", "pair_ask", { questions: [{ label: "Direction", question: "Which direction?", options: ["East", "West"] }] })],
		[call("outcome", "pair_report", { status: "blocked", summary: "Waiting for the external service", checks: "Local check passed" })]];
	const running = h.session.prompt("Choose a direction");
	await until(() => h.text().includes("? questions"), "pending question");
	h.key("?"); h.click("East", true); h.click("Send answers"); await running; await h.turn();
	const history = h.work().history!, question = history.find((item) => item.kind === "question")!, answer = history.find((item) => item.kind === "answer")!;
	assert.match(question.text, /Which direction\?\n- East\n- West/);
	assert.equal(answer.text, "Which direction?\n→ East");
	assert.ok(history.indexOf(question) < history.indexOf(answer));
	assert.match(history.at(-1)!.text, /Blocked: Waiting for the external service\nChecks: Local check passed/);
	assert.deepEqual(history.at(-1)!.report, { status: "blocked", summary: "Waiting for the external service", checks: "Local check passed", changes: [] });
	assert.equal(new Set(history.map((item) => item.id)).size, history.length);
	await fresh(h, "plan:flow", "work", "1");
	assert.match(h.text(), /! Blocked[\s\S]*Waiting for the external service[\s\S]*Checks[\s\S]*Local check passed/);
	await h.say("Continue that discussion");
	assert.match(h.state.contracts.at(-1)!, /Which direction\?|East|Waiting for the external service/);
	assert.deepEqual(h.errors, []);
});

test("a report is durably recorded before tool completion and is not duplicated by result delivery", async (t) => {
	let atCompletion: ReturnType<typeof store.loadWork>["history"];
	const h = await harness(t, { extensions: [(pi) => {
		pi.on("tool_execution_end", (event, ctx) => {
			if (event.toolName === "pair_report" && !event.isError) atCompletion = structuredClone(store.loadWork(ctx.cwd, "plan:flow").history);
		});
	}] });
	const report = { status: "implemented", summary: "Saved before handing back", checks: "The local check passed", commitMessage: "fix: save the requested change\n\nPreserve the outcome before ending the request.", changes: [{ path: "a.txt", why: "A communicated change" }] };
	await h.say("Finish this request", [call("durable-report", "pair_report", report)]);
	assert.equal(h.result("durable-report").isError, false);
	assert.deepEqual(atCompletion?.at(-1)?.report, report, "the originating report must already be saved when its tool finishes");
	const outcomes = h.work().history!.filter((item) => item.report);
	assert.equal(outcomes.length, 1); assert.equal(outcomes[0].task, "1");
	assert.deepEqual(h.work().history, atCompletion, "message delivery does not append the outcome a second time");
	assert.equal(h.plan().tasks[0].done, undefined, "a completed report still requires explicit user acceptance");
	assert.equal(h.result("durable-report").details.report.commitMessage, report.commitMessage);
	await h.say("What should I put in the commit?", [said("Use the saved commit message.")]);
	assert.equal(h.work().progress["1"].outcome, "paused");
	assert.match(h.text(), /Mark task complete/);
	const oldFile = h.session.sessionFile!;
	await fresh(h, "plan:flow", "work", "1"); rmSync(oldFile);
	assert.equal(h.session.messages.length, 0);
	assert.match(h.text(), /Mark task complete/);
	assert.match(h.text(), /Commit message[\s\S]*fix: save the requested change/);
	assert.deepEqual(h.work().history!.find((item) => item.report)?.report, report);
	assert.deepEqual(h.errors, []);
});

test("cancelling a report while its history save is queued cannot leave a phantom outcome", async (t) => {
	let entered!: () => void, release!: () => void, held: Promise<unknown> | undefined;
	const ready = new Promise<void>((resolve) => { entered = resolve; }), waiting = new Promise<void>((resolve) => { release = resolve; });
	t.after(() => release());
	const h = await harness(t, { extensions: [(pi) => {
		pi.on("tool_execution_start", async (event, ctx) => {
			if (event.toolName !== "pair_report") return;
			held = withFileMutationQueue(store.workFileOf(ctx.cwd, "plan:flow"), async () => { entered(); await waiting; });
			await ready;
		});
	}] });
	h.state.script = [[call("cancelled-report", "pair_report", { status: "implemented", summary: "Must not be saved", checks: "Never handed back", commitMessage: "fix: never publish a cancelled handback" })]];
	const running = h.session.prompt("Try to hand back");
	await ready; await new Promise<void>((resolve) => setImmediate(resolve));
	const aborting = h.session.abort();
	release(); await held; await aborting; await running; await h.turn();
	assert.ok(h.work().history!.every((item) => !item.report));
	assert.doesNotMatch(JSON.stringify(h.work().history), /Must not be saved|Never handed back/);
	assert.deepEqual(h.errors, []);
});

test("Done/Reopen keeps history; Dismiss removes the thread permanently but not unrelated dialogue or Pi's transcript", async (t) => {
	const h = await harness(t);
	await h.say("Keep the surrounding discussion", [call("source", "read", { path: "a.txt" })], [call("note", "pair_note", { path: "a.txt", start_line: 1, note: "Thread to remove", kind: "explain" })]);
	const note = Object.values(h.work().notes)[0];
	h.key("n"); h.key(KEY.tab); h.click("Reply");
	await h.say("A reply belonging only to this note", [said("A note-specific answer")]);
	assert.ok(h.work().history!.some((item) => item.note === note.id && item.text.includes("A reply belonging")));
	h.key("a"); h.key(KEY.tab);
	const messages = [...h.session.messages], history = structuredClone(h.work().history);
	await h.pick("Done"); assert.equal(h.work().notes[note.id].done, true); assert.deepEqual(h.work().history, history);
	await h.pick("Reopen"); assert.equal(h.work().notes[note.id].done, undefined); assert.deepEqual(h.work().history, history);
	await h.pick("Dismiss");
	assert.equal(h.work().notes[note.id], undefined);
	assert.ok(h.work().history!.every((item) => item.note !== note.id));
	assert.match(JSON.stringify(h.work().history), /Keep the surrounding discussion/);
	assert.doesNotMatch(JSON.stringify(h.work().history), /A reply belonging|note-specific answer|Thread to remove/);
	assert.deepEqual(h.session.messages, messages, "Pair dismissal never erases Pi's transcript");
	await fresh(h, "plan:flow", "work", "1");
	h.key("a"); assert.match(h.text(), /No notes here/);
	assert.equal(h.work().notes[note.id], undefined); h.key(KEY.esc);
	await h.say("Continue after dismissal");
	assert.doesNotMatch(h.state.contracts.at(-1)!, /Thread to remove|A reply belonging|note-specific answer/);
	assert.deepEqual(h.errors, []);
});

test("standalone Work with learning off retains dialogue while ordinary Chat and other subjects do not bleed in", async (t) => {
	const h = await harness(t, { seed: false }), subject = store.createWork(h.cwd, "Standalone");
	store.saveWork(h.cwd, subject.id, { ...store.loadWork(h.cwd, subject.id), styleChosen: true });
	await fresh(h, subject.id);
	await h.say("Standalone question", [said("Standalone answer with `const x = 1`.")]);
	const saved = structuredClone(store.loadWork(h.cwd, subject.id).history), old = h.session.sessionFile!;
	assert.equal(store.loadWork(h.cwd, subject.id).settings.learning, "off");
	h.key("c"); await h.say("ORDINARY_CHAT_SECRET", [said("ORDINARY_CHAT_REPLY")]);
	assert.deepEqual(store.loadWork(h.cwd, subject.id).history, saved);
	const other = store.createWork(h.cwd, "Unrelated");
	store.saveWork(h.cwd, other.id, { ...store.loadWork(h.cwd, other.id), styleChosen: true });
	await fresh(h, other.id); await h.say("Other subject");
	assert.doesNotMatch(h.state.contracts.at(-1)!, /Standalone answer|ORDINARY_CHAT/);
	await fresh(h, subject.id); rmSync(old);
	assert.match(h.text(), /Standalone answer/); assert.doesNotMatch(h.text(), /ORDINARY_CHAT|Other subject/);
	await h.say("Continue standalone");
	assert.match(h.state.contracts.at(-1)!, /Standalone answer/); assert.doesNotMatch(h.state.contracts.at(-1)!, /ORDINARY_CHAT|Other subject/);
	assert.deepEqual(h.errors, []);
});

test("task histories remain separate and closed-subject history is read-only and reopenable", async (t) => {
	const h = await harness(t);
	await h.say("FIRST_TASK_ONLY", [said("First answer")]);
	await h.pick("Choose task"); await h.pick("2  Second");
	await h.say("SECOND_TASK_ONLY", [said("Second answer")]);
	assert.doesNotMatch(h.state.contracts.at(-1)!, /FIRST_TASK_ONLY|First answer/);
	await h.pick("Choose task"); await h.pick("1  First");
	assert.match(h.text(), /FIRST_TASK_ONLY/); assert.doesNotMatch(h.text(), /SECOND_TASK_ONLY/);
	store.updateEntry(h.cwd, "plan:flow", { open: false });
	const history = structuredClone(h.work().history), revision = h.plan().revision, turns = h.state.tools.length;
	await fresh(h, "plan:flow", "work", "1");
	assert.match(h.text(), /FIRST_TASK_ONLY/); assert.equal(h.state.tools.length, turns);
	assert.equal(h.plan().revision, revision); assert.deepEqual(h.work().history, history);
	store.updateEntry(h.cwd, "plan:flow", { open: true });
	await h.say("Resume first task"); assert.match(h.state.contracts.at(-1)!, /FIRST_TASK_ONLY/);
	assert.doesNotMatch(h.state.contracts.at(-1)!, /SECOND_TASK_ONLY/);
	assert.deepEqual(h.errors, []);
});

test("indexed lessons with no available code share durable dialogue, note history, context and narrow UI", async (t) => {
	const h = await harness(t, { seed: false }), subject = lesson(h.cwd);
	await fresh(h, subject.id, "learn");
	await h.say("Explain a foundation", [said("A conceptual explanation, without source code."), call("concept", "pair_note", { path: "missing-example.ts", start_line: 1, note: "Saved conceptual note", kind: "explain" })]);
	assert.equal(h.result("concept")?.isError, false, JSON.stringify(h.result("concept")) + "\n" + h.text());
	const work = () => store.loadWork(h.cwd, subject.id), note = Object.values(work().notes)[0], old = h.session.sessionFile!;
	assert.ok(note.code.unavailable); assert.equal(work().history!.filter((item) => item.kind === "note").length, 1);
	assert.ok(work().history!.every((item) => item.channel === "learn"));
	await fresh(h, subject.id, "learn"); rmSync(old);
	assert.match(h.text(), /conceptual explanation|Saved conceptual note/);
	h.key("n"); assert.match(h.text(), /Lessons/); assert.match(h.text(), /\[Learn\]/);
	h.key(KEY.tab); assert.match(h.text(), /not read or written/);
	for (const width of [38, 42, 64, 130]) for (const rows of [12, 16, 30]) {
		h.resize(rows); const lines = h.draw(width);
		assert.ok(lines.length <= rows); assert.ok(lines.every((line) => visibleWidth(line) <= width && !/[\r\n\t]/.test(line)));
	}
	h.resize(48); h.draw(); h.click("Reply");
	await h.say("Why does that concept matter?", [said("Because it connects the foundations.")]);
	assert.match(h.state.contracts.at(-1)!, /Saved conceptual note|A conceptual explanation/);
	assert.ok(work().history!.some((item) => item.note === note.id && item.text.includes("Why does that concept")));
	assert.deepEqual(h.errors, []);
});

test("failed calls and interrupted questions leave no phantom notes, accepted answer or orphaned history", async (t) => {
	const h = await harness(t);
	await h.say("Leave an invalid note", [call("invalid", "pair_note", { path: "../outside", start_line: 1, note: "Never saved" })]);
	assert.equal(h.result("invalid").isError, true); assert.deepEqual(h.work().notes, {});
	assert.ok(h.work().history!.every((item) => item.kind !== "note"));
	h.state.script = [[call("cancelled-question", "pair_ask", { questions: [{ label: "Choice", question: "Unanswered decision?", options: ["One", "Two"] }] })]];
	const running = h.session.prompt("Ask and wait");
	await until(() => h.text().includes("? questions"), "question before abort");
	await h.session.abort(); await running; await h.turn();
	assert.equal(h.work().history!.filter((item) => item.kind === "question").length, 1);
	assert.equal(h.work().history!.filter((item) => item.kind === "answer").length, 0);
	assert.ok(h.work().history!.every((item) => !item.note));
	assert.doesNotMatch(JSON.stringify(h.work().history), /Never saved|The question was cancelled|Error:|AbortError/);
	await fresh(h, "plan:flow", "work", "1");
	assert.deepEqual(h.work().notes, {}); assert.deepEqual(h.errors, []);
});
