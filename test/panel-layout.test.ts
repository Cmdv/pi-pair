/** Current workspace columns, folded rails and pinned actions share their hit geometry. */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { backgroundAnsi, stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { paletteFor } from "../src/view/theme/palette.ts";
import { learning, prepare, call, KEY } from "./fixtures/learning.ts";
import { harness, until } from "./fixtures/shell.ts";

type Harness = Awaited<ReturnType<typeof harness>>;
const draw = (h: Harness, width: number) => h.draw(width).map(stripTerminalSequences);
const edges = (row: string) => [...row.matchAll(/┆/g)].map((match) => match.index);
const bounded = (rows: string[], width: number, height: number) => { assert.equal(rows.length, height); for (const row of rows) assert.equal(visibleWidth(row), width); };
async function card(t: TestContext, folded = false) {
	const e = await learning(t); await prepare(e); e.go("Open step"); e.h.key("<");
	if (folded) e.h.key("[");
	assert.match(e.h.text(), /Assignment changes the left-hand binding/); return e;
}

for (const folded of [false, true]) test(`learning keeps the lesson and its chat beside a ${folded ? "folded" : "open"} Lessons rail`, async (t) => {
	const { h } = await card(t, folded); await h.turn();
	const before = h.snapshot(), session = h.session, overlay = h.pair;
	h.state.editorText = "An unsent draft";
	for (const [width, height] of [[130, 40], [96, 30], [80, 30], [64, 24], [38, 12]]) {
		h.resize(height); const rows = draw(h, width), view = rows.join("\n"); bounded(rows, width, height);
		assert.match(view, /Read|Assignment changes/, view); assert.doesNotMatch(view, /╌╌ Next|▶ next/);
		if (width >= 80) {
			assert.match(view, /Step 1 chat/); assert.ok(rows.some((row) => edges(row).length === 2), view);
			const head = rows.find((row) => row.includes("Step 1 chat"))!.split("┆")[0].trim();
			if (folded || width < 96) assert.equal(head, "["); else assert.match(head, /Lessons/);
		}
		assert.doesNotMatch(rows.at(-1)!, /┆/);
	}
	assert.deepEqual(h.snapshot(), before, "layout changes do not write saved state");
	h.resize(40); h.draw(130); h.key(">"); h.key("<"); await h.turn();
	assert.match(h.text(), /Assignment changes the left-hand binding/); assert.doesNotMatch(h.text(), /Pair error/);
	assert.equal(h.session, session); assert.equal(h.pair, overlay); assert.equal(h.state.editorText, "An unsent draft");
	assert.deepEqual(h.snapshot().works, before.works); assert.deepEqual(h.snapshot().plans, before.plans);
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("folding the lesson chat never replaces its reader, including compact widths", async (t) => {
	const { h } = await card(t), before = h.snapshot();
	h.key("]");
	for (const [width, height] of [[80, 24], [38, 12], [80, 40]]) {
		h.resize(height); const rows = draw(h, width), view = rows.join("\n"); bounded(rows, width, height);
		assert.match(view, /Read|Assignment changes/); assert.match(view, width < 52 ? /Chat \]/ : /┆\]/); assert.doesNotMatch(view, /╌╌ Next/);
	}
	assert.deepEqual(h.snapshot(), before); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

for (const width of [80, 130]) test(`footer focuses embedded modal choices; clicking one answers directly (${width} columns)`, async (t) => {
	const e = await learning(t, { linked: false }), { h } = e; await prepare(e);
	if (width === 80) {
		const other = (await h.edit((storage) => storage.createWork({ title: "Another owner" }))).value;
		await h.command(`/pair:start --session ${JSON.stringify({ id: other.id })}`); await h.command(`/pair:start ${e.id}`); h.key(KEY.focus); h.click("1  Bindings"); e.answer();
		const before = structuredClone(e.path()); h.click(e.step().check!.options[0].text);
		assert.match(h.text(), /Which Pi session/); assert.deepEqual(e.path(), before);
		await h.pick("Cancel"); h.key(KEY.focus); assert.deepEqual(e.path(), before);
	}
	e.answer();
	const requests = h.state.contracts.length, step = e.step().id;
	h.resize(32); const rows = draw(h, width), y = rows.findIndex((row) => row.includes("Choose answer")), x = rows[y]?.indexOf("Choose answer") ?? -1;
	assert.ok(x >= 0, rows.join("\n")); assert.doesNotMatch(rows[y], /┆/);
	assert.equal(rows[y - 1].trim(), "", "a blank row separates the learning reader from its actions");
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

/** Lane widths from a body row's dividers: the list ends just before the first, the right panel starts just after the last. */
const lanes = (rows: string[], width: number) => {
	const row = rows.find((line) => edges(line).length === 2) ?? rows.find((line) => edges(line).length === 1)!, at = edges(row);
	return at.length === 2 ? { list: at[0] - 1, side: width - at[1] - 1 } : { divider: at[0] };
};

test("Plan and Work share one geometry: a 20-column list folds below 96 and the right panel yields to a 34-column centre", async (t) => {
	const h = await harness(t), before = h.snapshot(), owner = h.record().selectedContextId;
	for (const [width, list, side] of [[130, 20, 36], [96, 20, 27], [95, 4, 27], [80, 4, 26]] as const) for (const tab of ["w", "p"]) {
		h.key(tab); const rows = draw(h, width);
		assert.deepEqual(lanes(rows, width), { list, side }, `${tab} at ${width}:\n${rows.join("\n")}`);
		const header = rows.find((row) => row.includes("[┆") || /^\s*\[\s*┆/.test(row))!.split("┆")[0].trim();
		if (list === 4) assert.equal(header, "["); else assert.match(header, /^Tasks /);
	}
	for (const [tab, panel] of [["w", "Interval"], ["p", "Chat"]]) {
		h.key(tab);
		// At 64 columns the panel yields to the centre, keeping just its divider and reopen key.
		let rows = draw(h, 64); assert.deepEqual(lanes(rows, 64), { list: 4, side: 1 }, rows.join("\n")); assert.ok(rows.some((row) => row.endsWith("┆]")), rows.join("\n"));
		// Opening the list at 80 columns also folds the right panel rather than squeezing the centre.
		rows = draw(h, 80); h.key("["); rows = draw(h, 80); assert.deepEqual(lanes(rows, 80), { list: 20, side: 1 }, rows.join("\n")); assert.ok(rows.some((row) => row.endsWith("┆]")));
		h.key("["); rows = draw(h, 50); assert.ok(rows.every((row) => !edges(row).length)); assert.match(rows.join("\n"), new RegExp(`^\\[   ${panel} \\]`, "m"));
	}
	assert.deepEqual(h.snapshot(), before); assert.equal(h.record().selectedContextId, owner); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("a goal-led Build Work goes straight to its conversation, with no Tasks list, stub, control or focus stop", async (t) => {
	const h = await harness(t, { seed: false });
	await h.edit((s) => s.createWork({ title: "Solo build" })); h.click("Solo build"); await h.turn();
	const before = h.snapshot(), session = h.session.sessionFile;
	for (const [width, height, side] of [[130, 40, 36], [96, 30, 27], [95, 30, 27], [50, 20, 0]] as const) {
		h.resize(height); const rows = draw(h, width), view = rows.join("\n"); bounded(rows, width, height);
		assert.match(rows[2], /^ Work\s*$/); assert.match(view, /Solo build  Build Work · no plan/); assert.match(view, /Write your first prompt to begin\./);
		const heading = rows.find(row => row.includes("Work chat"))!;
		assert.match(heading, /^ Work chat [─━]+ /, "the goal-led chat heading has a one-cell inset");
		assert.equal(heading.indexOf("Work chat"), rows[4].indexOf("Solo build"), "the chat heading aligns with the Work title");
		assert.match(heading.split("┆")[0].trimEnd(), / Not started$/, "the inset keeps the status visible within the lane");
		assert.doesNotMatch(view, /Tasks|begin this task|Choose task/, view);
		if (side) assert.deepEqual(lanes(rows, width), { divider: width - side - 1 }, view); else assert.match(view, /^Interval \]\s*$/m);
		h.key("["); h.key(KEY.left); assert.equal(draw(h, width).join("\n"), view, `[ and ← find no list at ${width} columns`);
		assert.equal(h.state.contracts.length, 0);
	}
	h.key(KEY.esc); assert.match(h.text().split("\n")[0], /\[Home\]/, "Back from the conversation returns Home in one step");
	assert.ok(h.text().split("\n").some((line) => line.includes("▌") && line.includes("Solo build")), "Home selects the Work you came from");
	assert.equal(h.session.sessionFile, session); assert.deepEqual(h.snapshot(), before); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("the selected task row is filled across the list, apart from the keyboard cursor and the focused lane", async (t) => {
	const h = await harness(t), before = h.snapshot(), owner = h.record().selectedContextId, fill = backgroundAnsi(paletteFor(h.theme).focus, h.theme.getColorMode());
	const rowOf = (id: string) => { const raw = h.draw(130), plain = raw.map(stripTerminalSequences), y = plain.findIndex((line) => new RegExp(`^[▌ ][○✓●◆▸!◌⠸] ${id} `).test(line)); return { name: raw[y], status: raw[y + 1], plain: plain[y], heading: plain.find((line) => line.startsWith(" Tasks "))!.split("┆")[0] }; };
	const filled = (id: string) => { const row = rowOf(id); return row.name.includes(fill) && row.status.includes(fill); };
	// The list has the keys: its heading is heavy and the cursor marks the selected task.
	assert.ok(filled("1")); assert.ok(!filled("2")); assert.match(rowOf("1").heading, /^ Tasks ━+\[$/, "the fold key touches the divider"); assert.match(rowOf("1").plain, /^▌/); assert.match(stripTerminalSequences(rowOf("1").status), /^▌  Not started/);
	// Moving focus to the centre leaves the selection filled; only the heading's weight changes.
	h.key(KEY.right); assert.ok(filled("1")); assert.ok(!filled("2")); assert.match(rowOf("1").heading, /─/); assert.doesNotMatch(rowOf("1").heading, /━/);
	assert.doesNotMatch(rowOf("1").plain, /^▌/); assert.doesNotMatch(stripTerminalSequences(rowOf("1").status), /^▌/);
	// A click anywhere on a row, including its status line, browses that task; arrows in the list do the same.
	const plain = h.draw(130).map(stripTerminalSequences), y = plain.findIndex((line) => line.includes("2 Second")) + 1;
	h.mouse({ type: "click", button: "left", x: 3, y }); assert.ok(filled("2")); assert.ok(!filled("1")); assert.match(h.text(), /┆ Second [─━]+ Not started/, "the centre heading names the task beside its state");
	// Task info follows the row being browsed, not the session's task. It shows the description, not the implementation brief.
	h.key("t"); assert.match(h.text(), /Task info · 2/); assert.match(h.text(), /First paragraph\./); assert.match(h.text(), /Second paragraph\./);
	assert.doesNotMatch(h.text(), /Done when: stored/); h.click("Close"); assert.ok(filled("2"));
	h.key(KEY.left); h.key(KEY.up); assert.ok(filled("1")); assert.match(h.text(), /┆ First [─━]+ /);
	h.click("Task info"); assert.match(h.text(), /Task info · 1/); h.key(KEY.esc); assert.ok(filled("1"));
	assert.deepEqual(h.snapshot(), before, "browsing tasks changes nothing saved"); assert.equal(h.record().selectedContextId, owner);
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("the header shows the generic trail, a spacing row and the chosen item's title", async (t) => {
	const h = await harness(t), rows = (width = 130) => draw(h, width).map((line) => line.trimEnd());
	assert.deepEqual(rows().slice(2, 5), [" Work → Task", "", rows()[4]]); assert.match(rows()[4], /^ Delivery A  Build Work · from Plan Flow · updated /);
	h.key("p"); assert.deepEqual(rows().slice(2, 4), [" Plan → Task", ""]); assert.match(rows()[4], /^ Flow  Plan · 2 of 2 tasks accepted/);
	// Home has no title row: with one project its toolbar follows the blank row, and the trail row ends with a key hint.
	h.key("h"); assert.match(rows()[2], /^ Home {2,}↑↓ .* · Enter open · m manage$/); assert.equal(rows()[3], ""); assert.match(rows()[4], /^ Filter \[ name, goal or task/);
	// Short terminals drop the spacing row before any content.
	h.resize(14); h.key("w"); assert.equal(rows()[2], " Work → Task"); assert.match(rows()[3], /^ Delivery A  Build Work/);
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("both build drivers show the empty Interval beside the chat without reserving idle Activity rows", async (t) => {
	const h = await harness(t);
	for (const driver of ["model", "user"] as const) {
		await h.setSettings({ driver }); const before = h.snapshot();
		for (const [width, height] of [[130, 40], [96, 30]] as const) {
			h.resize(height); const rows = draw(h, width), view = rows.join("\n"), side = rows.map((row) => row.split("┆").at(-1) ?? "").join("\n");
			bounded(rows, width, height);
			assert.match(view, /┆ First [─━]+ /); assert.match(side, /Interval [─━]+\]/); assert.match(side, /No intervals yet/);
			assert.match(side, /Changed files[\s\S]*No changed files\.[\s\S]*Cards \(0\)[\s\S]*No cards here\./, "both bands show, empty");
			const files = rows.findIndex((row) => row.includes("┆ Changed files")), cards = rows.findIndex((row) => row.includes("┆ Cards (0)"));
			const end = rows.findIndex((row, i) => i > cards && !row.includes("┆"));
			assert.equal(cards - files, Math.ceil((end - files) / 2), "the two bands share the available rows even when both lists are empty");
			assert.doesNotMatch(view, /Review changes|View changes|See changes/, "the panel replaces the old review actions");
			assert.match(view, /┆ First [─━]+ Not started/);
			assert.equal(rows[rows.findIndex((line) => line.includes("Begin task") && !line.includes("┆")) - 1]?.trim(), "", "the Work page bar starts after a blank row");
			assert.doesNotMatch(view, /╌╌ Activity|First: not started/);
		}
		assert.deepEqual(h.snapshot(), before);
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
	h.key("g"); assert.doesNotMatch(h.text(), /Task 1 · Bindings/); h.key(KEY.esc);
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
		h.resize(height); let rows = draw(h, width);
		// A short terminal scrolls the task to Accept without moving the page bar.
		for (let i = 0; i < 40 && !rows.some((row) => /View brief\s+Accept/.test(row)); i++) { h.mouse({ type: "wheel", x: 30, y: 8, wheelDelta: 1, width }); rows = draw(h, width); }
		const view = rows.join("\n"); bounded(rows, width, height);
		const y = rows.findIndex((row) => /View brief\s+Accept/.test(row)); assert.ok(y >= 0, view);
		const borders = edges(rows[y]); assert.equal(borders.length, 2, view);
		assert.ok(rows[y].indexOf("Accept") > borders[0] && rows[y].indexOf("Accept") < borders[1], view);
		assert.doesNotMatch(rows.at(-1)!, /┆|Accept|Activity/);
	}
	const rows = draw(h, 130), y = rows.findIndex((row) => /View brief\s+Accept/.test(row)), x = rows[y].indexOf("Accept");
	h.mouse({ type: "click", button: "left", x: x + 3, y });
	await until(() => !!h.plan().tasks[0].approved, "Plan acceptance through the inline action");
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});
