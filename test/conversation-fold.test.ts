/** A Plan's and its tasks' conversation folds with ], and a Plan task's list of tasks with [. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { harness, KEY } from "./fixtures/shell.ts";

const open = /Conversation\s+\]/, list = /Tasks\s+\[/, cursor = /▌ Talk about task 1/;
test("a Plan's conversation starts folded on the Plan and its tasks; ] opens and folds it until Pair is left, and a prompt opens it", async (t) => {
	const h = await harness(t, { place: "plan" });
	assert.doesNotMatch(h.text(), open, "it waits for you to open it");
	h.key("i"); await h.say("What is the plan?", [{ type: "text", text: "Two tasks." }]);
	assert.match(h.text(), open); assert.match(h.text(), /Two tasks/, "sending a prompt opens it");
	h.key(KEY.esc);
	h.key("]"); assert.doesNotMatch(h.text(), open); assert.doesNotMatch(h.text(), /Two tasks/, "folded, only its blocks remain");
	h.click("1  First"); assert.doesNotMatch(h.text(), open, "a task page follows the same choice");
	h.key("]"); assert.match(h.text(), open, "] opens it again");
	h.key(KEY.toggle); h.key(KEY.toggle); assert.doesNotMatch(h.text(), open, "leaving Pair resets it to folded");
	h.key(KEY.esc); assert.doesNotMatch(h.text(), open, "even with words in it, it stays folded until you open it");
	h.click("1  First"); h.key("i"); await h.say("And task one?", [{ type: "text", text: "It is approved." }]);
	assert.match(h.text(), open); assert.match(h.text(), /It is approved/);
});
test("the arrows never open a folded conversation; once ] opens it, → moves into it, where an empty one says what it is for", async (t) => {
	const h = await harness(t, { place: "plan" });
	h.click("1  First");
	for (let i = 0; i < 4; i++) h.key(KEY.right);
	assert.doesNotMatch(h.text(), open, "moving right stops at the task's text");
	h.key("]"); assert.match(h.text(), open);
	assert.match(h.text().replace(/\s+/g, " "), /Talk about task 1 here\./, "an empty conversation says what it is for");
	assert.doesNotMatch(h.text(), /Try asking/); assert.doesNotMatch(h.text(), cursor);
	for (let i = 0; i < 4; i++) h.key(KEY.right);
	assert.match(h.text(), cursor, "→ moves into the open conversation, whose cursor rests on what it is for");
	h.key(KEY.left); assert.doesNotMatch(h.text(), cursor); assert.match(h.text(), open, "← leaves it open");
});
test("a Plan task lists the Plan's tasks on its left: [ folds them to numbers, and picking one opens it", async (t) => {
	const h = await harness(t, { place: "plan" });
	h.click("1  First");
	assert.match(h.text(), list); assert.match(h.text(), /Plans › Flow › Task 1/);
	h.click("2 Second"); assert.match(h.text(), /Plans › Flow › Task 2/, "a click on a listed task opens it");
	h.key(KEY.up); assert.match(h.text(), /Plans › Flow › Task 1/, "arrows in the list open the task they reach");
	h.key("["); assert.doesNotMatch(h.text(), list, "[ folds the list to numbers");
	h.key(KEY.down); assert.match(h.text(), /Plans › Flow › Task 2/, "the numbers still open tasks");
	h.key("["); assert.match(h.text(), list);
});
test("←→ step between a task's list, its text and its open conversation, and stop at the last panel instead of wrapping round", async (t) => {
	const h = await harness(t, { place: "plan" });
	h.click("1  First"); h.key("]");
	const text = /▌  First paragraph/;
	for (let i = 0; i < 4; i++) h.key(KEY.left);
	assert.doesNotMatch(h.text(120), text, "in the task list");
	h.key(KEY.right); assert.match(h.text(120), text, "→ from the list reaches the task's text, with the conversation open");
	h.key(KEY.right); assert.match(h.text(120), cursor, "then the conversation");
	h.key(KEY.right); assert.match(h.text(120), cursor, "and stops there");
	h.key(KEY.left); assert.match(h.text(120), text);
	h.key("]"); h.key(KEY.right); h.key(KEY.right);
	assert.match(h.text(120), text, "with the conversation folded, the text is the last panel: → stays put");
});
