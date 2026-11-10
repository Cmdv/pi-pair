/** Which files the user changed since a code step was written, asked of git. Read-only: nothing is staged, committed or written. */
import { execFile } from "node:child_process";
import { isUtf8 } from "node:buffer";
import { promisify } from "node:util";
import { sha256 } from "./hash.ts";
import { projectFiles } from "./project-files.ts";
import { isProjectPath } from "../../../protocol/paths.ts";

const exec = promisify(execFile);
/** Enough for a step's work; a check never sends the model a whole dirty tree. */
const LISTED = 200, CHANGED = 8, SIZE = 256 * 1024;

/** Changed, staged, deleted and untracked (not ignored) files under cwd, relative to it. Empty outside git or when git fails. */
async function dirtyPaths(cwd: string): Promise<string[]> {
	const list = async (args: string[]) => (await exec("git", args, { cwd, timeout: 3000, maxBuffer: 4 << 20 })).stdout.split("\0").filter(Boolean);
	try {
		const [worktree, staged] = await Promise.all([list(["ls-files", "--modified", "--others", "--exclude-standard", "-z"]), list(["diff", "--name-only", "--cached", "--relative", "-z"])]);
		// Pi's own state (.pi/) changes with every Pair action and is never the user's code.
		return [...new Set([...worktree, ...staged])].filter((path) => isProjectPath(path) && !path.startsWith(".pi/")).slice(0, LISTED);
	} catch { return []; }
}
/** Text files only: a binary or oversized file is never part of a code check. A deleted file is null. */
async function digests(cwd: string, paths: string[]) {
	const files = projectFiles(cwd), result: Record<string, string | null> = {};
	for (const path of paths) {
		try {
			const bytes = await files.read(path);
			if (bytes && (bytes.length > SIZE || !isUtf8(bytes) || bytes.includes(0))) continue;
			result[path] = bytes ? sha256(bytes) : null;
		} catch { /* Unreadable or outside the project: not part of the check. */ }
	}
	return result;
}
/** Recorded when a code step is linked: files that were already changed then do not count as the user's work unless they change again. */
export const dirtyFiles = async (cwd: string) => digests(cwd, await dirtyPaths(cwd));
/** Files changed since the step was written: new to the list, or different from the digest recorded then. */
export async function changedSince(cwd: string, start: Record<string, string | null>): Promise<string[]> {
	const now = await dirtyFiles(cwd);
	return Object.entries(now).filter(([path, digest]) => !Object.hasOwn(start, path) || start[path] !== digest).map(([path]) => path).slice(0, CHANGED);
}
