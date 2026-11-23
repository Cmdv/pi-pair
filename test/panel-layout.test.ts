/** Current workspace columns, folded rails and pinned actions share their hit geometry. */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { learning, prepare, call, KEY } from "./fixtures/learning.ts";
import { harness, until } from "./fixtures/shell.ts";

type Harness = Awaited<ReturnType<typeof harness>>;
const draw = (h: Harness, width: number) => h.draw(width).map(stripTerminalSequences);
const edges = (row: string) => [...row.matchAll(/┆/g)].map((match) => match.index);
const bounded = (rows: string[], width: number, height: number) => { assert.equal(rows.length, height); for (const row of rows) assert.equal(visibleWidth(row), width); };
async function card(t: TestContext, folded = false) {
	const e = await learning(t); await prepare(e); e.go("Open step"); e.h.key("<");
	if (folded) e.h.key("[");
	assert.match(e.h.text(), /Assignment rebinds/); return e;
}

for (const folded of [false, true]) test(`learning keeps its card centre and step chat beside a ${folded ? "folded" : "open"} card list`, async (t) => {
	const { h } = await card(t, folded); await h.turn();
	const before = h.snapshot(), session = h.session, overlay = h.pair;
	h.state.editorText = "An unsent draft";
	for (const [width, height] of [[130, 40], [96, 30], [80, 30], [64, 24], [38, 12]]) {
		h.resize(height); const rows = draw(h, width), view = rows.join("\n"); bounded(rows, width, height);
		assert.match(view, /Assignment|Card 1/, view); assert.doesNotMatch(view, /╌╌ Next|▶ next/);
		if (width >= 80) { assert.match(view, /Step chat/); assert.ok(rows.some((row) => edges(row).length === 2), view); }
		assert.doesNotMatch(rows.at(-1)!, /┆/);
	}
	assert.deepEqual(h.snapshot(), before, "layout changes do not write saved state");
	h.resize(40); h.draw(130); h.key(">"); h.key("<"); await h.turn();
	assert.match(h.text(), /Assignment rebinds/); assert.doesNotMatch(h.text(), /Pair error/);
	assert.equal(h.session, session); assert.equal(h.pair, overlay); assert.equal(h.state.editorText, "An unsent draft");
	assert.deepEqual(h.snapshot().works, before.works); assert.deepEqual(h.snapshot().plans, before.plans);
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("folding the step chat never replaces the card centre, including compact widths", async (t) => {
	const { h } = await card(t), before = h.snapshot();
	h.key("]");
	for (const [width, height] of [[80, 24], [38, 12], [80, 40]]) {
		h.resize(height); const rows = draw(h, width), view = rows.join("\n"); bounded(rows, width, height);
		assert.match(view, /Assignment|Card 1/); assert.match(view, /Chat/); assert.doesNotMatch(view, /╌╌ Next/);
	}
	assert.deepEqual(h.snapshot(), before); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

for (const width of [80, 130]) test(`footer focuses embedded modal choices; clicking one answers directly (${width} columns)`, async (t) => {
	const e = await learning(t, { linked: false }), { h } = e; await prepare(e);
	if (width === 80) {
		const other = (await h.edit((storage) => storage.createWork({ title: "Another owner" }))).value;
		await h.command(`/pair:start --session ${JSON.stringify({ id: other.id })}`); await h.command(`/pair:start ${e.id}`); h.key(KEY.focus); h.click("1  Explore bindings"); e.answer();
		const before = structuredClone(e.path()); h.click(e.step().check!.options[0].text);
		assert.match(h.text(), /Which Pi session/); assert.deepEqual(e.path(), before);
		await h.pick("Cancel"); h.key(KEY.focus); assert.deepEqual(e.path(), before);
	}
	e.answer();
	const requests = h.state.contracts.length, step = e.step().id;
	h.resize(32); const rows = draw(h, width), y = rows.findIndex((row) => row.includes("Choose answer")), x = rows[y]?.indexOf("Choose answer") ?? -1;
	assert.ok(x >= 0, rows.join("\n")); assert.doesNotMatch(rows[y], /┆/);
	h.mouse({ type: "click", button: "left", x: x + 3, y, width });
	if (width === 80) { assert.match(h.text(), /Which Pi session/); await h.pick("Keep current session"); }
	await h.turn();
	assert.match(h.text(), /○ Only x changes/); assert.doesNotMatch(h.text(), /Submit answer|KEY_/);
	assert.equal(e.step().check!.attempt, undefined); assert.equal(h.state.contracts.length, requests);
	h.click("Only x changes");
	await until(() => !!e.path()!.steps.find((item) => item.id === step)!.check!.attempt, "answer through the embedded modal control"); await h.turn();
	assert.equal(e.record().history.filter((item) => item.id.endsWith(":answer")).length, 1);
	assert.equal(e.path()!.steps.find((item) => item.id === step)!.check!.attempt!.correct, true); assert.match(h.text(), /KEY_RIGHT/); assert.deepEqual(h.errors, []);
});

test("both build drivers keep Changes on the right, without an empty Cards section", async (t) => {
	const h = await harness(t);
	for (const driver of ["model", "user"] as const) {
		await h.setSettings({ driver }); const before = h.snapshot(), rows = draw(h, 130), view = rows.join("\n");
		assert.match(view, /Task 1 · First/); assert.match(view, /Changes/); assert.match(view, /No changes yet/);
		assert.doesNotMatch(view, /Cards Pair leaves|Notes and guidance/); assert.deepEqual(h.snapshot(), before);
	}
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("learning setup has an unnumbered task row and no right panel", async (t) => {
	const h = await harness(t);
	await h.edit((s) => s.updateWork({ workId: h.workId, revision: h.record().revision }, { profile: { ...h.record().profile, learning: { enabled: true, approach: "checked" } } }));
	h.click("Learning setup"); const before = h.snapshot(), rows = draw(h, 130), view = rows.join("\n");
	assert.match(view, /Learning setup/); assert.doesNotMatch(view, /Task chat|Step chat|Changes|Next · Learning setup/);
	assert.ok(rows.every((row) => edges(row).length <= 1), view);
	assert.doesNotMatch(draw(h, 80).join("\n"), /✓ ✓/, "the unnumbered setup rail has one status glyph");
	assert.deepEqual(h.snapshot(), before);
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

for (const current of [true, false]) test(`accepted learning setup keeps its own read-only chat (${current ? "current" : "captured"} Work)`, async (t) => {
	const e = await learning(t, { outline: true, driver: "model", approach: "explain" }), { h } = e;
	let other = "";
	if (!current) {
		await h.edit(async (s) => { other = (await s.createWork({ title: "Other Work" })).value.id; });
		await h.command(`/pair:start --session ${JSON.stringify({ id: other })}`);
		h.key("h"); await h.pick("Bindings");
	}
	await h.pick("Learning setup");
	assert.match(h.text(), /Learning setup accepted/);
	assert.doesNotMatch(h.text(), /Nothing changes until you accept/);
	assert.match(h.nativeDock(), /Send to Learning setup/);
	const context = e.record().selectedContextId;
	h.key("g"); assert.doesNotMatch(h.text(), /Task 1 · Explore bindings/); h.key(KEY.esc);
	h.write("setup-only.txt", "Keep this source.\n");
	h.state.script = [[call("setup-read", "read", { path: "setup-only.txt" }), call("setup-write", "write", { path: "setup-only.txt", content: "Must not be written." })], [{ type: "text", text: "Setup chat stays with the setup." }]];
	const sending = h.session.prompt("Discuss my accepted learning choices without starting a task.");
	if (!current) { await until(() => /Which Pi session/.test(h.text()), "captured setup activation"); await h.pick("Keep current session"); }
	await sending; await h.turn();
	assert.match(JSON.stringify(h.state.contracts), /Work out this Work's learning setup/);
	assert.equal(h.result("setup-write").isError, true); assert.equal(h.read("setup-only.txt"), "Keep this source.\n");
	assert.equal(e.record().selectedContextId, context); assert.match(h.nativeDock(), /Send to Learning setup/);
	const savedReply = e.record().history?.find((item) => item.text === "Setup chat stays with the setup.");
	assert.ok(savedReply); assert.equal(savedReply.contextId, context); assert.equal(savedReply.channel, "route");
	assert.equal(e.work().history?.some((item) => item.channel === "work" && item.text === savedReply.text), false);
	if (!current) { await h.command(`/pair:start --session ${JSON.stringify({ id: other })}`); h.key("h"); await h.pick("Bindings"); await h.pick("Learning setup"); }
	assert.match(h.text(), /Setup chat stays with the setup/);
	assert.deepEqual(h.errors, []);
});

test("a Plan task's inline Accept stays in the centre, outside the page bar", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] });
	await h.command("/pair:start --start"); await h.pick("1  First");
	for (const [width, height] of [[200, 36], [90, 22], [130, 32]]) {
		h.resize(height); const rows = draw(h, width), view = rows.join("\n"); bounded(rows, width, height);
		const y = rows.findIndex((row) => /Accept\s+v Review saved answers/.test(row)); assert.ok(y >= 0, view);
		const borders = edges(rows[y]); assert.equal(borders.length, 2, view);
		assert.ok(rows[y].indexOf("Accept") > borders[0] && rows[y].indexOf("Accept") < borders[1], view);
		assert.doesNotMatch(rows.at(-1)!, /┆|Accept|Activity/);
	}
	const rows = draw(h, 130), y = rows.findIndex((row) => /Accept\s+v Review saved answers/.test(row)), x = rows[y].indexOf("Accept");
	h.mouse({ type: "click", button: "left", x: x + 3, y });
	await until(() => !!h.plan().tasks[0].approved, "Plan acceptance through the inline action");
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});
