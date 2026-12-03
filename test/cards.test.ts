import assert from "node:assert/strict";
import { test } from "node:test";
import { addCard, codeChunk, updateCard } from "../src/core/work/cards.ts";
import { sha256 } from "../src/core/files/hash.ts";
import { checkWork, emptyWork } from "../src/core/work/work.ts";

const at = { path: "a.ts", start_line: 2, end_line: 3 };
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
