/** Resolve Pair's project boundary without creating storage or changing the current directory. */
import { realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, sep } from "node:path";

export type ProjectRoot = { root: string; kind: "git" | "directory" };

/** Git's .git can be a directory or a file (for example, in a linked worktree). */
function hasGitMarker(directory: string): boolean {
	try {
		const marker = statSync(join(directory, ".git"));
		return marker.isDirectory() || marker.isFile();
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT" || (error as NodeJS.ErrnoException).code === "ENOTDIR") return false;
		throw error;
	}
}

function contains(root: string, path: string): boolean {
	const suffix = relative(root, path);
	return suffix === "" || suffix !== ".." && !suffix.startsWith(`..${sep}`) && !isAbsolute(suffix);
}

/**
 * Git roots take precedence. For a directory without Git, reuse the nearest
 * remembered directory root containing it; otherwise Pair's starting directory
 * becomes the root. The caller persists new roots separately under its lease.
 */
export function resolveProjectRoot(start: string, remembered: readonly ProjectRoot[] = []): ProjectRoot {
	const cwd = realpathSync(start);
	if (!statSync(cwd).isDirectory()) throw new Error("Pair needs a directory as its project root.");
	for (let path = cwd;;) {
		if (hasGitMarker(path)) return { root: path, kind: "git" };
		const parent = dirname(path); if (parent === path) break; path = parent;
	}
	const root = remembered.filter((item) => item.kind === "directory" && contains(item.root, cwd))
		.sort((a, b) => b.root.length - a.root.length)[0];
	return root ? { ...root } : { root: cwd, kind: "directory" };
}
