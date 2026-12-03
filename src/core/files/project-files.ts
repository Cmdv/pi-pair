/** Real file access for the checks, confined to the project: a path that resolves outside it (such as a link) is refused, not read. */
import { readFile, realpath, stat } from "node:fs/promises";
import { join, sep } from "node:path";
import { isProjectPath } from "../../../protocol/paths.ts";
import type { Seen } from "../work/tracked.ts";

export function projectFiles(root: string) {
	async function locate(path: string): Promise<string | undefined> {
		if (!isProjectPath(path)) throw new Error(`${path} is not a project-relative path.`);
		try {
			const [real, top] = await Promise.all([realpath(join(root, path)), realpath(root)]);
			if (real !== top && !real.startsWith(top + sep)) throw new Error(`${path} resolves outside the project.`);
			return real;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === "ENOENT" || (error as NodeJS.ErrnoException).code === "ENOTDIR") return undefined;
			throw error;
		}
	}
	return {
		async read(path: string): Promise<Buffer | null> { const real = await locate(path); return real ? readFile(real) : null; },
		async stat(path: string): Promise<Seen | null> { const real = await locate(path); if (!real) return null; const { mtimeMs, size } = await stat(real); return { mtimeMs, size }; },
	};
}
