import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync, type watch } from "node:fs";
import { savedChanges } from "../src/app/learning/saved-changes.ts";
import { assessedBaseline, namedBaseline, savedChangeHint } from "../src/core/learning/saved-changes.ts";
import { guidanceVersion } from "../src/core/learning/code.ts";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { createLearningSources } from "../src/app/learning/source.ts";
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

function sourceFixture(t: TestContext, connected = false) {
	const root = mkdtempSync(join(tmpdir(), "pair-press-")), editor = new Editor(), controller = new AbortController();
	t.after(() => rmSync(root, { recursive: true, force: true }));
	for (const path of ["a.ts", "b.ts"]) writeFileSync(join(root, path), "saved\n");
	if (connected) { editor.expected = true; editor.capabilities.add("buffer_state"); editor.connection = Promise.resolve({ capabilities: editor.capabilities, signal: controller.signal, send: async () => ({ ok: true }) }); }
	const calls: string[][] = []; let state: "clean" | "dirty" | "incomplete" | "timeout" = "clean";
	editor.modified = async (paths) => { calls.push([...paths]); if (state === "timeout") throw new Error("Editor timed out; reconnect."); return state === "incomplete" ? {} : Object.fromEntries(paths.map((path) => [path, state === "dirty"])); };
	const sources = createLearningSources({ editor, work: () => { throw new Error("not a chat fixture"); } });
	return { root, editor, controller, calls, sources, set: (next: typeof state) => { state = next; } };
}

function trySource(t: TestContext, connected = false) {
	const e = sourceFixture(t, connected), { card } = addCard({}, { kind: "guidance", task: "1", path: "a.ts", start_line: 1, end_line: 1, text: "Change only a.ts.", code: { path: "a.ts", start_line: 1, end_line: 1, text: "saved" }, files: ["a.ts", "b.ts"], baselines: { "a.ts": sha256("saved\n"), "b.ts": sha256("saved\n") } });
	return { ...e, card, check: { id: "check", card: card.id, expect: ["Changes the pinned source."], start: {}, attempts: [] as import("../src/core/learning/source-check.ts").SourceCheck["attempts"] }, signal: new AbortController().signal };
}

test("native Try capture ignores B-only saves and supplies/consents to only pinned A after A+B saves", async (t) => {
	for (const connected of [false, true]) {
		const e = trySource(t, connected); let prompts = 0;
		const confirm = async (paths: readonly string[]) => { prompts++; assert.deepEqual(paths, ["a.ts"]); return true; };
		writeFileSync(join(e.root, "b.ts"), "UNRELATED_B\n");
		await assert.rejects(e.sources.pressTryCheck(e.root, e.check, e.card, undefined, confirm, e.signal), /real change/);
		assert.equal(prompts, 0);
		writeFileSync(join(e.root, "a.ts"), "target revision\n");
		const source = await e.sources.pressTryCheck(e.root, e.check, e.card, undefined, confirm, e.signal); assert.ok(source);
		assert.deepEqual(Object.keys(source.snapshot), ["a.ts"]); assert.equal(source.snapshot["a.ts"].text, "target revision\n");
		assert.equal(prompts, connected ? 0 : 1); for (const paths of e.calls) assert.deepEqual(paths, ["a.ts"]);
		const guard = await e.sources.verifyLessonSource(e.root, source.snapshot, source.connection, source); guard();
		writeFileSync(join(e.root, "b.ts"), "another unrelated save\n"); guard();
		writeFileSync(join(e.root, "a.ts"), "later target\n"); assert.throws(guard, /source changed/);
	}
});

test("native Try output cannot replace a first edit, and only new bound output retries failed identical bytes", async (t) => {
	const e = trySource(t), snapshot = await e.sources.outputSource(e.root, e.card), report = { text: "exit 1: expected red", snapshot };
	await assert.rejects(e.sources.pressTryCheck(e.root, e.check, e.card, report, async () => true, e.signal), /real change/);
	writeFileSync(join(e.root, "a.ts"), "exercise source\n");
	const revision = await e.sources.outputSource(e.root, e.card);
	e.check.attempts.push({ id: "failed", state: "failed", guidance: guidanceVersion(e.card), snapshot: revision, reported: report.text, result: { passed: false, feedback: "Need the selected green output." }, evidence: [] });
	for (const text of [undefined, "", `  ${report.text}  `]) await assert.rejects(e.sources.pressTryCheck(e.root, e.check, e.card, text ? { text, snapshot: revision } : undefined, async () => true, e.signal), /attach new output/);
	let selected = "";
	const source = await e.sources.pressTryCheck(e.root, e.check, e.card, { text: "exit 0: green", snapshot: revision }, async (_paths, _signal, reported) => { selected = reported!; return true; }, e.signal);
	assert.ok(source); assert.equal(selected, "exit 0: green"); assert.deepEqual(Object.entries(source.snapshot), Object.entries(revision));
	e.check.attempts.push({ id: "cancelled", state: "cancelled", guidance: guidanceVersion(e.card), snapshot: revision, reported: "exit 0: green", evidence: [] });
	assert.ok(await e.sources.pressTryCheck(e.root, e.check, e.card, { text: "exit 0: green", snapshot: revision }, async () => true, e.signal), "cancellation did not assess or consume the new evidence");
	writeFileSync(join(e.root, "a.ts"), "new revision\n");
	await assert.rejects(e.sources.pressTryCheck(e.root, e.check, e.card, { text: "new output", snapshot: revision }, async () => true, e.signal), /target changed after/);
});

test("native output attachment and retry preserve unsaved, disconnected and consent guards", async (t) => {
	const e = trySource(t, true); e.set("dirty"); await assert.rejects(e.sources.outputSource(e.root, e.card), /Save this file/);
	e.set("clean"); writeFileSync(join(e.root, "a.ts"), "changed\n"); const snapshot = await e.sources.outputSource(e.root, e.card);
	e.set("dirty"); await assert.rejects(e.sources.pressTryCheck(e.root, e.check, e.card, { text: "green", snapshot }, async () => true, e.signal), /Save this file/);
	e.set("clean"); e.editor.reset(); await assert.rejects(e.sources.outputSource(e.root, e.card), /Reconnect/);
	const disk = trySource(t); writeFileSync(join(disk.root, "a.ts"), "changed\n");
	assert.equal(await disk.sources.pressTryCheck(disk.root, disk.check, disk.card, undefined, async () => false, disk.signal), undefined);
});

test("press consent is explicit, per check, and cannot be restored, forged or borrowed by chat", async (t) => {
	const e = sourceFixture(t), signal = new AbortController().signal; let prompts = 0;
	const cancel = async (paths: readonly string[]) => { prompts++; assert.deepEqual(paths, ["a.ts", "b.ts"]); return false; };
	assert.equal(await e.sources.pressCheck(e.root, ["a.ts", "b.ts"], {}, cancel, signal), undefined);
	assert.equal(await e.sources.pressCheck(e.root, ["a.ts"], {}, undefined, signal), undefined);
	const source = await e.sources.pressCheck(e.root, ["a.ts", "b.ts"], {}, async () => { prompts++; return true; }, signal); assert.ok(source);
	assert.equal(prompts, 2); assert.deepEqual(e.calls, [], "no fabricated editor query");
	const guard = await e.sources.verifyLessonSource(e.root, source.snapshot, source.connection, source); guard();
	await assert.rejects(e.sources.verifyLessonSource(e.root, source.snapshot, source.connection), /Connect your editor/, "chat has no receipt");
	await assert.rejects(e.sources.verifyLessonSource(e.root, source.snapshot, source.connection, { ...source }), /does not belong/);
	const other = createLearningSources({ editor: e.editor, work: () => { throw new Error("not a chat fixture"); } });
	await assert.rejects(other.verifyLessonSource(e.root, source.snapshot, source.connection, source), /does not belong/);
	assert.equal(await e.sources.pressCheck(e.root, ["a.ts", "b.ts"], {}, cancel, signal), undefined); assert.equal(prompts, 3);
	writeFileSync(join(e.root, "a.ts"), "later\n"); assert.throws(guard, /source changed/);
});

test("the no-editor decision checks only the captured disk snapshot and refuses source or editor transitions", async (t) => {
	for (const change of ["source", "editor", "abort"] as const) {
		const e = sourceFixture(t), controller = new AbortController();
		await assert.rejects(e.sources.pressCheck(e.root, ["a.ts"], {}, async () => {
			if (change === "source") writeFileSync(join(e.root, "a.ts"), "not captured\n");
			else if (change === "editor") e.editor.expected = true;
			else controller.abort();
			return true;
		}, controller.signal), /changed|Abort/);
	}
});

test("disk consent stays bound to its original project root and absent-editor state", async (t) => {
	const e = sourceFixture(t), alias = join(e.root, "view"), other = join(e.root, "other"), signal = new AbortController().signal;
	mkdirSync(other); writeFileSync(join(other, "a.ts"), "saved\n"); symlinkSync(e.root, alias, "dir");
	await assert.rejects(e.sources.pressCheck(alias, ["a.ts"], {}, async () => { rmSync(alias); symlinkSync(other, alias, "dir"); return true; }, signal), /does not belong/);
	const source = await e.sources.pressCheck(e.root, ["a.ts"], {}, async () => true, signal); assert.ok(source);
	const guard = await e.sources.verifyLessonSource(e.root, source.snapshot, source.connection, source); e.editor.expected = true;
	assert.throws(guard, /connection changed/); await assert.rejects(e.sources.verifyLessonSource(e.root, source.snapshot, source.connection, source), /connection changed/);
});

test("connected checks verify every assessed path again, including save-then-type, and never offer disk consent", async (t) => {
	const e = sourceFixture(t, true), signal = new AbortController().signal; let prompts = 0;
	const confirm = async () => { prompts++; return true; };
	const source = await e.sources.pressCheck(e.root, ["a.ts", "b.ts"], {}, confirm, signal); assert.ok(source);
	assert.ok(e.calls.length >= 2); for (const paths of e.calls) assert.deepEqual(paths, ["a.ts", "b.ts"]);
	e.set("dirty"); await assert.rejects(e.sources.verifyLessonSource(e.root, source.snapshot, source.connection, source), /Save these files/);
	for (const state of ["dirty", "incomplete", "timeout"] as const) {
		e.set(state); await assert.rejects(e.sources.pressCheck(e.root, ["a.ts", "b.ts"], {}, confirm, signal), /Save|Could not confirm|did not report|could not be verified/);
	}
	assert.equal(prompts, 0);
	e.set("clean"); const guard = await e.sources.verifyLessonSource(e.root, source.snapshot, source.connection, source); e.controller.abort(); assert.throws(guard, /connection changed/);
});

test("expected but incapable, disconnected or silent editor state fails closed without confirmation", async (t) => {
	for (const state of ["capability", "disconnected", "incomplete"] as const) {
		const e = sourceFixture(t, true); let prompts = 0;
		if (state === "capability") e.editor.capabilities.clear(); else if (state === "disconnected") e.editor.reset(); else e.set("incomplete");
		await assert.rejects(e.sources.pressCheck(e.root, ["a.ts"], {}, async () => { prompts++; return true; }, new AbortController().signal), /Update|Reconnect|Could not confirm|did not report/);
		assert.equal(prompts, 0);
	}
});

const waitSaved = async (ready: () => boolean) => {
	const start = Date.now(); while (!ready()) { if (Date.now() - start > 1400) assert.fail("saved bytes were not observed within 1.4s"); await new Promise((resolve) => setTimeout(resolve, 10)); }
};
function observer(t: TestContext, baseline: Record<string, string | null | undefined>) {
	const root = mkdtempSync(join(tmpdir(), "pair-saved-")); let paints = 0;
	const changes = savedChanges(() => { paints++; }); t.after(() => { changes.clear(); rmSync(root, { recursive: true, force: true }); });
	return { root, changes, paints: () => paints, state: () => changes.observe(root, "work/context/try", baseline), write: (path: string, text: string) => writeFileSync(join(root, path), text) };
}

test("named saved bytes detect creation, deletion, whitespace and atomic rename but ignore identical and unrelated saves", async (t) => {
	const e = observer(t, { "a.ts": null }); await waitSaved(() => !e.state().pending); assert.deepEqual(e.state().changed, []);
	e.write("other.ts", "unrelated"); await new Promise((r) => setTimeout(r, 550)); assert.deepEqual(e.state().changed, []); const paints = e.paints();
	e.write("a.ts", " "); await waitSaved(() => e.state().changed.includes("a.ts")); assert.equal(e.paints(), paints + 1);
	const baseline = { "a.ts": sha256(" ") }, state = () => e.changes.observe(e.root, "same-owner", baseline);
	await waitSaved(() => !state().pending); assert.deepEqual(state().changed, []); const identical = e.paints();
	e.write("a.ts", " "); await new Promise((r) => setTimeout(r, 550)); assert.deepEqual(state().changed, []); assert.equal(e.paints(), identical);
	e.write(".a.tmp", "\n"); renameSync(join(e.root, ".a.tmp"), join(e.root, "a.ts")); await waitSaved(() => state().changed.length === 1);
	e.write("a.ts", " "); await waitSaved(() => state().changed.length === 0);
	unlinkSync(join(e.root, "a.ts")); await waitSaved(() => state().changed.length === 1);
});

test("a missing or replaced parent folder recovers by reading only named files", async (t) => {
	const e = observer(t, { "new/deep/a.ts": null }); await waitSaved(() => !e.state().pending); assert.deepEqual(e.state().changed, []);
	mkdirSync(join(e.root, "new/deep"), { recursive: true }); e.write("new/deep/a.ts", "created"); await waitSaved(() => e.state().changed.length === 1);
	rmSync(join(e.root, "new"), { recursive: true }); await waitSaved(() => e.state().changed.length === 0);
	mkdirSync(join(e.root, "new/deep"), { recursive: true }); e.write("new/deep/a.ts", "created again"); await waitSaved(() => e.state().changed.length === 1);
});

test("switching owner, clearing, and late old reads cannot publish another target's saved status", async (t) => {
	const root = mkdtempSync(join(tmpdir(), "pair-late-saved-")); let paints = 0;
	const pending: ((bytes: Buffer | null) => void)[] = [];
	const changes = savedChanges(() => { paints++; }, { read: () => new Promise((resolve) => pending.push(resolve)), interval: 10000 });
	t.after(() => { changes.clear(); rmSync(root, { recursive: true, force: true }); });
	changes.observe(root, "WorkA/context/step", { "a.ts": null });
	changes.observe(root, "WorkB/context/step", { "a.ts": null }); assert.equal(pending.length, 2);
	pending[0](Buffer.from("old Work")); await new Promise((r) => setTimeout(r, 0)); assert.equal(paints, 0);
	pending[1](null); await waitSaved(() => paints === 1); assert.deepEqual(changes.observe(root, "WorkB/context/step", { "a.ts": null }).changed, []);
	changes.observe(root, "WorkB/context/new-step", { "a.ts": null }); changes.clear(); pending[2](Buffer.from("late step")); await new Promise((r) => setTimeout(r, 0)); assert.equal(paints, 1);
	writeFileSync(join(root, "a.ts"), "after disposal"); await new Promise((r) => setTimeout(r, 550)); assert.equal(paints, 1);
});

test("a save during an older asynchronous comparison discards that result and publishes only the fresh bytes", async (t) => {
	const root = mkdtempSync(join(tmpdir(), "pair-ordered-saved-")); writeFileSync(join(root, "a.ts"), "before");
	let release!: (bytes: Buffer) => void, saved!: () => void, reads = 0, paints = 0;
	// Deliver the save event explicitly; a wall-clock delay cannot order fs.watch under CI load.
	const watchFiles = ((_path: unknown, _options: unknown, event: (event: string, name: string) => void) => { saved = () => event("change", "a.ts"); return { on() { return this; }, close() {} }; }) as unknown as typeof watch;
	const changes = savedChanges(() => { paints++; }, { watch: watchFiles, read: async (cwd, path) => ++reads === 1 ? await new Promise<Buffer>((resolve) => { release = resolve; }) : await projectFiles(cwd).read(path), interval: 10000 });
	t.after(() => { changes.clear(); rmSync(root, { recursive: true, force: true }); });
	const state = () => changes.observe(root, "same target", { "a.ts": sha256("before") }); state();
	writeFileSync(join(root, "a.ts"), "after"); saved(); release(Buffer.from("before"));
	await waitSaved(() => !state().pending); assert.deepEqual(state().changed, ["a.ts"]); assert.equal(paints, 1);
});

test("switch, an unobserved frame and disposal close watches; late file callbacks cannot restart reads", async (t) => {
	const root = mkdtempSync(join(tmpdir(), "pair-watch-lease-")); t.after(() => rmSync(root, { recursive: true, force: true }));
	let closed = 0, reads = 0, paints = 0;
	const events: (() => void)[] = [], watchFiles = ((_path: unknown, _options: unknown, event: () => void) => { events.push(event); return { on() { return this; }, close() { closed++; } }; }) as unknown as typeof watch;
	const changes = savedChanges(() => { paints++; }, { watch: watchFiles, read: async () => { reads++; return null; }, interval: 10000 }); t.after(changes.clear);
	changes.begin(); changes.observe(root, "WorkA", { "a.ts": null }); changes.end(); await waitSaved(() => paints === 1);
	changes.begin(); changes.observe(root, "WorkB", { "b.ts": null }); changes.end(); assert.equal(closed, 1); await waitSaved(() => paints === 2);
	changes.begin(); changes.end(); assert.equal(closed, 2); changes.clear();
	const before = reads; for (const event of events) event(); await new Promise((resolve) => setTimeout(resolve, 0)); assert.equal(reads, before); assert.equal(paints, 2);
});

test("a named parent symlink outside the project never acquires a directory watcher or a saved-change pass", async (t) => {
	const root = mkdtempSync(join(tmpdir(), "pair-watch-root-")), outside = mkdtempSync(join(tmpdir(), "pair-watch-outside-"));
	writeFileSync(join(outside, "a.ts"), "outside"); symlinkSync(outside, join(root, "escape")); let watched = 0;
	const changes = savedChanges(() => {}, { watch: (() => { watched++; throw new Error("Must not watch outside the project"); }) as typeof watch });
	t.after(() => { changes.clear(); rmSync(root, { recursive: true, force: true }); rmSync(outside, { recursive: true, force: true }); });
	const state = () => changes.observe(root, "own target", { "escape/a.ts": null }); await waitSaved(() => !state().pending);
	assert.ok(state().error); assert.deepEqual(state().changed, []); assert.equal(watched, 0);
});

test("failed and passing checks compare with the assessed snapshot; checking and cancelled attempts never consume it", () => {
	const { card: note } = addCard({}, { kind: "guidance", path: "a.ts", start_line: 1, end_line: 1, text: "Change it.", code: { path: "a.ts", start_line: 1, end_line: 1, text: "original" }, baselines: { "a.ts": sha256("original"), "missing.ts": null }, files: ["missing.ts"] });
	const guidance = guidanceVersion(note), snapshot = { "a.ts": { digest: sha256("assessed"), text: "assessed" }, "missing.ts": { digest: null, text: null }, "extra.ts": { digest: sha256("bounded"), text: "bounded" } };
	const completed = { state: "failed", guidance, snapshot }, cancelled = { state: "cancelled", guidance, snapshot: { "a.ts": { digest: sha256("unverified"), text: "unverified" } } };
	assert.equal(assessedBaseline(note, [completed, cancelled])["a.ts"], sha256("assessed"));
	assert.deepEqual(Object.keys(namedBaseline(note, [completed, cancelled])), ["a.ts", "missing.ts"]);
	assert.equal(assessedBaseline(note, [{ ...completed, state: "passed" }, { ...cancelled, state: "checking" }])["a.ts"], sha256("assessed"));
	assert.equal(assessedBaseline(note, [{ ...completed, guidance: sha256("old guidance") }])["a.ts"], sha256("original"));
	assert.equal(savedChangeHint(["a.ts"], []), "Save a change to a.ts first."); assert.equal(savedChangeHint(["a.ts"], ["a.ts"]), "Saved change found in a.ts.");
});
