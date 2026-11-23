import assert from "node:assert/strict";
import { test } from "node:test";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { theme } from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
import { dropdownBounds, dropdownControl } from "../src/view/components/dropdown.ts";
import { painter } from "../src/view/theme/paint.ts";
import type { Ctx } from "../src/view/shell/state.ts";
import { harness, KEY } from "./fixtures/shell.ts";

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

test("the Work-tab dropdown highlights without opening, cancels safely and stays bounded across resizes", async (t) => {
	const h = await harness(t, { place: "plan" });
	await h.edit(async (s) => {
		for (const title of ["Build alpha", "Build beta", "Build gamma"]) await s.createWork({ title, plan: { planId: h.planId, revision: h.plan().revision } });
	});
	const before = h.snapshot(), file = h.session.sessionFile; h.state.editorText = "Unsent draft";
	h.key("w"); h.key(KEY.down); h.key(KEY.esc);
	assert.match(h.text().split("\n")[0], /\[Plan\]/); assert.deepEqual(h.snapshot(), before);
	h.key("w");
	for (const [width, height] of [[130, 40], [38, 12], [80, 30], [130, 40]]) {
		h.resize(height); const rows = h.draw(width).map(stripTerminalSequences);
		assert.ok(rows.length <= height); for (const row of rows) assert.equal(visibleWidth(row), width);
		assert.match(rows.join("\n"), /Build/); h.key(KEY.down); h.key(KEY.up);
	}
	h.key(KEY.enter); await h.turn(); assert.match(h.text().split("\n")[0], /\[Work\]/);
	assert.deepEqual(h.snapshot(), before); assert.equal(h.session.sessionFile, file); assert.equal(h.state.editorText, "Unsent draft");
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});
