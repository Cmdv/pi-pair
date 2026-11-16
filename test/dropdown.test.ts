import assert from "node:assert/strict";
import { test } from "node:test";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { theme } from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
import { dropdownBounds, dropdownControl } from "../src/view/components/dropdown.ts";
import { painter } from "../src/view/theme/paint.ts";
import type { Ctx } from "../src/view/shell/state.ts";
import { navigation, KEY } from "./fixtures/navigation.ts";

const lines = (h: Awaited<ReturnType<typeof navigation>>["h"], width = 130) => h.draw(width).map(stripTerminalSequences);
const field = (rows: string[], label: string) => { const y = rows.findIndex((row) => row.includes(label)); assert.ok(y >= 0, rows.join("\n")); return { x: rows[y].indexOf("[", rows[y].indexOf(label) - 3), y }; };
const focused = (rows: string[], label: string) => assert.ok(rows.some((row) => row.includes("▌") && row.includes(label)), `No focused ${label}:\n${rows.join("\n")}`);

for (const appearance of ["dark", "light"] as const) test(`dropdown fields look boxed and keep their width as the selected value changes (${appearance})`, () => {
	initTheme(appearance);
	const c = { t: theme, p: painter(theme, true), s: { place: "work", sel: { work: "work-status" } } } as unknown as Ctx;
	const options = ["All", "Open", "Finished"], rendered = options.map((_, selected) => dropdownControl(c, "work-status", "Status", options, selected));
	assert.equal(new Set(rendered.map(visibleWidth)).size, 1);
	for (const row of rendered) assert.match(stripTerminalSequences(row), /^▌ \[ Status: .+ ▾ \]$/);
	c.s.modal = { kind: "choice", title: "Status", text: "", anchor: "work-status", selected: 1, options: options.map((label) => [label, () => {}]) };
	assert.match(stripTerminalSequences(dropdownControl(c, "work-status", "Status", options, 1)), /Open\s+▴/);
});

test("dropdown bounds follow the field, flip above the lower edge, and clamp to narrow terminals", () => {
	const options = ["All", "Open", "Finished"], anchor = { x: 4, y: 6, w: 24, h: 1 };
	assert.deepEqual(dropdownBounds(anchor, options, 130, 40, 3), { x: 6, y: 7, w: 22, h: 5 });
	const above = dropdownBounds({ ...anchor, y: 37 }, options, 130, 40, 3);
	assert.equal(above.y + above.h, 37);
	for (const width of [38, 80, 130]) {
		const bounded = dropdownBounds({ x: width - 12, y: 9, w: 21, h: 1 }, options, width, 12, 3);
		assert.ok(bounded.x >= 1 && bounded.x + bounded.w < width); assert.ok(bounded.y >= 3 && bounded.y + bounded.h <= 11);
	}
});

test("Status opens directly below its field; arrows only highlight and Enter applies without starting work", async (t) => {
	const e = await navigation(t), { h } = e; e.list("work");
	const before = h.snapshot(), session = h.session, overlay = h.pair;
	h.state.editorText = "An unsent draft";
	const closed = lines(h), anchor = field(closed, "Status:");
	h.click("Status: All");
	let shown = lines(h); assert.match(shown[anchor.y], /Status: All\s+▴/);
	assert.equal(shown[anchor.y + 1].indexOf("╭"), anchor.x, shown.join("\n"));
	assert.match(shown[anchor.y + 2], /▌ ✓ All/);
	h.key(KEY.down); shown = lines(h);
	focused(shown, "Open"); assert.match(shown[anchor.y], /Status: All/); assert.match(shown[anchor.y + 2], /✓ All/);
	h.key(KEY.enter); shown = lines(h);
	assert.match(shown[anchor.y], /Status: Open\s+▾/); assert.ok(!shown.some((row) => row.includes("✓ All")));
	assert.match(shown.join("\n"), /Sketch alpha|Paused study/); assert.doesNotMatch(shown.join("\n"), /Sketch beta|Finished work/);
	h.key(" "); shown = lines(h); assert.match(shown[anchor.y + 3], /▌ ✓ Open/);
	h.key(KEY.down); h.key(KEY.esc); assert.match(h.text(), /Status: Open/);
	assert.equal(h.session, session); assert.equal(h.pair, overlay); assert.equal(h.state.editorText, "An unsent draft");
	assert.deepEqual(h.snapshot(), before); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("Learning's menu opens beside its own field; mouse selection and combined filters retain their meanings", async (t) => {
	const e = await navigation(t), { h } = e; e.list("work");
	const status = field(lines(h), "Status:"); h.click("Status: All"); h.draw();
	h.mouse({ type: "click", button: "left", x: status.x + 5, y: status.y + 4 });
	const anchor = field(lines(h), "Learning:"); h.click("Learning: Any");
	let shown = lines(h); assert.equal(shown[anchor.y + 1].indexOf("╭"), anchor.x);
	h.mouse({ type: "click", button: "left", x: anchor.x + 5, y: anchor.y + 3 }); shown = lines(h);
	assert.match(shown.join("\n"), /Status: Finished[\s\S]*Learning: On/);
	assert.match(shown.join("\n"), /Sketch beta/); assert.doesNotMatch(shown.join("\n"), /Finished work|Sketch alpha|Paused study|Standalone/);
	h.click("Learning: On"); shown = lines(h); assert.match(shown[anchor.y + 3], /▌ ✓ On/);
	h.mouse({ type: "wheel", x: anchor.x + 3, y: anchor.y + 3, wheelDelta: 1 });
	focused(lines(h), "Off"); h.key(KEY.esc); assert.match(h.text(), /Learning: On/);
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

for (const width of [38, 130]) test(`Tab and Shift+Tab leave menus without applying and reach the next filter (${width} columns)`, async (t) => {
	const e = await navigation(t), { h } = e; e.list("work"); h.draw(width);
	const anchor = field(lines(h, width), "Status:"), statusX = anchor.x + 2;
	h.mouse({ type: "click", button: "left", x: statusX, y: anchor.y }); h.key(KEY.down); h.key(KEY.tab);
	let shown = lines(h, width); assert.match(shown.join("\n"), /Status: All/); focused(shown, "Learning:");
	h.key(" "); shown = lines(h, width); assert.match(shown.join("\n"), /Learning: Any\s+▴/);
	h.key(KEY.down); h.key("\x1b[Z"); shown = lines(h, width);
	focused(shown, "Status:"); assert.match(shown.join("\n"), /Learning: Any\s+▾/);
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("outside clicks dismiss without activating a row, and clicking another field switches menus", async (t) => {
	const e = await navigation(t), { h } = e; e.list("work");
	const before = h.snapshot(); h.click("Status: All"); h.key(KEY.down);
	let shown = lines(h), row = shown.findIndex((line) => line.includes("Standalone")); assert.ok(row >= 0);
	h.mouse({ type: "click", button: "left", x: 90, y: row });
	assert.match(h.text(), /Status: All\s+▾/); assert.doesNotMatch(h.text(), /Browsing only/);
	h.click("Status: All"); h.draw(); h.click("Learning: Any");
	shown = lines(h); assert.match(shown.join("\n"), /Status: All\s+▾/); assert.match(shown.join("\n"), /Learning: Any\s+▴/);
	assert.ok(shown.some((line) => line.includes("✓ Any"))); assert.ok(!shown.some((line) => line.includes("✓ All")));
	const anchor = field(shown, "Learning:"); h.mouse({ type: "click", button: "left", x: anchor.x + 3, y: anchor.y });
	assert.match(h.text(), /Learning: Any\s+▾/);
	assert.deepEqual(h.snapshot(), before); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("Plan Status uses All/Open/Closed, remembers its value, and stays independent of Work filters", async (t) => {
	const e = await navigation(t), { h } = e; e.list("plan");
	const anchor = field(lines(h), "Status:"); h.click("Status: All"); h.draw();
	h.mouse({ type: "click", button: "left", x: anchor.x + 5, y: anchor.y + 4 });
	assert.match(h.text(), /Status: Closed/); assert.doesNotMatch(h.text(), /Shimmer plugin|Unused plan|Learning:/);
	h.click("Status: Closed"); focused(lines(h), "Closed"); h.key(KEY.esc);
	e.list("work"); assert.match(h.text(), /Status: All/); assert.match(h.text(), /Learning: Any/);
	e.list("plan"); assert.match(h.text(), /Status: Closed/);
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("open menus remain bounded and usable across narrow resizes and very short viewports", async (t) => {
	const e = await navigation(t), { h } = e; e.list("work"); h.click("Learning: Any");
	for (const [width, height] of [[130, 40], [38, 12], [80, 14], [130, 40]]) {
		h.resize(height); const shown = lines(h, width);
		assert.ok(shown.length <= height); for (const line of shown) assert.equal(visibleWidth(line), width);
		assert.ok(shown.some((line) => line.includes("Learning: Any") && line.includes("▴")), shown.join("\n"));
		assert.ok(shown.some((line) => line.includes("✓ Any")), shown.join("\n"));
		h.key(KEY.down); h.draw(width); h.key(KEY.up); h.draw(width);
	}
	h.key("\x1b[F"); h.key(KEY.enter); assert.match(h.text(), /Learning: Off/);
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});
