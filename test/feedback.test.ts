import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Editor } from "../src/integrations/editor/connection.ts";
import { projectFiles } from "../src/core/files/project-files.ts";
import { sha256 } from "../src/core/files/hash.ts";
import { addCard, advanceBaselines, relevantFiles, removeCard, updateCard } from "../src/core/work/cards.ts";
import { checkFeedback, shouldAdvance, warning, type FileAccess } from "../src/core/learning/precheck.ts";
import { compareTracked, record, type Seen } from "../src/core/work/tracked.ts";

test("editor check availability distinguishes configuration, connection and capability, then re-enables", async () => {
	const editor = new Editor();
	assert.match(editor.unavailable("buffer_state")!, /Connect your editor.*confirm unsaved files/);
	assert.match(editor.unavailable("open_location")!, /Connect your editor to open files/);
	await assert.rejects(editor.require("buffer_state"), /Connect your editor/);
	editor.expected = true; assert.match(editor.unavailable("buffer_state")!, /Reconnect to confirm unsaved files/);
	editor.capabilities.add("open_location"); assert.match(editor.unavailable("buffer_state")!, /Update the Pair integration/);
	editor.capabilities.add("buffer_state");
	const signal = new AbortController(), connected = { capabilities: editor.capabilities, send: async () => ({ ok: true }), signal: signal.signal };
	editor.connection = Promise.resolve(connected);
	assert.equal(editor.unavailable("buffer_state"), undefined); assert.equal(await editor.require("buffer_state"), connected);
	signal.abort(); await assert.rejects(editor.require("buffer_state"), /connection changed/);
	editor.reset(); assert.match(editor.unavailable("buffer_state")!, /Reconnect to confirm unsaved files/);
});

/** Files in memory plus the editor's unsaved set; the call log shows whether anything was read. */
function fake(files: Record<string, string | null>, unsaved: string[] = [], editor: "ok" | "down" | "silent" = "ok") {
	const reads: string[] = [];
	const io: FileAccess = {
		async modified(paths) {
			if (editor === "down") throw new Error("no editor connection");
			return editor === "silent" ? {} : Object.fromEntries(paths.map((path) => [path, unsaved.includes(path)]));
		},
		async read(path) { reads.push(path); const text = files[path]; return text == null ? null : Buffer.from(text); },
	};
	return { io, reads, files };
}

test("an unsaved file stops the check before anything is read", async () => {
	const { io, reads } = fake({ "a.ts": "x" }, ["a.ts"]);
	const verdict = await checkFeedback(["a.ts"], { "a.ts": sha256("x") }, io);
	assert.deepEqual(verdict, { ok: false, reason: "unsaved", paths: ["a.ts"] });
	assert.deepEqual(reads, []);
	assert.match(warning(verdict as never), /^Save this file before checking your changes: a\.ts\.$/);
});

test("saved but identical content is 'no changes'; a new file, or a file with no baseline, is a change", async () => {
	const base = { "a.ts": sha256("same"), "gone.ts": null };
	assert.equal((await checkFeedback(["a.ts", "gone.ts"], base, fake({ "a.ts": "same", "gone.ts": null }).io)).ok, false);
	assert.match(warning((await checkFeedback(["a.ts"], base, fake({ "a.ts": "same" }).io)) as never), /^No changes found in a\.ts\.$/);
	assert.equal((await checkFeedback(["a.ts"], base, fake({ "a.ts": "edited" }).io)).ok, true);
	assert.equal((await checkFeedback(["gone.ts"], base, fake({ "gone.ts": "created now" }).io)).ok, true);
	assert.equal((await checkFeedback(["new.ts"], base, fake({ "new.ts": null }).io)).ok, true); // No baseline: never claim "no change".
	// Any one changed file is enough, and unrelated files are not compared.
	assert.equal((await checkFeedback(["a.ts", "b.ts"], { ...base, "b.ts": sha256("old") }, fake({ "a.ts": "same", "b.ts": "new" }).io)).ok, true);
});

test("when the editor or the baseline cannot be verified the check says so instead of passing or reporting no change", async () => {
	for (const editor of ["down", "silent"] as const) {
		const verdict = await checkFeedback(["a.ts"], { "a.ts": sha256("x") }, fake({ "a.ts": "x" }, [], editor).io);
		assert.equal(verdict.ok, false);
		assert.equal((verdict as { reason: string }).reason, "unverified");
	}
	assert.equal(((await checkFeedback([], {}, fake({}).io)) as { reason: string }).reason, "unverified");
	const unreadable: FileAccess = { modified: async () => ({ "a.ts": false }), read: async () => { throw new Error("EACCES"); } };
	assert.equal(((await checkFeedback(["a.ts"], {}, unreadable)) as { reason: string }).reason, "unverified");
});

test("feedback snapshots preserve exact UTF-8, including a BOM, and refuse binary or invalid text", async () => {
	const io: FileAccess = { modified: async () => ({ "a.ts": false }), read: async () => Buffer.from("\ufeffcode\r\n") };
	const verdict = await checkFeedback(["a.ts"], {}, io);
	assert.ok(verdict.ok); assert.equal(verdict.snapshot["a.ts"].text, "\ufeffcode\r\n");
	assert.equal(verdict.snapshot["a.ts"].digest, sha256(Buffer.from("\ufeffcode\r\n")));
	for (const bytes of [Buffer.from([0xff]), Buffer.from("binary\0text")]) {
		const result = await checkFeedback(["a.ts"], {}, { ...io, read: async () => bytes });
		assert.equal(result.ok, false); assert.equal((result as { reason: string }).reason, "unverified");
	}
});

test("valid source filenames cannot disappear into a snapshot's object prototype", async () => {
	for (const path of ["__proto__", "constructor", "toJSON"]) {
		const verdict = await checkFeedback([path], {}, { modified: async () => Object.fromEntries([[path, false]]), read: async () => Buffer.from("source") });
		assert.ok(verdict.ok); assert.equal(Object.hasOwn(verdict.snapshot, path), true);
		assert.deepEqual(JSON.parse(JSON.stringify(verdict.snapshot))[path], { digest: sha256("source"), text: "source" });
	}
});

test("the baseline advances to the version assessed, not to edits made while the model was responding", async () => {
	const { io, files } = fake({ "a.ts": "assessed" });
	const verdict = await checkFeedback(["a.ts"], {}, io);
	assert.ok(verdict.ok);
	files["a.ts"] = "edited while the model was responding";
	let { cards: notes, card: note } = addCard({}, { kind: "guidance", task: "1", path: "a.ts", start_line: 1, end_line: 2, text: "Guide.", code: { path: "a.ts", start_line: 1, end_line: 2, text: "original\nsource" }, baselines: {} });
	assert.equal(shouldAdvance({ aborted: true, cardUpdated: true }), false);
	assert.equal(shouldAdvance({ aborted: false, cardUpdated: false }), false);
	assert.equal(shouldAdvance({ aborted: false, cardUpdated: true }), true);
	notes = advanceBaselines(notes, note.id, verdict.snapshot);
	assert.equal(notes[note.id].baselines!["a.ts"], sha256("assessed"));
	assert.equal((await checkFeedback(["a.ts"], notes[note.id].baselines!, io)).ok, true); // The later edit is still unassessed.
});

test("updating a card keeps its identity, baselines and the other cards; unknown ids and invalid ranges are refused", () => {
	let { cards: notes, card: b } = addCard({}, { kind: "guidance", task: "1", path: "a.ts", start_line: 1, end_line: 2, text: "B", code: { path: "a.ts", start_line: 1, end_line: 2, text: "original\nsource" }, baselines: { "a.ts": "h", "helper.ts": null } });
	({ cards: notes } = addCard(notes, { kind: "guidance", task: "1", path: "c.ts", start_line: 9, end_line: 9, text: "C", code: { path: "c.ts", start_line: 9, end_line: 9, text: "context" }, baselines: {} }));
	const updated = updateCard(notes, b.id, { text: "B, revised", start_line: 4, end_line: 6 });
	assert.equal(Object.keys(updated).length, 2);
	assert.deepEqual([updated[b.id].text, updated[b.id].start_line, updated[b.id].baselines], ["B, revised", 4, { "a.ts": "h", "helper.ts": null }]);
	assert.deepEqual(updated[Object.keys(notes).find((id) => id !== b.id)!], notes[Object.keys(notes).find((id) => id !== b.id)!]);
	assert.deepEqual(relevantFiles(updated[b.id]).sort(), ["a.ts", "helper.ts"]);
	assert.throws(() => updateCard(notes, "missing", { text: "x" }), /no card/);
	assert.throws(() => updateCard(notes, b.id, { start_line: 9, end_line: 2 }));
	assert.throws(() => addCard(notes, { id: b.id, kind: "change", path: "a.ts", start_line: 1, end_line: 1, text: "dup", code: { path: "a.ts", start_line: 1, end_line: 1, text: "context" } }), /already exists/);
	assert.equal(Object.keys(removeCard(updated, b.id)).length, 1);
});

test("tracked files: changed, missing, unreadable and unsaved are reported apart, and unknown editor state is not 'saved'", async () => {
	const at = (mtimeMs: number, size: number): Seen => ({ mtimeMs, size });
	const recorded = { "same.ts": at(1, 1), "touched.ts": at(1, 1), "grown.ts": at(1, 1), "gone.ts": at(1, 1), "locked.ts": at(1, 1) };
	const now: Record<string, Seen | null | "error"> = { "same.ts": at(1, 1), "touched.ts": at(2, 1), "grown.ts": at(1, 5), "gone.ts": null, "locked.ts": "error" };
	const stat = async (path: string) => { if (now[path] === "error") throw new Error("EACCES"); return now[path] as Seen | null; };
	const report = await compareTracked(recorded, { stat, modified: async (paths) => Object.fromEntries(paths.map((path) => [path, path === "same.ts"])) });
	assert.deepEqual(report, { changed: ["touched.ts", "grown.ts"], missing: ["gone.ts"], unsaved: ["same.ts"], unverified: ["locked.ts"] });
	const blind = await compareTracked(recorded, { stat, modified: async () => { throw new Error("no editor"); } });
	assert.equal(blind.unsavedUnknown, true);
	assert.deepEqual(await record(["same.ts", "gone.ts"], { stat }), { "same.ts": at(1, 1) });
});

test("project files are read only inside the project: links that leave it and parent paths are refused", async (t) => {
	const root = mkdtempSync(join(tmpdir(), "pair-fs-")), outside = mkdtempSync(join(tmpdir(), "pair-outside-"));
	t.after(() => { rmSync(root, { recursive: true, force: true }); rmSync(outside, { recursive: true, force: true }); });
	mkdirSync(join(root, "src"));
	writeFileSync(join(root, "src", "a.ts"), "inside");
	writeFileSync(join(outside, "secret.txt"), "outside");
	symlinkSync(outside, join(root, "link"));
	const files = projectFiles(root);
	assert.equal((await files.read("src/a.ts"))?.toString(), "inside");
	assert.equal(await files.read("src/missing.ts"), null);
	assert.equal((await files.stat("src/a.ts"))?.size, 6);
	await assert.rejects(files.read("link/secret.txt"), /outside the project/);
	await assert.rejects(files.read("../x"), /project-relative/);
});
