/** Home's list follows the rulebook's scene 5: one toolbar row, counted sections, a tree with bars and states, details, cues and a key hint. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { foregroundAnsi, stripTerminalSequences, visibleWidth, type Color } from "@earendil-works/pi-tui";
import { theme } from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
import type { Entry } from "../src/app/workspace/queries.ts";
import { homeDetails, homeLibrary, homeShares } from "../src/view/components/library.ts";
import { HOME_HINT } from "../src/view/pages/home/page.ts";
import { painter } from "../src/view/theme/paint.ts";
import { paletteFor } from "../src/view/theme/palette.ts";
import type { Ctx, Nav } from "../src/view/shell/state.ts";
import { navigation, KEY } from "./fixtures/navigation.ts";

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
			const rows = plain(h, width), bar = rows.findIndex((row) => /⇧P New plan\s+⇧W New work/.test(row));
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
		const under = () => { const all = rows(); return all[all.findIndex((row) => /⇧P New plan\s+⇧W New work/.test(row)) - 3]; };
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
	for (let i = 0; i < 4 && !plain(h, 120)[0].includes("[Home]"); i++) h.key(KEY.esc);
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
		// Pi's own Work shows its live state, in the task rows' words and colours, beside [Current]; other open Works are paused.
		assert.equal(colourAt(row("Live work"), "Running"), fg(palette.pages.work)); assert.equal(colourAt(row("Live work"), "[Current]"), pi("accent"));
		assert.equal(colourAt(row("Waiting work"), "● Paused"), fg(palette.paused), "Paused is a dim yellow, apart from white names and amber states");
		assert.notEqual(fg(palette.paused), fg(palette.control.focus));
		assert.doesNotMatch(stripTerminalSequences(sheet.lines.join("\n")), /Current[^\n]*\n[^\n]*Current/, "only Pi's own Work is Current");
		const review = homeLibrary(context(120, appearance, "Ready for review"), {} as Nav, [item("current", { title: "Live work" })], 120).lines.find((line) => line.includes("Live work"))!;
		assert.equal(colourAt(review, "◆ Ready for review"), fg(palette.control.focus), "Ready for review is amber, apart from [Current]");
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
