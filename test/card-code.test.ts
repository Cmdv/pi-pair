import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { call, harness, KEY } from "./fixtures/shell.ts";

/** Open the request's card block in the task conversation or Changes panel. */
const openCards = (h: { click(text: string): void }) => h.click("1 card");

test("cards retain the model-read chunk through file changes/deletion, revisions and session restoration", async (t) => {
	const h = await harness(t, { editor: true });
	await h.say("Explain this", [call("read-original", "read", { path: "a.txt" })], [call("original", "pair_card", { path: "a.txt", start_line: 1, text: "Original explanation", kind: "explain" })]);
	const original = Object.values(h.work().cards)[0];
	assert.deepEqual(original.code, { path: "a.txt", start_line: 1, end_line: 1, text: "before" });
	h.write("a.txt", "new source\n");
	await h.say("Revise this note", [call("read-new", "read", { path: "a.txt" })], [call("revision", "pair_card", { id: original.id, path: "a.txt", start_line: 1, text: "Revised explanation" })]);
	assert.equal(h.result("revision").isError, false);
	assert.equal(h.result("revision").details.code.text, "new source");
	assert.deepEqual(h.work().cards[original.id].code, original.code);
	assert.deepEqual(h.work().cards[original.id].revisions!.map((version) => [version.text, version.code.text]), [["Original explanation", "before"], ["Revised explanation", "new source"]]);
	rmSync(join(h.cwd, "a.txt"));
	await h.runtime.switchSession(h.session.sessionFile!); await h.command("/pair:start");
	h.key(KEY.focus); h.key("w"); await h.pick("1  First"); openCards(h);
	assert.match(h.text(), /Saved code[\s\S]*1 before/); assert.doesNotMatch(h.text(), /1 new source|Pair error|not a historical snapshot/);
	h.key(KEY.esc); await h.turn(); assert.match(h.text(), /✓ 1 card · all done/, "reading a Code card finishes it");
	h.click("1 card"); assert.match(h.text(), /Saved code[\s\S]*1 before/, "the conversation's box opens its cards");
	assert.deepEqual(h.work().cards[original.id].code, original.code); assert.deepEqual(h.errors, []);
});

test("unread source never enters a card snapshot", async (t) => {
	const h = await harness(t);
	h.write("private.txt", "DO NOT CAPTURE UNREAD SOURCE\n");
	await h.say("Leave a note", [call("unread", "pair_card", { path: "private.txt", start_line: 1, text: "No source was read", kind: "explain" })]);
	const note = Object.values(h.work().cards)[0];
	assert.match(note.code!.unavailable!, /not read/); assert.equal(note.code!.text, undefined);
	openCards(h); assert.doesNotMatch(h.text(), /DO NOT CAPTURE/); assert.match(h.text(), /not read/);
	assert.deepEqual(h.errors, []);
});

test("a save after the model read is not silently captured as the card's original code", async (t) => {
	const h = await harness(t);
	h.state.gate = async (name) => { if (name === "pair_card") h.write("a.txt", "a newer user save\n"); };
	await h.say("Explain the version you read", [call("read-before-save", "read", { path: "a.txt" })], [call("stale-note", "pair_card", { path: "a.txt", start_line: 1, text: "About the earlier source", kind: "explain" })]);
	const note = Object.values(h.work().cards)[0];
	assert.match(note.code!.unavailable!, /changed since/); assert.equal(note.code!.text, undefined);
	openCards(h); assert.doesNotMatch(h.text(), /1 a newer user save/); assert.match(h.text(), /changed since/);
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
		await h.say("Leave a note beyond the read", [call("partial", "read", { path: "a.txt", ...args })], [call("unseen", "pair_card", { path: "a.txt", start_line: line, text: "A location alone is not source evidence", kind: "explain" })]);
		const note = Object.values(h.work().cards)[0];
		assert.match(note.code.unavailable!, /not read/); assert.equal(note.code.text, undefined); assert.deepEqual(h.errors, []);
	});
});

test("adjacent delivered reads and literal whole-file writes provide actual snapshot source", async (t) => {
	const h = await harness(t); h.write("a.txt", "first\nsecond\nthird\n");
	await h.say("Explain the lines I read", [call("one", "read", { path: "a.txt", limit: 1 })], [call("two", "read", { path: "a.txt", offset: 2, limit: 1 })], [call("joined", "pair_card", { path: "a.txt", start_line: 1, end_line: 2, text: "Both reads", kind: "explain" })]);
	assert.equal(h.result("joined").details.card.code.text, "first\nsecond");
	await h.say("Write and explain", [call("new-file", "write", { path: "new.txt", content: "literal model source\n" })], [call("written", "pair_card", { path: "new.txt", start_line: 1, text: "A literal write is known source" })]);
	assert.equal(h.result("written").details.card.code.text, "literal model source"); assert.deepEqual(h.errors, []);
});

test("a queued question about a card keeps its task when the user browses elsewhere", async (t) => {
	const h = await harness(t);
	await h.say("First task note", [call("note-to-reply", "pair_card", { path: "a.txt", start_line: 1, text: "Task one", kind: "explain" })]);
	const note = Object.values(h.work().cards)[0], block = h.block("release", [{ type: "text", text: "Busy request finished" }]);
	h.state.script = [block.step, [call("reply", "pair_card", { id: note.id, path: "a.txt", start_line: 1, text: "Still task one" })]];
	const running = h.session.prompt("A busy request");
	try {
		await block.entered; openCards(h);
		assert.match(h.text(), /Task one[\s\S]*Saved code/);
		h.key(KEY.esc); assert.doesNotMatch(h.text(), /Saved code/, "leaving a card while busy never aborts Pi");
		assert.match(h.text(), /Tasks/);
		openCards(h); await h.session.prompt("Reply to the original", { streamingBehavior: "steer" });
		h.key(KEY.esc); h.key(KEY.esc); h.key("p"); h.click("2  Second");
	} finally { block.release(); await running; await h.turn(); }
	assert.equal(h.result("reply").isError, false); assert.equal(h.work().cards[note.id].task, "1");
	assert.equal(h.work().selection, "1", "a canonical Plan task preview never selects a different Work context");
	const thread = h.work().history!.filter((entry) => entry.workCard === note.id);
	assert.ok(thread.some((entry) => entry.text === "Reply to the original"));
	assert.ok(thread.every((entry) => entry.task === "1"), "browsing task 2 never redirects a queued note thread");
	assert.deepEqual(h.errors, []);
});

test("a card question sent while Pi works reaches that card's own chat later, and one Back returns to the row that opened it", async (t) => {
	const h = await harness(t), said = (text: string) => ({ type: "text", text });
	await h.say("Leave two notes", [call("read", "read", { path: "a.txt" })], [call("one", "pair_card", { path: "a.txt", start_line: 1, text: "# First note\nAbout line one.", kind: "explain" })],
		[call("two", "pair_card", { path: "a.txt", start_line: 1, text: "# Second note\nAbout the rest.", kind: "explain" })],
		[call("done", "pair_report", { status: "reviewed", findings: "The first note explains line one; the second covers the rest of a.txt." })]);
	const first = h.result("one").details.card.id, second = h.result("two").details.card.id;
	const busy = h.block("release", [said("Busy request finished.")]);
	h.state.script = [busy.step, [said("The first note explains line one.")]];
	const running = h.session.prompt("A busy request"); await busy.entered; const sent = h.state.contracts.length;
	const side = () => h.text().split("\n").map((line) => line.includes("┆") ? line.slice(line.lastIndexOf("┆") + 1).trimEnd() : "").join("\n");
	try {
		// While Pi works: into the Interval, then the older card's own title.
		h.draw(); h.key(KEY.left); h.key(KEY.right); h.key(KEY.right); assert.match(side(), /Cards \(2\)\n.Second note[^\n]*\n.First note/);
		h.click("First note"); assert.match(h.text(), /Work card 2 chat/); assert.match(h.text(), /About line one\./);
		h.key(KEY.right); await h.session.prompt("What does the first note mean?", { streamingBehavior: "steer" });
		assert.match(h.text(), /Work card 2 · First note/, "the prompt names the card it goes to");
		// One Back, from the card's chat, returns to the row that opened the reader; then browse well away.
		h.key(KEY.esc); assert.match(side(), /▌First note/); assert.doesNotMatch(h.text(), /Work card 2 chat/);
		h.key("p"); h.click("2  Second");
		assert.equal(h.state.contracts.length, sent, "the question waits for the running request");
	} finally { busy.release(); await running; await h.turn(); }
	const thread = (id: string) => h.work().history!.filter((entry) => entry.workCard === id).map((entry) => entry.text);
	assert.ok(thread(first).includes("What does the first note mean?") && thread(first).includes("The first note explains line one."), JSON.stringify(thread(first)));
	assert.deepEqual(thread(second).filter((text) => /first note mean|explains line one/.test(text ?? "")), [], "browsing elsewhere never redirects the queued question");
	// The reply is in that card's chat, not the Work chat.
	h.key("w"); assert.doesNotMatch(h.text(), /explains line one/); h.click("First note"); assert.match(side(), /Work card 2 chat[\s\S]*The first note explains line[\s▌]+one\./);
	assert.deepEqual(h.errors, []);
});

test("saved chunks stay available without a live editor, including after async highlight failure", async (t) => {
	for (const editor of [false, true]) await t.test(editor ? "disconnected" : "terminal only", async (t) => {
		const h = await harness(t, { editor });
		await h.say("Explain source", [call("read-offline", "read", { path: "a.txt" })], [call("offline-note", "pair_card", { path: "a.txt", start_line: 1, text: "Keep this code", kind: "explain" })]);
		if (editor) { h.disconnect(); await h.turn(); if (h.text().includes("Pair error")) h.key(KEY.esc); }
		rmSync(join(h.cwd, "a.txt")); openCards(h); await h.turn();
		assert.match(h.text(), /1 before/); assert.doesNotMatch(h.text(), /Pair error/);
		h.key(KEY.esc); h.click("1 card"); await h.turn();
		assert.match(h.text(), /Saved code[\s\S]*1 before/); assert.doesNotMatch(h.text(), /Pair error/);
		assert.deepEqual(h.errors, []);
	});
});

test("ordinary task requests cannot revise another task's card", async (t) => {
	const h = await harness(t);
	await h.say("First task note", [call("first-note", "pair_card", { path: "a.txt", start_line: 1, text: "Task one", kind: "explain" })]);
	const note = Object.values(h.work().cards)[0];
	await h.pick("2  Second");
	await h.say("Try the other note", [call("wrong-task", "pair_card", { id: note.id, path: "a.txt", start_line: 1, text: "Must not replace task one" })]);
	assert.equal(h.result("wrong-task").isError, true); assert.match(h.result("wrong-task").content[0].text, /this request's task|context|card/i);
	assert.equal(h.record().cards[note.id].text, "Task one"); assert.deepEqual(h.errors, []);
});
