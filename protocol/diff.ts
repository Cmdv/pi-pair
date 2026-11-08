import { isBufferPath, isProjectPath } from "./paths.ts";

/** Each side of a file, and a whole payload, stay well inside one 1 MiB bridge frame. */
export const MAX_SIDE_BYTES = 256 * 1024;
export const MAX_PAYLOAD_BYTES = 900 * 1024;
export const MAX_FILES = 64;

export const MAX_WHY = 300;

/** A file's recorded text. `before: null` is a new file; `after: ""` an emptied one. Without text, `unavailable` says why.
 * `why` is the model's own line on why the file changed, from its report. */
export type DiffFile = {
	path: string;
	before?: string | null;
	after?: string;
	requests?: number[];
	changedSince?: boolean;
	unavailable?: string;
	why?: string;
};
/** Read-only snapshots. A proposal has not been applied; its decision lives only in Pi. */
export type Diff = { phase: "review" | "proposal"; id: string; request: number; task: string | null; partial: boolean; files: DiffFile[]; focus?: boolean };

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const keys = (value: Record<string, unknown>, allowed: string[], required: string[]) =>
	Object.keys(value).every((key) => allowed.includes(key)) && required.every((key) => Object.hasOwn(value, key));
export const diffText = (value: unknown): value is string => typeof value === "string" && !/[\0\uFFFD]/.test(value)
	&& Buffer.byteLength(value) <= MAX_SIDE_BYTES && Buffer.from(value).toString("utf8") === value;

export function checkDiffClose(value: unknown): { id: string } {
	if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== 1
		|| !("id" in value) || typeof value.id !== "string" || !UUID.test(value.id)) throw new Error("Invalid diff_close id.");
	return { id: value.id };
}

/** The dependency-free check the editor runs on every request; the JSON schema states the same shape for other clients. */
export function checkDiff(value: unknown): Diff {
	const fail = (reason: string): never => { throw new Error(`Invalid diff: ${reason}.`); };
	if (!value || typeof value !== "object" || Array.isArray(value)) return fail("not an object");
	const diff = value as Record<string, unknown>;
	if (diff.phase !== "review" && diff.phase !== "proposal") return fail("unknown phase");
	const fields = ["phase", "id", "request", "task", "partial", "files"];
	if (!keys(diff, [...fields, "focus"], fields)) return fail("unexpected or missing fields");
	if (diff.focus !== undefined && typeof diff.focus !== "boolean") return fail("bad focus flag");
	if (typeof diff.id !== "string" || !UUID.test(diff.id)) return fail("bad id");
	if (!Number.isSafeInteger(diff.request) || (diff.request as number) < 1) return fail("bad request");
	if (diff.task !== null && (typeof diff.task !== "string" || !diff.task || diff.task.length > 1024)) return fail("bad task");
	if (typeof diff.partial !== "boolean") return fail("bad partial flag");
	const files = diff.files;
	if (!Array.isArray(files) || !files.length || files.length > MAX_FILES) return fail(`expected 1–${MAX_FILES} files`);
	for (const entry of files as unknown[]) {
		if (!entry || typeof entry !== "object" || Array.isArray(entry)) return fail("bad file");
		const file = entry as Record<string, unknown>;
		if (!keys(file, ["path", "before", "after", "requests", "changedSince", "unavailable", "why"], ["path"]) || typeof file.path !== "string" || file.path.length > 4096 || !(diff.phase === "proposal" ? isBufferPath(file.path) : isProjectPath(file.path))) return fail("bad file path");
		if (file.why !== undefined && (typeof file.why !== "string" || !file.why.trim() || file.why.length > MAX_WHY)) return fail("bad why");
		if (file.requests !== undefined && (!Array.isArray(file.requests) || file.requests.length > 1024 || !file.requests.every((id) => Number.isSafeInteger(id) && id > 0))) return fail("bad request ids");
		if (file.changedSince !== undefined && typeof file.changedSince !== "boolean") return fail("bad changedSince");
		if (file.unavailable !== undefined) {
			if (typeof file.unavailable !== "string" || !file.unavailable || file.unavailable.length > 200 || file.before !== undefined || file.after !== undefined) return fail("bad unavailable file");
			continue;
		}
		if (!(file.before === null || diffText(file.before)) || !diffText(file.after)) return fail("text is missing, not lossless UTF-8 or too large");
		if (file.before === file.after) return fail("a file with no change");
	}
	// JSON escaping can multiply the size of control characters; bound the wire body, not just the source text.
	if (Buffer.byteLength(JSON.stringify(value)) > MAX_PAYLOAD_BYTES) return fail("too large");
	return value as Diff;
}
