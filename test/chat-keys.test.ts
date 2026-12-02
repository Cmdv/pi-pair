import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { harness, call, KEY } from "./fixtures/shell.ts";
import * as store from "../src/app/workspace.ts";
import { stripTerminalSequences } from "@earendil-works/pi-tui";

const arrows = ["\x1b[A", "\x1b[B", "\x1b[C", "\x1b[D", "\x1b[5~", "\x1b[6~"];
const content = (text: string) => text.replace(/[┃│▌]/g, " ");

test("Work chat navigates messages and scrolls long replies without selecting footer controls", async (t) => {
	const h = await harness(t);
	h.resize(26);
	await h.say("A long conversation", [{ type: "text", text: Array.from({ length: 70 }, (_, i) => `Conversation line ${i}`).join("\n\n") }]);
	h.key("w");
	assert.match(h.text(), /Conversation line 69/, "chat opens at the bottom");
	h.mouse({ type: "wheel", x: 40, y: 10, wheelDelta: -15 });
	h.key("\x1b[A"); // Anchor focus in the visible long message, not an offscreen tail item.
	assert.match(h.text(), /▌ Conversation line \d+/, "the cursor occupies its own cell outside the message padding");
	const reading = content(h.text());
	assert.doesNotMatch(reading, /Conversation line 69/);
	for (const [up, down] of [["\x1b[A", "\x1b[B"], ["\x1b[5~", "\x1b[6~"]]) {
		assert.equal(h.key(up), true);
		assert.notEqual(content(h.text()), reading, "chat keys scroll the viewport");
		assert.equal(h.key(down), true); assert.equal(content(h.text()), reading);
	}
	assert.equal(h.key(KEY.enter), true);
	assert.equal(content(h.text()), reading, "Enter on chat must not activate a remembered footer control");
	h.key("h"); h.key("w");
	assert.equal(content(h.text()), reading, "returning to Work preserves the exact reading position");
	const wheel = (delta: number) => h.mouse({ type: "wheel", x: 40, y: 10, wheelDelta: delta });
	const burst = (drawEach: boolean) => {
		wheel(10_000); h.draw();
		for (const delta of [-3, -5, -2, -7, 4, 2]) { wheel(delta); if (drawEach) h.draw(); }
		return content(h.text());
	};
	assert.equal(burst(false), burst(true), "coalesced fast wheel events retain every delta in both directions");
	wheel(10_000); h.draw();
	const firstLine = () => Number(h.draw().map(stripTerminalSequences).join("\n").match(/Conversation line (\d+)/)?.[1]);
	for (const direction of [-1, 1]) {
		let previous = firstLine();
		for (let i = 0; i < 14; i++) {
			wheel(3 * direction); const next = firstLine();
			assert.ok(direction < 0 ? next <= previous : next >= previous, "rapid scrolling never snaps backwards"); previous = next;
		}
	}
	const queries: string[] = [], prepare = DatabaseSync.prototype.prepare;
	try {
		DatabaseSync.prototype.prepare = function (sql: string) { queries.push(sql); return prepare.call(this, sql); };
		for (const delta of [-3, -5, -2, -7, 4, 2]) wheel(delta);
		assert.equal(queries.length, 0, "wheel packets use the painted viewport without reading saved data");
		h.draw();
	} finally { DatabaseSync.prototype.prepare = prepare; }
	assert.equal(queries.filter((sql) => sql.startsWith("SELECT p.id, p.revision")).length, 1, "prompt measurement and overlay share one catalog read per native frame");
	assert.equal(queries.filter((sql) => sql.includes("FROM read_cards") && !sql.includes("LIMIT 0")).length, 1, "card markers are read once per native frame; schema probes are not data reads");
	const record = h.record(), root = Object.values(record.contexts).find((context) => context.binding.kind === "work")!;
	const first = h.work();
	store.painting(() => {
		const projected = h.work();
		assert.equal(h.work(), projected, "one scroll frame shares its Work projection");
		store.painting(() => assert.equal(h.work(), projected, "nested drawing shares the same projection"));
		assert.notEqual(store.loadWork(h.cwd, h.workId, root.id), projected, "context projections stay separate");
		store.readCards(h.cwd, h.workId).add("local-only-marker");
		assert.equal(store.readCards(h.cwd, h.workId).has("local-only-marker"), false, "read-marker callers cannot mutate the shared frame data");
	});
	assert.notEqual(h.work(), first, "presentation projections do not escape a drawing pass");
	let interrupted: ReturnType<typeof h.work> | undefined;
	assert.throws(() => store.painting(() => { interrupted = h.work(); throw new Error("interrupted paint"); }), /interrupted paint/);
	assert.notEqual(h.work(), interrupted, "a failed draw also releases its presentation scope");
	await h.edit((storage) => storage.markRead(h.workId, ["saved-scroll-marker"]));
	store.painting(() => assert.equal(store.readCards(h.cwd, h.workId).has("saved-scroll-marker"), true, "the next frame sees newly saved read markers"));
	await h.say("A newer reply", [call("scroll-edit", "edit", { path: "a.txt", oldText: "before", newText: "after" })], [{ type: "text", text: "Fresh history after scrolling." }]);
	assert.match(h.text(), /Interval/);
	queries.length = 0;
	try {
		DatabaseSync.prototype.prepare = function (sql: string) { queries.push(sql); return prepare.call(this, sql); };
		for (const delta of [-3, -5, -2, -7, 4, 2]) wheel(delta);
		assert.equal(queries.length, 0, "an open Changes pane and scrollbar pulses do not validate saved data per wheel packet");
		h.draw();
		assert.ok(queries.length > 0, "the queued frame still checks current saved data");
	} finally { DatabaseSync.prototype.prepare = prepare; }
	store.painting(() => assert.ok(h.work().history?.some((entry) => entry.text === "Fresh history after scrolling."), "the next frame sees newly delivered history"));
	h.key("i");
	for (const key of arrows) assert.equal(h.key(key), false, "the native prompt retains its navigation keys");
	assert.deepEqual(h.errors, []);
});

test("native Chat retains Pair navigation but forwards Pi tool, page and prompt keys", async (t) => {
	const h = await harness(t, { seed: false }); h.resize(26);
	await h.say("**Native user**", [{ type: "text", text: Array.from({ length: 60 }, (_, i) => `Native line ${i}`).join("\n\n") }]);
	h.key("π"); assert.match(h.text(), /Native line 59/);
	const viewport = h.screen.getPrimaryScrollView(); assert.equal(viewport.viewportHeight, 22, "Pair reserves its four-row header, including Help, and no unused footer");
	const bottom = h.text(); assert.equal(h.key(KEY.up), true); assert.notEqual(h.text(), bottom);
	for (const key of ["\x1b[5~", "\x1b[6~", "\x0f", "\x06", "\x1b[102;6u"]) assert.equal(h.key(key), false, "native shortcuts pass through");
	assert.equal(h.mouse({ type: "wheel", x: 30, y: 10, wheelDelta: -3 }), undefined, "native body owns its mouse");
	assert.equal(h.mouse({ type: "wheel", x: 30, y: 25, wheelDelta: -3 }), undefined, "last transcript row is native, not a reserved footer");
	h.key("s"); assert.match(h.text(), /Sections/); assert.equal(h.key(KEY.down), true); h.key(KEY.esc);
	h.state.nativeOverlay = true;
	for (const key of ["h", "i", KEY.esc, "\x03"]) assert.equal(h.key(key), false, "native search owns input, including letters and Escape");
	assert.match(h.text(), /\[π\]/); h.state.nativeOverlay = false;
	h.key("h"); h.text(); assert.equal(viewport.viewportHeight, 26, "other pages do not reserve native Chat chrome");
	h.key("π"); h.key("i"); for (const key of arrows) assert.equal(h.key(key), false);
	assert.deepEqual(h.errors, []);
});

test("an open Work card scrolls with page keys, and up and down move between its interval's cards", async (t) => {
	const h = await harness(t);
	await h.say("A long card", [call("long-note", "pair_card", { path: "a.txt", start_line: 1, kind: "explain",
		text: Array.from({ length: 80 }, (_, i) => `Note paragraph ${i}.`).join("\n\n") }), call("short-note", "pair_card", { path: "a.txt", start_line: 1, kind: "explain", text: "Short card." })]);
	h.click("2 cards"); assert.match(h.text(), /Note paragraph 0/);
	const start = content(h.text());
	assert.equal(h.key("\x1b[6~"), true); assert.notEqual(content(h.text()), start, "the card must scroll, not just flash its gutter");
	assert.equal(h.key("\x1b[5~"), true); assert.equal(content(h.text()), start);
	// Titles are newest first: the long card is second, and Up reaches the short one above it.
	h.key(KEY.down); assert.match(h.text(), /Note paragraph/, "Down stops at the last card");
	h.key(KEY.up); assert.match(h.text(), /1\s+Short card\./); assert.doesNotMatch(h.text(), /Note paragraph 1\./);
	h.key(KEY.esc); assert.match(h.text(), /┆ First [─━]+ /, "Esc returns to the task conversation");
	assert.deepEqual(h.errors, []);
});
