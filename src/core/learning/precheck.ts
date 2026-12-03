/** Local checks before Check my changes may call the model. Nothing here saves a file or contacts the model. */
import { sha256 } from "../files/hash.ts";

export type Snapshot = Record<string, { digest: string | null; text: string | null }>;
export type Verdict =
	| { ok: true; snapshot: Snapshot }
	| { ok: false; reason: "unsaved"; paths: string[] }
	| { ok: false; reason: "unchanged"; paths: string[] }
	| { ok: false; reason: "unverified"; message: string };
/** Injected so editors, terminals and tests supply their own. `modified` throws when editor state cannot be verified. */
export type FileAccess = {
	modified(paths: string[]): Promise<Record<string, boolean>>;
	read(path: string): Promise<Buffer | null>; // null: the file does not exist
};

/** Saved first, then different from the baseline. A file without a baseline counts as changed; one that did not exist and still does not is unchanged.
 * On success the snapshot holds exactly the bytes read, so what is assessed and what the baseline advances to cannot drift apart. */
export async function checkFeedback(files: string[], baselines: Record<string, string | null>, io: FileAccess): Promise<Verdict> {
	if (!files.length) return { ok: false, reason: "unverified", message: "No files are recorded for this guidance, so changes cannot be compared." };
	try {
		const state = await io.modified(files);
		const unknown = files.filter((path) => typeof state[path] !== "boolean"); // Unknown is never treated as saved.
		if (unknown.length) return { ok: false, reason: "unverified", message: `The editor did not report whether ${unknown.join(", ")} is saved.` };
		const unsaved = files.filter((path) => state[path]);
		if (unsaved.length) return { ok: false, reason: "unsaved", paths: unsaved };
	} catch (error) { return { ok: false, reason: "unverified", message: `Editor state could not be verified: ${(error as Error).message}` }; }
	const snapshot: Snapshot = Object.create(null);
	try {
		for (const path of files) {
			const bytes = await io.read(path);
			const text = bytes ? new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes) : null;
			if (text?.includes("\0")) throw new Error(`${path} is not a text source file.`);
			snapshot[path] = { digest: bytes ? sha256(bytes) : null, text };
		}
	} catch (error) { return { ok: false, reason: "unverified", message: `A file could not be read: ${(error as Error).message}` }; }
	const same = files.every((path) => Object.hasOwn(baselines, path) && baselines[path] === snapshot[path].digest);
	return same ? { ok: false, reason: "unchanged", paths: files } : { ok: true, snapshot };
}

/** The baseline advances only for an assessment that completed: the run was not aborted and the card update was recorded. */
export const shouldAdvance = ({ aborted, cardUpdated }: { aborted: boolean; cardUpdated: boolean }) => !aborted && cardUpdated;

/** The inline text for a failed precheck; unverified says so instead of passing or claiming no change. */
export function warning(verdict: Exclude<Verdict, { ok: true }>): string {
	return verdict.reason === "unsaved" ? `Save ${verdict.paths.length === 1 ? "this file" : "these files"} before checking your changes: ${verdict.paths.join(", ")}.`
		: verdict.reason === "unchanged" ? `No changes found in ${verdict.paths.join(", ")}.` : verdict.message;
}
