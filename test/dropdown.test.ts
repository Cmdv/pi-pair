import assert from "node:assert/strict";
import { test } from "node:test";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { theme } from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
import { dropdownBounds, dropdownControl } from "../src/view/components/dropdown.ts";
import { painter } from "../src/view/theme/paint.ts";
import type { Ctx } from "../src/view/shell/state.ts";
import { navigation, KEY } from "./fixtures/navigation.ts";

type Harness = Awaited<ReturnType<typeof navigation>>["h"];
const lines = (h: Harness, width = 130) => h.draw(width).map(stripTerminalSequences);
function field(h: Harness, label: string, width = 130) {
	const rows = lines(h, width), y = rows.findIndex((row) => row.includes(`${label}:`)); assert.ok(y >= 0, rows.join("\n"));
	const text = rows[y].slice(rows[y].indexOf(`${label}:`) + label.length + 1), match = /^(\s*▌?\s*)\[ (.*?)\s+([▴▾]) \]/.exec(text);
	assert.ok(match, rows[y]); return { x: rows[y].length - text.length + match[1].length, y, value: match[2], focused: match[1].includes("▌"), open: match[3] === "▴" };
}
function clickField(h: Harness, label: string, width = 130) { const { x, y } = field(h, label, width); h.mouse({ type: "click", button: "left", x: x + 1, y }); }
for (const appearance of ["dark", "light"] as const) test(`dropdown draws only the chosen value in stable-width brackets (${appearance})`, () => {
	initTheme(appearance);
	const c = { t: theme, p: painter(theme, true), s: { place: "work", sel: { work: "work-status" } } } as unknown as Ctx;
	const options = ["All", "Open", "Finished"], rendered = options.map((_, selected) => dropdownControl(c, "work-status", "Status", options, selected));
	assert.equal(new Set(rendered.map(visibleWidth)).size, 1);
	for (const [i, row] of rendered.entries()) assert.match(stripTerminalSequences(row), new RegExp(`^Status: ▌ \\[ ${options[i]}\\s+▾ \\]$`));
});

test("dropdown bounds follow the field, flip above the lower edge, and clamp to narrow terminals", () => {
	const options = ["All", "Open", "Finished"], anchor = { x: 4, y: 6, w: 24, h: 1 };
	assert.deepEqual(dropdownBounds(anchor, options, 130, 40, 3), { x: 6, y: 7, w: 22, h: 5 });
	const above = dropdownBounds({ ...anchor, y: 37 }, options, 130, 40, 3); assert.equal(above.y + above.h, 37);
	for (const width of [38, 80, 130]) {
		const bounded = dropdownBounds({ x: width - 12, y: 9, w: 21, h: 1 }, options, width, 12, 3);
		assert.ok(bounded.x >= 1 && bounded.x + bounded.w < width); assert.ok(bounded.y >= 3 && bounded.y + bounded.h <= 11);
	}
});

test("highlight never applies a filter; Enter chooses, closed arrows do nothing, Esc cancels", async (t) => {
	const e = await navigation(t), { h } = e; e.list("work");
	const before = h.snapshot(), session = h.session, overlay = h.pair; h.state.editorText = "An unsent draft";
	const anchor = field(h, "Status"); clickField(h, "Status"); let shown = lines(h);
	assert.ok(field(h, "Status").open); assert.equal(shown[anchor.y + 1].indexOf("╭"), anchor.x);
	assert.match(shown[anchor.y + 2], /▏ ● All/); h.key(KEY.down); shown = lines(h);
	assert.match(shown[anchor.y + 3], /▏ ○ Open/); assert.match(shown[anchor.y + 2], /● All/); assert.equal(field(h, "Status").value, "All");
	h.key(KEY.enter); assert.equal(field(h, "Status").value, "Open"); assert.ok(!field(h, "Status").open);
	assert.match(h.text(), /Sketch alpha|Paused study/); assert.doesNotMatch(h.text(), /Sketch beta|Finished work/);
	h.key(KEY.right); h.key(KEY.left); assert.ok(field(h, "Status").focused); h.key(KEY.enter);
	assert.match(lines(h)[anchor.y + 3], /▏ ● Open/); h.key(KEY.down); h.key(KEY.esc); assert.equal(field(h, "Status").value, "Open");
	assert.equal(h.session, session); assert.equal(h.pair, overlay); assert.equal(h.state.editorText, "An unsent draft"); assert.deepEqual(h.snapshot(), before); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("independently anchored filters combine, and wheel movement only highlights", async (t) => {
	const e = await navigation(t), { h } = e; e.list("work");
	const status = field(h, "Status"); clickField(h, "Status"); h.draw(); h.mouse({ type: "click", button: "left", x: status.x + 5, y: status.y + 4 });
	const anchor = field(h, "Learning"); clickField(h, "Learning"); assert.equal(lines(h)[anchor.y + 1].indexOf("╭"), anchor.x);
	h.mouse({ type: "click", button: "left", x: anchor.x + 5, y: anchor.y + 3 }); assert.equal(field(h, "Status").value, "Finished"); assert.equal(field(h, "Learning").value, "On");
	assert.match(h.text(), /Sketch beta/); assert.doesNotMatch(h.text(), /Finished work|Sketch alpha|Paused study|Standalone/);
	clickField(h, "Learning"); assert.match(lines(h)[anchor.y + 3], /▏ ● On/); h.mouse({ type: "wheel", x: anchor.x + 3, y: anchor.y + 3, wheelDelta: 1 });
	assert.match(lines(h)[anchor.y + 4], /▏ ○ Off/); h.key(KEY.esc); assert.equal(field(h, "Learning").value, "On"); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

for (const width of [38, 130]) test(`Tab and Shift+Tab leave menus without applying and reach the next filter (${width} columns)`, async (t) => {
	const e = await navigation(t), { h } = e; e.list("work"); clickField(h, "Status", width); h.key(KEY.down); h.key(KEY.tab);
	assert.equal(field(h, "Status", width).value, "All"); assert.ok(field(h, "Learning", width).focused);
	h.key(KEY.enter); assert.ok(field(h, "Learning", width).open); h.key(KEY.down); h.key("\x1b[Z");
	assert.ok(field(h, "Status", width).focused); assert.equal(field(h, "Learning", width).value, "Any"); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("outside clicks dismiss without activating a row; clicking another field switches menus", async (t) => {
	const e = await navigation(t), { h } = e; e.list("work"); const before = h.snapshot(); clickField(h, "Status"); h.key(KEY.down);
	const row = lines(h).findIndex((line) => line.includes("Standalone")); assert.ok(row >= 0); h.mouse({ type: "click", button: "left", x: 90, y: row });
	assert.equal(field(h, "Status").value, "All"); assert.ok(!field(h, "Status").open); assert.doesNotMatch(h.text(), /Browsing only/);
	clickField(h, "Status"); clickField(h, "Learning"); assert.ok(field(h, "Learning").open); assert.ok(!field(h, "Status").open);
	assert.match(h.text(), /● Any/); assert.doesNotMatch(h.text(), /● All/); clickField(h, "Learning"); assert.ok(!field(h, "Learning").open);
	assert.deepEqual(h.snapshot(), before); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("Plan Status has its own All/Open/Closed selection independent of Work filters", async (t) => {
	const e = await navigation(t), { h } = e; e.list("plan"); clickField(h, "Status"); h.key(KEY.down); h.key(KEY.down); h.key(KEY.enter);
	assert.equal(field(h, "Status").value, "Closed"); assert.doesNotMatch(lines(h).join("\n"), /Shimmer plugin|Unused plan|Learning:/);
	clickField(h, "Status"); assert.match(h.text(), /▏ ● Closed/); h.key(KEY.esc);
	e.list("work"); assert.equal(field(h, "Status").value, "All"); assert.equal(field(h, "Learning").value, "Any");
	e.list("plan"); assert.equal(field(h, "Status").value, "Closed"); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("open menus remain bounded and usable across resizes and short viewports", async (t) => {
	const e = await navigation(t), { h } = e; e.list("work"); clickField(h, "Learning");
	for (const [width, height] of [[130, 40], [38, 12], [80, 14], [130, 40]]) {
		h.resize(height); const shown = lines(h, width); assert.ok(shown.length <= height); for (const line of shown) assert.equal(visibleWidth(line), width);
		assert.ok(field(h, "Learning", width).open); assert.match(shown.join("\n"), /● Any/); h.key(KEY.down); h.draw(width); h.key(KEY.up); h.draw(width);
	}
	h.key("\x1b[F"); h.key(KEY.enter); assert.equal(field(h, "Learning").value, "Off"); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});
