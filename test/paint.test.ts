import assert from "node:assert/strict";
import { test } from "node:test";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { CURSOR_MARKER, Input, stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { theme } from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
import { painter } from "../src/view/paint.ts";
import { back, chips, Sheet } from "../src/view/shared.ts";
import type { Ctx, Nav } from "../src/view/state.ts";

test("plain plan/task footer links retain shortcuts and focus without button backgrounds", () => {
	initTheme("dark");
	const p = painter(theme, true), button = p.button; let buttons = 0, wentBack = false;
	p.button = (...args) => { buttons++; return button(...args); };
	const c = { p, w: 80, s: { place: "plan", sel: { plan: "a:Add task" } }, ctx: { isIdle: () => true } } as unknown as Ctx;
	const plan = new Sheet(); chips(c, plan, ["Add task", "Delete"], () => {}, { plain: true, focusable: true });
	const task = new Sheet(); back(c, task, { back: () => { wentBack = true; } } as unknown as Nav, ["Ask", "Next task"], () => {});
	assert.equal(buttons, 0);
	for (const footer of [plan, task]) {
		assert.ok(footer.rects.every((rect) => !rect.mouseOnly && rect.key));
		assert.doesNotMatch(footer.lines.join(""), /\x1b\[(?:48;|4[0-7]m|10[0-7]m)/, "links have no per-action background");
		assert.ok(footer.lines.every((line) => visibleWidth(line) <= c.w));
	}
	assert.equal(plan.rects[0].key, "a");
	c.s.sel.plan = undefined; const unfocused = new Sheet();
	chips(c, unfocused, ["Add task", "Delete"], () => {}, { plain: true, focusable: true });
	assert.notEqual(plan.lines[0], unfocused.lines[0], "selected text is still visibly focused");
	task.rects.find((rect) => rect.id === "a:Back")!.act!(); assert.equal(wentBack, true);
	const work = new Sheet(); chips(c, work, ["Review"], () => {}, { plain: true });
	assert.ok(work.rects.every((rect) => rect.mouseOnly), "existing chat footer navigation is unchanged");
	chips(c, new Sheet(), ["Ordinary button"], () => {}); assert.equal(buttons, 1);
});

test("filled surfaces preserve native input cursor markers instead of printing their payload", () => {
	for (const appearance of ["dark", "light"]) {
		initTheme(appearance);
		const p = painter(theme, true), input = new Input({ placeholder: "A name" }); input.focused = true;
		for (const value of ["", "Editable name"]) {
			input.setValue(value);
			const line = input.render(36)[0], markers = line.match(/\x1b_[^\x07]*\x07/g);
			assert.ok(markers?.includes(CURSOR_MARKER));
			for (const filled of [p.modal(line, 40), p.surface(line, 40), p.band(line, 40, "customMessageBg", "selectedBg")]) {
				assert.deepEqual(filled.match(/\x1b_[^\x07]*\x07/g), markers);
				assert.equal(visibleWidth(filled), 40);
				assert.doesNotMatch(stripTerminalSequences(filled), /_pi:/);
				assert.match(stripTerminalSequences(filled), value ? /Editable name/ : /A name/);
			}
		}
	}
});
