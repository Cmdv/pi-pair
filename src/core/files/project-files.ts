/** Real file access for the checks, confined to the project: a path that resolves outside it (such as a link) is refused, not read. */
import { constants } from "node:fs";
import { open, readFile, realpath, stat } from "node:fs/promises";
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
		/** Null is absent; undefined is present but too large or not a regular file. */
		async readSmall(path: string, limit: number): Promise<Buffer | null | undefined> {
			const real = await locate(path); if (!real) return null;
			const file = await open(real, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
			try {
				const info = await file.stat(); if (!info.isFile() || info.size > limit) return;
				const bytes = Buffer.allocUnsafe(info.size + 1); let offset = 0;
				while (offset < bytes.length) {
					const { bytesRead } = await file.read(bytes, offset, bytes.length - offset);
					if (!bytesRead) return bytes.subarray(0, offset);
					offset += bytesRead;
				}
				// The file grew during this read. Don't return a truncated digest.
			} finally { await file.close(); }
		},
		async stat(path: string): Promise<Seen | null> { const real = await locate(path); if (!real) return null; const { mtimeMs, size } = await stat(real); return { mtimeMs, size }; },
	};
}
