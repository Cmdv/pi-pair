/** Panel edges and pinned docks share the same lane geometry as their text and hit targets. */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { learning, prepare, KEY } from "./fixtures/learning.ts";
import { harness, until } from "./fixtures/shell.ts";

type Harness = Awaited<ReturnType<typeof harness>>;
const draw = (h: Harness, width: number) => h.draw(width).map(stripTerminalSequences);
const foreground = (row: string) => row.replace(/\x1b\[(?:48;(?:2;\d+;\d+;\d+|5;\d+)|49)m/g, "");
const edges = (row: string) => [...row.matchAll(/┆/g)].map((match) => match.index);
const bounded = (rows: string[], width: number, height: number) => { assert.equal(rows.length, height); for (const row of rows) assert.equal(visibleWidth(row), width); };
async function card(t: TestContext, folded = false) {
	const e = await learning(t); await prepare(e); e.go("Open step"); e.h.key("<");
	e.h.key("]"); if (folded) e.h.key("[");
	await until(() => /Read it, then Next card/.test(e.h.text()), "idle Next guidance"); return e;
}

for (const folded of [false, true]) test(`Learning dividers enclose Next guidance, but not footer actions (${folded ? "folded" : "open"} card list)`, async (t) => {
	const { h } = await card(t, folded), before = h.snapshot(), session = h.session, overlay = h.pair;
	h.state.editorText = "An unsent draft";
	for (const [width, height] of [[130, 40], [200, 26], [100, 22]]) {
		h.resize(height); const rows = draw(h, width), view = rows.join("\n"); bounded(rows, width, height);
		const now = rows.findIndex((row) => row.includes("Read it")); assert.ok(now >= 0, view);
		const borders = edges(rows[now]); assert.equal(borders.length, 2, view); const [left, right] = borders;
		assert.ok(rows[now].indexOf("Read it") > left && rows[now].indexOf("Read it") < right, view);
		const start = rows.findIndex((row) => row[left] === "┆"); assert.ok(start > 3, view);
		assert.match(rows[start], /\[/, view); assert.match(rows[start], /\]/, view);
		for (const row of rows.slice(0, start)) { assert.notEqual(row[left], "┆", view); assert.notEqual(row[right], "┆", view); }
		for (const row of rows.slice(start, -1)) { assert.equal(row[left], "┆", view); assert.equal(row[right], "┆", view); }
		const rule = rows[now - 1]; assert.ok(rule.includes("╌"), view);
		assert.ok(rule.indexOf("╌") > left && rule.lastIndexOf("╌") < right, view);
		assert.doesNotMatch(rows.at(-1)!, /┆/); assert.match(rows.at(-1)!, /Next card/); assert.match(rows.at(-1)!, /Back/);
	}
	const footer = foreground(h.draw().at(-1)!);
	assert.ok(footer.includes(h.theme.fg("dim", "Previous card")), "unavailable Previous card is grey");
	h.click("Previous card", true); h.key("<"); await h.turn();
	assert.match(h.text(), /Card 1/); assert.doesNotMatch(h.text(), /Pair error/);
	assert.equal(h.session, session); assert.equal(h.pair, overlay); assert.equal(h.state.editorText, "An unsent draft");
	assert.deepEqual(h.snapshot(), before); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("Next stays to the right of the card rail when a narrow page shows only the conversation", async (t) => {
	const { h } = await card(t), before = h.snapshot();
	for (const [width, height] of [[80, 24], [38, 12], [80, 40]]) {
		h.resize(height); const rows = draw(h, width), view = rows.join("\n"); bounded(rows, width, height);
		const now = rows.findIndex((row) => row.includes("Read it")); assert.ok(now >= 0, view);
		const borders = edges(rows[now]); assert.equal(borders.length, 1, view); const [left] = borders;
		assert.ok(rows[now].indexOf("Read it") > left, view);
		const start = rows.findIndex((row) => row[left] === "┆");
		const footer = rows.findIndex((row) => row.includes("Previous card"));
		for (const row of rows.slice(start, footer)) assert.equal(row[left], "┆", view);
		assert.ok(rows[now].indexOf("╌") > left || rows[now - 1].indexOf("╌") > left, view);
		for (const row of rows.slice(footer)) assert.doesNotMatch(row, /┆/);
	}
	assert.deepEqual(h.snapshot(), before); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

for (const width of [80, 130]) test(`footer focuses embedded modal choices; clicking one answers directly (${width} columns)`, async (t) => {
	const e = await learning(t, { linked: false }), { h } = e; await prepare(e);
	if (width === 80) {
		// A conflicting owner must be confirmed before an embedded answer can save.
		const other = (await h.edit((storage) => storage.createWork({ title: "Another owner" }))).value;
		await h.command(`/pair:start --session ${JSON.stringify({ id: other.id })}`); await h.command(`/pair:start ${e.id}`); h.key(KEY.focus); h.key("l"); e.answer();
		const before = structuredClone(e.path()); h.click(e.step().check!.options[0].text);
		assert.match(h.text(), /Which Pi session/); assert.deepEqual(e.path(), before);
		await h.pick("Cancel"); h.key(KEY.focus); assert.deepEqual(e.path(), before);
	}
	e.answer(); h.key("]");
	const requests = h.state.contracts.length, step = e.step().id;
	h.resize(32); const rows = draw(h, width), y = rows.length - 1, x = rows[y].indexOf("Choose answer");
	assert.ok(x >= 0, rows.join("\n")); assert.doesNotMatch(rows[y], /┆/);
	assert.ok(x < rows[y].indexOf("Previous card") && rows[y].indexOf("Previous card") < rows[y].indexOf("Next card") && rows[y].indexOf("Next card") < rows[y].indexOf("Back"), rows[y]);
	h.mouse({ type: "click", button: "left", x: x + 3, y, width });
	if (width === 80) { assert.match(h.text(), /Which Pi session/); await h.pick("Keep current session"); }
	assert.match(h.text(), /○ Only x changes/); assert.doesNotMatch(h.text(), /Submit answer|KEY_/);
	assert.equal(e.step().check!.attempt, undefined); assert.equal(h.state.contracts.length, requests);
	h.click("Only x changes"); h.click("Only x changes");
	await until(() => !!e.path()!.steps.find((item) => item.id === step)!.check!.attempt, "answer through the embedded modal control"); await h.turn();
	assert.equal(e.record().history.filter((item) => item.id.endsWith(":answer")).length, 1);
	assert.equal(e.path()!.steps.find((item) => item.id === step)!.check!.attempt!.correct, true); assert.match(h.text(), /KEY_RIGHT/); assert.deepEqual(h.errors, []);
});

test("a Plan task's inline Accept stays with the task text and leaves only Back pinned", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] });
	await h.command("/pair:start --start"); await h.pick("1  First");
	for (const [width, height] of [[200, 36], [90, 22], [130, 32]]) {
		h.resize(height); const rows = draw(h, width), view = rows.join("\n"); bounded(rows, width, height);
		const y = rows.findIndex((row) => /Accept\s+v Review saved answers/.test(row)); assert.ok(y >= 0, view);
		const borders = edges(rows[y]); assert.equal(borders.length, 2, view);
		assert.ok(rows[y].indexOf("Accept") > borders[0] && rows[y].indexOf("Accept") < borders[1], view);
		assert.ok(y < rows.findIndex((row) => row.includes("Back")), "Accept scrolls in the body above Back");
		const start = rows.findIndex((row) => row[borders[0]] === "┆");
		for (const row of rows.slice(start, -1)) assert.equal(row[borders[0]], "┆", view);
		assert.doesNotMatch(rows.at(-1)!, /┆|Accept|Activity/);
	}
	const rows = draw(h, 130), y = rows.findIndex((row) => /Accept\s+v Review saved answers/.test(row)), x = rows[y].indexOf("Accept");
	h.mouse({ type: "click", button: "left", x: x + 3, y });
	await until(() => !!h.plan().tasks[0].approved, "Plan acceptance through the inline action");
	assert.equal(h.state.contracts.length, 0, "the inline Accept action saves without a model turn"); assert.deepEqual(h.errors, []);
});
