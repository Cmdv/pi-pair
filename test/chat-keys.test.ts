import test from "node:test";
import assert from "node:assert/strict";
import { harness, call, KEY } from "./fixtures/shell.ts";

const arrows = ["\x1b[A", "\x1b[B", "\x1b[C", "\x1b[D", "\x1b[5~", "\x1b[6~"];
const content = (text: string) => text.replace(/[┃│]/g, " ");

test("Work chat navigates messages and scrolls long replies without selecting footer controls", async (t) => {
	const h = await harness(t);
	h.resize(26);
	await h.say("A long conversation", [{ type: "text", text: Array.from({ length: 70 }, (_, i) => `Conversation line ${i}`).join("\n\n") }]);
	h.key("w");
	assert.match(h.text(), /Conversation line 69/, "chat opens at the bottom");
	h.mouse({ type: "wheel", x: 100, y: 10, wheelDelta: -15 });
	h.key("\x1b[A"); // Anchor focus in the visible long message, not an offscreen tail item.
	const reading = content(h.text());
	assert.doesNotMatch(reading, /Conversation line 69/);
	for (const [up, down] of [["\x1b[A", "\x1b[B"], ["\x1b[5~", "\x1b[6~"]]) {
		assert.equal(h.key(up), true);
		assert.notEqual(content(h.text()), reading, "chat keys scroll the viewport");
		assert.equal(h.key(down), true); assert.equal(content(h.text()), reading);
	}
	for (const key of [KEY.left, KEY.right, KEY.enter]) {
		assert.equal(h.key(key), true);
		assert.equal(content(h.text()), reading, "chat focus must not activate or reveal a remembered control");
	}
	h.key("h"); h.key("w");
	assert.match(h.text(), /Conversation line 69/, "returning to chat starts at the bottom, not the old selection");
	h.key("i");
	for (const key of arrows) assert.equal(h.key(key), false, "the native prompt retains its navigation keys");
	assert.deepEqual(h.errors, []);
});

test("native Chat retains Pair navigation but forwards Pi tool, page and prompt keys", async (t) => {
	const h = await harness(t, { seed: false }); h.resize(26);
	await h.say("**Native user**", [{ type: "text", text: Array.from({ length: 60 }, (_, i) => `Native line ${i}`).join("\n\n") }]);
	h.key("c"); assert.match(h.text(), /Native line 59/);
	const viewport = h.screen.getPrimaryScrollView(); assert.equal(viewport.viewportHeight, 23, "only Pair's three header rows are reserved; no unused footer");
	const bottom = h.text(); assert.equal(h.key(KEY.up), true); assert.notEqual(h.text(), bottom);
	for (const key of ["\x1b[5~", "\x1b[6~", "\x0f", "\x06", "\x1b[102;6u"]) assert.equal(h.key(key), false, "native shortcuts pass through");
	assert.equal(h.mouse({ type: "wheel", x: 30, y: 10, wheelDelta: -3 }), undefined, "native body owns its mouse");
	assert.equal(h.mouse({ type: "wheel", x: 30, y: 25, wheelDelta: -3 }), undefined, "last transcript row is native, not a reserved footer");
	h.key("?"); assert.match(h.text(), /Keys/); assert.equal(h.key(KEY.down), true); h.key(KEY.esc);
	h.state.nativeOverlay = true;
	for (const key of ["h", "i", KEY.esc, "\x03"]) assert.equal(h.key(key), false, "native search owns input, including letters and Escape");
	assert.match(h.text(), /\[Chat\]/); h.state.nativeOverlay = false;
	h.key("h"); h.text(); assert.equal(viewport.viewportHeight, 26, "other pages do not reserve native Chat chrome");
	h.key("c"); h.key("i"); for (const key of arrows) assert.equal(h.key(key), false);
	assert.deepEqual(h.errors, []);
});

test("expanded notes retain arrow and page-key scrolling", async (t) => {
	const h = await harness(t);
	await h.say("A long note", [call("long-note", "pair_note", { path: "a.txt", start_line: 1, kind: "explain",
		note: Array.from({ length: 80 }, (_, i) => `Note paragraph ${i}.`).join("\n\n") })]);
	h.key("n"); h.key(KEY.tab);
	const start = content(h.text());
	for (const [down, up] of [["\x1b[B", "\x1b[A"], ["\x1b[C", "\x1b[D"], ["\x1b[6~", "\x1b[5~"]]) {
		assert.equal(h.key(down), true); assert.notEqual(content(h.text()), start, "the note must scroll, not just flash its gutter");
		assert.equal(h.key(up), true); assert.equal(content(h.text()), start);
	}
	assert.deepEqual(h.errors, []);
});
