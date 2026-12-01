/** Plan columns fold independently and tab visits preserve presentation. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { harness, KEY } from "./fixtures/shell.ts";

const open = /Plan chat [─━]+\]/;
const left = (text: string) => text.split("\n").slice(3).map((row) => row.split("┆")[0]).join("\n");
test("Plan chat starts open, folds to its reopen key and stays folded when returning through Home", async (t) => {
	const h = await harness(t, { place: "plan" }), before = h.snapshot();
	assert.match(h.text(), open); h.key("]"); assert.doesNotMatch(h.text(), open); assert.match(h.text(), /┆\]/);
	h.key("h"); h.key("p"); assert.doesNotMatch(h.text(), open);
	h.click("1  First"); assert.doesNotMatch(h.text(), open); h.key("]"); assert.match(h.text(), open);
	assert.deepEqual(h.snapshot(), before); assert.equal(h.state.contracts.length, 0);
});
test("arrows do not unfold chat; an explicit fold key makes the Plan conversation reachable", async (t) => {
	const h = await harness(t, { place: "plan" }); h.click("1  First"); h.key("]");
	for (let i = 0; i < 4; i++) h.key(KEY.right);
	assert.doesNotMatch(h.text(), open); h.key("]"); assert.match(h.text(), open);
	assert.match(h.text().replace(/\s+/g, " "), /Talk about task 1 here\./);
	for (let i = 0; i < 4; i++) h.key(KEY.right);
	assert.match(h.text(), /▌\s+Talk about task 1/); h.key(KEY.left);
	assert.match(h.text(), open); assert.deepEqual(h.errors, []);
});
test("the Plan task list folds to numbers and bounded arrows browse without changing the Plan", async (t) => {
	const h = await harness(t, { place: "plan" }), before = h.snapshot(), owner = h.session.sessionFile;
	assert.match(left(h.text()), /1 First/); assert.match(h.nativeDock(), /Send to Plan/);
	h.state.editorText = "Unsent draft"; h.key(KEY.down);
	assert.match(h.text(), /┆ Second [─━]+ ✓ Accepted/); assert.match(h.text(), /Talk about task 2/);
	assert.match(h.nativeDock(), /Send to Task 2 · Second/); assert.match(h.text(), /▌✓ 2\s+Second/);
	h.key(KEY.up); assert.match(h.text(), /▌✓ 1\s+First/); h.key("["); assert.doesNotMatch(left(h.text()), /1 First/);
	h.key(KEY.down); assert.match(h.text(), /▌✓ 2/); assert.match(h.text(), /┆ Second [─━]+ ✓ Accepted/); h.key("["); assert.match(left(h.text()), /1 First/);
	assert.equal(h.state.editorText, "Unsent draft"); assert.equal(h.session.sessionFile, owner); assert.equal(h.state.contracts.length, 0);
	assert.deepEqual(h.snapshot(), before); assert.deepEqual(h.errors, []);
});
test("arrows move list to centre to chat without wrapping, and Back remains usable", async (t) => {
	const h = await harness(t, { place: "plan" }); h.click("1  First");
	for (let i = 0; i < 4; i++) h.key(KEY.left);
	h.key(KEY.right); assert.match(h.text(), /▌First paragraph/, "task text starts immediately after its one-cell focus gutter");
	h.key(KEY.right); assert.match(h.text(), /▌\s+Talk about task 1/);
	h.key(KEY.right); assert.match(h.text(), /▌\s+Talk about task 1/);
	h.key(KEY.left); assert.match(h.text(), /▌First paragraph/);
	h.key("]"); h.key(KEY.right); assert.match(h.text(), /▌First paragraph/);
	for (let i = 0; i < 3 && !/\[Home\]/.test(h.text().split("\n")[0]); i++) h.key(KEY.esc);
	assert.match(h.text().split("\n")[0], /\[Home\]/); assert.deepEqual(h.errors, []);
});
