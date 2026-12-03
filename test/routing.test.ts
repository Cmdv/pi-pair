import assert from "node:assert/strict";
import { test } from "node:test";
import { homeOf, pageKey, Queue, sendsTo, TALK, unreadKey, unreadPlace, type At } from "../src/app/requests/routing.ts";
import { Conversation, ROUTE } from "../src/app/conversation.ts";

const at: At = { place: "task", task: { id: "4", name: "Check questions" }, subject: { title: "Learning", onPlan: true, kind: "plan" } };
test("a message's home is fixed from its page; lists, Settings and Chat belong to Talk, not the selected task", () => {
	assert.deepEqual(homeOf(at), { key: "task:4", label: "Task 4 · Check questions", place: "task" });
	for (const place of ["home", "settings", "talk"] as const) assert.equal(homeOf({ ...at, place }), TALK);
	const card = homeOf({ ...at, place: "work", card: { id: "c1", label: "Card 1 · Why" }, subject: { ...at.subject!, kind: "work" } });
	assert.deepEqual([card.key, card.label, card.card], ["work", "Ask about Card 1 · Why", "c1"], "a card's question goes to the Work, tagged with its card");
	for (const place of ["plan", "task"] as const) assert.equal(homeOf({ ...at, place, subject: { ...at.subject!, kind: "work" } }), TALK, "attached plans are read only");
	assert.equal(homeOf({ ...at, place: "plan" }).key, "plan");
	assert.equal(homeOf({ ...at, place: "learn", subject: { ...at.subject!, kind: "work", learning: true } }).key, "learn");
	assert.equal(sendsTo(at, "/model"), "Pi (a command)");
	assert.equal(sendsTo(at, "a reply", "Answer Q1"), "Answer Q1");
	assert.equal(sendsTo({ place: "home" }, "hello"), "Pi (opens it)");
	assert.equal(homeOf({ ...at, subject: { ...at.subject!, open: false } }), TALK);
	assert.equal(homeOf({ ...at, place: "plan", subject: { ...at.subject!, open: false } }), TALK);
	assert.equal(unreadPlace(new Set(["task:4"]), "plan"), true);
	assert.equal(unreadPlace(new Set(["task:4"]), "work"), false);
});

test("captured homes include Work/context identity and previews cannot borrow implementation routing", () => {
	const subject = { id: "work-A", title: "Same title", kind: "work" as const, onPlan: true, learning: true };
	const a = homeOf({ place: "learn", subject, contextId: "context-A" });
	assert.deepEqual(a, { key: "learn", label: "Learning · Same title", place: "learn", subject: "work-A", contextId: "context-A", overview: true });
	assert.equal(homeOf({ place: "learn", subject: { ...subject, id: "work-B" }, contextId: "context-B", preview: true }), TALK);
	assert.deepEqual(homeOf({ place: "tasks", subject, contextId: "context-A" }), { key: "work", label: "Task-list changes", place: "tasks", subject: "work-A", contextId: "context-A" });
	assert.equal(pageKey("tasks"), "work");
	assert.deepEqual(homeOf({ place: "work", subject, contextId: "context-A", setup: true }), { key: "route", label: "Learning setup", place: "work", subject: "work-A", contextId: "context-A" });
	const setup = homeOf({ place: "work", subject, contextId: "context-A", setup: true });
	assert.equal(unreadKey(setup), unreadKey({ ...setup, contextId: "context-B" }), "Setup chat remains one thread across tasks");
	assert.notEqual(unreadKey(setup), unreadKey({ ...setup, subject: "work-B" }), "another Work never acknowledges this Setup reply");
	assert.notEqual(unreadKey(a), unreadKey({ ...a, contextId: "context-B" }), "task chat remains context-scoped");
	assert.equal(homeOf({ place: "learn", subject: { ...subject, open: false }, contextId: "context-A" }).key, "learn", "finished Work retains its learning conversation");
	const queue = new Queue(); queue.push({ home: a, label: "A only", run() {} });
	assert.deepEqual(queue.next()!.home, a);
	assert.equal(homeOf({ place: "task", subject: { id: "plan-B", title: "Canonical", kind: "plan", onPlan: true }, task: { id: "1", name: "Shared" }, preview: true }), TALK);
});

test("a learning message names its step and lesson by stable id, and its card when one is open; a queued one keeps them", () => {
	const subject = { id: "work-A", title: "Bindings", kind: "work" as const, onPlan: false, learning: true };
	const lesson = homeOf({ place: "learn", subject, contextId: "context-A", step: 2, stepId: "step-2", lesson: "lesson-2b" });
	assert.deepEqual(lesson, { key: "learn", label: "Step 2", place: "learn", subject: "work-A", contextId: "context-A", step: 2, stepId: "step-2", lesson: "lesson-2b" });
	const card = homeOf({ place: "learn", subject, contextId: "context-A", step: 2, stepId: "step-2", lesson: "lesson-2b", card: { id: "card-7", label: "Card 7 · Move" } });
	assert.deepEqual([card.stepId, card.lesson, card.card], ["step-2", "lesson-2b", "card-7"], "a card's question also names the lesson a card added in reply may join");
	assert.equal(homeOf({ place: "work", subject, contextId: "context-A", stepId: "step-2", lesson: "lesson-2b" }).lesson, undefined, "only Learning captures lessons");
	const queue = new Queue(); queue.push({ home: card, label: "Later", run() {} });
	assert.deepEqual(queue.next()!.home, card, "waiting never changes what a message was about");
});

test("queued actions keep their own home and run in order, including two messages with the same words", () => {
	const queue = new Queue(), done: string[] = [], task = homeOf(at);
	queue.push({ home: task, label: "same", run: () => done.push("task") });
	queue.push({ home: TALK, label: "same", run: () => done.push("talk") });
	at.place = "home";
	assert.equal(queue.for("task:4").length, 1);
	assert.equal(queue.length, 2);
	queue.next()!.run(); queue.next()!.run();
	assert.deepEqual(done, ["task", "talk"]);
	assert.equal(queue.length, 0);
});

test("page metadata preserves tool status, drops thinking, and does not leak across branch restores", () => {
	const home = { key: "task:4", label: "Task 4 · Check", place: "task" as const };
	const messages: any[] = [
		{ type: "custom", id: "r", customType: ROUTE, data: home },
		{ type: "message", id: "u", message: { role: "user", content: [{ type: "text", text: "why?" }, { type: "image" }], timestamp: 1 } },
		{ type: "message", id: "a", message: { role: "assistant", content: [{ type: "thinking", thinking: "the whole thought" }, { type: "toolCall", id: "read", name: "read", arguments: { path: "src/ask.ts" } }, { type: "text", text: "Because." }], timestamp: 2 } },
		{ type: "message", id: "t", message: { role: "toolResult", toolCallId: "read", toolName: "read", content: [{ type: "text", text: "The full output" }], timestamp: 3 } },
		{ type: "custom", id: "chat", customType: ROUTE, data: TALK },
		{ type: "message", id: "u2", message: { role: "user", content: "plain Pi", timestamp: 4 } },
	];
	const log = new Conversation(); log.restore(messages);
	assert.deepEqual(log.words("task:4").map((item) => item.text), ["why?\n[image]", "Because."]);
	assert.equal(log.all().some((item) => item.kind === "thinking"), false);
	assert.match(log.all().find((item) => item.kind === "tool")!.detail!, /src\/ask.ts[\s\S]*The full output/);
	assert.equal(log.all().find((item) => item.kind === "tool")!.toolState, "success");
	assert.equal(log.words("talk")[0].text, "plain Pi");
	log.restore(messages.slice(0, 3)); // Abandoned branches must not leak into the page.
	assert.equal(log.words("talk").length, 0);
	assert.doesNotMatch(log.all().find((item) => item.kind === "tool")!.detail!, /The full output/);
	assert.equal(log.all().find((item) => item.kind === "tool")!.toolState, "cancelled");
	log.restore([...messages.slice(0, 3), { ...messages[3], message: { ...messages[3].message, isError: true } }]);
	assert.equal(log.all().find((item) => item.kind === "tool")!.toolState, "error");
});
