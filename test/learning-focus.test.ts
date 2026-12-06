/** The card is a real keyboard panel, including when it has no interactive controls. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import { learning, prepare, KEY } from "./fixtures/learning.ts";
import { reviseCard } from "../src/core/learning/lesson.ts";

for (const expectation of ["read", "code"] as const) test(`Learning ${expectation}: arrows visit the card before an open conversation and stop at a folded one`, async (t) => {
	const e = await learning(t, { approach: expectation === "read" ? "explain" : "checked" }); await prepare(e, expectation); e.go("Open step");
	const h = e.h, card = /▤ Read ━/; h.key("]");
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
	const h = e.h, centre = () => h.draw(130).map(stripTerminalSequences).map(row => row.split("┆")[1] ?? "").join("\n"), before = h.snapshot();
	h.draw(); h.key(KEY.left); h.key(KEY.right);
	assert.match(centre(), / First ─/); assert.match(centre(), / Lessons ━/, "a short introduction skips straight to Lessons");
	h.key(KEY.left); h.key(KEY.tab); assert.match(centre(), / First ━/, "Tab visits the brief even when it fits");
	h.key(KEY.tab); assert.match(centre(), / Lessons ━/, "the next Tab reaches the separate Lessons section");
	assert.deepEqual(h.snapshot(), before);
	await h.edit(storage => storage.editPlan({ planId: h.planId, revision: h.plan().revision }, { tasks: h.plan().tasks.map(task => task.id === "1" ? { ...task, text: Array.from({ length: 65 }, (_, i) => `Introduction line ${i + 1}.`).join("\n\n") } : task) }));
	const long = h.snapshot(); h.draw(); h.key(KEY.left); h.key(KEY.right);
	assert.match(centre(), / First ━/, "scrollable introductory text gets focus before Lessons"); assert.doesNotMatch(centre(), / Lessons ━/);
	const start = centre(), lessons = (text: string) => text.split("\n").findIndex(row => row.includes("Lessons ─"));
	h.key(KEY.down); const scrolled = centre(); assert.notEqual(scrolled, start); assert.match(scrolled, / First ━/);
	assert.equal(lessons(scrolled), lessons(start), "scrolling the brief never moves the Lessons heading");
	h.key(KEY.tab); assert.match(centre(), / Lessons ━/); assert.match(centre(), / First ─/, "the intro heading quiets when Lessons takes focus");
	h.key("\x1b[Z"); assert.match(centre(), / First ━/); assert.doesNotMatch(centre(), / Lessons ━/);
	h.resize(220); assert.match(centre(), / First ━/, "resizing the brief keeps focus in its section"); h.resize(48);
	assert.deepEqual(h.snapshot(), long, "focus, scrolling and resizing never advance a lesson or save progress");
	await e.save((work) => reviseCard(work, e.task, e.path()!.revision, e.step().cards![0].id, { body: Array.from({ length: 65 }, (_, i) => `Reading line ${i + 1}.`).join("\n\n") }) as typeof work);
	e.go("Open step");
	h.key(KEY.right); assert.match(h.text(), /▤ Read ━/);
	const reading = h.text(); h.key(KEY.down); h.key(KEY.down); h.key(KEY.down);
	assert.match(h.text(), /Step 1 chat/); assert.equal(e.path()!.position, 0);
	assert.notEqual(h.text(), reading, "the focused reading pane scrolls");
	assert.match(h.text(), /↑ more/); assert.doesNotMatch(h.text(), /Reading line 1\./);
	assert.deepEqual(h.errors, []);
});
