import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { call, harness, KEY } from "./fixtures/shell.ts";

test("notes retain the model-read chunk through file changes/deletion, revisions, Done and session restoration", async (t) => {
	const h = await harness(t, { editor: true });
	await h.say("Explain this", [call("read-original", "read", { path: "a.txt" })], [call("original", "pair_note", { path: "a.txt", start_line: 1, note: "Original explanation", kind: "explain" })]);
	const original = Object.values(h.work().notes)[0];
	assert.deepEqual(original.code, { path: "a.txt", start_line: 1, end_line: 1, text: "before" });
	h.write("a.txt", "new source\n");
	await h.say("Revise this note", [call("read-new", "read", { path: "a.txt" })], [call("revision", "pair_note", { id: original.id, path: "a.txt", start_line: 1, note: "Revised explanation" })]);
	assert.equal(h.result("revision").isError, false);
	assert.equal(h.result("revision").details.code.text, "new source");
	assert.deepEqual(h.work().notes[original.id].code, original.code);
	assert.deepEqual(h.work().notes[original.id].revisions!.map((version) => [version.text, version.code.text]), [["Original explanation", "before"], ["Revised explanation", "new source"]]);
	rmSync(join(h.cwd, "a.txt"));
	await h.runtime.switchSession(h.session.sessionFile!); await h.command("/pair:start");
	h.key(KEY.focus); h.key("w"); await h.pick("1  First"); h.key("n");
	assert.doesNotMatch(h.text(), /Saved code/, "notes start collapsed");
	h.key(KEY.tab); assert.match(h.text(), /1 before/); assert.doesNotMatch(h.text(), /1 new source|Pair error|not a historical snapshot/);
	await h.pick("Done"); h.key(KEY.esc);
	h.click("Note · a.txt");
	assert.match(h.text(), /All notes/); assert.doesNotMatch(h.text(), /Saved code/, "opening the page resets expansion");
	h.key(KEY.tab); assert.match(h.text(), /1 before/); assert.match(h.text(), /Current source may have changed/);
	assert.deepEqual(h.work().notes[original.id].code, original.code); assert.deepEqual(h.errors, []);
});

test("unread source never enters a note snapshot", async (t) => {
	const h = await harness(t);
	h.write("private.txt", "DO NOT CAPTURE UNREAD SOURCE\n");
	await h.say("Leave a note", [call("unread", "pair_note", { path: "private.txt", start_line: 1, note: "No source was read", kind: "explain" })]);
	const note = Object.values(h.work().notes)[0];
	assert.match(note.code!.unavailable!, /not read/); assert.equal(note.code!.text, undefined);
	h.key("n"); assert.doesNotMatch(h.text(), /DO NOT CAPTURE/); h.key(KEY.tab); assert.match(h.text(), /not read/);
	assert.deepEqual(h.errors, []);
});

test("a save after the model read is not silently captured as the note's original code", async (t) => {
	const h = await harness(t);
	h.state.gate = async (name) => { if (name === "pair_note") h.write("a.txt", "a newer user save\n"); };
	await h.say("Explain the version you read", [call("read-before-save", "read", { path: "a.txt" })], [call("stale-note", "pair_note", { path: "a.txt", start_line: 1, note: "About the earlier source", kind: "explain" })]);
	const note = Object.values(h.work().notes)[0];
	assert.match(note.code!.unavailable!, /changed since/); assert.equal(note.code!.text, undefined);
	h.key("n"); h.key(KEY.tab); assert.doesNotMatch(h.text(), /1 a newer user save/); assert.match(h.text(), /changed since/);
	assert.deepEqual(h.errors, []);
});

test("failed, limited and truncated reads cannot supply unseen snapshot lines", async (t) => {
	for (const [name, source, args, line] of [
		["limited", "first\nunseen\n", { limit: 1 }, 2],
		["failed", "first\nunseen\n", { offset: 99 }, 2],
		["line truncated", "seen\n".repeat(2001), {}, 2001],
		["byte truncated", "seen\n" + "x".repeat(52000), {}, 2],
		["oversized first line", "x".repeat(52000), {}, 1],
	] as const) await t.test(name, async (t) => {
		const h = await harness(t); h.write("a.txt", source);
		await h.say("Leave a note beyond the read", [call("partial", "read", { path: "a.txt", ...args })], [call("unseen", "pair_note", { path: "a.txt", start_line: line, note: "A location alone is not source evidence", kind: "explain" })]);
		const note = Object.values(h.work().notes)[0];
		assert.match(note.code.unavailable!, /not read/); assert.equal(note.code.text, undefined); assert.deepEqual(h.errors, []);
	});
});

test("adjacent delivered reads and literal whole-file writes provide actual snapshot source", async (t) => {
	const h = await harness(t); h.write("a.txt", "first\nsecond\nthird\n");
	await h.say("Explain the lines I read", [call("one", "read", { path: "a.txt", limit: 1 })], [call("two", "read", { path: "a.txt", offset: 2, limit: 1 })], [call("joined", "pair_note", { path: "a.txt", start_line: 1, end_line: 2, note: "Both reads", kind: "explain" })]);
	assert.equal(h.result("joined").details.note.code.text, "first\nsecond");
	await h.say("Write and explain", [call("new-file", "write", { path: "new.txt", content: "literal model source\n" })], [call("written", "pair_note", { path: "new.txt", start_line: 1, note: "A literal write is known source" })]);
	assert.equal(h.result("written").details.note.code.text, "literal model source"); assert.deepEqual(h.errors, []);
});

test("a queued note reply retains its originating task when the user browses elsewhere", async (t) => {
	const h = await harness(t);
	await h.say("First task note", [call("note-to-reply", "pair_note", { path: "a.txt", start_line: 1, note: "Task one", kind: "explain" })]);
	const note = Object.values(h.work().notes)[0], block = h.block("release", [{ type: "text", text: "Busy request finished" }]);
	h.state.script = [block.step, [call("reply", "pair_note", { id: note.id, path: "a.txt", start_line: 1, note: "Still task one" })]];
	const running = h.session.prompt("A busy request");
	try {
		await block.entered; h.key("n");
		assert.match(h.text(), /Task one/);
		h.key(KEY.tab); assert.match(h.text(), /Task one/);
		assert.equal(h.key(KEY.esc), true, "leaving an expanded Notes page while busy cannot abort Pi");
		assert.match(h.text(), /Choose task/);
		h.key("n"); h.key(KEY.tab); h.click("Reply"); await h.session.prompt("Reply to the original", { streamingBehavior: "steer" });
		h.click("Back"); h.key("p"); h.click("2  Second");
	} finally { block.release(); await running; await h.turn(); }
	assert.equal(h.result("reply").isError, false); assert.equal(h.work().notes[note.id].task, "1");
	assert.equal(h.work().selection, "1", "a canonical Plan task preview never selects a different Work context");
	const thread = h.work().history!.filter((entry) => entry.note === note.id);
	assert.ok(thread.some((entry) => entry.text === "Reply to the original"));
	assert.ok(thread.every((entry) => entry.task === "1"), "browsing task 2 never redirects a queued note thread");
	assert.deepEqual(h.errors, []);
});

test("saved chunks and Done modals stay available without a live editor, including after async highlight failure", async (t) => {
	for (const editor of [false, true]) await t.test(editor ? "disconnected" : "terminal only", async (t) => {
		const h = await harness(t, { editor });
		await h.say("Explain source", [call("read-offline", "read", { path: "a.txt" })], [call("offline-note", "pair_note", { path: "a.txt", start_line: 1, note: "Keep this code", kind: "explain" })]);
		if (editor) { h.disconnect(); await h.turn(); if (h.text().includes("Pair error")) h.key(KEY.esc); }
		rmSync(join(h.cwd, "a.txt")); h.key("n"); h.key(KEY.tab); await h.turn();
		assert.match(h.text(), /1 before/); assert.doesNotMatch(h.text(), /Pair error/);
		await h.pick("Done"); h.key(KEY.esc); h.click("Note · a.txt"); await h.turn();
		assert.match(h.text(), /All notes/); assert.doesNotMatch(h.text(), /Saved code/);
		h.key(KEY.tab); assert.match(h.text(), /1 before/); assert.doesNotMatch(h.text(), /Pair error/);
		assert.deepEqual(h.errors, []);
	});
});

test("ordinary task requests cannot revise another task's note", async (t) => {
	const h = await harness(t);
	await h.say("First task note", [call("first-note", "pair_note", { path: "a.txt", start_line: 1, note: "Task one", kind: "explain" })]);
	const note = Object.values(h.work().notes)[0];
	await h.pick("Choose task"); await h.pick("2  Second");
	await h.say("Try the other note", [call("wrong-task", "pair_note", { id: note.id, path: "a.txt", start_line: 1, note: "Must not replace task one" })]);
	assert.equal(h.result("wrong-task").isError, true); assert.match(h.result("wrong-task").content[0].text, /this request's task|context|note/i);
	assert.equal(h.record().notes[note.id].text, "Task one"); assert.deepEqual(h.errors, []);
});
