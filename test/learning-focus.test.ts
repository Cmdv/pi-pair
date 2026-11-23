/** The card is a real keyboard panel, including when it has no interactive controls. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { learning, prepare, KEY } from "./fixtures/learning.ts";
import { reviseCard } from "../src/core/learning/lesson.ts";

for (const expectation of ["read", "code"] as const) test(`Learning ${expectation}: arrows visit the card before an open conversation and stop at a folded one`, async (t) => {
	const e = await learning(t, { approach: expectation === "read" ? "explain" : "checked" }); await prepare(e, expectation); e.go("Open step");
	const h = e.h, card = /▌\s*1\s+Assignment rebinds/; h.key("]");
	assert.doesNotMatch(h.text(), card, "focus starts in the card list");
	h.key(KEY.right); assert.match(h.text(), card, "the first right arrow reaches the middle card");
	for (let i = 0; i < 3; i++) h.key(KEY.right);
	assert.match(h.text(), card, "a folded conversation cannot take keyboard focus");
	h.key(KEY.left); assert.doesNotMatch(h.text(), card, "left returns to the list");
	h.key("]"); h.key(KEY.right);
	assert.match(h.text(200), card, "opening the conversation must not skip the middle panel");
	h.key(KEY.right); assert.doesNotMatch(h.text(200), card, "only the next arrow enters conversation");
	h.key(KEY.right); h.key(KEY.left); assert.match(h.text(200), card, "left from conversation returns to the card");
	h.key(KEY.left); assert.doesNotMatch(h.text(200), card);
	h.key(KEY.tab); assert.match(h.text(200), card, "Tab also visits the middle panel first");
	h.key(KEY.tab); assert.doesNotMatch(h.text(200), card);
	h.key("\u001b[Z"); assert.match(h.text(200), card, "Shift+Tab returns from conversation to the card");
	assert.deepEqual(h.errors, []);
});

test("a long Learning card scrolls while focused without advancing the card list", async (t) => {
	const e = await learning(t, { approach: "explain" }); await prepare(e, "read");
	await e.save((work) => reviseCard(work, e.task, e.path()!.revision, e.step().cards![0].id, { body: Array.from({ length: 65 }, (_, i) => `Reading line ${i + 1}.`).join("\n\n") }) as typeof work);
	e.go("Open step"); const h = e.h;
	h.key(KEY.right); assert.match(h.text(), /▌\s*1\s+Assignment rebinds/);
	h.key(KEY.down); h.key(KEY.down); h.key(KEY.down);
	assert.match(h.text(), /Step 1 of 2/); assert.doesNotMatch(h.text(), /Step 2 of 2/);
	assert.match(h.text(), /▌.*Reading line/, "the middle panel retains a visible cursor after its heading scrolls away");
	assert.deepEqual(h.errors, []);
});
