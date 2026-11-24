import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { theme } from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
import { locationCode } from "../src/view/components/location-code.ts";
import { painter } from "../src/view/theme/paint.ts";
import { addCard, codeChunk, updateCard } from "../src/core/work/cards.ts";
import { sha256 } from "../src/core/files/hash.ts";
import { checkWork, emptyWork } from "../src/core/work/work.ts";

const at = { path: "a.ts", start_line: 2, end_line: 3 };
test("learning pointers show bounded numbered saved code, not outside, binary or invented source", (t) => {
	initTheme("dark");
	const root = mkdtempSync(join(tmpdir(), "pair-card-location-")), outside = mkdtempSync(join(tmpdir(), "pair-card-private-"));
	t.after(() => { rmSync(root, { recursive: true, force: true }); rmSync(outside, { recursive: true, force: true }); });
	const c = { ctx: { cwd: root }, p: painter(theme, true) }, render = (path = "src/main.ts", start_line = 2, end_line = 3, width = 40) => locationCode(c, { path, start_line, end_line }, width).map(stripTerminalSequences);
	mkdirSync(join(root, "src")); writeFileSync(join(root, "src/main.ts"), "first\nsecond\n\x1b[31mthird\x1b[0m\n");
	const panel = render().join("\n");
	assert.match(panel, /Saved file · current on disk/); assert.match(panel, /╭.*src\/main\.ts/);
	assert.match(panel, /│ 2 │ second/); assert.match(panel, /│ 3 │ third/); assert.match(panel, /╰─/);
	for (const width of [6, 12, 40]) assert.ok(render(undefined, 2, 3, width).every((line) => visibleWidth(line) <= width));
	writeFileSync(join(outside, "private.ts"), "PRIVATE_BYTES"); symlinkSync(outside, join(root, "alias"));
	for (const path of ["../private.ts", "alias/private.ts", "missing.ts", "src"]) {
		const text = render(path).join("\n"); assert.match(text, /Saved file unavailable/); assert.doesNotMatch(text, /PRIVATE_BYTES/);
	}
	for (const text of [Buffer.from([0xff]), Buffer.from("binary\0text"), Buffer.alloc(65537, "x")]) {
		writeFileSync(join(root, "bad.ts"), text); assert.match(render("bad.ts", 1, 1).join("\n"), /Saved file unavailable/);
	}
	assert.match(render("src/main.ts", 1, 99).join("\n"), /outside the saved file/);
	writeFileSync(join(root, "many.ts"), Array.from({ length: 205 }, (_, i) => `line ${i + 1}`).join("\n"));
	const many = render("many.ts", 1, 205, 40).join("\n"); assert.match(many, /200 │ line 200/); assert.doesNotMatch(many, /201 │/); assert.match(many, /More lines in your editor/);
});
test("a card's saved chunk is exact, independently located and unchanged by later revisions", () => {
	const bytes = Buffer.from("first\nsecond\nthird\nfourth\n");
	const code = codeChunk(at, bytes, sha256(bytes));
	assert.deepEqual(code, { ...at, text: "second\nthird" });
	const { card: note, cards: notes } = addCard({}, { kind: "guidance", ...at, text: "Original", code });
	const updated = updateCard(notes, note.id, { path: "renamed.ts", start_line: 4, end_line: 5, text: "Follow-up" });
	assert.deepEqual(updated[note.id].code, code);
	const work = checkWork(JSON.parse(JSON.stringify({ ...emptyWork(), cards: updated })));
	assert.deepEqual(work.cards[note.id].code, code);
});

test("chunks never invent newer, unread, missing, binary, oversized or out-of-range code", () => {
	const bytes = Buffer.from("first\nsecond\nthird\n");
	for (const [source, known, match] of [
		[bytes, undefined, /not read/], [null, sha256(bytes), /unavailable/],
		[bytes, sha256("older"), /changed/], [Buffer.from([0xff]), sha256(Buffer.from([0xff])), /UTF-8/],
		[Buffer.from("binary\0text"), sha256("binary\0text"), /UTF-8/],
		[Buffer.from("x".repeat(65537)), sha256("x".repeat(65537)), /64 KiB/],
	] as const) {
		const chunk = codeChunk({ path: "a.ts", start_line: 1, end_line: 1 }, source, known);
		assert.match(chunk.unavailable!, match); assert.equal(chunk.text, undefined);
	}
	assert.match(codeChunk({ ...at, end_line: 9 }, bytes, sha256(bytes)).unavailable!, /outside/);
	const work = { ...emptyWork(), cards: { n: { id: "n", kind: "explain", ...at, text: "Note", code: { ...at, text: "saved", unavailable: "also missing" } } } };
	assert.throws(() => checkWork(work), /either saved text/);
	assert.throws(() => checkWork({ ...work, cards: { n: { ...work.cards.n, code: { ...at, path: "../secret", text: "saved" } } } }), /code chunk/);
});
