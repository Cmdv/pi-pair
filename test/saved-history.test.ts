// Saved conversation reaches a new Pi session as its latest messages plus pair_read for the rest, and Plan discussion is saved with its Plan.
import assert from "node:assert/strict";
import { test } from "node:test";
import { page, recent, RECENT, type Message } from "../src/core/work/saved.ts";
import { entries } from "../src/app/workspace.ts";
import { call, harness, KEY } from "./fixtures/shell.ts";
import { learning, prepare } from "./fixtures/learning.ts";
import { projectWork } from "../src/core/work/presentation.ts";
import { savedWorkChat } from "../src/app/work-chat.ts";

type Harness = Awaited<ReturnType<typeof harness>>;

const said = (n: number): Message[] => Array.from({ length: n }, (_, i) => ({ who: i % 2 ? "Model" : "You", text: `message ${i + 1}`, time: i }));

test("a brief shows the latest messages and says how to read back; pair_read pages back from any message", () => {
	assert.equal(recent([]), "");
	const brief = recent(said(12));
	assert.match(brief, /^4 earlier messages are saved but not shown: pair_read what "messages" with before 5 reads them\./);
	assert.equal(brief.split("\n").length, RECENT + 1); assert.match(brief, /#5 User: message 5\n/); assert.match(brief, /#12 Model: message 12$/);
	assert.match(recent([{ who: "You", text: "x".repeat(2000), time: 0 }]), /… \(cut: pair_read the messages to see it whole\)$/);
	const back = page(said(30), 25);
	assert.match(back, /^#5 User: message 5\n/); assert.match(back, /#24 Model: message 24\nOlder: pair_read what "messages" with before 5\.$/);
	assert.match(page(said(3)), /^#1 User: message 1\n#2 Model: message 2\n#3 User: message 3\nThat is the start of this conversation\.$/);
});

test("Setup history spans its Work's contexts without mixing task conversations", async (t) => {
	const h = await harness(t), original = h.record(), first = original.selectedContextId, second = "second-context";
	const message = (id: string, contextId: string, channel: "route" | "work", text: string, time: number) => ({ id, contextId, channel, text, time, workId: h.workId, kind: "message" as const, who: "Model" as const });
	const record = { ...original, contexts: { ...original.contexts, [second]: { ...original.contexts[first], id: second, binding: { kind: "plan-task" as const, planId: h.planId, taskId: "2" } } }, history: [
		message("setup-first", first, "route", "First setup discussion", 1), message("setup-second", second, "route", "Later setup discussion", 2),
		message("task-first", first, "work", "Only the first task", 3), message("task-second", second, "work", "Only the second task", 4),
	] };
	for (const [context, taskText] of [[first, "Only the first task"], [second, "Only the second task"]]) {
		const view = projectWork(record, context, h.snapshot().plans[h.planId]);
		assert.deepEqual(savedWorkChat(view, "route").map((item) => item.text), ["First setup discussion", "Later setup discussion"]);
		assert.deepEqual(savedWorkChat(view, "work").map((item) => item.text), [taskText]);
	}
	assert.deepEqual(h.record(), original); assert.equal(h.state.contracts.length, 0);
});

/** Browse first, then explicitly request a fresh Pi session to exercise saved-history restoration. */
async function open(h: Harness, place: "w" | "p", title: string) {
	const session = h.session;
	h.key(place); for (let i = 0; i < 3 && !h.text().includes(title); i++) h.key(KEY.esc);
	h.click(title, true); await h.turn(); assert.equal(h.session, session);
	const item = entries(h.cwd).find((entry) => entry.title === title && entry.kind === (place === "w" ? "work" : "plan"))!;
	await h.command(`/pair:start --session ${JSON.stringify({ id: item.id, start: true })}`);
	h.key(KEY.focus);
}

test("a new Pi session gets the Work's latest saved messages once, and pair_read reads the older ones", async (t) => {
	const h = await harness(t);
	for (let i = 1; i <= 5; i++) await h.say(`Question ${i}`, [{ type: "text", text: `Answer ${i}` }]);
	await h.edit((storage) => storage.createWork({ title: "Solo build" }));
	const first = h.session.sessionManager.getSessionId();
	await open(h, "w", "Solo build"); await open(h, "w", "Delivery A"); h.click("1  First"); await h.turn();
	assert.notEqual(h.session.sessionManager.getSessionId(), first);
	const before = h.state.contracts.length;
	await h.say("What did we decide earlier?", [call("back", "pair_read", { what: "messages", before: 3 })], [{ type: "text", text: "We started with question 1." }]);
	const brief = h.state.contracts[before];
	assert.match(brief, /The latest saved messages of this conversation/); assert.match(brief, /2 earlier messages are saved but not shown/);
	assert.match(brief, /#3 User: Question 2/); assert.match(brief, /#10 Model: Answer 5/); assert.doesNotMatch(brief, /#2 Model: Answer 1/);
	assert.match(String(h.result("back").content[0].text), /^#1 User: Question 1\n#2 Model: Answer 1\nThat is the start/);
	await h.say("And now?", [{ type: "text", text: "Same session." }]);
	assert.doesNotMatch(h.state.contracts.at(-1)!, /The latest saved messages/, "once per Pi session");
	assert.deepEqual(h.errors, []);
});

test("a fresh Pi session restores only the task's file notes; the interval still owns the comparison", async (t) => {
	const h = await harness(t), first = h.session.sessionManager.getSessionId();
	await h.say("Update the example", [call("make", "write", { path: "example.txt", content: "first version\n" })],
		[call("revise", "edit", { path: "example.txt", oldText: "first version", newText: "second version" })], [{ type: "text", text: "Example updated." }]);
	const rows = h.record().history.filter((row) => row.kind === "file-change");
	assert.deepEqual(rows.map((row) => [row.change?.tool, row.change?.path, row.contextId]), [["write", "example.txt", h.record().selectedContextId], ["edit", "example.txt", h.record().selectedContextId]]);
	assert.ok(rows.every((row) => row.change?.patch === undefined));
	assert.doesNotMatch(JSON.stringify(rows), /first version|second version/);
	assert.equal(h.text().split("Write example.txt").length - 1, 1, "saved and live events are the same row");
	h.write("example.txt", "later user change\n");
	await h.edit((storage) => storage.createWork({ title: "Other work" }));
	await open(h, "w", "Other work"); assert.notEqual(h.session.sessionManager.getSessionId(), first);
	const seen = h.state.contracts.length, saved = h.record();
	await h.command(`/pair:start ${h.workId}`); await h.pick("2  Second"); assert.doesNotMatch(h.text(), /(?:Write|Edit) example\.txt/);
	await h.command(`/pair:start ${h.workId}`); await h.pick("1  First"); h.click("Edit example.txt");
	assert.match(h.text(), /✓ Edit example\.txt/); assert.doesNotMatch(h.text(), /first version|second version|later user change/);
	h.click("Added example.txt"); await h.turn(); assert.match(h.text(), /second version/); assert.doesNotMatch(h.text(), /later user change/); h.key(KEY.esc);
	assert.deepEqual(h.record(), saved); assert.equal(h.state.contracts.length, seen); assert.equal(h.read("example.txt"), "later user change\n");
	await h.command(`/pair:start --session ${JSON.stringify({ id: h.workId, start: true })}`); h.key(KEY.focus); await h.pick("1  First");
	h.click("Write example.txt"); assert.match(h.text(), /✓ Write example\.txt/); assert.doesNotMatch(h.text(), /first version|second version/);
	await h.say("Read back our conversation", [call("words-only", "pair_read", { what: "messages" })], [{ type: "text", text: "Read." }]);
	assert.match(h.result("words-only").content[0].text, /Example updated/);
	for (const text of [h.result("words-only").content[0].text, h.state.contracts[seen]]) assert.doesNotMatch(text, /(?:Write|Edit) example\.txt|first version|second version/);
	assert.deepEqual(h.errors, []);
});

test("Plan discussion is saved with the Plan, never moves its revision, and comes back in a new Pi session", async (t) => {
	const h = await harness(t, { place: "plan" }), revision = h.plan().revision;
	await h.say("Should we split task 1?", [{ type: "text", text: "Keep it whole; it is small." }]);
	assert.deepEqual((h.snapshot().talk?.[h.planId] ?? []).map((entry) => [entry.who, entry.text, entry.task]), [["You", "Should we split task 1?", undefined], ["Model", "Keep it whole; it is small.", undefined]]);
	assert.equal(h.plan().revision, revision);
	await h.edit((storage) => storage.createWork({ title: "Solo build" }));
	const first = h.session.sessionManager.getSessionId();
	await open(h, "w", "Solo build"); await open(h, "p", "Flow");
	assert.notEqual(h.session.sessionManager.getSessionId(), first);
	assert.match(h.text(), /Keep it whole; it is small\./);
	const before = h.state.contracts.length;
	await h.say("Remind me what you said", [{ type: "text", text: "Keep task 1 whole." }]);
	assert.match(h.state.contracts[before], /#2 Model: Keep it whole; it is small\./);
	assert.equal(h.snapshot().talk?.[h.planId]?.length, 4);
	assert.deepEqual(h.errors, []);
});

test("pair_read hands over a whole step and a whole card on request", async (t) => {
	const e = await learning(t); await prepare(e);
	const card = e.step().cards![0].id;
	await e.h.say("What was step 1 about?", [call("step", "pair_read", { what: "step", step: 1 }), call("card", "pair_read", { what: "card", id: card })], [{ type: "text", text: "Assignment." }]);
	const step = String(e.h.result("step").content[0].text), note = String(e.h.result("card").content[0].text);
	assert.match(step, /^Step 1 of 2: Predict assignment · answer · current/); assert.match(step, /Assignment changes the left-hand binding/);
	assert.match(step, /Question .*: After x = y, which binding changes\?/); assert.match(step, /\(the right answer\)/); assert.match(step, /Not answered yet\./);
	assert.match(note, new RegExp(`^Card ${card} in step 1: Assignment rebinds`));
	assert.deepEqual(e.h.errors, []);
});
