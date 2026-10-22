import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { Value } from "typebox/value";
import { closeStaleDiffTabs, diffMethods } from "../editors/vscode/src/diff.ts";
import { checkDiff, MAX_PAYLOAD_BYTES, type Diff } from "../protocol/diff.ts";
import { diff, closeDiff } from "../src/adapter.ts";
import { diffSchema } from "../src/protocol.ts";
import { reviewDiff } from "../src/diff.ts";
import { openSlice, recordWrite, reviewChanges } from "../src/effects.ts";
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

test("diff validation bounds serialized text and rejects misleading or malformed snapshots before transport", async () => {
	const valid = payload();
	assert.ok(Value.Check(diffSchema, valid)); assert.equal(checkDiff(valid), valid);
	const why = (text: string) => ({ ...valid, files: [{ ...valid.files[0], why: text }] });
	assert.ok(Value.Check(diffSchema, why("Retries the request.")));
	checkDiff(why("Retries the request."));
	for (const bad of [null, { ...valid, extra: true }, { ...valid, id: "-".repeat(36) }, { ...valid, files: [] }, { ...valid, request: 0 },
		{ ...valid, phase: "proposed" }, { ...valid, files: [{ path: "../escape", before: "a", after: "b" }] }, why(""), why(" "), why("x".repeat(301))]) {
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

test("review payload preserves separate model versions and labels omitted snapshots instead of truncating them", (t) => {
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
	const omitted = reviewDiff(root, 2, null, false, [{ ...evidence[0], after: "x".repeat(256 * 1024 + 1) }]);
	assert.ok(omitted.files[0].unavailable); assert.equal(omitted.files[0].after, undefined);
	assert.throws(() => reviewDiff(root, 2, null, false, [{ ...evidence[0], target: join(root, "..", "outside") }]), /external/);
	// The report names files project-relative; the tool may have used another spelling of the same file.
	const named = openSlice(root, ["./b.txt"]);
	recordWrite(named, join(root, "b.txt"), "b\n");
	assert.equal(reviewDiff(root, 3, null, false, reviewChanges([{ request: 3, slice: named }]), new Map([["b.txt", "Adds b."]])).files[0].why, "Adds b.");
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
});

test("diff close, local tab closure and disconnect clean only owned snapshots", async (t) => {
	const f = fixture(t), first = payload(), second = payload(), other = { ...f.owner, id: randomUUID() };
	await f.viewer.methods.diff(first, f.owner); await f.viewer.methods.diff(second, other);
	const provider = f.providers.get(f.opened[0].left.scheme), old = f.opened[0].left;
	const refreshed: string[] = [];
	const refresh = provider.onDidChange((uri: any) => refreshed.push(provider.provideTextDocumentContent(uri)));
	t.after(() => refresh.dispose());
	assert.deepEqual(await f.viewer.methods.diff_close({ id: first.id }, other), { ok: true });
	assert.equal(f.tabs.length, 2, "another owner cannot close a diff");
	f.viewer.disconnect(f.owner);
	assert.equal(f.tabs.length, 1); assert.equal(provider.provideTextDocumentContent(old), "This Pair snapshot is no longer available.");
	const current = f.opened[1].left;
	await f.host.window.tabGroups.close(f.tabs, true);
	assert.equal(provider.provideTextDocumentContent(current), "This Pair snapshot is no longer available.");
	assert.deepEqual(refreshed, Array(4).fill("This Pair snapshot is no longer available."), "VS Code can refresh released documents without a rejected provider request");
	assert.deepEqual(await f.viewer.methods.diff_close({ id: second.id }, other), { ok: true }, "already closed is a no-op");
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
