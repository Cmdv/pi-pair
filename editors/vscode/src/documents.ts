import { lstatSync, realpathSync, statSync, type BigIntStats } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type * as VSCode from "vscode";
import type { BridgeMethod, Owner } from "../../../protocol/bridge.ts";
import { lineCount } from "../../../protocol/lines.ts";
import { checkRange } from "../../../protocol/presentation.ts";
import { isBufferPath, isProjectPath } from "../../../protocol/paths.ts";

type FileIdentity = { path: string; stat?: BigIntStats };

/** Resolve every existing ancestor; a dangling link or inaccessible/non-directory parent is not a missing file. */
function identity(path: string): FileIdentity {
	const rest: string[] = [];
	for (let at = path; ;) {
		try {
			const real = realpathSync.native(at);
			const stat = statSync(real, { bigint: true });
			if (rest.length && !stat.isDirectory()) throw new Error("A file parent is not a directory.");
			if (!rest.length && !stat.isFile()) throw new Error("The target is not a file.");
			return { path: join(real, ...rest), ...(!rest.length ? { stat } : {}) };
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
			try { lstatSync(at); throw new Error("The file path contains an unresolved link."); }
			catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
			const parent = dirname(at);
			if (parent === at) throw new Error("The file path cannot be resolved.");
			rest.unshift(basename(at));
			at = parent;
		}
	}
}

function target(root: string, path: unknown, external = false): FileIdentity {
	const local = isProjectPath(path);
	if (!local && !(external && isBufferPath(path))) throw new Error("Invalid file path for this editor operation.");
	const file = identity(resolve(root, path as string));
	if (local) {
		const child = relative(root, file.path);
		if (!child || child === ".." || child.startsWith(`..${sep}`) || isAbsolute(child)) throw new Error("The file path leaves the connected project.");
	}
	return file;
}

// File IDs also cover case aliases/hard links where realpath need not return the same spelling.
const same = (a: FileIdentity, b: FileIdentity) => a.path === b.path
	|| !!(a.stat?.ino && b.stat?.ino && a.stat.dev === b.stat.dev && a.stat.ino === b.stat.ino);

function documents(vscode: typeof VSCode) {
	return vscode.workspace.textDocuments.filter((doc) => !doc.isClosed && doc.uri.scheme === "file").map((doc) => {
		if (doc.uri.authority && process.platform !== "win32") throw new Error("A non-local file buffer cannot be checked.");
		return { doc, file: identity(doc.uri.fsPath) };
	});
}

function check(vscode: typeof VSCode, owner: Owner) {
	owner.signal.throwIfAborted();
	if (!vscode.workspace.isTrusted) throw new Error("Trust this workspace before using Pi Pair's editor connection.");
}

/** Prepare without revealing; later presentation batches can validate every document before replacing their state. */
export async function projectDocument(vscode: typeof VSCode, owner: Owner, path: unknown): Promise<VSCode.TextDocument> {
	check(vscode, owner);
	const file = target(owner.root, path);
	if (!file.stat) throw new Error("The source file is unavailable on disk.");
	const visiting = documents(vscode).filter((entry) => same(file, entry.file));
	const doc = visiting.find(({ doc }) => doc.isDirty)?.doc ?? visiting[0]?.doc
		?? await vscode.workspace.openTextDocument(vscode.Uri.file(file.path));
	check(vscode, owner);
	if (doc.uri.scheme !== "file" || doc.isClosed || !target(owner.root, path).stat || !same(target(owner.root, path), target(owner.root, relative(owner.root, identity(doc.uri.fsPath).path).split(sep).join("/")))) {
		throw new Error("The document changed location while it was being opened.");
	}
	return doc;
}

/** One-based inclusive source lines, excluding VS Code's phantom line after a final newline. */
export function documentRange(vscode: typeof VSCode, doc: VSCode.TextDocument, start: number, end = start): VSCode.Range {
	const count = lineCount(doc.getText());
	if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < start || end > count) {
		throw new Error(`Invalid source range: use lines 1–${count} of the current document.`);
	}
	return new vscode.Range(start - 1, 0, end - 1, doc.lineAt(end - 1).text.length);
}

export function documentMethods(vscode: typeof VSCode): Record<"open" | "open_location" | "buffer_state", BridgeMethod> {
	const method = (run: BridgeMethod): BridgeMethod => async (args, owner) => {
		try { check(vscode, owner); return await run(args, owner); }
		catch (error) { return { ok: false, error: (error as Error).message }; }
	};
	const payload = (args: unknown, key: string): unknown => {
		if (!args || typeof args !== "object" || Array.isArray(args) || Object.keys(args).length !== 1 || !Object.hasOwn(args, key)) throw new Error("Invalid editor request.");
		return (args as Record<string, unknown>)[key];
	};
	return {
		open: method(async (args, owner) => {
			const doc = await projectDocument(vscode, owner, payload(args, "path"));
			check(vscode, owner);
			const visible = vscode.window.visibleTextEditors.find((editor) => editor.document.uri.scheme === "file");
			await vscode.window.showTextDocument(doc, { preserveFocus: true, preview: true, viewColumn: visible?.viewColumn ?? vscode.ViewColumn.One, selection: new vscode.Range(0, 0, 0, 0) });
			check(vscode, owner);
			return { ok: true };
		}),
		open_location: method(async (args, owner) => {
			const range = checkRange(args), doc = await projectDocument(vscode, owner, range.path);
			const span = documentRange(vscode, doc, range.start_line, range.end_line), selection = new vscode.Range(span.start, span.start);
			const visible = vscode.window.visibleTextEditors.find((editor) => editor.document.uri.scheme === "file");
			// Edit file: a real, kept tab (not a preview a later highlight would replace or close), the cursor at the start of the range.
			const editor = await vscode.window.showTextDocument(doc, { preserveFocus: false, preview: false, viewColumn: visible?.viewColumn ?? vscode.ViewColumn.One, selection });
			check(vscode, owner);
			editor.revealRange(span, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
			return { ok: true };
		}),
		buffer_state: method(async (args, owner) => {
			const paths = payload(args, "paths");
			if (!Array.isArray(paths) || !paths.length || new Set(paths).size !== paths.length || !paths.every((path) => isBufferPath(path))) throw new Error("buffer_state requires unique valid file paths.");
			const files = paths.map((path) => target(owner.root, path, true));
			const open = documents(vscode);
			const buffers = paths.map((path, i) => {
				// Missing files have no file ID; a possible case alias must not be called clean.
				const matches = open.filter((entry) => same(files[i], entry.file)
					|| ((!files[i].stat || !entry.file.stat) && files[i].path.toLowerCase() === entry.file.path.toLowerCase()));
				return { path, open: matches.length > 0, modified: matches.some(({ doc }) => doc.isDirty) };
			});
			check(vscode, owner);
			return { ok: true, buffers };
		}),
	};
}
