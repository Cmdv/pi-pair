import assert from "node:assert/strict";
import { test } from "node:test";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { backgroundAnsi, CURSOR_MARKER, foregroundAnsi, Input, rgbColor, stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { theme } from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
import { painter } from "../src/view/theme/paint.ts";

test("unread tabs and the return cue share violet, with a red R only on the shortcut", () => {
	for (const appearance of ["dark", "light"]) {
		initTheme(appearance); const mode = theme.getColorMode(), p = painter(theme, true), dark = appearance === "dark";
		const violet = backgroundAnsi(dark ? rgbColor(143, 111, 214) : rgbColor(107, 79, 176), mode);
		const red = foregroundAnsi(dark ? rgbColor(240, 100, 110) : rgbColor(200, 50, 63), mode), white = foregroundAnsi(rgbColor(255, 255, 255), mode);
		const tab = p.notice("Work"), cue = p.notice("↩ Reply in Work", true);
		assert.ok(tab.includes(violet) && cue.includes(violet)); assert.ok(tab.includes(white));
		assert.ok(cue.includes(red + "R" + white)); assert.equal(stripTerminalSequences(cue), "↩ Reply in Work");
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
