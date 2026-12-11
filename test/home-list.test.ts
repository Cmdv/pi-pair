/** Home's list follows the rulebook's scene 5: one toolbar row, counted sections, a tree with bars and states, details, cues and a key hint. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { foregroundAnsi, stripTerminalSequences, visibleWidth, type Color } from "@earendil-works/pi-tui";
import { theme } from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
import type { Entry } from "../src/app/workspace/queries.ts";
import { homeDetails, homeFieldsStart, homeLibrary, homeShares } from "../src/view/components/library.ts";
import { HOME_HINT } from "../src/view/pages/home/page.ts";
import { welcomeHome } from "../src/view/pages/home/welcome.ts";
import { captureLibrary, pullRows, PULL_SECONDS } from "../src/view/pages/home/pull.ts";
import { advanceHomeMotion, homeFrameMs, homeArt, homePalette, mixedArt, OPENING_SECONDS } from "../src/view/pages/home/animation.ts";
import { Sheet } from "../src/view/components/sheet.ts";
import { painter } from "../src/view/theme/paint.ts";
import { paletteFor } from "../src/view/theme/palette.ts";
import type { Ctx, Nav } from "../src/view/shell/state.ts";
import { navigation, KEY } from "./fixtures/navigation.ts";
import { call, harness } from "./fixtures/shell.ts";
import { defaultProfile } from "../src/core/work/profile.ts";

type Home = Awaited<ReturnType<typeof navigation>>;
const SIZES = [[120, 40], [80, 30]] as const;
const plain = (h: Home["h"], width: number) => h.draw(width).map((line) => stripTerminalSequences(line).trimEnd());
/** The painted row whose plain text contains TEXT. */
const rowOf = (h: Home["h"], width: number, text: string) => { const row = h.draw(width).find((line) => stripTerminalSequences(line).includes(text)); assert.ok(row, text); return row; };
/** The foreground colour in force where TEXT starts in a painted row. */
function colourAt(row: string, text: string): string | undefined {
	const at = row.indexOf(text); assert.ok(at >= 0, `${text} in ${stripTerminalSequences(row)}`);
	let colour: string | undefined;
	for (const [code, params] of row.slice(0, at).matchAll(/\x1b\[([0-9;]*)m/g)) {
		if (params.startsWith("38;")) colour = code;
		else if (params === "39" || params === "0" || params === "") colour = undefined;
	}
	return colour;
}
async function home(t: Parameters<typeof navigation>[0], height: number) {
	const e = await navigation(t); e.h.key("h"); e.h.resize(height); return e;
}

for (const [width, height] of SIZES) {
	test(`the trail row keeps Home's keys wherever focus is, and drops them when they don't fit (${width}×${height})`, async (t) => {
		const { h } = await home(t, height), before = h.snapshot();
		const hint = () => { const row = plain(h, width)[2]; assert.match(row, /^ Home {2,}/); assert.ok(row.endsWith(HOME_HINT), `${row} ends with ${HOME_HINT}`); };
		// The list, a Plan's Works, Filter, View (closed and open), the page bar and Settings.
		hint(); for (const key of [KEY.down, KEY.right, "f", KEY.tab, KEY.enter]) { h.key(key); hint(); }
		h.key(KEY.esc); for (let i = 0; i < 7; i++) h.key(KEY.down);
		hint(); h.key("s"); hint(); h.key(KEY.esc);
		assert.equal(plain(h, 50)[2], " Home", "a hint that doesn't fit is left out");
		assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.snapshot(), before); assert.deepEqual(h.errors, []);
	});

	test(`one toolbar row, counted sections and a tree of bars and states (${width}×${height})`, async (t) => {
		const { h } = await home(t, height);
		const rows = plain(h, width), at = (text: string) => rows.findIndex((row) => row.includes(text));
		assert.equal(rows[3], "", "one blank row below the trail");
		assert.match(rows[4], /^ Filter \[ name, goal or task\s+\]\s+[ ▌]View \[ Everything\s+▾ \]$/);
		assert.equal(rows[5], "");
		assert.match(rows[6], /^ Plans  2 ─+$/); assert.equal(visibleWidth(rows[6]), width - 2, "the rule runs to the list's edge");
		assert.match(rows[at("Works without a plan")], /^ Works without a plan  2 ─+$/); assert.equal(rows[at("Works without a plan") - 1], "", "a blank row between sections");
		assert.ok(!rows.some((row) => /^ Finished  \d/.test(row)), "an empty section is left out");
		// Labels and headings start where the logo, trail and title do; row focus marks share that column.
		for (const [row, text] of [[2, "Home"], [4, "Filter"], [6, "Plans"], [at("Works without a plan"), "Works"]] as const) assert.equal(rows[row].indexOf(text), 1, text);
		assert.equal(rows[0].indexOf("█"), 1); assert.equal(rows.find((row) => row.includes("▌"))!.indexOf("▌"), 1);
		assert.match(rows[at("Finished work")], /├ Finished work/); assert.match(rows[at("Sketch beta")], /├ Sketch beta/); assert.match(rows[at("Sketch alpha")], /└ Sketch alpha/);
		assert.match(rows[at("Shimmer plugin")], /▾ Shimmer plugin\s+Plan\s+all 2 accepted\s+1 Work open\s+just now$/); assert.doesNotMatch(rows[at("Shimmer plugin")], /[█░]/, "100% has no bar");
		assert.match(rows[at("Unused plan")], /Unused plan\s+Plan\s+no tasks yet\s+No Work yet/);
		assert.match(rows[at("Sketch beta")], /Sketch beta\s+Learning\s+░{8} 0\/2\s+✓ Finished/);
		assert.match(rows[at("Study Work")], /Study Work\s+Build\s+no tasks yet\s+● Paused\s+just now$/);
		// Pi's own Work keeps [Current] beside its state; at 80 columns the state shortens first.
		assert.match(rows[at("Sketch alpha")], width >= 100 ? /░{8} 0\/2\s+● Paused {2}\[Current\]\s+just now$/ : /░{8} 0\/2\s+● Pa\S* {2}\[Current\] {2}just now$/);
		await h.edit((s) => s.setWorkTaskDone({ workId: h.workId, revision: h.record().revision }, "1", true));
		assert.match(plain(h, width).find((row) => row.includes("Sketch alpha"))!, /█{4}░{4} 1\/2/);
		for (const row of h.draw(width)) assert.equal(visibleWidth(row), width);
		assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
	});

	test(`View summarises what shows and Filter counts and marks matches (${width}×${height})`, async (t) => {
		const e = await home(t, height), { h } = e;
		const toolbar = () => plain(h, width)[4];
		// Leave only Plans and Learning on: Enter toggles in place, Esc closes.
		h.key("v"); for (const step of [1, 2, 1]) { for (let i = 0; i < step; i++) h.key(KEY.down); h.key(KEY.enter); } h.key(KEY.esc);
		assert.match(toolbar(), /View \[ Plans · Learning\s+▾ \]$/);
		h.key("v"); h.key(KEY.enter); h.key(KEY.down); h.key(KEY.down); h.key(KEY.enter); h.key(KEY.esc);
		assert.match(toolbar(), /View \[ Nothing\s+▾ \]$/); assert.ok(plain(h, width).some((row) => row === "    Nothing to show: View ▾ chooses what shows."));
		h.key("v"); for (let i = 0; i < 5; i++) { h.key(KEY.enter); h.key(KEY.down); } h.key(KEY.esc);
		assert.match(toolbar(), /View \[ Everything\s+▾ \]$/);
		e.search("sketch"); assert.match(toolbar(), /Filter \[ sketch\s+\] {2}3 shown/);
		const alpha = rowOf(h, width, "└ Sketch alpha"), mode = theme.getColorMode();
		assert.equal(colourAt(alpha, "Sketch"), foregroundAnsi(paletteFor(theme).control.focus, mode), "the match is marked in amber");
		assert.equal(colourAt(alpha, " alpha"), theme.getFgAnsi("text"), "the rest of the name keeps its colour");
		assert.equal(colourAt(rowOf(h, width, "Shimmer plugin"), "Shimmer plugin"), theme.getFgAnsi("muted"), "a parent kept for its Works is dimmed");
		e.search("Second"); assert.match(plain(h, width).find((row) => row.includes("Shimmer plugin"))!, /all 2 accepted\s+task Second/);
		e.search("flow"); assert.match(plain(h, width).find((row) => row.includes("Shimmer plugin"))!, /goal Do the flow\./);
		e.search("zzz"); assert.ok(plain(h, width).some((row) => row === "    Nothing matches “zzz”."));
		assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
	});

	test(`the focused row's details sit above the bar, with a blank row either side (${width}×${height})`, async (t) => {
		const { h } = await home(t, height);
		const details = () => {
			const rows = plain(h, width), bar = rows.findIndex((row) => /⇧P new Plan\s+⇧W new Work/.test(row));
			assert.equal(rows[bar - 1], "", "a blank row above the page bar"); assert.equal(rows[bar - 3], "", "a blank row below the list"); return rows[bar - 2];
		};
		h.key(KEY.down); assert.match(details(), /^ Shimmer plugin  Goal: Do the flow\.  Tasks: 2 of 2 accepted  Made \S/);
		h.key(KEY.right); assert.match(details(), /^ Finished work  Goal: Do the flow\.  Plan: Shimmer plugin  Tasks: First/);
		h.key(KEY.left); h.key(KEY.down); assert.match(details(), /^ Study Work  .*Steps 2 of 2$/);
		for (let i = 0; i < 3; i++) h.key(KEY.down);
		assert.equal(details(), "", "the page bar has no details");
		assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
	});

	test(`every section heading stays in view while a long section scrolls on its own (${width}×${height})`, async (t) => {
		const { h } = await home(t, height);
		await h.edit(async (s) => { for (let i = 0; i < 30; i++) await s.createWork({ title: `Extra ${i}` }); });
		const rows = () => plain(h, width), heading = (name: string) => rows().find((row) => row.startsWith(` ${name}  `)) ?? "";
		// The row under the last section, just above the details.
		const under = () => { const all = rows(); return all[all.findIndex((row) => /⇧P new Plan\s+⇧W new Work/.test(row)) - 3]; };
		const focused = () => rows().find((row) => row.includes("▌")) ?? "";
		assert.match(heading("Plans"), /^ Plans  2 ─+/); assert.match(heading("Works without a plan"), /^ Works without a plan  32 ─+$/);
		assert.match(under(), /↓ more$/); assert.doesNotMatch(rows().join("\n"), /Extra 0\b/, "the long section shows only its share");
		// Arrows walk every row, even ones out of view; the section shows the row they reach and both headings stay.
		for (let i = 0; i < 40; i++) h.key(KEY.down);
		h.key(KEY.up); assert.match(focused(), /Standalone 界/);
		assert.match(heading("Plans"), /^ Plans  2 /); assert.match(heading("Works without a plan"), /↑ more$/); assert.doesNotMatch(under(), /↓ more/);
		// The wheel scrolls the section under the pointer, and focus keeps to a row still showing.
		const y = h.draw(width).map((line) => stripTerminalSequences(line)).findIndex((line) => line.includes("Extra 3 "));
		h.mouse({ type: "wheel", x: 10, y, wheelDelta: -6 });
		assert.match(under(), /↓ more$/); assert.match(heading("Plans"), /^ Plans  2 /);
		assert.doesNotMatch(focused(), /Standalone/); assert.match(focused(), /Extra \d+|Study Work/);
		assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
	});
}

test("finishing a human-written standalone review distinguishes no task list from an empty Plan", async t => {
	const h = await harness(t, { seed: false });
	const work = await h.edit(async s => {
		await s.createPlan({ title: "Empty plan", goal: "Still planning" });
		return (await s.createWork({ title: "Standalone review", profile: { ...defaultProfile(), driver: "user", learning: { enabled: false, approach: "explain" } } })).value;
	});
	await h.command(`/pair:start --session ${JSON.stringify({ id: work.id, ready: true })}`); h.key(KEY.esc); h.key("w");
	h.write("a.txt", "example output\n");
	await h.say("Review my saved example", [call("read-example", "read", { path: "a.txt" })], [{ type: "text", text: "I read the saved example; it matches the expected output." }]);
	assert.equal(h.result("read-example").isError, false); assert.match(h.text(), /expected output/); const turns = h.state.contracts.length; h.key("f"); await h.turn(); assert.equal(h.snapshot().works[work.id].status, "finished");
	h.key("h"); const rows = plain(h, 120);
	assert.match(rows.find(row => row.includes("Standalone review"))!, /Build\s+no task list\s+✓ Finished/);
	assert.match(rows.find(row => row.includes("Empty plan"))!, /Plan\s+no tasks yet/);
	assert.equal(h.state.contracts.length, turns); assert.deepEqual(h.errors, []);
});

test("Tab visits Home's populated groups and controls while Filter keeps normal text input", async (t) => {
	const { h } = await home(t, 40);
	await h.edit(async (s) => {
		const work = (await s.createWork({ title: "Archived work" })).value;
		await s.updateWork({ workId: work.id, revision: work.revision }, { status: "finished" });
	});
	const before = h.snapshot(), file = h.session.sessionFile, toolbar = () => plain(h, 120)[4];
	const focused = (title: string) => assert.ok(plain(h, 120).some((row) => row.includes("▌") && row.includes(title)), `Focused ${title}`);
	h.key(KEY.up); assert.match(toolbar(), /^ Filter \[/); assert.doesNotMatch(toolbar(), /▌/, "the field's own focus shows; no ▌ beside it");
	h.key("s"); h.key("k"); assert.match(toolbar(), /Filter \[ sk\s+\] {2}3 shown/, "letters are typed, not page shortcuts");
	// Esc clears and keeps the cursor; Esc in an empty filter returns to the list.
	h.key(KEY.esc); assert.match(toolbar(), /Filter \[ name, goal or task/); h.key("x"); assert.match(toolbar(), /Filter \[ x\s+\]/);
	h.key(KEY.esc); h.key(KEY.esc); assert.match(plain(h, 120).find((row) => row.includes("▌")) ?? "", /Unused plan/);
	// A nested Work belongs to its Plan's section, not a separate Tab stop.
	h.key(KEY.down); h.key(KEY.right); focused("Finished work");
	h.key(KEY.tab); focused("Study Work");
	h.key(KEY.tab); focused("Archived work");
	h.key("\x1b[Z"); focused("Study Work");
	h.key("\x1b[Z"); focused("Unused plan");
	h.key(KEY.tab); focused("Study Work"); h.key(KEY.tab); focused("Archived work");
	// The page actions, Filter and View stay reachable after the last group.
	h.key(KEY.tab); h.key(KEY.tab); h.key("z"); assert.match(toolbar(), /Filter \[ z\s+\]/);
	h.key(KEY.tab); h.key(KEY.left); h.key("q"); assert.match(toolbar(), /Filter \[ zq\s+\]/);
	// With no matching groups, Tab skips the list without opening a form or item.
	h.key(KEY.tab); h.key(KEY.tab); h.key(KEY.tab); h.key("j"); assert.match(toolbar(), /Filter \[ zqj\s+\]/);
	// View-hidden groups are skipped too; Shift+Tab returns from the page actions.
	h.key(KEY.esc); h.key(KEY.enter); h.key("v"); h.key(KEY.down); h.key(KEY.enter);
	for (let i = 0; i < 3; i++) h.key(KEY.down);
	h.key(KEY.enter); h.key(KEY.esc);
	h.key(KEY.tab); focused("Unused plan"); h.key(KEY.tab); h.key("\x1b[Z"); focused("Unused plan");
	assert.equal(h.session.sessionFile, file); assert.equal(h.record().id, h.workId);
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.snapshot(), before); assert.deepEqual(h.errors, []);
});

test("Home's tree keys and Enter open the chosen item without sending anything", async (t) => {
	const { h } = await home(t, 40), before = h.snapshot(), file = h.session.sessionFile;
	h.key(KEY.down); h.key(KEY.right); h.key(KEY.down); h.key(KEY.enter); await h.turn();
	assert.match(plain(h, 120)[2], /^ Work/); assert.match(h.text(120), /Sketch beta/);
	for (let i = 0; i < 4 && !plain(h, 120)[0].includes("[home]"); i++) h.key(KEY.esc);
	assert.match(h.text(120), /▌├ Sketch beta/, "Back returns to the row that opened it");
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.snapshot(), before); assert.equal(h.session.sessionFile, file); assert.deepEqual(h.errors, []);
});

const item = (id: string, fields: Partial<Entry> = {}): Entry => ({ id, kind: "work", title: id, created: new Date().toISOString(), changed: new Date().toISOString(), open: true, note: "", onPlan: false, sessions: [], status: "open", ...fields });
function context(width: number, appearance: "dark" | "light", live?: string) {
	initTheme(appearance);
	return { p: painter(theme, true), t: theme, w: width, ctx: { cwd: process.cwd() }, s: { place: "home", sel: {}, filters: {}, modalSel: 0 }, shell: { subject: "current", label: () => live } } as unknown as Ctx;
}

for (const appearance of ["dark", "light"] as const) test(`Home rows use the rulebook's kinds, bars and state colours (${appearance})`, () => {
	try {
		const c = context(120, appearance, "Running"), palette = paletteFor(theme), mode = theme.getColorMode(), fg = (color: Color) => foregroundAnsi(color, mode), pi = (tone: Parameters<typeof theme.getFgAnsi>[0]) => theme.getFgAnsi(tone);
		const all = [
			item("todo", { kind: "plan", title: "Todo plan", taskTotal: 3, acceptedTotal: 1 }), item("empty", { kind: "plan", title: "Empty plan" }),
			item("open", { kind: "plan", title: "Open plan", taskTotal: 2, acceptedTotal: 2 }), item("closed", { kind: "plan", title: "Closed plan", open: false }),
			item("current", { title: "Live work", planId: "open", onPlan: true, learning: true, taskTotal: 4, doneTotal: 1 }),
			item("waiting", { title: "Waiting work", taskTotal: 2, doneTotal: 2 }), item("done", { title: "Done work", open: false, status: "finished" }),
		];
		const sheet = homeLibrary(c, {} as Nav, all, 120), row = (text: string) => sheet.lines.find((line) => stripTerminalSequences(line).includes(text))!;
		for (const rect of sheet.rects) assert.equal(visibleWidth(sheet.lines[rect.y]), 120);
		assert.match(stripTerminalSequences(sheet.lines.join("\n")), /^ Plans {2}3 ─+$[\s\S]*^ Works without a plan {2}1 ─+$[\s\S]*^ Finished {2}2 ─+$/m);
		// Kind column.
		assert.equal(colourAt(row("Todo plan"), "Plan"), fg(palette.pages.plans)); assert.equal(colourAt(row("Live work"), "Learning"), fg(palette.pages.learning));
		assert.equal(colourAt(row("Waiting work"), "Build"), pi("muted"));
		// Bars only below 100%, in the item's colour, with a muted count.
		assert.match(stripTerminalSequences(row("Todo plan")), /███░░░░░ 1\/3/); assert.equal(colourAt(row("Todo plan"), "███"), fg(palette.pages.plans));
		assert.match(stripTerminalSequences(row("Live work")), /██░░░░░░ 1\/4/); assert.equal(colourAt(row("Live work"), "██"), fg(palette.pages.learning));
		assert.equal(colourAt(row("Live work"), "░"), pi("borderMuted")); assert.equal(colourAt(row("Live work"), "1/4"), pi("muted"));
		assert.equal(colourAt(row("Open plan"), "all 2 accepted"), pi("dim")); assert.equal(colourAt(row("Waiting work"), "all 2 done"), pi("dim")); assert.equal(colourAt(row("Empty plan"), "no tasks yet"), pi("dim"));
		for (const name of ["Open plan", "Waiting work", "Empty plan"]) assert.doesNotMatch(stripTerminalSequences(row(name)), /[█░]/);
		// Plan states.
		assert.equal(colourAt(row("Todo plan"), "2 to accept"), pi("warning")); assert.equal(colourAt(row("Empty plan"), "No Work yet"), pi("dim"));
		assert.equal(colourAt(row("Open plan"), "1 Work open"), pi("muted"));
		// Finished keeps a quiet word beside a green tick.
		for (const name of ["Closed plan", "Done work"]) { assert.equal(colourAt(row(name), "✓"), pi("success"), name); assert.equal(colourAt(row(name), "Finished"), pi("dim"), name); }
		// A stale session pointer (e.g. another instance finished the item) must not put Current back on an archived row.
		for (const kind of ["work", "plan"] as const) {
			const closed = homeLibrary(c, {} as Nav, [item("current", { kind, open: false })], 120);
			assert.doesNotMatch(stripTerminalSequences(closed.lines.join("\n")), /\[Current\]/);
		}
		// Pi's own Work shows its live state, in the task rows' words and colours, beside [Current]; other open Works are paused.
		assert.equal(colourAt(row("Live work"), "Running"), fg(palette.pages.work)); assert.equal(colourAt(row("Live work"), "[Current]"), pi("accent"));
		assert.equal(colourAt(row("Waiting work"), "● Paused"), fg(palette.paused), "Paused is a dim yellow, apart from white names and amber states");
		assert.notEqual(fg(palette.paused), fg(palette.control.focus));
		assert.doesNotMatch(stripTerminalSequences(sheet.lines.join("\n")), /Current[^\n]*\n[^\n]*Current/, "only Pi's own Work is Current");
		const review = homeLibrary(context(120, appearance, "Ready for review"), {} as Nav, [item("current", { title: "Live work" })], 120).lines.find((line) => line.includes("Live work"))!;
		assert.equal(colourAt(review, "◆ Ready for review"), fg(palette.control.focus), "Ready for review is amber, apart from [Current]");
		// Capture the painted fields, not labels guessed from their text. Starting motion drops backgrounds and focus styling.
		const picked = [row("Todo plan"), row("Waiting work"), row("Live work"), row("Done work"), review];
		const ring = homePalette(c.t)[2], pull = captureLibrary(picked, 120, 24,
			{ theme: c.t, ring, fields: new Map(picked.map((_, y) => [y, homeFieldsStart(120)])) });
		const moving = pullRows(pull, 0.000001, 2), muted = fg(c.t.colors.muted);
		for (const [y, tokens] of [[0, ["Plan", "2 to accept"]], [1, ["● Paused"]], [2, ["Learning", "Running", "[Current]"]], [3, ["✓"]], [4, ["◆ Ready for review"]]] as const) {
			for (const token of tokens) assert.equal(colourAt(moving[y], token), colourAt(picked[y], token), token);
		}
		for (const token of ["Live work", "██", "░", "1/4"]) assert.equal(colourAt(moving[2], token), muted);
		assert.doesNotMatch(moving.join(""), /\x1b\[(?:48;|49m|1m)/);
		const paused = pull.cells.find(cell => cell.y === 1 && cell.glyph === "●")!;
		const dot = (u: number) => {
			const phase = u * paused.drag / (1 - u + u * paused.drag);
			return pullRows({ ...pull, cells: [paused] }, (paused.start + phase / paused.rate) * PULL_SECONDS, 2).join("");
		};
		assert.equal(colourAt(dot(0.6), "·"), fg(palette.paused));
		assert.notEqual(colourAt(dot(0.85), "."), fg(palette.paused));
		assert.equal(colourAt(dot(1), "."), fg(ring));
		// Details: a Plan's goal, accepted tasks and date; a Work's goal, Plan, tasks and steps.
		assert.match(stripTerminalSequences(homeDetails(c, item("p", { kind: "plan", title: "Open plan", goal: "Ship it", taskTotal: 2, acceptedTotal: 1 }), 120)), /^ Open plan {2}Goal: Ship it {2}Tasks: 1 of 2 accepted {2}Made \S/);
		assert.equal(stripTerminalSequences(homeDetails(c, item("w", { title: "Lesson work", goal: "Learn it", planTitle: "Open plan", taskNames: ["A", "B"], steps: { done: 2, total: 6 } }), 120)).trimEnd(), " Lesson work  Goal: Learn it  Plan: Open plan  Tasks: A, B  Steps 2 of 6");
	} finally { initTheme("dark"); }
});

test("sections share the height in proportion to their length, at least three rows each", () => {
	assert.deepEqual(homeShares([5, 2], 20), [5, 2], "sections that fit take what they need");
	assert.deepEqual(homeShares([5, 32], 27), [3, 24]);
	assert.deepEqual(homeShares([25, 4, 7], 20), [14, 3, 3]);
	assert.deepEqual(homeShares([10, 2, 3], 12), [7, 2, 3], "a short section keeps all its rows; the longest gives rows back");
	assert.deepEqual(homeShares([10, 10], 2), [3, 3], "below the minimums the page scrolls as a whole");
});

for (const [width, height] of [[80, 24], [100, 30]]) test(`empty Home focuses New plan beside the symbol animation without sending anything (${width}×${height})`, async t => {
	const h = await harness(t, { seed: false }); h.resize(height);
	const screen = () => h.draw(width).map(stripTerminalSequences).join("\n");
	assert.match(screen(), /What would you like to work on\?/); assert.doesNotMatch(screen(), /Welcome to Pair|Pause motion|Resume motion|╭|╰/);
	assert.equal((screen().match(/⇧P new Plan/g) ?? []).length, 1); assert.equal((screen().match(/⇧W new Work/g) ?? []).length, 1);
	assert.match(screen(), /Plan to decide; Work to start/); assert.match(screen(), /Pi chat is separate/);
	assert.doesNotMatch(screen(), /Find a first task|Filter \[/); assert.match(screen(), /▏⇧P new Plan/);
	const action = h.draw(width).find(row => stripTerminalSequences(row).includes("▏⇧P new Plan"))!;
	assert.equal(colourAt(action, "⇧P"), colourAt(painter(h.theme, true).fg("key", "⇧P"), "⇧P"));
	for (const row of h.draw(width)) assert.equal(visibleWidth(row), width);
	h.key(KEY.right); assert.match(screen(), /▏⇧W new Work/);
	h.key(KEY.tab); assert.match(screen(), /▏⇧P new Plan/);
	h.key(KEY.right); h.key("\x1b[Z"); assert.match(screen(), /▏⇧P new Plan/);
	h.key(KEY.enter);
	assert.match(screen(), /New plan/); assert.match(screen(), /create plan/);
	assert.doesNotMatch(screen(), /Suggest a few|Getting started/); assert.equal(Object.keys(h.snapshot()?.plans ?? {}).length, 0);
	h.key(KEY.esc); assert.match(screen(), /Plan to decide/); h.key("W"); assert.match(screen(), /New work/);
	h.key(KEY.esc); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
	await h.edit(storage => storage.createPlan({ title: "Existing", goal: "Keep the ordinary list" }));
	screen(); h.key("f"); h.key("+sPW"); assert.match(screen(), /Filter \[ \+sPW/);
	assert.match(screen(), /Nothing matches/); assert.doesNotMatch(screen(), /Plan to decide|Find a first task/);
});

test("library glyphs scatter along independent paths into the ring; wide glyphs keep their cell positions", () => {
	const rows = ["界 A", "", "", "", "         abcde"], pull = captureLibrary(rows, 20, 10);
	assert.equal(pull.cells.find(cell => cell.glyph === "A")?.x, 3);
	assert.deepEqual(pullRows(pull, 0, 2), rows);
	const middle = pullRows(pull, 0.25, 2); assert.notDeepEqual(middle, rows);
	assert.ok(middle.every(line => visibleWidth(line) <= pull.width));
	assert.deepEqual(pullRows(pull, PULL_SECONDS, 2), ["", "", "          .", "", ""]);

	// A row entirely left of the ring must split above AND below it. Rotating the row
	// as one object can move it to one side, but cannot produce this breakup.
	const source = Array<string>(19).fill(""); source[9] = "  ABCDEFGHIJKLMNOPQRSTUVWXYZ";
	const flight = captureLibrary(source, 80, 19), scattered = pullRows(flight, 0.18, 9);
	assert.ok(scattered.slice(0, 9).some(line => line.trim()) && scattered.slice(10).some(line => line.trim()));
	assert.deepEqual(pullRows(captureLibrary(source, 80, 19), 0.18, 9), scattered, "the same frame doesn't flicker");
	// Give every glyph the same straight path and sample halfway through its OWN flight.
	// Merely staggering starts and arrivals would still put all of them in the same cell.
	const halfway = flight.cells.map(cell => {
		const single = { ...flight, cells: [{ ...cell, x: 0, y: 9, bend: 0, kickX: 0, kickY: 0 }] };
		return pullRows(single, (cell.start + 0.5 / cell.rate) * PULL_SECONDS, 9)[9].search(/\S/);
	});
	assert.ok(Math.max(...halfway) - Math.min(...halfway) > 15, "some glyphs linger while others rush ahead");
	assert.deepEqual(pullRows(flight, PULL_SECONDS, 9).map(line => line.trim()).filter(Boolean), ["."]);
});

for (const [width, height] of [[80, 24], [100, 30]]) test(`Welcome returns to the same filtered, scrolled Home (${width}×${height})`, async t => {
	const { h } = await home(t, height);
	await h.edit(async store => { for (let n = 0; n < 30; n++) await store.createWork({ title: `Extra ${n}` }); });
	const rows = () => plain(h, width), click = (label: string) => {
		const lines = rows(), y = lines.findIndex(line => line.includes(label)); assert.ok(y >= 0, label);
		h.mouse({ type: "click", x: lines[y].indexOf(label) + 2, y, button: "left", width, height });
	};
	const saved = h.snapshot(), session = h.session.sessionFile;
	rows(); h.key("f"); h.key("*"); assert.match(rows().join("\n"), /Filter \[ \*/);
	h.key(KEY.esc); h.key("Extra"); h.key(KEY.enter); for (let i = 0; i < 23; i++) h.key(KEY.down);
	const before = rows(); assert.match(before.join("\n"), /↑ more/);
	click("* welcome"); const start = rows();
	assert.deepEqual(start, before, "the entire library including the Welcome label starts exactly where it was painted");
	click("new Work"); assert.match(rows().at(-1)!, /\* welcome\s+\+ help/, "a photographed button is not a click target");
	h.key("*"); assert.deepEqual(rows(), before, "instant return even during the pull");
	const footer = h.draw(width).at(-1)!, labelInk = colourAt(footer, "welcome"), keyInk = colourAt(footer, "*"), helpInk = colourAt(footer, "help");
	const trail = () => h.draw(width)[2], original = trail(), hintInk = colourAt(original, HOME_HINT);
	h.key("*"); rows();
	const shades = new Set<string | undefined>(), paused = foregroundAnsi(paletteFor(h.theme).paused, h.theme.getColorMode());
	const actionY = before.findIndex(line => line.includes("⇧P new Plan")), detailY = before.findLastIndex((line, y) => y < actionY && !!line.trim());
	assert.match(before[detailY], /Extra \d+/);
	let keptAccent = false, pulledFooter = false, fadedWelcome = false;
	for (let n = 0; n < 100; n++) {
		const frame = h.draw(width), row = frame[2], barRow = frame.at(-1)!;
		assert.equal(colourAt(row, "Home"), colourAt(original, "Home"));
		assert.doesNotMatch(stripTerminalSequences(barRow), /\* Browse/);
		assert.equal(colourAt(barRow, "help"), helpInk);
		if (barRow.includes("welcome")) {
			assert.equal(stripTerminalSequences(barRow).indexOf("* welcome"), before.at(-1)!.indexOf("* welcome"));
			fadedWelcome ||= colourAt(barRow, "welcome") !== labelInk && colourAt(barRow, "*") !== keyInk;
		}
		if (row.includes(HOME_HINT) && colourAt(row, HOME_HINT) !== hintInk) {
			keptAccent ||= frame.slice(4, -2).some(line => line.includes(paused));
			const bar = stripTerminalSequences(frame[actionY]);
			pulledFooter ||= bar.includes("* welcome") && !bar.includes("new Plan") && !bar.includes("new Work")
				&& stripTerminalSequences(frame[detailY]).trimEnd() !== before[detailY];
		}
		if (row.includes(HOME_HINT)) shades.add(colourAt(row, HOME_HINT));
		else if (rows().some(line => line.includes("browse plans & works"))) break;
		await new Promise(resolve => setTimeout(resolve, 20));
	}
	assert.ok(fadedWelcome, "Welcome and its mnemonic fade without relabelling the footer button");
	assert.doesNotMatch(rows().at(-1)!, /\* welcome/);
	assert.ok(pulledFooter, "the details and both action labels break up before the library disappears");
	assert.ok(keptAccent, "visible paused rows retain their colour while the list is moving");
	assert.ok([...shades].some(ink => ink && ink !== hintInk), "hint fades before disappearing");
	assert.equal(stripTerminalSequences(trail()).trim(), "Home");
	const welcome = rows(); assert.match(welcome.join("\n"), /What would you like to work on\?/); assert.doesNotMatch(welcome.join("\n"), /Filter \[|Extra \d/);
	click("browse plans & works"); assert.deepEqual(rows(), before); assert.equal(colourAt(trail(), HOME_HINT), hintInk);
	assert.deepEqual(h.snapshot(), saved); assert.equal(h.session.sessionFile, session); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("borderless welcome centers one Plan/Work action group directly below the animation", () => {
	try {
		for (const appearance of ["dark", "light"] as const) for (const [width, height] of [[36, 8], [46, 11], [78, 19], [98, 25], [158, 45]]) for (const projectRows of [0, 3]) {
			const c = { ...context(width, appearance), h: height }, sheet = new Sheet(), actions: string[] = [];
			if (projectRows) sheet.add([" Project: example", " Choose project ▾", ""]);
			const nav = { newPlan: () => { actions.push("plan"); }, startWork: () => actions.push("work") } as unknown as Nav;
			const welcome = welcomeHome(c, nav, sheet), rows = welcome.lines.map(stripTerminalSequences);
			assert.equal(welcome.fixed, undefined); assert.equal(welcome.hint, undefined); assert.equal(welcome.fullWidth, true);
			assert.equal(c.s.sel.home, "a:New plan");
			assert.ok(welcome.lines.every(row => visibleWidth(row) <= width));
			assert.doesNotMatch(rows.join("\n"), /Find a first task|Welcome to Pair|Pause motion|Resume motion|╭|╰/);
			for (const row of rows.filter(row => /What would you|Plan to decide/.test(row))) {
				const left = row.length - row.trimStart().length; assert.ok(Math.abs(left - (width - row.trim().length) / 2) <= 0.5);
			}
			assert.match(rows.join("\n"), /⇧P new Plan[\s\S]*⇧W new Work/); assert.match(rows.join("\n"), /Pi chat is separate/);
			const plan = welcome.rects.find(rect => rect.id === "a:New plan")!, work = welcome.rects.find(rect => rect.id === "a:New work")!;
			assert.ok(Math.abs((plan.x + work.x + work.w) / 2 - width / 2) <= 0.5, "button group is centered");
			assert.ok(plan.y > rows.findIndex(row => row.includes("Plan to decide")), "actions follow the centered introduction");
			assert.equal(colourAt(welcome.lines[plan.y], "⇧P"), foregroundAnsi(paletteFor(c.t).key, c.t.getColorMode()));
			assert.equal(colourAt(welcome.lines[work.y], "⇧W"), foregroundAnsi(paletteFor(c.t).key, c.t.getColorMode()));
			for (const rect of [plan, work]) { assert.ok(rect.x >= 0 && rect.x + rect.w <= width && rect.h === 1); rect.act!(); }
			assert.deepEqual(actions, ["plan", "work"]);
		}
	} finally { initTheme("dark"); }
});

test("welcome uses the approved symbols, one continuous clock and foreground-only bounded frames", () => {
	const c = { ...context(100, "dark"), h: 30 }, s = c.s, activity = s.frame;
	const initial = homeArt(c, 95, 18); assert.equal(s.homeMotion!.visible, true);
	assert.equal(s.homeMotion!.time, 2); assert.equal(s.homeMotion!.opening, 0);
	assert.deepEqual(initial, homeArt(c, 95, 18)); assert.equal(initial.map(stripTerminalSequences).join("").trim(), "");
	assert.equal(homeFrameMs(s), 25);
	assert.equal(advanceHomeMotion(s, 25, true), true); assert.equal(s.homeMotion!.time, 2.025); assert.equal(s.homeMotion!.opening, 0.025);
	assert.notDeepEqual(homeArt(c, 95, 18), initial, "scene time is not rounded into a second frame bucket");
	s.homeMotion!.opening = 1.45;
	assert.equal(homeFrameMs(s), 50);
	assert.deepEqual(homeArt(c, 95, 18).map(stripTerminalSequences), mixedArt(95, 18, s.homeMotion!.time).map(stripTerminalSequences));
	assert.deepEqual(mixedArt(95, 18, 2), mixedArt(95, 18, 10), "the settled loop stays seamless");
	const stop = (change: Partial<typeof s> = {}, foreground = true) => {
		const copy = { ...s, ...change, homeMotion: { ...s.homeMotion! } }, before = { ...s.homeMotion! };
		assert.equal(advanceHomeMotion(copy, 1000, foreground), false); assert.deepEqual(copy.homeMotion, before);
	};
	stop({}, false); stop({ prompt: true }); stop({ place: "talk" });
	stop({ modal: { kind: "choice", title: "Dialog", text: "", options: [] } });
	stop({ error: { text: "Error", prompt: false, top: 0, end: 0 } });
	stop({ help: {} as NonNullable<typeof s.help> });
	stop({ previewProject: { projectId: "other", entryId: "plan", kind: "plan" } });
	s.homeMotion!.visible = false; stop(); s.homeMotion!.visible = true;
	const before = s.homeMotion!.time; advanceHomeMotion(s, 10000, true);
	assert.ok(Math.abs(s.homeMotion!.time - before - 0.2) < 1e-9, "long interruptions are bounded");
	assert.equal(s.frame, activity, "decoration never manufactures request activity");
	const large = homeArt(c, 300, 60); assert.equal(large.length, 32); assert.ok(large.every(row => visibleWidth(row) === 300));
	assert.ok(large.every(row => row.startsWith(" ".repeat(70)) && stripTerminalSequences(row).endsWith(" ".repeat(70))));
	assert.doesNotMatch(large.join(""), /\x1b\[(?:48;|49m)|\x1b\]11;/, "no background fills, fades or detection");
	const terminal = new Proxy(c.t, { get(target, key) { if (key === "getColorMode") return () => "256color"; const value = Reflect.get(target, key, target); return typeof value === "function" ? value.bind(target) : value; } });
	const limited = homeArt({ ...c, t: terminal }, 60, 8).join("\n");
	assert.doesNotMatch(limited, /\x1b\[(?:38|48);2;/); assert.match(limited, /\x1b\[38;5;/);
	assert.deepEqual(homeArt(c, 95, 2), []); assert.equal(s.homeMotion!.visible, false);
});

test("dark Home separates teal shadows and white highlights without changing the warm light scene or motion", () => {
	try {
		const c = context(100, "dark"); homeArt(c, 100, 20);
		c.s.homeMotion!.time = 2.113; c.s.homeMotion!.opening = 1.45;
		const motion = { ...c.s.homeMotion! }, warm = mixedArt(100, 20, motion.time);
		let mode: ReturnType<Ctx["t"]["getColorMode"]> = "truecolor";
		const live = new Proxy(c.t, { get(target, key) {
			if (key === "getColorMode") return () => mode;
			const value = Reflect.get(target, key, target); return typeof value === "function" ? value.bind(target) : value;
		} });
		const draw = () => homeArt({ ...c, t: live }, 100, 20);
		const dark = draw(), rgb = new Set(dark.join("").match(/\x1b\[38;2;\d+;\d+;\d+m/g));
		assert.equal(rgb.size, 6);
		assert.ok(rgb.has("\x1b[38;2;16;84;96m") && rgb.has("\x1b[38;2;20;187;192m") && rgb.has("\x1b[38;2;245;255;253m"), "deep teal, bright teal and white highlights are all visible");
		mode = "256color";
		const limited = draw(); assert.doesNotMatch(limited.join(""), /\x1b\[38;2;/);
		assert.equal(new Set(limited.join("").match(/\x1b\[38;5;\d+m/g)).size, 6, "all six shades remain distinct in a 256-color terminal");
		assert.deepEqual(limited.map(stripTerminalSequences), warm.map(stripTerminalSequences));
		mode = "truecolor"; initTheme("light"); assert.deepEqual(draw(), warm, "light themes keep the exact approved warm palette");
		initTheme("dark"); assert.deepEqual(draw(), dark, "live appearance changes invalidate the palette without restarting the opening");
		assert.deepEqual(dark.map(stripTerminalSequences), warm.map(stripTerminalSequences));
		assert.deepEqual(c.s.homeMotion, motion); assert.doesNotMatch(dark.join(""), /\x1b\[(?:48;|49m)|\x1b\]11;/);
	} finally { initTheme("dark"); }
});

test("the short opening has no final-frame snap, preserves the quiet beat and keeps the largest stripe continuous", () => {
	assert.equal(OPENING_SECONDS, 0.45);
	for (const [width, rows] of [[80, 13], [100, 20], [160, 32], [159, 31]]) {
		const end = mixedArt(width, rows, 2, OPENING_SECONDS);
		assert.deepEqual(mixedArt(width, rows, 2, OPENING_SECONDS - 0.025), end);
		assert.deepEqual(mixedArt(width, rows, 2, OPENING_SECONDS - 1e-6), end);
		assert.deepEqual(mixedArt(width, rows, 2, OPENING_SECONDS + 0.4), end, "infall waits until after the reveal and quiet beat");
		for (let i = 0; i <= 18; i++) assert.deepEqual(mixedArt(width, rows, 2, i * 0.025), mixedArt(width, rows, 2, i * 0.025), "stable rounding never adds temporal noise");
	}
	for (let i = 0; i < 32; i++) {
		const lines = mixedArt(160, 32, i / 4, undefined, true), stripe = lines.find(line => /[-=]/.test(line))!;
		assert.equal(stripe.match(/[-=]+/g)!.length, 1); assert.equal(stripe.match(/[-=]+/)![0].length, 128);
		assert.deepEqual(lines, mixedArt(160, 32, i / 4 + 8, undefined, true));
	}
});

test("welcome controls are usable throughout the one-shot opening without moving or restarting it", () => {
	const actions: string[] = [], c = { ...context(100, "dark"), h: 30 };
	const nav = { newPlan: () => actions.push("plan"), startWork: () => actions.push("work") } as unknown as Nav;
	homeArt({ ...c, visibleFrame: false }, 100, 12);
	assert.equal(c.s.homeMotion!.visible, false); assert.equal(advanceHomeMotion(c.s, 50, true), false);
	const first = welcomeHome(c, nav, new Sheet()), plan = first.rects.find(rect => rect.id === "a:New plan")!;
	plan.act!(); assert.deepEqual(actions, ["plan"]);
	assert.equal(c.s.homeMotion!.opening, 0);
	for (let i = 0; i < 29; i++) advanceHomeMotion(c.s, 50, true);
	assert.equal(c.s.homeMotion!.opening, 1.45);
	const shown = welcomeHome(c, nav, new Sheet());
	assert.equal(shown.lines.length, first.lines.length); assert.equal(shown.rects.find(rect => rect.id === "a:New plan")!.y, plan.y);
	assert.equal(c.s.homeMotion!.opening, 1.45, "repaint and resize do not replay the opening");
	const art = shown.lines.slice(0, shown.lines.findIndex(line => stripTerminalSequences(line).includes("What would you like"))).join("");
	assert.match(art, /[⠂⠒⠲⠶⠷⠿⡿⣷⣿]/); assert.doesNotMatch(art, /\x1b\[48;/, "the canvas, not the action buttons, is background-free");
});

test("Home dialogs dim the frozen artwork and closing restores the same frame", () => {
	try {
		for (const appearance of ["dark", "light"] as const) {
			const c = { ...context(100, appearance), h: 30 };
			const canvas = () => {
				const { lines } = welcomeHome(c, {} as Nav, new Sheet());
				return lines.slice(0, lines.findIndex(line => stripTerminalSequences(line).includes("What would you like")));
			};
			canvas(); c.s.homeMotion!.opening = 1.45;
			const full = canvas(); assert.match(full.join(""), /[⠿⡿⣷⣿]/);
			c.s.modal = { kind: "choice", title: "Dialog", text: "", options: [] };
			assert.equal(advanceHomeMotion(c.s, 100, true), false);
			const muted = canvas(); assert.notDeepEqual(muted, full);
			assert.deepEqual(muted, full.map(line => c.t.fg("dim", stripTerminalSequences(line))));
			c.s.modal = undefined; assert.deepEqual(canvas(), full);
		}
	} finally { initTheme("dark"); }
});

test("fresh interactive Pi advertises Pair without taking over native chat", async t => {
	const h = await harness(t, { seed: false, pairOn: false });
	assert.equal(h.shown(), false); assert.equal(h.key(KEY.focus), false);
	assert.equal(h.notices.filter(text => text.startsWith("Pair available:")).length, 1);
	assert.match(h.notices[0], /\/pair:start.*Plan to decide; Work to start.*Pi chat stays separate/);
	await h.say("Ordinary Pi", [{ type: "text", text: "Native reply" }]); assert.equal(h.state.contracts.length, 0);
	await h.runtime.newSession(); assert.equal(h.notices.filter(text => text.startsWith("Pair available:")).length, 2);
	assert.equal(h.shown(), false); assert.deepEqual(h.errors, []);
});
