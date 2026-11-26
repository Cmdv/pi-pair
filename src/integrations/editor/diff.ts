import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { isAbsolute, relative, sep } from "node:path";
import { checkDiff, diffText, MAX_FILES, MAX_PAYLOAD_BYTES, MAX_WHY, type Diff, type DiffFile } from "../../../protocol/diff.ts";
import { isProjectPath } from "../../../protocol/paths.ts";
import type { recordedChanges } from "../../app/source-effects.ts";
import { landing } from "../../permissions/path/target.ts";

type Evidence = (ReturnType<typeof recordedChanges>[number] & { changedSince?: boolean })[];

/** Both paths are canonical. Never turn an outside target into a pretend project file. */
export function projectReviewPath(project: string, target: string): string | undefined {
	const path = relative(project, target).split(sep).join("/");
	return isAbsolute(target) && isProjectPath(path) && path.length <= 4096 ? path : undefined;
}

/** Present only recorded model versions; never reread source text or substitute Git/editor contents. WHY: the model's reason per path, from its report. */
export function reviewDiff(root: string, request: number, task: string | null, partial: boolean, evidence: Evidence, why = new Map<string, string>()): Diff {
	const project = realpathSync.native(root);
	const diff: Diff = { phase: "review", id: randomUUID(), request, task, partial, files: [] };
	for (const file of evidence) {
		const path = projectReviewPath(project, file.target);
		if (!path) throw new Error("This file is outside the project. Open its project in your editor before viewing the diff.");
		const entry: DiffFile = { path, requests: file.requests, changedSince: file.changedSince };
		const reason = why.get(path)?.trim().slice(0, MAX_WHY);
		if (reason) entry.why = reason;
		if (landing(project, path) !== file.target) entry.unavailable = "The file moved. Open the current file and request a new comparison.";
		else if (!(file.before === null || diffText(file.before)) || !diffText(file.after)) entry.unavailable = "This comparison is over 256 KiB per version or is not UTF-8 text. Review the file directly in your editor.";
		else { entry.before = file.before; entry.after = file.after; }
		diff.files.push(entry);
		if (Buffer.byteLength(JSON.stringify(diff)) > MAX_PAYLOAD_BYTES) {
			delete entry.before; delete entry.after;
			entry.unavailable = "This comparison is too large to display. Review fewer files at once.";
		}
	}
	if (diff.files.length > MAX_FILES) throw new Error(`Too many files to preview at once. Filter the changes to at most ${MAX_FILES} files, then try again.`);
	return checkDiff(diff);
}

/** The navigator's inventory is not a bridge batch. Bound each comparison separately, so a
 * large review stays browsable without dropping records to fit one editor message. */
export function reviewFiles(root: string, evidence: Evidence, why = new Map<string, string>()): DiffFile[] {
	return evidence.map((file) => reviewDiff(root, 1, null, false, [file], why).files[0]);
}
