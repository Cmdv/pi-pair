import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { Value } from "typebox/value";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { theme } from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
import { painter } from "../src/view/theme/paint.ts";
import { countLabel, diffCounts, gutterDiff, reviewText } from "../src/view/components/review/text.ts";
import { closeStaleDiffTabs, diffMethods } from "../editors/vscode/src/diff.ts";
import { checkDiff, MAX_PAYLOAD_BYTES, type Diff } from "../protocol/diff.ts";
import { diff, closeDiff } from "../src/integrations/editor/adapter.ts";
import { diffSchema } from "../src/integrations/editor/protocol.ts";
import { reviewDiff, reviewFiles } from "../src/integrations/editor/diff.ts";
import { reviewNavigator } from "../src/view/components/review/navigator.ts";
import { comparisonKey, keepReview, restoreReviews, saveReview, reviewGroups, reviewInventory, type ReviewBatch } from "../src/app/reviews.ts";
import { boundedReviewFiles, checkReview } from "../src/core/work/reviews.ts";
import { openSlice, recordWrite, reviewChanges } from "../src/app/source-effects.ts";
import { diffHost } from "./fixtures/vscode-diff.ts";

const payload = (path = "source.ts"): Diff => ({ phase: "review", id: randomUUID(), request: 2, task: "3: Diffs", partial: false,
	files: [{ path, before: "before\r\n", after: "after\r\n", requests: [1, 2], changedSince: false }] });
function fixture(t: TestContext) {
	const root = realpathSync.native(mkdtempSync(join(tmpdir(), "pair-diffs-")));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const f = diffHost(), viewer = diffMethods(f.host), controller = new AbortController();
	t.after(() => viewer.dispose());
	const owner = { id: randomUUID(), root, signal: controller.signal };
	return { ...f, viewer, root, owner, controller };
}

test("Changes render numbered gutters without repeating file or unified headers, keeping the exact patch separately", () => {
	initTheme("dark");
	const p = painter(theme, true), c = { t: theme, p, w: 40 }, file = { path: "example.ts", before: "unchanged\nold value\n", after: "unchanged\nnew value\n" }, cache = reviewText();
	const patch = cache.text(file); assert.match(patch, /---.*example\.ts/); assert.match(patch, /@@/);
	assert.deepEqual(diffCounts(file), { added: 1, removed: 1 });
	assert.deepEqual(diffCounts({ path: "new.ts", before: null, after: "one\ntwo\n" }), { added: 2, removed: 0 });
	assert.deepEqual(diffCounts({ path: "header-like.ts", before: "---source\n", after: "+++source\n" }), { added: 1, removed: 1 });
	assert.equal(diffCounts({ path: "missing.ts", unavailable: "No saved snapshot." }), undefined);
	for (const width of [18, 40, 80]) {
		const lines = cache.lines(file, c, width).map(stripTerminalSequences), text = lines.join("\n");
		assert.match(text, /1\s+1 │/); assert.match(text, /2\s+│ - old/); assert.match(text, /2 │ \+ new/);
		if (width >= 40) { assert.match(text, /unchanged/); assert.match(text, /old value/); assert.match(text, /new value/); }
		assert.doesNotMatch(text, /example\.ts|@@|---|\+\+\+/); assert.ok(lines.every((line) => visibleWidth(line) <= width));
		assert.equal(cache.text(file), patch, "layout never changes the editor snapshot");
	}
	const hunks = gutterDiff(p, "--- a\n+++ a\n@@ -2 +2 @@\n----source\n++++source\n\\ No newline at end of file\n@@ -9 +9 @@\n-old\n+new\n", 50).map(stripTerminalSequences).join("\n");
	assert.match(hunks, /2\s+│ - ---source/); assert.match(hunks, /2 │ \+ \+\+\+source/); assert.match(hunks, /No newline at end of file/); assert.match(hunks, /…/); assert.match(hunks, /9 │ \+ new/);
	const large = { path: "large.ts", before: "old\n".repeat(1001), after: "new\n".repeat(1001) };
	assert.match(cache.lines(large, c, 80).map(stripTerminalSequences).join("\n"), /Large change: exact full-file replacement/);
	assert.equal(diffCounts(large), undefined, "a bounded replacement preview must not become an inflated churn count");
	assert.match(countLabel(large), /Line counts unavailable.*bounded diff/);
});

test("large-file counts use exact endpoints, including separated hunks and newline-only changes", () => {
	const rows = Array.from({ length: 2000 }, (_, i) => `line ${i}\n`), before = rows.join("");
	const inserted = [...rows.slice(0, 835), ...Array.from({ length: 14 }, (_, i) => `inserted ${i}\n`), ...rows.slice(835)].join("");
	const first = { path: "large.rs", before, after: inserted };
	assert.match(reviewText().text(first), /not a minimal diff/, "rendering can still be bounded independently");
	assert.deepEqual(diffCounts(first), { added: 14, removed: 0 });
	const changed = [...rows]; changed.splice(1750, 1, "new A\n", "new B\n"); changed.splice(10, 1, "early\n");
	assert.deepEqual(diffCounts({ path: "separated.rs", before, after: changed.join("") }), { added: 3, removed: 2 });
	const second = [...rows]; second.splice(1153, 2, ...Array.from({ length: 38 }, (_, i) => `replacement ${i}\n`));
	assert.deepEqual(diffCounts({ path: "second-audit.rs", before, after: second.join("") }), { added: 38, removed: 2 });
	assert.deepEqual(diffCounts({ path: "no-newline", before: "same", after: "same\n" }), { added: 1, removed: 1 });
	assert.deepEqual(diffCounts({ path: "crlf", before: "same\r\n", after: "same\n" }), { added: 1, removed: 1 });
	assert.equal(diffCounts({ path: "bounded", before: "old\n".repeat(8000), after: "new\n".repeat(8000) }), undefined);
	assert.deepEqual(diffCounts(first), { added: 14, removed: 0 }, "other comparisons never alter a saved count");
});

test("diff validation bounds serialized text and rejects misleading or malformed snapshots before transport", async () => {
	const valid = payload();
	assert.ok(Value.Check(diffSchema, valid)); assert.equal(checkDiff(valid), valid);
	for (const focus of [true, false]) { const focused = { ...valid, focus }; assert.ok(Value.Check(diffSchema, focused)); assert.equal(checkDiff(focused), focused); }
	const why = (text: string) => ({ ...valid, files: [{ ...valid.files[0], why: text }] });
	assert.ok(Value.Check(diffSchema, why("Retries the request.")));
	checkDiff(why("Retries the request."));
	for (const bad of [null, { ...valid, extra: true }, { ...valid, id: "-".repeat(36) }, { ...valid, files: [] }, { ...valid, request: 0 },
		{ ...valid, phase: "proposed" }, { ...valid, focus: "yes" }, { ...valid, files: [{ path: "../escape", before: "a", after: "b" }] }, why(""), why(" "), why("x".repeat(301))]) {
		assert.equal(Value.Check(diffSchema, bad), false); assert.throws(() => checkDiff(bad));
	}
	for (const bad of ["\0", "\uFFFD", "\uD800", "x".repeat(256 * 1024 + 1)]) assert.throws(() => checkDiff({ ...valid, files: [{ path: "a", before: "", after: bad }] }));
	assert.throws(() => checkDiff({ ...valid, files: [{ path: "a", before: "same", after: "same" }] }));
	const escaped = { ...valid, files: [{ path: "a", before: "", after: "\x01".repeat(256 * 1024) }] };
	assert.ok(Buffer.byteLength(JSON.stringify(escaped)) > MAX_PAYLOAD_BYTES);
	assert.throws(() => checkDiff(escaped), /too large/);
	await assert.rejects(diff(async () => assert.fail("invalid diff must not reach transport"), escaped), /too large/);
	for (const reply of [{ ok: false, error: "failed" }, { ok: true, approved: true }, null]) {
		await assert.rejects(diff(async () => reply, valid));
		await assert.rejects(closeDiff(async () => reply, valid.id));
	}
	const controller = new AbortController();
	await assert.rejects(diff(async () => { controller.abort(); return { ok: true }; }, valid, controller.signal), /abort/i);
});

test("mixed reviews retain project diffs and disclose omitted files without saving outside names or contents", (t) => {
	const { root } = fixture(t), outside = realpathSync.native(mkdtempSync(join(tmpdir(), "pair-review-outside-")));
	t.after(() => rmSync(outside, { recursive: true, force: true }));
	const target = join(outside, "private.txt"), local = join(root, "local.txt");
	writeFileSync(target, "outside baseline"); symlinkSync(target, join(root, "alias.txt"));
	const slice = openSlice(root, ["alias.txt", "local.txt"]);
	writeFileSync(target, "outside result"); recordWrite(slice, target, "outside result", true);
	writeFileSync(local, "inside result"); recordWrite(slice, local, "inside result");
	// The external file can even stop being a file: a repaint must not reread it.
	rmSync(target); mkdirSync(target);
	const batches: ReviewBatch[] = [], report = { status: "implemented" as const, summary: "Updated files", changes: [{ path: "alias.txt", why: "Outside edit" }] };
	keepReview(batches, { id: 1, historyId: randomUUID(), slice, report }, false);
	const saved = saveReview(root, batches[0], randomUUID()); checkReview(saved);
	assert.deepEqual(saved.recorded, ["local.txt"]); assert.deepEqual(saved.approved, []);
	assert.equal(saved.omittedFiles, true); assert.doesNotMatch(JSON.stringify(saved), /alias\.txt|private\.txt|outside (?:baseline|result)|Outside edit/);
	for (const batch of [batches[0], restoreReviews([saved], [])[0]]) {
		const review = reviewInventory(root, { batch, report });
		assert.match(review.notice!, /limited to project files/);
		assert.deepEqual(review.files.map(({ path, after }) => [path, after]), [["local.txt", "inside result"]]);
		assert.equal(review.unreviewed, 1);
	}
});

test("review inventory preserves separate versions and previews large reviews one bounded comparison at a time", async (t) => {
	const { root } = fixture(t), path = join(root, "a.txt");
	writeFileSync(path, "\uFEFFbefore\r\n");
	const first = openSlice(root, ["a.txt"]);
	recordWrite(first, path, "\uFEFFmodel one\r\n"); writeFileSync(path, "user's intervening edit\n");
	const second = openSlice(root, ["a.txt"]);
	recordWrite(second, path, ""); writeFileSync(path, "later user text");
	const evidence = reviewChanges([{ request: 1, slice: first }, { request: 2, slice: second }]);
	const result = reviewDiff(root, 2, "3", true, evidence);
	assert.deepEqual(result.files, [
		{ path: "a.txt", before: "\uFEFFbefore\r\n", after: "\uFEFFmodel one\r\n", requests: [1], changedSince: true },
		{ path: "a.txt", before: "user's intervening edit\n", after: "", requests: [2], changedSince: true },
	]);
	const batches: ReviewBatch[] = [], report = { status: "implemented" as const, summary: "First handback", changes: [{ path: "a.txt", why: "Two model versions" }] };
	const liveRun = { id: 1, historyId: randomUUID(), slice: first };
	keepReview(batches, liveRun, true); keepReview(batches, liveRun, true);
	assert.equal(batches[0].slices.length, 1, "publishing completed writes never duplicates the live slice");
	assert.equal(batches[0].revision, 2);
	const pending = saveReview(root, batches[0], randomUUID());
	batches.splice(0, batches.length, ...restoreReviews(JSON.parse(JSON.stringify([pending])), []));
	assert.equal(batches[0].slices.length, 0, "restored text is not restored write authority");
	keepReview(batches, { id: 2, historyId: randomUUID(), slice: second }, true);
	keepReview(batches, { id: 3, historyId: randomUUID(), report }, false);
	assert.equal(batches.length, 1, "pauses accumulate until an explicit report, including a report-only request");
	const groups = () => reviewGroups(batches, []), inventory = () => reviewInventory(root, groups()[0]);
	assert.equal(reviewGroups(batches, [{ id: `${batches[0].reportId}:tool:report`, channel: "work", kind: "message", who: "Model", time: 0, text: "", report }])[0].id, pending.id, "handback keeps the in-progress group's identity");
	assert.deepEqual(inventory().files, result.files.map((file) => ({ ...file, why: "Two model versions" })));
	const saved = saveReview(root, batches[0], pending.contextId); checkReview(saved);
	const restoredBatch = restoreReviews(JSON.parse(JSON.stringify([saved])), [])[0];
	assert.deepEqual(reviewInventory(root, { batch: restoredBatch }).files, inventory().files);
	assert.equal(restoredBatch.reviewed.size, 0); assert.equal(restoredBatch.slices.length, 0);
	assert.equal(inventory().files.length, 2); batches[0].reviewed.add(comparisonKey(inventory().files[0]));
	assert.equal(inventory().unreviewed, 1, "every comparison of the file must be marked");
	batches[0].reviewed.add(comparisonKey(inventory().files[1])); assert.equal(inventory().unreviewed, 0);
	keepReview(batches, { id: 4, historyId: randomUUID(), slice: second, report }, false);
	assert.equal(batches.length, 2); assert.equal(reviewInventory(root, groups()[1]).files.length, 1);
	assert.equal(reviewInventory(root, groups()[1]).unreviewed, 1, "a later handback never inherits earlier marks");
	const restored = reviewGroups([], [{ id: "reported:tool:report", channel: "work", kind: "message", who: "Model", time: 0, text: "", report }])[0];
	const missing = reviewInventory(root, restored); assert.equal(missing.unavailable, true); assert.equal(missing.unreviewed, 1);
	const unavailable = reviewNavigator({ files: missing.files, request: 1, task: null, partial: false, connection: Promise.resolve(undefined), current: () => true, redraw() {}, warn: assert.fail });
	unavailable.unreviewed = true; unavailable.mark(); assert.equal(unavailable.reviewed.size, 0); assert.equal(unavailable.visible().length, 1); unavailable.close();
	const covered: ReviewBatch[] = [], coveredPath = join(root, "covered.ts"); writeFileSync(coveredPath, "original\n");
	const apply = (after: string, reviewed: boolean, id: number) => {
		const slice = openSlice(root, ["covered.ts"]); writeFileSync(coveredPath, after); recordWrite(slice, coveredPath, after, reviewed);
		keepReview(covered, { id, historyId: randomUUID(), slice }, false);
	};
	apply("approved one\n", true, 5); const receipt = saveReview(root, covered[0], pending.contextId); checkReview(receipt);
	assert.equal(receipt.approved?.length, 1); covered.splice(0, covered.length, ...restoreReviews([receipt], []));
	apply("approved two\n", true, 6);
	assert.equal(reviewInventory(root, { batch: covered[0] }).unreviewed, 0, "restored and live approved constituents stay reviewed");
	const complete = saveReview(root, covered[0], pending.contextId); checkReview(complete);
	assert.equal(complete.approved?.length, 1); assert.notEqual(complete.approved![0], receipt.approved![0]);
	const approved = reviewInventory(root, { batch: covered[0] });
	const preReviewed = reviewNavigator({ files: approved.files, approved: approved.approved, request: 6, task: null, partial: false,
		connection: Promise.resolve(undefined), current: () => true, redraw() {}, warn: assert.fail });
	preReviewed.mark(); assert.equal(preReviewed.reviewed.size, 1); preReviewed.close();
	apply("unreviewed follow-up\n", false, 7);
	assert.equal(reviewInventory(root, { batch: covered[0] }).unreviewed, 1);
	assert.equal(saveReview(root, covered[0], pending.contextId).approved?.length, 0);
	assert.throws(() => checkReview({ ...complete, approved: ["0".repeat(64)] }), /review/i);
	assert.throws(() => checkReview({ ...complete, files: complete.files.map((file) => ({ path: file.path, unavailable: "Missing" })) }), /review/i);
	const omitted = reviewDiff(root, 2, null, false, [{ ...evidence[0], after: "x".repeat(256 * 1024 + 1) }]);
	assert.ok(omitted.files[0].unavailable); assert.equal(omitted.files[0].after, undefined);
	assert.throws(() => reviewDiff(root, 2, null, false, [{ ...evidence[0], target: join(root, "..", "outside") }]), /outside the project.*Open its project/);
	// The report names files project-relative; the tool may have used another spelling of the same file.
	const named = openSlice(root, ["./b.txt"]);
	recordWrite(named, join(root, "b.txt"), "b\n");
	assert.equal(reviewDiff(root, 3, null, false, reviewChanges([{ request: 3, slice: named }]), new Map([["b.txt", "Adds b."]])).files[0].why, "Adds b.");
	const many = Array.from({ length: 70 }, (_, i) => ({ ...evidence[0], target: join(root, `file-${i}.ts`), before: "a".repeat(32 * 1024), after: "b".repeat(32 * 1024) }));
	assert.throws(() => reviewDiff(root, 3, null, false, many), /at most 64 files.*try again/);
	const files = reviewFiles(root, many); assert.equal(files.length, 70); assert.ok(files.every((file) => !file.unavailable));
	const large = Array.from({ length: 40 }, (_, i) => ({ path: `large-${i}.ts`, before: "a".repeat(256 * 1024), after: "b".repeat(256 * 1024) }));
	const bounded = boundedReviewFiles(large); assert.equal(bounded.length, large.length); assert.ok(bounded.some((file) => file.unavailable));
	assert.ok(bounded.filter((file) => file.unavailable).every((file) => file.before === undefined && file.after === undefined));
	checkReview({ ...saved, files: bounded }); assert.throws(() => checkReview({ ...saved, files: large }), /8 MiB/);
	const sent: [string, any][] = []; let release!: () => void;
	let held = new Promise<void>((resolve) => { release = resolve; });
	const connection = Promise.resolve({ signal: new AbortController().signal, capabilities: new Set(["diff", "diff_close"]),
		send: async (method: string, args: unknown) => { sent.push([method, args]); if (method === "diff") await held; return { ok: true }; } });
	const navigator = reviewNavigator({ files, request: 3, task: null, partial: false, connection, current: () => true, redraw() {}, warn: assert.fail });
	const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
	navigator.preview(); await turn(); navigator.select(1); navigator.select(69); release(); await turn();
	const opened = sent.filter(([method]) => method === "diff").map(([, args]) => args);
	assert.deepEqual(opened.map((value) => value.files.map((file: any) => file.path)), [["file-0.ts"], ["file-69.ts"]], "only the latest queued selection is opened");
	assert.ok(opened.every((value) => !value.focus && Buffer.byteLength(JSON.stringify(value)) <= MAX_PAYLOAD_BYTES));
	assert.equal(sent[1][0], "diff_close"); assert.equal(sent[1][1].id, opened[0].id);
	held = new Promise<void>((resolve) => { release = resolve; }); navigator.select(2); await turn();
	const late = sent.at(-1)![1]; navigator.close();
	const reopened = reviewNavigator({ files: [...files].reverse().concat(missing.files), request: 3, task: null, partial: false, connection, current: () => true, redraw() {}, warn: assert.fail });
	reopened.preview(); await turn(); assert.equal(sent.at(-1)![1], late, "a reopened navigator waits for the old preview");
	release(); await turn();
	assert.equal(sent.at(-2)![0], "diff_close"); assert.equal(sent.at(-2)![1].id, late.id, "a late preview retires before its replacement opens");
	assert.equal(sent.at(-1)![1].files[0].path, "file-69.ts");
	const previews = sent.filter(([method]) => method === "diff").length;
	reopened.select(files.length); await turn(); assert.equal(reopened.mode, "local");
	assert.equal(sent.filter(([method]) => method === "diff").length, previews, "an unavailable modal row retires the previous preview without opening a replacement");
	reopened.close(); await turn();
	assert.equal(sent.at(-1)![0], "diff_close");
	assert.equal(sent.at(-1)![1].id, sent.filter(([method]) => method === "diff").at(-1)![1].id);
	const manual = reviewNavigator({ files, request: 3, task: null, partial: false, connection, manual: true, current: () => true, redraw() {}, warn: assert.fail });
	const beforeManual = sent.filter(([method]) => method === "diff").length;
	manual.select(1); await turn(); manual.mark(); assert.equal(manual.reviewed.size, 1, "a selected snapshot can be reviewed without opening its diff");
	assert.equal(sent.filter(([method]) => method === "diff").length, beforeManual);
	held = new Promise<void>((resolve) => { release = resolve; }); manual.open(); await turn();
	const hiddenLate = sent.at(-1)![1], pendingEvents = sent.length;
	manual.open(); await turn(); assert.equal(sent.length, pendingEvents, "Enter while opening the same diff is a no-op");
	manual.hide(); manual.mark(); release(); await turn();
	assert.equal(manual.showing, false); assert.equal(manual.reviewed.size, 1);
	assert.deepEqual(sent.at(-1), ["diff_close", { id: hiddenLate.id }], "hiding retires an in-flight preview when it arrives");
	manual.open(); await turn(); const active = sent.at(-1), events = sent.length;
	manual.select(2); await turn(); assert.equal(sent.length, events, "selection neither replaces nor closes the active comparison");
	assert.equal(manual.active, files[1]); assert.equal(manual.showing, true); assert.equal(active![1].focus, undefined);
	manual.mark(); await turn(); assert.equal(manual.reviewed.size, 1); assert.equal(manual.showing, false);
	assert.ok(manual.reviewed.has(files[1])); assert.ok(!manual.reviewed.has(files[2]), "r marks the shown file, never the newly highlighted one");
	assert.equal(sent.at(-1)![0], "diff_close");
	manual.open(); manual.select(3); await turn();
	assert.equal(sent.at(-1)![1].files[0].path, files[2].path, "queued opening captures the file before later selection moves");
	const replaced = sent.at(-1)![1]; manual.open(); await turn();
	assert.deepEqual(sent.at(-2), ["diff_close", { id: replaced.id }]);
	assert.equal(sent.at(-1)![1].files[0].path, files[3].path, "one Enter replaces the old comparison with the selected one");
	const sameEvents = sent.length; manual.open(); await turn(); assert.equal(sent.length, sameEvents, "Enter never closes an already open comparison");
	manual.select(4); manual.mark(); await turn(); assert.ok(manual.reviewed.has(files[3])); assert.ok(!manual.reviewed.has(files[4]));
	const hiddenEvents = sent.length; manual.hide(); manual.hide(); await turn(); assert.equal(sent.length, hiddenEvents, "already hidden is a no-op");
	manual.open(); await turn(); manual.local(); await turn();
	const frozen = manual.active, liveEvents = sent.length;
	manual.readerTop = 7; manual.top = 3; manual.query = "file-";
	const changed = files.map((file, i) => i === 1 || i === 4 ? { ...file, after: "updated while working" } : { ...file });
	const added = { path: "file-new.ts", before: null, after: "new file", requests: [3] };
	manual.update({ files: [added, ...changed], request: 3, partial: true, scope: "In-progress changes" });
	await turn();
	assert.equal(sent.length, liveEvents, "refresh neither opens nor closes an editor preview");
	assert.equal(manual.active, frozen); assert.equal(manual.reader, true); assert.equal(manual.readerTop, 7);
	assert.equal(manual.top, 3); assert.equal(manual.query, "file-"); assert.equal(manual.file(), changed[4], "selection follows the path when rows shift");
	assert.equal(manual.reviewed.size, 1, "only the unchanged exact comparison retains its mark");
	manual.mark(); await turn();
	assert.equal(manual.reviewed.size, 1, "marking the frozen reader cannot mark the file's new snapshot");
	manual.mark(); assert.equal(manual.reviewed.size, 2, "the current snapshot can be marked separately");
	manual.update({ files: [added, ...changed.filter((file) => file.path !== changed[4].path)], request: 3, partial: false, scope: "Handback 1" });
	assert.equal(manual.reviewed.size, 1); assert.equal(manual.file(), added, "a removed net-zero row cannot leave an invalid selection");
	manual.close(); await turn();
	let redraws = 0, warnings = 0;
	const retired = reviewNavigator({ files, request: 3, task: null, partial: false, connection, current: () => true,
		redraw() { if (++redraws > 1) throw new Error("Retired view"); },
		warn() { warnings++; throw new Error("Retired warning UI"); } });
	retired.preview(); await turn();
	assert.equal(warnings, 1, "a detached redraw failure is caught even when its warning UI has retired");
	retired.close(); await turn();
});

test("VS Code native diffs preserve exact snapshots, dirty sources, labels and focus without opening real files", async (t) => {
	const f = fixture(t), value = payload();
	writeFileSync(join(f.root, "source.ts"), "saved");
	f.documents.push({ uri: { scheme: "file", fsPath: join(f.root, "source.ts"), authority: "" }, isDirty: true });
	value.files[0].changedSince = true;
	if (value.phase === "review") value.partial = true;
	value.files.push({ path: "new.txt", before: null, after: "", requests: [2] });
	assert.deepEqual(await f.viewer.methods.diff(value, f.owner), { ok: true });
	assert.equal(f.opened.length, 2);
	assert.equal(f.opened[0].before, ""); assert.equal(f.opened[0].after, ""); assert.match(f.opened[0].title, /new file; emptied file/);
	const shown = f.opened[1];
	assert.equal(shown.before, "before\r\n"); assert.equal(shown.after, "after\r\n");
	assert.match(shown.title, /REVIEW.*changed since.*unsaved.*partial.*requests 1, 2/);
	assert.deepEqual(shown.options, { preserveFocus: true, preview: false, viewColumn: 3 });
	assert.doesNotMatch(shown.left.toString(), /source|before%|\r|\n/);
	assert.equal(f.documents.length, 1, "no source documents opened");
	assert.equal(f.documents[0].isDirty, true);
	const selected = payload(); await f.viewer.methods.diff(selected, f.owner);
	assert.deepEqual(f.opened.at(-1)!.options, { preserveFocus: true, preview: false, viewColumn: 3 });
	await f.viewer.methods.diff_close({ id: selected.id }, f.owner);
	await f.viewer.methods.diff({ ...payload(), focus: true }, f.owner);
	assert.deepEqual(f.opened.at(-1)!.options, { preserveFocus: false, preview: false, viewColumn: 3 }, "only explicit opening focuses the native diff");
});

test("diff close, local tab closure and disconnect clean only owned snapshots", async (t) => {
	const f = fixture(t), first = payload(), second = payload(), other = { ...f.owner, id: randomUUID() };
	const source = { input: new f.host.TabInputText(f.uri("file:/project/prior.ts") as any), isPreview: true, isDirty: false };
	f.tabs.push(source);
	await f.viewer.methods.diff(first, f.owner); await f.viewer.methods.diff(second, other);
	assert.ok(f.tabs.includes(source), "opening reviews never replaces the prior source preview");
	const provider = f.providers.get(f.opened[0].left.scheme), old = f.opened[0].left;
	const refreshed: string[] = [];
	const refresh = provider.onDidChange((uri: any) => refreshed.push(provider.provideTextDocumentContent(uri)));
	t.after(() => refresh.dispose());
	assert.deepEqual(await f.viewer.methods.diff_close({ id: first.id }, other), { ok: true });
	assert.equal(f.tabs.length, 3, "another owner cannot close a diff or the source preview");
	f.viewer.disconnect(f.owner);
	assert.equal(f.tabs.length, 2); assert.equal(provider.provideTextDocumentContent(old), "This Pair snapshot is no longer available.");
	const current = f.opened[1].left;
	await f.host.window.tabGroups.close(f.tabs.filter(tab => tab !== source), true);
	assert.equal(provider.provideTextDocumentContent(current), "This Pair snapshot is no longer available.");
	assert.deepEqual(refreshed, Array(4).fill("This Pair snapshot is no longer available."), "VS Code can refresh released documents without a rejected provider request");
	assert.deepEqual(await f.viewer.methods.diff_close({ id: second.id }, other), { ok: true }, "already closed is a no-op");
	assert.deepEqual(f.tabs, [source]);
	assert.equal(f.host.window.tabGroups.all.length, 1, "closing reviews keeps the original source group open");
	assert.equal(source.isPreview, true, "preserving the source does not pin it");
});

test("diffs reject unsafe paths, expired requests and over-budget retention", async (t) => {
	const f = fixture(t);
	const failure = async (value: unknown) => assert.equal((await f.viewer.methods.diff(value, f.owner) as any).ok, false);
	await failure({ ...payload(), files: [{ path: "../escape", before: "a", after: "b" }] });
	if (process.platform !== "win32") {
		symlinkSync(join(f.root, ".."), join(f.root, "escape"));
		await failure(payload("escape/file.txt"));
	}
	f.state.trusted = false; await failure(payload()); f.state.trusted = true;
	assert.equal(f.opened.length, 0);
	for (let i = 0; i < 8; i++) assert.deepEqual(await f.viewer.methods.diff(payload(), f.owner), { ok: true });
	await failure(payload());
	await f.host.window.tabGroups.close([...f.tabs], true);
	f.state.opening = async () => { f.controller.abort(); };
	await failure(payload());
	assert.equal(f.tabs.length, 0, "a tab arriving after cancellation is also removed");
});

test("unavailable records warn without pretending to show text; a failed batch releases every opened view", async (t) => {
	const f = fixture(t), value = payload();
	value.files.push({ path: "too-large.txt", unavailable: "Snapshot too large." });
	assert.deepEqual(await f.viewer.methods.diff(value, f.owner), { ok: true });
	assert.match(f.warnings[0], /too-large.txt: Snapshot too large/);
	const bad = payload(); bad.files.push({ path: "second.txt", before: "a", after: "b" });
	let count = 0;
	f.state.opening = async () => { if (++count === 2) throw new Error("Cannot open diff"); };
	assert.deepEqual(await f.viewer.methods.diff(bad, f.owner), { ok: false, error: "Cannot open diff" });
	assert.equal(f.tabs.length, 1, "the earlier successful review survives the failed one");
});

test("activation closes only restored shells of dead per-launch diff providers", async () => {
	const f = diffHost();
	const host = f.host as any;
	const stale = [
		{ input: new host.TabInputTextDiff(f.uri("pi-pair-diff-old:/token/before.ts"), f.uri("pi-pair-diff-old:/token/after.ts")) },
		{ input: new host.TabInputText(f.uri("pi-pair-diff-old:/token/after.ts")) },
	];
	const kept = [
		{ input: new host.TabInputText(f.uri("file:/project/a.ts")) },
		{ input: new host.TabInputTextDiff(f.uri("git:/a.ts"), f.uri("file:/a.ts")) },
		{ input: undefined }, // Webview and terminal tabs carry no URIs.
	];
	f.tabs.push(...stale, ...kept);
	assert.equal(await closeStaleDiffTabs(f.host), true);
	assert.deepEqual(f.tabs, kept, "real files, other providers and non-text tabs are untouched");
	assert.equal(closeStaleDiffTabs(f.host), undefined, "nothing stale means no close call");
	assert.deepEqual(f.tabs, kept);
});
