/** A read-only description of two recorded versions. Never used to apply a change. */
import { generateUnifiedPatch } from "@earendil-works/pi-coding-agent";
import { diffText, type DiffFile } from "../../../protocol/diff.ts";

export function filePatch(file: Pick<DiffFile, "path" | "before" | "after">): string {
	const before = file.before ?? "", after = file.after ?? "";
	const old = before ? before.split("\n") : [], next = after ? after.split("\n") : [];
	if (before.endsWith("\n")) old.pop(); if (after.endsWith("\n")) next.pop();
	// Bound Myers' quadratic worst case. Large inputs get a lossless replacement block.
	if (old.length + next.length <= 1000 && before.length + after.length <= 65536)
		return generateUnifiedPatch(file.path, before, after);
	const side = (lines: string[], text: string, prefix: string) => [
		...lines.map((line) => prefix + line), ...(text && !text.endsWith("\n") ? ["\\ No newline at end of file"] : []),
	];
	return ["Large change: exact full-file replacement (not a minimal diff).", `--- ${file.path}`, `+++ ${file.path}`,
		`@@ -${old.length ? 1 : 0},${old.length} +${next.length ? 1 : 0},${next.length} @@`,
		...side(old, before, "-"), ...side(next, after, "+")].join("\n");
}

/** Chat keeps the per-call patch, not the whole input, output or current checkout. */
export function chatPatch(path: string, before: string | null, after: string): string | undefined {
	if ((before !== null && !diffText(before)) || !diffText(after)) return;
	if (before === after) return "No content change.";
	if (before === null && after === "") return "Created an empty file.";
	const patch = filePatch({ path, before, after });
	return diffText(patch) ? patch : undefined;
}
