/** Current workspace columns, folded rails and pinned actions share their hit geometry. */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { foregroundAnsi, stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { homePalette } from "../src/view/pages/home/animation.ts";
import { learning, prepare, call, KEY, open } from "./fixtures/learning.ts";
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
	for (const [width, height] of [[130, 40], [38, 12]]) {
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
	h.resize(32); const rows = draw(h, width), y = rows.findIndex((row) => row.includes("choose answer")), x = rows[y]?.indexOf("choose answer") ?? -1;
	assert.ok(x >= 0, rows.join("\n")); assert.doesNotMatch(rows[y], /┆/);
	assert.equal(rows[y - 1].trim(), "", "a blank row separates the learning reader from its actions");
	h.mouse({ type: "click", button: "left", x: x + 3, y, width });
	if (width === 80) { assert.match(h.text(), /Which Pi session/); await h.pick("Keep current session"); }
	await h.turn();
	assert.match(h.text(), /○ Only x changes/); assert.doesNotMatch(h.text(), /submit answer|KEY_/);
	assert.equal(e.step().check!.attempt, undefined); assert.equal(h.state.contracts.length, requests);
	h.click("Only x changes");
	await until(() => !!e.path()!.steps.find((item) => item.id === step)!.check!.attempt, "answer through the embedded modal control"); await h.turn();
	assert.equal(e.record().history.filter((item) => item.id.endsWith(":answer")).length, 1);
	assert.equal(e.path()!.steps.find((item) => item.id === step)!.check!.attempt!.correct, true); assert.match(h.text(), /KEY_RIGHT/); assert.deepEqual(h.errors, []);
});

test("Plan and Work rails fold and reopen without changing the viewed task or saved state", async (t) => {
	const h = await harness(t), before = h.snapshot(), owner = h.record().selectedContextId;
	h.resize(30);
	for (const [tab, panel] of [["w", "Interval"], ["p", "Chat"]]) {
		h.key(tab);
		const wide = draw(h, 130); bounded(wide, 130, 30);
		assert.match(wide.join("\n"), /Tasks/); assert.match(wide.join("\n"), new RegExp(panel, "i"));
		h.key("[");
		assert.ok(!draw(h, 130).some(row => row.split("┆")[0].includes("Tasks")), "the task list folds");
		h.key("["); assert.match(draw(h, 130).join("\n"), /Tasks/);
		h.key("]"); assert.ok(draw(h, 130).some(row => row.trimEnd().endsWith("]")), "the right panel leaves a reopen control");
		h.key("]"); assert.match(draw(h, 130).join("\n"), new RegExp(panel, "i"));
		const narrow = draw(h, 50); bounded(narrow, 50, 30);
		assert.match(narrow.join("\n"), /First/); assert.match(narrow.join("\n"), new RegExp(`${panel} \\]`));
	}
	assert.deepEqual(h.snapshot(), before); assert.equal(h.record().selectedContextId, owner); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("a goal-led Build Work goes straight to its conversation, with no Tasks list, stub, control or focus stop", async (t) => {
	const h = await harness(t, { seed: false });
	await h.edit((s) => s.createWork({ title: "Solo build" })); h.click("Solo build"); await h.turn();
	const before = h.snapshot(), session = h.session.sessionFile;
	for (const [width, height] of [[130, 40], [50, 20]]) {
		h.resize(height); const rows = draw(h, width), view = rows.join("\n"); bounded(rows, width, height);
		assert.match(view, /Solo build  Build Work · Model writes · no plan/); assert.match(view, /Write your first prompt to begin\./);
		assert.match(rows.find(row => row.includes("Work chat"))!, /Work chat.*Not started/);
		assert.doesNotMatch(view, /Tasks|begin this task|Choose task/, view);
		h.key("["); h.key(KEY.left); assert.equal(draw(h, width).join("\n"), view, `[ and ← find no list at ${width} columns`);
		assert.equal(h.state.contracts.length, 0);
	}
	h.key(KEY.esc); assert.match(h.text().split("\n")[0], /\[home\]/, "Back from the conversation returns Home in one step");
	assert.ok(h.text().split("\n").some((line) => line.includes("▌") && line.includes("Solo build")), "Home selects the Work you came from");
	assert.equal(h.session.sessionFile, session); assert.deepEqual(h.snapshot(), before); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("task browsing and keyboard focus stay separate from the session's saved task", async (t) => {
	const h = await harness(t), before = h.snapshot(), owner = h.record().selectedContextId;
	const rowOf = (id: string) => { const plain = h.draw(130).map(stripTerminalSequences), y = plain.findIndex((line) => new RegExp(`^[▌ ][○✓●◆▸!◌⠸] ${id} `).test(line)); return { status: plain[y + 1], plain: plain[y] }; };
	assert.match(rowOf("1").plain, /^▌/); assert.match(rowOf("1").status, /^▌  Not started/);
	// Moving focus to the centre keeps the same task, without leaving a keyboard cursor in the list.
	h.key(KEY.right); assert.match(h.text(), /┆ First [─━]+ /);
	assert.doesNotMatch(rowOf("1").plain, /^▌/); assert.doesNotMatch(rowOf("1").status, /^▌/);
	// A click anywhere on a row, including its status line, browses that task; arrows in the list do the same.
	const plain = h.draw(130).map(stripTerminalSequences), y = plain.findIndex((line) => line.includes("2 Second")) + 1;
	h.mouse({ type: "click", button: "left", x: 3, y }); assert.match(h.text(), /┆ Second [─━]+ Not started/, "the centre heading names the task beside its state");
	// Task info follows the row being browsed, not the session's task. It shows the description, not the implementation brief.
	h.key("t"); assert.match(h.text(), /Task info · 2/); assert.match(h.text(), /First paragraph\./); assert.match(h.text(), /Second paragraph\./);
	assert.doesNotMatch(h.text(), /Done when: stored/); h.click("Close"); assert.match(h.text(), /┆ Second [─━]+ /);
	h.key(KEY.left); h.key(KEY.up); assert.match(rowOf("1").plain, /^▌/); assert.match(h.text(), /┆ First [─━]+ /);
	h.click("Task info"); assert.match(h.text(), /Task info · 1/); h.key(KEY.esc); assert.match(h.text(), /┆ First [─━]+ /);
	assert.deepEqual(h.snapshot(), before, "browsing tasks changes nothing saved"); assert.equal(h.record().selectedContextId, owner);
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("navigation identifies the viewed Work, Plan and Home even in a short terminal", async (t) => {
	const h = await harness(t), before = h.snapshot();
	assert.match(h.text(), /Work → Task[\s\S]*Delivery A  Build Work · Model writes · from Plan Flow/);
	h.key("p"); assert.match(h.text(), /Plan → Task[\s\S]*Flow  Plan · 2 of 2 tasks accepted/);
	h.key("h"); assert.match(h.text(), /Home[\s\S]*Filter \[ name, goal or task/);
	h.resize(14); h.key("w"); assert.match(h.text(), /Work → Task[\s\S]*Delivery A  Build Work/);
	assert.deepEqual(h.snapshot(), before); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("both build drivers show the empty Interval beside the chat without reserving idle Activity rows", async (t) => {
	const h = await harness(t);
	for (const driver of ["model", "user"] as const) {
		await h.setSettings({ driver }); const before = h.snapshot();
		h.resize(40); const rows = draw(h, 130), view = rows.join("\n"), side = rows.map((row) => row.split("┆").at(-1) ?? "").join("\n");
		bounded(rows, 130, 40);
		assert.match(view, /┆ First [─━]+ /); assert.match(side, /Interval [─━]+\]/); assert.match(side, /No intervals yet/);
		assert.match(side, /Model · this interval[\s\S]*Changed files[\s\S]*No model file changes recorded\.[\s\S]*Cards \(0\)[\s\S]*No cards here\./, "both bands show, empty");
		assert.doesNotMatch(view, /review changes|view changes|see changes/i, "the panel replaces the old review actions");
		assert.match(view, /┆ First [─━]+ Not started/);
		assert.doesNotMatch(view, /╌╌ Activity|First: not started/);
		assert.deepEqual(h.snapshot(), before);
	}
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("learning opens the task without a setup row", async (t) => {
	const h = await harness(t);
	await h.edit((s) => s.updateWork({ workId: h.workId, revision: h.record().revision }, { profile: { ...h.record().profile, learning: { enabled: true, approach: "checked" } } }));
	const before = h.snapshot(); await h.pick("1 First");
	for (const width of [80, 130]) { const view = draw(h, width).join("\n"); assert.match(view, /start learning/); assert.doesNotMatch(view, /Learning setup/); }
	assert.deepEqual(h.snapshot(), before);
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

for (const current of [true, false]) test(`a task's learning switch is passive (${current ? "current" : "captured"} Work)`, async (t) => {
	const e = await learning(t, { outline: true, driver: "model", approach: "explain" }), { h } = e;
	// Preserve a previously disabled task: its Build footer can still resume Learning.
	await h.edit(s => s.setTaskFocus({ workId: e.id, revision: e.record().revision }, e.task!, "build")); await open(h, e.id);
	let other = "";
	if (!current) {
		await h.edit(async (s) => { other = (await s.createWork({ title: "Other Work" })).value.id; });
		await h.command(`/pair:start --session ${JSON.stringify({ id: other })}`);
		h.key("h"); await h.pick("Bindings");
	}
	const before = e.record(), count = h.state.contracts.length;
	assert.match(h.text(), /Interval/); assert.doesNotMatch(h.text(), /Which Pi session/);
	await h.pick("Turn learning on for this task", true);
	assert.match(h.text(), /start learning/); assert.equal(h.state.contracts.length, count);
	assert.equal(e.record().selectedContextId, before.selectedContextId); assert.deepEqual(e.record().history, before.history);
	assert.deepEqual(h.errors, []);
});

test("a Plan task's inline Accept stays in the centre, outside the page bar", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] });
	await h.command("/pair:start --start"); await h.pick("1  First");
	for (const [width, height] of [[200, 36], [90, 22], [130, 32]]) {
		h.resize(height); let rows = draw(h, width);
		// A short terminal scrolls the task to Accept without moving the page bar.
		for (let i = 0; i < 40 && !rows.some((row) => /show brief\s+accept/.test(row)); i++) { h.mouse({ type: "wheel", x: 30, y: 8, wheelDelta: 1, width }); rows = draw(h, width); }
		const view = rows.join("\n"); bounded(rows, width, height);
		const y = rows.findIndex((row) => /show brief\s+accept/.test(row)); assert.ok(y >= 0, view);
		const borders = edges(rows[y]); assert.equal(borders.length, 2, view);
		assert.ok(rows[y].indexOf("accept") > borders[0] && rows[y].indexOf("accept") < borders[1], view);
		assert.doesNotMatch(rows.at(-1)!, /┆|Accept|Activity/);
	}
	const rows = draw(h, 130), y = rows.findIndex((row) => /show brief\s+accept/.test(row)), x = rows[y].indexOf("accept");
	h.mouse({ type: "click", button: "left", x: x + 3, y });
	await until(() => !!h.plan().tasks[0].approved, "Plan acceptance through the inline action");
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("model interval scopes and the on-demand working-tree action stay bounded and read-only", async (t) => {
	const h = await harness(t), beforeText = Array.from({ length: 900 }, (_, i) => `row ${i}\n`).join("");
	h.write("a.txt", beforeText);
	await h.say("Insert fourteen lines", [call("read-layout", "read", { path: "a.txt" })], [call("write-layout", "write", { path: "a.txt", content: beforeText + "added\n".repeat(14) })],
		[call("report-layout", "pair_report", { status: "implemented", summary: "Inserted fourteen lines", checks: "Fixture only", commitMessage: "fix: insert lines", changes: [{ path: "a.txt", why: "Fourteen lines" }] })]);
	const record = structuredClone(h.record()), intervals = structuredClone(h.snapshot().reviews), turns = h.state.contracts.length;
	await h.changes(); assert.match(h.text(), /Model · this interval/); assert.match(h.text(), /\+14\s+−0/);
	h.key(KEY.enter); await h.turn(); assert.match(h.text(), /Review inline in Pair/); assert.match(h.text(), /PgUp\/PgDn[\s\S]*scroll/);
	assert.doesNotMatch(h.text(), /reconnect|first recorded version/i);
	const first = h.text(); h.key("\x1b[6~"); assert.notEqual(h.text(), first, "terminal diff scrolls without an editor");
	h.key(KEY.esc); h.key("g"); await until(() => h.text().includes("Working tree review unavailable"), "local non-Git review");
	for (const [width, height] of [[130, 40], [80, 24], [38, 12], [64, 22]]) {
		h.resize(height); const rows = draw(h, width); bounded(rows, width, height);
		assert.doesNotMatch(rows.join("\n"), /your edits|this Work's edits/i);
	}
	h.key(KEY.esc); await h.turn(); assert.deepEqual(h.record(), record); assert.deepEqual(h.snapshot().reviews, intervals);
	assert.equal(h.state.contracts.length, turns); assert.deepEqual(h.errors, []);
});

test("empty Home centers its only action row under borderless art, omitting art on tiny screens", async t => {
	const h = await harness(t, { seed: false }), before = structuredClone(h.snapshot());
	for (const [width, height] of [[38, 12], [38, 24], [64, 22], [80, 24], [100, 30], [200, 40]]) {
		h.resize(height); let rows = draw(h, width); bounded(rows, width, height);
		const view = rows.join("\n"); assert.match(view, /⇧P new Plan[\s\S]*⇧W new Work/); assert.doesNotMatch(view, /Find a first task|Filter \[/);
		assert.doesNotMatch(view, /Welcome to Pair|Pause motion|Resume motion|╭|╰/);
		assert.equal((view.match(/⇧P new Plan/g) ?? []).length, 1); assert.equal((view.match(/⇧W new Work/g) ?? []).length, 1);
		const question = rows.findIndex(row => row.includes("What would you like to work on?")); assert.ok(question >= 0);
		const caption = rows[question].trim(), left = rows[question].indexOf(caption);
		assert.ok(Math.abs(left - (width - caption.length) / 2) <= 0.5, "welcome centers in the whole viewport, not a narrower lane");
		if (height >= 22 && width <= 160) {
			const art = h.draw(width).slice(3, question); assert.ok(art.length > 0);
			for (const row of art) assert.equal(visibleWidth(row), width, "the borderless canvas uses the full viewport");
			assert.doesNotMatch(art.join(""), /\x1b\[48;/, "no painted art background");
		}
		assert.ok(rows.findIndex(row => row.includes("⇧W new Work")) > question);
		// A hit on the centered Work button still opens only the existing draft form.
		const y = rows.findLastIndex(row => row.includes("⇧W new Work"));
		h.mouse({ type: "click", button: "left", x: rows[y].indexOf("⇧W new Work") + 5, y, width, height });
		rows = draw(h, width); assert.match(rows.join("\n"), /New work/); h.key(KEY.esc); h.draw(width);
		assert.deepEqual(h.snapshot(), before); assert.equal(h.state.contracts.length, 0);
	}
	assert.deepEqual(h.errors, []);
});

test("the real Home plays the approved symbols without background queries, moving controls or hidden animation", async t => {
	let queries = 0;
	const h = await harness(t, { seed: false, extensions: [(pi) => { pi.on("session_start", (_event, ctx) => {
		const setWidget = ctx.ui.setWidget.bind(ctx.ui);
		ctx.ui.setWidget = (key, content, options) => {
			if (typeof content !== "function") return setWidget(key, content, options);
			if (key !== "pair-host") return setWidget(key, content, options);
			return setWidget(key, (tui, theme) => {
				tui.queryTerminalColors = () => { queries++; throw new Error("Home must not query terminal colors"); };
				return content(tui, theme);
			}, options);
		};
	}); }] });
	h.resize(30); const before = structuredClone(h.snapshot()), first = h.draw(100);
	const controls = first.findIndex(row => stripTerminalSequences(row).includes("⇧P new Plan")); assert.ok(controls >= 0);
	await new Promise(resolve => setTimeout(resolve, 600));
	const shown = h.draw(100), question = shown.findIndex(row => stripTerminalSequences(row).includes("What would you like")), canvas = shown.slice(3, question);
	bounded(shown, 100, 30); assert.equal(shown.findIndex(row => stripTerminalSequences(row).includes("⇧P new Plan")), controls);
	assert.match(canvas.join(""), /[⠂⠒⠲⠶⠷⠿⡿⣷⣿]/);
	const colors = new Set(canvas.join("").match(/\x1b\[38;(?:2;\d+;\d+;\d+|5;\d+)m/g));
	const expected = new Set(homePalette(h.theme).map(color => foregroundAnsi(color, h.theme.getColorMode())));
	assert.deepEqual(colors, expected, "the live dark Home spans its full palette in the terminal's color mode");
	assert.doesNotMatch(canvas.join(""), /\x1b\[48;/);
	h.key("+"); assert.match(draw(h, 100).join("\n"), /Help · Home/); await h.turn(); const quiet = h.state.renders;
	await new Promise(resolve => setTimeout(resolve, 100)); assert.equal(h.state.renders, quiet, "help stops decorative repaint requests");
	h.key(KEY.esc); const restored = h.draw(100);
	assert.deepEqual(restored.slice(3, question), canvas, "returning from help continues the same scene, not a new opening");
	for (const width of [80, 100, 200]) h.draw(width);
	assert.equal(queries, 0, "no color query during first paint, animation or resize");
	assert.deepEqual(h.snapshot(), before); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
	await h.runtime.dispose(); const renders = h.state.renders;
	await new Promise(resolve => setTimeout(resolve, 60)); assert.equal(h.state.renders, renders, "disposal stops animation requests");
});

for (const [width, height] of [[80, 24], [100, 30]]) test(`Plan keeps named tasks reachable before chat at ${width}×${height}`, async t => {
	const h = await harness(t, { place: "plan" }), saved = structuredClone(h.snapshot()); h.resize(height);
	const screen = () => draw(h, width).join("\n"), named = () => draw(h, width).map(row => row.split("┆")[0]).join("\n");
	assert.match(named(), /Tasks/); assert.match(named(), /1 First/); assert.match(named(), /2 Second/);
	h.key(KEY.down); assert.match(screen(), /Second/);
	h.key("["); assert.doesNotMatch(named(), /Tasks/); assert.doesNotMatch(named(), /1 First/);
	h.key("["); assert.match(named(), /1 First/); assert.match(named(), /2 Second/);
	if (width === 80) { assert.ok(draw(h, width).some(row => row.trimEnd().endsWith("]"))); h.key("]"); assert.match(screen(), /Plan chat/); h.key(KEY.esc); }
	for (const row of h.draw(width)) assert.equal(visibleWidth(row), width);
	assert.deepEqual(h.snapshot(), saved); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});
