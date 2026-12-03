import assert from "node:assert/strict";
import { test } from "node:test";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { CURSOR_MARKER, Input, stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { theme } from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
import { fitTo, painter } from "../src/view/theme/paint.ts";

test("fitted text uses one-cell ellipses and keeps exact widths with Unicode and colour", () => {
	initTheme("dark");
	for (const text of ["Long display name", "界界界界", painter(theme, true).bold("Long display name")]) {
		for (let width = 0; width < 30; width++) {
			const fitted = fitTo(text, width);
			assert.equal(visibleWidth(fitted), width); assert.doesNotMatch(stripTerminalSequences(fitted), /\.\.\./);
			if (width > 0 && width < visibleWidth(text)) assert.match(stripTerminalSequences(fitted), /…/);
		}
	}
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
