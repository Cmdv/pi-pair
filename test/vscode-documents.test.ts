import assert from "node:assert/strict";
import { linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { documentMethods, documentRange } from "../editors/vscode/src/documents.ts";
import { isBufferPath, isProjectPath } from "../protocol/paths.ts";
import { Value } from "typebox/value";
import { bufferStateSchema, openSchema } from "../src/integrations/editor/protocol.ts";
import type { Owner } from "../protocol/bridge.ts";

class Range {
	startLine: number; startColumn: number; endLine: number; endColumn: number;
	constructor(startLine: number, startColumn: number, endLine: number, endColumn: number) {
		this.startLine = startLine; this.startColumn = startColumn; this.endLine = endLine; this.endColumn = endColumn;
	}
}

function fixture(t: TestContext) {
	const directory = realpathSync.native(mkdtempSync(join(tmpdir(), "pair-vscode-documents-")));
	const root = join(directory, "project"); mkdirSync(root);
	t.after(() => rmSync(directory, { recursive: true, force: true }));
	const controller = new AbortController(), owner: Owner = { id: "fixture", root, signal: controller.signal };
	const docs: any[] = [], opened: string[] = [], shown: any[] = [];
	let trusted = true;
	const document = (path: string, text: string, dirty = true) => ({
		uri: { scheme: "file", fsPath: path, authority: "" }, isClosed: false, isDirty: dirty,
		getText: () => text, lineAt: (line: number) => ({ text: text.split(/\r?\n/)[line] }),
	});
	const vscode = {
		Range, ViewColumn: { One: 1 }, Uri: { file: (path: string) => ({ scheme: "file", fsPath: path }) },
		workspace: {
			get isTrusted() { return trusted; }, textDocuments: docs,
			async openTextDocument(uri: any) { opened.push(uri.fsPath); const doc = document(uri.fsPath, readFileSync(uri.fsPath, "utf8"), false); docs.push(doc); return doc; },
		},
		window: { visibleTextEditors: [], async showTextDocument(doc: any, options: any) { shown.push({ doc, options }); } },
	} as unknown as Parameters<typeof documentMethods>[0];
	const methods = documentMethods(vscode);
	return { directory, root, owner, controller, docs, opened, shown, vscode, methods, document,
		trust(value: boolean) { trusted = value; },
		state: (paths: unknown) => methods.buffer_state({ paths }, owner) as Promise<any>,
		open: (path: unknown) => methods.open({ path }, owner) as Promise<any>,
	};
}

test("VS Code buffer checks inspect hidden dirty aliases in request order without opening or changing documents", async (t) => {
	const f = fixture(t), file = join(f.root, "source.ts"), alias = join(f.root, "alias.ts"), external = join(f.directory, "external.ts");
	writeFileSync(file, "saved\n"); writeFileSync(external, "external\n");
	linkSync(file, alias);
	const dirty = f.document(alias, "unsaved\nmore\n"); f.docs.push(dirty, f.document(file, "saved\n", false), f.document(external, "external unsaved"));
	const paths = ["source.ts", "alias.ts", "missing/new.ts", external];
	assert.deepEqual(await f.state(paths), { ok: true, buffers: paths.map((path, i) => ({ path, open: i !== 2, modified: i !== 2 })) });
	assert.equal(f.opened.length, 0); assert.equal(f.shown.length, 0);
	assert.equal(dirty.getText(), "unsaved\nmore\n"); assert.equal(dirty.isDirty, true);
	assert.equal(readFileSync(file, "utf8"), "saved\n");
	assert.deepEqual(await f.open("source.ts"), { ok: true });
	assert.equal(f.shown[0].doc, dirty, "show the visiting dirty alias, not a fresh saved-file view");
	assert.equal(f.shown[0].options.preserveFocus, true);
	assert.deepEqual(f.opened, []);
	assert.equal(dirty.isDirty, true);
	const rootAlias = join(f.directory, "project-alias");
	symlinkSync(f.root, rootAlias, process.platform === "win32" ? "junction" : "dir");
	dirty.uri.fsPath = join(rootAlias, "alias.ts");
	assert.deepEqual(await f.open("source.ts"), { ok: true }, "a visiting buffer may spell the workspace through a root alias");
	assert.equal(f.shown[1].doc, dirty);
	// A new unsaved file can have no disk inode; a possible case alias must still block writing.
	f.docs.push(f.document(join(f.root, "New.ts"), "new unsaved"));
	assert.deepEqual((await f.state(["new.ts"])).buffers, [{ path: "new.ts", open: true, modified: true }]);
});

test("VS Code validates every buffer path and rejects symlink/junction escapes, dangling links and non-directory parents", async (t) => {
	const f = fixture(t);
	writeFileSync(join(f.root, "file.ts"), "saved");
	symlinkSync(f.directory, join(f.root, "escape"), process.platform === "win32" ? "junction" : "dir");
	symlinkSync(join(f.directory, "absent"), join(f.root, "dangling"), process.platform === "win32" ? "junction" : "dir");
	for (const path of ["escape/external.ts", "escape/missing/child.ts", "dangling/child.ts", "file.ts/child.ts", "../other", "a/../file.ts", "a\\file.ts", "file.ts\n", "vscode://host/file", ""]) {
		assert.equal((await f.state(["file.ts", path])).ok, false, path);
		assert.equal((await f.open(path)).ok, false, path);
	}
	for (const paths of [[], ["file.ts", "file.ts"], [42], "file.ts"]) assert.equal((await f.state(paths)).ok, false);
	assert.equal((await f.methods.open({ path: "file.ts", extra: true }, f.owner) as any).ok, false);
	assert.equal((await f.methods.buffer_state({ paths: ["file.ts"], extra: true }, f.owner) as any).ok, false);
	assert.equal((await f.open(join(f.root, "file.ts"))).ok, false, "absolute paths never open a source view");
	assert.deepEqual(f.opened, []); assert.deepEqual(f.shown, []);
});

test("VS Code open is non-destructive, canonical and refuses revoked/trustless or uncheckable requests", async (t) => {
	const f = fixture(t), path = join(f.root, "file.ts");
	writeFileSync(path, "saved\n");
	assert.deepEqual(await f.open("file.ts"), { ok: true });
	assert.deepEqual(f.opened, [path]);
	assert.equal(f.shown[0].options.preserveFocus, true);
	assert.equal(f.docs[0].isDirty, false);
	f.trust(false);
	assert.equal((await f.open("file.ts")).ok, false); assert.equal((await f.state(["file.ts"])).ok, false);
	f.trust(true); f.controller.abort();
	assert.equal((await f.open("file.ts")).ok, false); assert.equal((await f.state(["file.ts"])).ok, false);
	assert.equal(f.shown.length, 1);
	assert.equal(readFileSync(path, "utf8"), "saved\n");
	const other = fixture(t);
	symlinkSync(join(other.directory, "absent"), join(other.root, "broken"), process.platform === "win32" ? "junction" : "dir");
	other.docs.push(other.document(join(other.root, "broken", "file.ts"), "unsaved"));
	assert.equal((await other.state(["new.ts"])).ok, false, "an uncheckable visiting buffer is not fabricated clean");
});

test("VS Code source ranges follow the shared line contract against unsaved text, not clamped document positions", (t) => {
	const f = fixture(t);
	for (const [text, count] of [["", 0], ["\n", 1], ["one\n", 1], ["one\r\ntwo\r\n", 2], ["one\ntwo", 2]] as const) {
		const doc = f.document(join(f.root, "file.ts"), text) as any;
		assert.throws(() => documentRange(f.vscode, doc, 1, count + 1), /Invalid source range/);
		if (count) assert.deepEqual(documentRange(f.vscode, doc, 1, count), new Range(0, 0, count - 1, text.split(/\r?\n/)[count - 1].length));
		for (const [start, end] of [[0, 1], [2, 1], [1.5, 2], [1, Number.MAX_SAFE_INTEGER + 1]]) assert.throws(() => documentRange(f.vscode, doc, start, end));
	}
});

test("portable path grammar stays aligned with v1, while absolute buffer paths are host-aware", () => {
	for (const path of ["a.ts", "src/a.ts", ".pi/spec.md", "", "/a.ts", "a/../x", "a//x", "a\\b", "C:/x", "x\n"]) {
		assert.equal(isProjectPath(path), Value.Check(openSchema, { path }), path);
	}
	for (const path of ["C:\\work\\a.ts", "C:/work/a.ts", "\\\\server\\share\\a.ts", "//server/share/a.ts", "/tmp/a.ts"]) {
		assert.equal(Value.Check(bufferStateSchema, { paths: [path] }), true, path);
	}
	for (const path of ["C:\\work\\a.ts", "C:/work/a.ts", "\\\\server\\share\\a.ts", "//server/share/a.ts"]) assert.equal(isBufferPath(path, "win32"), true, path);
	for (const path of ["C:relative", "\\root-relative", "/root-relative", "\\\\?\\C:\\file", "\\\\.\\pipe\\agent", "C:/bad\npath"]) assert.equal(isBufferPath(path, "win32"), false, path);
	assert.equal(isBufferPath("C:/work/a.ts", "linux"), false);
	assert.equal(isBufferPath("/tmp/a.ts", "linux"), true);
});
