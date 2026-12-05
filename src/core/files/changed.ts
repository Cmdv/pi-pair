/** Which files the user changed since a code step was written. Read-only: nothing is staged, committed or written. */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { isUtf8 } from "node:buffer";
import { promisify } from "node:util";
import { sha256 } from "./hash.ts";
import { projectFiles } from "./project-files.ts";
import { isProjectPath } from "../../../protocol/paths.ts";

const exec = promisify(execFile);
const git = async (cwd: string, args: string[]) => (await exec("git", args, { cwd, timeout: 3000, maxBuffer: 4 << 20 })).stdout;
const paths = (output: string) => output.split("\0").filter(Boolean);
/** Enough for a step's work; a check never sends the model a whole dirty tree. */
const LISTED = 200, CHANGED = 8, SIZE = 256 * 1024;
const eligible = (path: string) => isProjectPath(path) && !path.startsWith(".pi/") && !path.split("/").includes(".git");
type Digests = Record<string, string | null>;

/** A tree ID lets the check see work committed after linking. Git's empty tree also works before the first commit. */
async function startTree(cwd: string) {
	try {
		const [format, tree] = (await git(cwd, ["rev-parse", "--show-object-format", "--revs-only", "HEAD^{tree}"])).trim().split("\n");
		if (format === "sha1" || format === "sha256") return tree ?? createHash(format).update("tree 0\0").digest("hex");
	} catch { /* No usable Git baseline. */ }
}
async function dirtyPaths(cwd: string, tree?: string): Promise<Map<string, boolean> | undefined> {
	const base = tree && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(tree) ? tree : undefined;
	try {
		// Compare the working bytes to the original tree, not today's HEAD. Without a saved tree,
		// combine unstaged and staged paths as before (also works before the first commit).
		const [other, tracked] = await Promise.all([git(cwd, ["ls-files", ...(base ? [] : ["--modified"]), "--others", "--exclude-standard", "-z"]),
			git(cwd, ["--no-optional-locks", "diff", "--no-renames", "--name-status", "--relative", "-z", base ?? "--cached", "--", "."])]);
		const candidates = new Map<string, boolean>(); // true: Git only reported a deletion; don't read an ignored replacement
		const add = (path: string, removed: boolean) => { if (candidates.size < LISTED && eligible(path) && !candidates.has(path)) candidates.set(path, removed); };
		for (const path of paths(other)) add(path, false);
		const fields = paths(tracked);
		for (let i = 0; i < fields.length; i += 2) add(fields[i + 1], fields[i] === "D");
		return candidates;
	} catch { return base ? dirtyPaths(cwd) : undefined; } // A pruned tree must not hide current dirty files.
}
/** Text files only; a deleted file is null. Hash each candidate once, in small batches. */
async function digests(cwd: string, candidates: Map<string, boolean>): Promise<Digests> {
	const files = projectFiles(cwd), result: Digests = Object.create(null), paths = [...candidates.keys()];
	for (let i = 0; i < paths.length; i += 8) {
		const batch = paths.slice(i, i + 8), values = await Promise.all(batch.map(async (path) => {
			try {
				if (candidates.get(path)) return await files.stat(path) === null ? null : undefined;
				const bytes = await files.readSmall(path, SIZE);
				return bytes === null ? null : bytes && isUtf8(bytes) && !bytes.includes(0) ? sha256(bytes) : undefined;
			} catch { return undefined; }
		}));
		values.forEach((value, index) => { if (value !== undefined) result[batch[index]] = value; });
	}
	return result;
}
export const dirtyFiles = async (cwd: string) => digests(cwd, await dirtyPaths(cwd) ?? new Map());
export async function codeBaseline(cwd: string) {
	const [start, tree] = await Promise.all([dirtyFiles(cwd), startTree(cwd)]);
	return { start, ...(tree ? { startTree: tree } : {}) };
}
export async function changedSince(cwd: string, start: Digests, tree?: string): Promise<string[]> {
	const candidates = await dirtyPaths(cwd, tree); if (!candidates) return [];
	const missing = Object.keys(start).filter((path) => eligible(path) && !candidates.has(path)).slice(0, LISTED - candidates.size);
	if (missing.length) {
		// A formerly dirty path may now be clean. Only read it if it's still tracked: an untracked
		// file that became ignored is private, not a new source for the assessment.
		let tracked: Set<string>;
		try { tracked = new Set(paths(await git(cwd, ["--literal-pathspecs", "ls-files", "--cached", "-z", "--", ...missing]))); }
		catch { tracked = new Set(); }
		for (const path of missing) candidates.set(path, !tracked.has(path));
	}
	const now = await digests(cwd, candidates);
	return Object.keys(now).filter((path) => !Object.hasOwn(start, path) || start[path] !== now[path]).slice(0, CHANGED);
}
