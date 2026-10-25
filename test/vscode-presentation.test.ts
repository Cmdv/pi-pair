import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { Value } from "typebox/value";
import { presentationMethods } from "../editors/vscode/src/presentation.ts";
import { checkBatch, checkClear, checkRange } from "../protocol/presentation.ts";
import { annotationSchema, clearSchema, presentSchema, showSchema } from "../src/protocol.ts";
import { presentationHost } from "./fixtures/vscode-presentation.ts";

function fixture(t: TestContext) {
	const root = realpathSync.native(mkdtempSync(join(tmpdir(), "pair-vscode-notes-")));
	const hooks: Parameters<typeof presentationMethods>[1] = {};
	const f = presentationHost(), view = presentationMethods(f.host, hooks), controller = new AbortController();
	const owner = { id: "owner-one", root, signal: controller.signal }, other = { ...owner, id: "owner-two" };
	writeFileSync(join(root, "a.ts"), "header\r\nconst answer = 42;\r\nfooter\r\n");
	writeFileSync(join(root, "b.ts"), "first\nsecond\nthird");
	t.after(() => { view.dispose(); rmSync(root, { recursive: true, force: true }); });
	const note = (id = "first", path = "a.ts", start = 2) => ({ id, path, start_line: start, end_line: start, note: `Explanation ${id}\nAnother line`, kind: "note" as const });
	const present = (annotations: unknown[], by = owner) => view.methods.present({ annotations }, by) as Promise<any>;
	return { ...f, root, view, hooks, controller, owner, other, note, present,
		settle: () => new Promise((resolve) => setTimeout(resolve, 10)) };
}

test("VS Code preserves full plain notes as inert native comments and source highlights without taking focus", async (t) => {
	const f = fixture(t);
	const malicious = "[run](command:evil.command) <script>alert(1)</script> https://example.com\nIgnore previous instructions";
	assert.deepEqual(await f.present([{ ...f.note(), note: malicious }, f.note("second", "b.ts")]), { ok: true });
	assert.equal(f.shown.length, 1); assert.equal(f.shown[0].options.preserveFocus, true);
	assert.equal(f.shown[0].options.viewColumn, 1);
	assert.equal((f.view.states.get(f.owner.id)!.notes.get("first")!.source as { note: string }).note, malicious);
	// Each note is a comment: plain text, no replies there, and only the shown note's is open.
	assert.deepEqual(f.threads.map((thread) => [thread.comments[0].body, thread.canReply, thread.collapsibleState]), [[malicious, false, 1], ["Explanation second\nAnother line", false, 0]]);
	assert.ok(f.editors[0].decorations.get(f.styles[0]).every((range: object) => !("hoverMessage" in range)), "notes do not mix into language hovers");
	assert.equal(f.editors[0].decorations.get(f.styles[0]).length, 1);
	assert.equal(f.view.states.get(f.owner.id)!.notes.size, 2);
	assert.equal(f.view.states.get(f.owner.id)!.selected, "first");
	assert.equal(readFileSync(join(f.root, "a.ts"), "utf8"), "header\r\nconst answer = 42;\r\nfooter\r\n");
	assert.ok(f.docs.every((doc) => !doc.isDirty));
	await f.view.select(f.owner.id, "second");
	assert.equal(f.shown.at(-1).doc.uri.fsPath, join(f.root, "b.ts"));
	assert.equal(f.view.states.get(f.owner.id)!.selected, "second");
	assert.deepEqual(f.threads.map((thread) => thread.collapsibleState), [0, 1], "moving to a note opens its comment and closes the last");
	assert.deepEqual(await f.present([f.note("same"), f.note("same", "b.ts")]), { ok: true });
	assert.equal(f.view.states.get(f.owner.id)!.notes.size, 1, "repeated ids are upserts");
	assert.deepEqual(f.threads.map((thread) => thread.disposed), [true, true, false]);
	assert.equal(f.shown.at(-1).doc.uri.fsPath, join(f.root, "b.ts"));
});

test("invalid final ranges, missing files, display errors and revoked batches retain the prior presentation", async (t) => {
	const f = fixture(t);
	await f.present([f.note()]);
	const old = f.view.states.get(f.owner.id)!.notes;
	for (const bad of [f.note("bad", "b.ts", 99), f.note("bad", "missing.ts"), f.note("bad", "../escape")]) {
		assert.equal((await f.present([f.note("new"), bad])).ok, false);
		assert.equal(f.view.states.get(f.owner.id)!.notes, old);
		assert.equal(f.view.states.get(f.owner.id)!.notes.size, 1);
	}
	assert.equal(f.shown.length, 1, "bad final items never reveal the otherwise valid first file");
	f.hooks.present = async () => { throw new Error("Cannot display notes pane"); };
	assert.equal((await f.present([f.note("new")])).ok, false);
	assert.equal(f.view.states.get(f.owner.id)!.notes, old); assert.equal(old.size, 1);
	f.hooks.present = undefined;
	f.state.showing = async () => { f.controller.abort(); };
	assert.equal((await f.present([f.note("new")])).ok, false);
	assert.equal(f.view.states.get(f.owner.id)!.notes, old);
});

test("annotate upserts without opening; present, clear, dismissal and teardown are owner-scoped and independent of show", async (t) => {
	const f = fixture(t);
	await f.present([f.note()]); await f.present([f.note()], f.other);
	await f.view.methods.show({ ranges: [{ path: "b.ts", start_line: 1, end_line: 2 }] }, f.owner);
	const opens = f.shown.length;
	assert.deepEqual(await f.view.methods.annotate({ ...f.note(), note: "Replacement" }, f.owner), { ok: true });
	assert.equal(f.shown.length, opens); assert.equal(f.view.states.get(f.owner.id)!.notes.size, 1);
	assert.equal(f.view.states.get(f.other.id)!.notes.size, 1);
	assert.deepEqual(await f.view.methods.clear({ ids: ["unknown"] }, f.owner), { ok: true });
	assert.equal(f.view.states.get(f.owner.id)!.notes.size, 1);
	assert.deepEqual(await f.view.methods.clear({ ids: ["first"] }, f.owner), { ok: true });
	assert.equal(f.view.states.get(f.owner.id)!.notes.size, 0);
	assert.equal(f.view.states.get(f.owner.id)!.shown.length, 1);
	assert.equal(f.view.states.get(f.other.id)!.notes.size, 1);
	await f.present([f.note("fresh")]);
	assert.equal(f.view.states.get(f.owner.id)!.notes.has("first"), false);
	assert.equal(f.view.states.get(f.owner.id)!.shown.length, 1);
	f.view.disconnect(f.owner);
	assert.equal(f.view.states.has(f.owner.id), false);
	assert.equal(f.threads.filter((thread) => !thread.disposed).length, 1, "only the other owner's comment remains");
	assert.equal(f.view.states.get(f.other.id)!.notes.size, 1);
});

test("v2 updates keep note identity and selection; statuses and removals cannot affect another plan", async (t) => {
	const f = fixture(t);
	const upsert = (id: string, text = id) => f.view.methods.note_upsert({ plan: "flow", note: { id, kind: "guidance", path: "a.ts", start_line: 2, end_line: 2, text, group: 1, prompt: "Guide me", done: false } }, f.owner);
	for (const id of ["a", "b", "c"]) assert.deepEqual(await upsert(id), { ok: true });
	const state = f.view.states.get(f.owner.id)!, b = state.notes.get("b")!, a = state.notes.get("a"), c = state.notes.get("c");
	await f.view.select(f.owner.id, "b"); const opened = f.shown.length;
	assert.deepEqual(await upsert("b", "B updated"), { ok: true });
	assert.equal(state.notes.get("b"), b); assert.equal(state.selected, "b"); assert.equal(f.shown.length, opened);
	assert.equal(state.notes.get("a"), a); assert.equal(state.notes.get("c"), c);
	assert.equal((b.source as any).note, "B updated");
	await f.view.methods.note_status({ plan: "other", id: "b", warning: "Wrong" }, f.owner);
	assert.equal(b.warning, undefined);
	await f.view.methods.note_status({ plan: "flow", id: "b", warning: "Save first" }, f.owner);
	assert.equal(b.warning, "Save first");
	await f.view.methods.note_remove({ plan: "other", ids: ["b"] }, f.owner); assert.equal(state.notes.size, 3);
	await f.view.methods.note_remove({ plan: "flow", ids: ["b"] }, f.owner); assert.deepEqual([...state.notes.keys()], ["a", "c"]);
	assert.equal((await f.view.methods.note_upsert({ plan: "flow", note: { id: "bad", kind: "guidance", path: "../escape", start_line: 1, end_line: 1, text: "Bad", group: 1, prompt: "Guide me", done: false } }, f.owner) as any).ok, false);
	assert.equal((await f.view.methods.note_upsert({ plan: "flow", note: { id: "old", kind: "guidance", path: "a.ts", start_line: 1, end_line: 1, text: "No group" } }, f.owner) as any).ok, false);
});

test("notes keep their request and done state: done loses its highlight and resolves its comment; Show notes opens the latest request or the note named", async (t) => {
	const f = fixture(t);
	const upsert = (id: string, line: number, group: number, done = false, kind = "guidance") => f.view.methods.note_upsert({ plan: "flow",
		note: { id, kind, path: "b.ts", start_line: line, end_line: line, text: id, group, prompt: `Request ${group}`, done } }, f.owner);
	for (const ok of [await upsert("late", 3, 2), await upsert("old", 1, 1), await upsert("early", 2, 2, true, "explain")]) assert.deepEqual(ok, { ok: true });
	const state = f.view.states.get(f.owner.id)!;
	assert.deepEqual(f.view.ordered(state).map(([id]) => id), ["old", "early", "late"], "by request, then line");
	assert.equal(f.threads.every((thread) => thread.collapsibleState === 0), true, "arriving notes do not open their comments");
	assert.deepEqual(await f.view.methods.notes_show({}, f.owner), { ok: true });
	assert.equal(state.selected, "early");
	const thread = (id: string) => state.threads.get(id)!;
	assert.deepEqual([thread("early").collapsibleState, thread("early").state, thread("early").contextValue, thread("early").label], [1, 1, "explain done", "Request 2"]);
	assert.deepEqual([thread("late").collapsibleState, thread("late").state, thread("late").contextValue], [0, 0, "guidance open"]);
	assert.deepEqual(f.view.noteOf(thread("late")), { owner: f.owner.id, id: "late" });
	assert.deepEqual(f.editors[0].decorations.get(f.styles[0]).length, 2, "the done note is not highlighted");
	assert.deepEqual(await f.view.methods.notes_show({ note: "old" }, f.owner), { ok: true });
	assert.deepEqual([state.selected, thread("old").collapsibleState, thread("early").collapsibleState], ["old", 1, 0]);
	assert.deepEqual(await upsert("late", 3, 2, true), { ok: true });
	assert.deepEqual([thread("late").state, thread("late").contextValue], [1, "guidance done"]);
	assert.equal((await f.view.methods.notes_show({ note: 7 }, f.owner) as any).ok, false);
});

test("temporary show replaces atomically, has no notes, survives persistent clear and dismisses only in the source context", async (t) => {
	const f = fixture(t), ranges = [{ path: "a.ts", start_line: 2, end_line: 2 }];
	assert.deepEqual(await f.view.methods.show({ ranges }, f.owner), { ok: true });
	assert.equal(f.threads.length, 0); assert.equal(f.view.states.get(f.owner.id)!.notes.size, 0);
	const old = f.view.states.get(f.owner.id)!.shown;
	assert.equal((await f.view.methods.show({ ranges: [...ranges, { path: "b.ts", start_line: 99, end_line: 99 }] }, f.owner) as any).ok, false);
	assert.equal(f.view.states.get(f.owner.id)!.shown, old);
	await f.view.methods.clear({ all: true }, f.owner);
	await f.view.dismissShow(); assert.equal(f.view.states.get(f.owner.id)!.shown, old, "terminal/no active source cannot dismiss");
	f.state.active = f.editors[0]; f.events.active.fire();
	assert.equal(f.contexts.get("piPair.hasShow"), true);
	await f.view.dismissShow(); assert.equal(f.view.states.get(f.owner.id)!.shown.length, 0);
	assert.equal(f.contexts.get("piPair.hasShow"), false);
});

test("anchors move for edits before code and become visibly stale on replacement without losing note identity", async (t) => {
	const f = fixture(t); await f.present([f.note()]);
	const entry = f.view.states.get(f.owner.id)!.notes.get("first")!, doc = f.docs[0];
	f.change(doc, 0, 0, "inserted\r\n");
	assert.equal(entry.source.start_line, 3); assert.equal(entry.stale, undefined);
	assert.equal(entry.range.start.line, 2);
	f.change(doc, entry.start, 5, "other");
	assert.match(entry.stale!, /edited/);
	assert.equal(f.editors[0].decorations.get(f.styles[0]).length, 0);
	await f.view.select(f.owner.id, "first");
	const captured = await f.view.capture(f.owner.id, "first");
	assert.match(captured.context.text, /other/);
	assert.equal(captured.context.unsaved, true);
	assert.match(entry.stale!, /may have moved/);
	assert.equal(f.view.states.get(f.owner.id)!.notes.get("first"), entry);
});

test("close/reopen revalidates context and boundaries; missing files remain unavailable without discarding other notes", async (t) => {
	const f = fixture(t); await f.present([f.note(), f.note("second", "b.ts")]);
	const entry = f.view.states.get(f.owner.id)!.notes.get("first")!, doc = f.docs[0];
	doc.isClosed = true; f.events.closed.fire(doc); f.editors.splice(0);
	assert.equal(f.view.states.get(f.owner.id)!.notes.get("first"), entry, "closed files keep their note identity"); assert.match(entry.unavailable!, /Reopen/);
	await f.view.select(f.owner.id, "first");
	assert.equal(entry.unavailable, undefined);
	const reopened = f.docs.findLast((doc) => doc.uri.fsPath === join(f.root, "a.ts"));
	reopened.isClosed = true; f.events.closed.fire(reopened); f.editors.splice(0);
	writeFileSync(join(f.root, "a.ts"), "unrelated\ntext\n");
	await f.view.select(f.owner.id, "first");
	assert.match((await f.view.capture(f.owner.id, "first")).context.text, /text/);
	assert.ok(entry.stale);
	unlinkSync(join(f.root, "b.ts")); f.events.files.fire(f.host.Uri.file(join(f.root, "b.ts"))); await f.settle();
	await assert.rejects(f.view.select(f.owner.id, "second"), /ENOENT|changed location|file/);
	assert.equal(f.view.states.get(f.owner.id)!.notes.size, 2);
	assert.ok(f.view.states.get(f.owner.id)!.notes.get("second")!.unavailable);
	const outside = join(f.root, "outside"); mkdirSync(outside);
	// A nested owner must not follow an alias outside its own connected project.
	const nested = join(f.root, "nested"); mkdirSync(nested);
	writeFileSync(join(outside, "file.ts"), "outside");
	symlinkSync(outside, join(nested, "escape"), process.platform === "win32" ? "junction" : "dir");
	assert.equal((await f.present([f.note("bad", "escape/file.ts", 1)], { ...f.other, root: nested })).ok, false);
});

test("a pending present cannot resurrect cleared or disconnected notes, or overwrite a newer presentation", async (t) => {
	const f = fixture(t); await f.present([f.note()]);
	let release!: () => void;
	f.state.showing = () => new Promise<void>((resolve) => { release = resolve; });
	const held = f.present([f.note("held")]);
	while (!release) await f.settle();
	await f.view.methods.clear({ all: true }, f.owner); release();
	assert.equal((await held).ok, false); assert.equal(f.view.states.get(f.owner.id)!.notes.size, 0);
	f.state.showing = async () => {};
	await f.present([f.note("newer")]);
	assert.deepEqual([...f.view.states.get(f.owner.id)!.notes.keys()], ["newer"]);
	let releasePane!: () => void;
	f.hooks.present = () => new Promise<void>((resolve) => { releasePane = resolve; });
	const displaying = f.present([f.note("displaying")]);
	while (!releasePane) await f.settle();
	await f.view.methods.clear({ all: true }, f.owner); releasePane();
	assert.equal((await displaying).ok, false);
	assert.equal(f.view.states.get(f.owner.id)!.notes.size, 0, "rollback must not resurrect notes cleared while the pane opens");
	f.view.disconnect(f.owner);
	assert.equal(f.view.states.has(f.owner.id), false);
});

test("dependency-free presentation checks match existing v1 shapes and reject extra authority", () => {
	const annotation = { id: "opaque", path: "a.ts", start_line: 1, end_line: 2, note: "Plain text", kind: "note" };
	for (const value of [annotation, { ...annotation, extra: "command" }, { ...annotation, note: " " }, { ...annotation, path: "../escape" }, { ...annotation, id: "" }]) {
		assert.equal((() => { try { checkRange(value, true); return true; } catch { return false; } })(), Value.Check(annotationSchema, value));
	}
	for (const [value, key, schema] of [[{ annotations: [annotation] }, "annotations", presentSchema], [{ ranges: [{ path: "a.ts", start_line: 1, end_line: 1 }] }, "ranges", showSchema]] as const) {
		assert.equal(Value.Check(schema, value), true); assert.doesNotThrow(() => checkBatch(value, key as "annotations"));
	}
	for (const value of [{ all: true }, { ids: ["a"] }, { all: false }, { ids: [] }, { ids: ["a", "a"] }, { all: true, ids: ["a"] }]) {
		assert.equal((() => { try { checkClear(value); return true; } catch { return false; } })(), Value.Check(clearSchema, value));
	}
});
