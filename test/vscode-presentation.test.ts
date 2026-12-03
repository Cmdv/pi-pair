import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { presentationMethods } from "../editors/vscode/src/presentation.ts";
import { documentMethods } from "../editors/vscode/src/documents.ts";
import { presentationHost } from "./fixtures/vscode-presentation.ts";

function fixture(t: TestContext) {
	const root = realpathSync.native(mkdtempSync(join(tmpdir(), "pair-vscode-source-")));
	const f = presentationHost(), view = presentationMethods(f.host), controller = new AbortController();
	const owner = { id: "owner-one", root, signal: controller.signal }, other = { ...owner, id: "owner-two" };
	writeFileSync(join(root, "a.ts"), "header\r\nconst answer = 42;\r\nfooter\r\n");
	writeFileSync(join(root, "b.ts"), "first\nsecond\nthird");
	t.after(() => { view.dispose(); rmSync(root, { recursive: true, force: true }); });
	const range = (path = "a.ts", start = 2) => ({ path, start_line: start, end_line: start });
	const show = (ranges: unknown[] = [range()], by = owner) => view.methods.show({ ranges }, by) as Promise<any>;
	return { ...f, root, view, controller, owner, other, range, show,
		settle: () => new Promise((resolve) => setTimeout(resolve, 10)) };
}

test("VS Code presents only native source highlights, without comments, notes or focus theft", async (t) => {
	const f = fixture(t);
	assert.deepEqual(Object.keys(f.view.methods).sort(), ["clear", "show"]);
	assert.deepEqual(await f.show([f.range(), f.range("b.ts")]), { ok: true });
	assert.equal(f.shown.length, 1); assert.equal(f.shown[0].options.preserveFocus, true);
	assert.equal(f.shown[0].options.viewColumn, 1);
	assert.equal(f.threads.length, 0);
	assert.equal(f.view.states.get(f.owner.id)!.shown.length, 2);
	assert.equal(f.editors[0].decorations.get(f.styles[0]).length, 1);
	assert.equal(readFileSync(join(f.root, "a.ts"), "utf8"), "header\r\nconst answer = 42;\r\nfooter\r\n");
	assert.ok(f.docs.every((doc) => !doc.isDirty));
	assert.equal("select" in f.view, false); assert.equal("capture" in f.view, false);
});

test("a bad final file/range or revoked display retains the previous source batch atomically", async (t) => {
	const f = fixture(t); await f.show();
	const old = f.view.states.get(f.owner.id)!.shown;
	for (const bad of [f.range("b.ts", 99), f.range("missing.ts"), f.range("../escape"), { ...f.range(), note: "not a source range" }]) {
		assert.equal((await f.show([f.range("b.ts"), bad])).ok, false);
		assert.strictEqual(f.view.states.get(f.owner.id)!.shown, old);
	}
	assert.equal(f.shown.length, 1, "validate the whole batch before revealing its first file");
	f.state.showing = async () => { f.controller.abort(); };
	assert.equal((await f.show([f.range("b.ts")])).ok, false);
	assert.strictEqual(f.view.states.get(f.owner.id)!.shown, old);
});

test("clear and disconnect release only unkept owned previews without collapsing the source group", async (t) => {
	const f = fixture(t); await f.show(); await f.show([f.range()], f.other);
	const count = f.docs.length;
	assert.equal((await f.view.methods.clear({ ids: ["obsolete-note"] }, f.owner) as any).ok, false);
	assert.deepEqual(await f.view.methods.clear({ all: true }, f.owner), { ok: true });
	assert.equal(f.view.states.get(f.owner.id)!.shown.length, 0);
	assert.equal(f.view.states.get(f.other.id)!.shown.length, 1);
	assert.equal(f.docs.length, count); assert.ok(f.docs.every((doc) => !doc.isClosed && !doc.isDirty));
	f.view.disconnect(f.owner); assert.equal(f.view.states.has(f.owner.id), false);
	assert.equal(f.editors[0].decorations.get(f.styles[0]).length, 1);
	f.view.disconnect(f.other); assert.equal(f.editors[0].decorations.get(f.styles[0]).length, 0);
	await f.settle();
	assert.equal(f.groups.length, 1); assert.equal(f.group.activeTab.input.uri.scheme, "pi-pair-source");
	await f.show();
	assert.deepEqual(await documentMethods(f.host).open_location(f.range(), f.owner), { ok: true });
	await f.view.methods.clear({ all: true }, f.owner);
	assert.equal(f.group.activeTab.isPreview, false, "Enter keeps the source tab");
	assert.equal(f.group.activeTab.input.uri.fsPath, join(f.root, "a.ts"));
	await f.show([f.range("b.ts")]);
	await f.view.methods.clear({ all: true }, f.owner);
	assert.equal(f.group.activeTab.input.uri.fsPath, join(f.root, "a.ts"), "leaving a code card restores the earlier editor");
	assert.equal(f.group.tabs.length, 1); assert.equal(f.groups.length, 1);
	await f.show([f.range("b.ts")]);
	const dirty = f.docs.find(doc => doc.uri.fsPath === join(f.root, "b.ts"))!;
	f.change(dirty, 0, 0, "unsaved\n");
	await f.view.methods.clear({ all: true }, f.owner);
	assert.equal(f.group.activeTab.input.uri.fsPath, dirty.uri.fsPath, "unsaved buffers are never closed");
	assert.equal(dirty.isDirty, true);
});

test("temporary highlights dismiss only in the active source context and choose the correct owner", async (t) => {
	const f = fixture(t); await f.show(); await f.show([f.range()], f.other);
	await f.view.dismissShow(); assert.equal(f.view.states.get(f.owner.id)!.shown.length, 1, "terminal focus is untouched");
	f.state.active = f.editors[0]; f.events.active.fire();
	assert.equal(f.contexts.get("piPair.hasShow"), true);
	f.state.pick = 1; await f.view.dismissShow();
	assert.equal(f.view.states.get(f.owner.id)!.shown.length, 1);
	assert.equal(f.view.states.get(f.other.id)!.shown.length, 0);
	await f.view.dismissShow(); assert.equal(f.contexts.get("piPair.hasShow"), false);
});

test("source anchors move before the range and lose verification when its contents change", async (t) => {
	const f = fixture(t); await f.show();
	const entry = f.view.states.get(f.owner.id)!.shown[0], doc = f.docs[0];
	f.change(doc, 0, 0, "inserted\r\n");
	assert.equal(entry.source.start_line, 3); assert.equal(entry.stale, undefined); assert.equal(entry.range.start.line, 2);
	f.change(doc, entry.start, 5, "other"); assert.match(entry.stale!, /edited|changed/);
	assert.equal(f.editors[0].decorations.get(f.styles[0]).length, 0);
	assert.equal(doc.isDirty, true);
	assert.equal(readFileSync(join(f.root, "a.ts"), "utf8"), "header\r\nconst answer = 42;\r\nfooter\r\n");
});

test("close/reopen revalidates context, missing files and resolved project boundaries", async (t) => {
	const f = fixture(t); await f.show([f.range(), f.range("b.ts")]);
	const entry = f.view.states.get(f.owner.id)!.shown[0], doc = f.docs[0];
	doc.isClosed = true; f.events.closed.fire(doc); f.editors.splice(0);
	assert.match(entry.unavailable!, /Reopen/);
	const reopened = f.document(doc.uri.fsPath, doc.text);
	f.editors.push({ document: reopened, setDecorations() {} }); f.events.visible.fire(); await f.settle();
	assert.equal(entry.unavailable, undefined);
	reopened.isClosed = true; f.events.closed.fire(reopened);
	writeFileSync(join(f.root, "a.ts"), "unrelated\ntext\n");
	const changed = f.document(doc.uri.fsPath, "unrelated\ntext\n");
	f.editors.splice(0, f.editors.length, { document: changed, setDecorations() {} }); f.events.visible.fire(); await f.settle();
	assert.ok(entry.stale); assert.ok(entry.unavailable);
	unlinkSync(join(f.root, "b.ts")); f.events.files.fire(f.host.Uri.file(join(f.root, "b.ts"))); await f.settle();
	assert.ok(f.view.states.get(f.owner.id)!.shown[1].unavailable);
	const outside = join(f.root, "outside"), nested = join(f.root, "nested"); mkdirSync(outside); mkdirSync(nested);
	writeFileSync(join(outside, "file.ts"), "outside");
	symlinkSync(outside, join(nested, "escape"), process.platform === "win32" ? "junction" : "dir");
	assert.equal((await f.show([f.range("escape/file.ts", 1)], { ...f.other, root: nested })).ok, false);
});

for (const action of ["clear", "disconnect", "replace", "dispose", "trust"] as const) test(`a late source show cannot survive ${action}`, { timeout: 5000 }, async (t) => {
	const f = fixture(t); await f.show();
	let release!: () => void;
	f.state.showing = () => new Promise<void>((resolve) => { release = resolve; });
	const held = f.show([f.range("b.ts")]);
	while (!release) await f.settle();
	f.state.showing = async () => {};
	if (action === "clear") await f.view.methods.clear({ all: true }, f.owner);
	else if (action === "disconnect") f.view.disconnect(f.owner);
	else if (action === "replace") await f.show([f.range("a.ts", 1)]);
	else if (action === "dispose") f.view.dispose();
	if (action === "trust") f.baseState.trusted = false;
	release(); assert.equal((await held).ok, false);
	const current = f.view.states.get(f.owner.id);
	if (action === "clear") assert.equal(current!.shown.length, 0);
	if (action === "disconnect" || action === "dispose") assert.equal(current, undefined);
	if (action === "replace") {
		assert.deepEqual(current!.shown.map((entry) => entry.source), [f.range("a.ts", 1)]);
		assert.equal(f.group.activeTab.input.uri.fsPath, join(f.root, "a.ts"));
	} else assert.equal(f.group.activeTab.input.uri.scheme, "pi-pair-source", "obsolete code previews must disappear too");
	assert.equal(f.groups.length, 1, "cleanup must not collapse the source group");
});
