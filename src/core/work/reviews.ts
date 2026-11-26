/** Saved, read-only review evidence. Never a Slice, read proof, permission or resumable request. */
import { Type, type Static } from "typebox";
import { createHash } from "node:crypto";
import { checkDiff, type DiffFile } from "../../../protocol/diff.ts";
import { isProjectPath } from "../../../protocol/paths.ts";

export const MAX_REVIEW_BYTES = 8 * 1024 * 1024;
/** New Work cards one interval can list; a card past this stays reachable from its task or Work. */
export const MAX_INTERVAL_CARDS = 1024;
const strict = { additionalProperties: false } as const;
const uuid = Type.String({ pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$" });
const request = Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER });
const path = Type.String({ minLength: 1, maxLength: 4096 });
const file = Type.Object({ path, before: Type.Optional(Type.Union([Type.String(), Type.Null()])), after: Type.Optional(Type.String()),
	requests: Type.Optional(Type.Array(request, { maxItems: 1024 })), changedSince: Type.Optional(Type.Boolean()),
	unavailable: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })), why: Type.Optional(Type.String({ minLength: 1, maxLength: 300 })),
}, strict);
export const savedReviewSchema = Type.Object({ id: uuid, contextId: uuid, request, partial: Type.Boolean(),
	reportId: Type.Optional(uuid), files: Type.Array(file), recorded: Type.Array(path, { uniqueItems: true }),
	// Disclose incomplete coverage without storing external names or snapshots.
	omittedFiles: Type.Optional(Type.Boolean()),
	approved: Type.Optional(Type.Array(Type.String({ pattern: "^[0-9a-f]{64}$" }), { uniqueItems: true })),
	/** The new Work cards made while this interval was open, by ID in creation order. Revisions never add or move one.
	 * Absent on intervals saved before membership was recorded: their cards are not guessed from times, paths or order. */
	cards: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 256 }), { uniqueItems: true, maxItems: MAX_INTERVAL_CARDS })),
}, strict);
export type SavedReview = Static<typeof savedReviewSchema>;
/** Identity of one exact recorded comparison; never a source-write grant. */
export const comparisonKey = (file: DiffFile): string => createHash("sha256")
	.update(JSON.stringify([file.path, file.requests, file.before, file.after])).digest("hex");
export function checkReview(review: SavedReview) {
	if (review.recorded.some((path) => !isProjectPath(path))) throw new Error("Invalid recorded review path.");
	for (const file of review.files) checkDiff({ phase: "review", id: review.id, request: review.request, task: null, partial: review.partial, files: [file] });
	const available = new Set(review.files.filter((file) => !file.unavailable).map(comparisonKey));
	if (review.approved?.some((key) => !available.has(key))) throw new Error("Reviewed evidence must match an available saved comparison.");
	if (contentBytes(review.files) > MAX_REVIEW_BYTES) throw new Error("Saved review exceeds its 8 MiB snapshot budget.");
}
const contentBytes = (files: DiffFile[]) => files.reduce((bytes, file) => bytes + (file.unavailable ? 0 : Buffer.byteLength(JSON.stringify([file.before ?? null, file.after ?? null]))), 0);
/** Keep every path, but disclose omissions rather than truncate or substitute file contents. */
export function boundedReviewFiles(files: DiffFile[]): DiffFile[] {
	let bytes = 0;
	return files.map((file) => {
		const copy = { ...file }; delete copy.changedSince;
		const size = contentBytes([copy]);
		if (bytes + size > MAX_REVIEW_BYTES && !copy.unavailable) {
			delete copy.before; delete copy.after; copy.unavailable = "Snapshot exceeds the saved handback's 8 MiB budget.";
		}
		bytes += contentBytes([copy]); return copy;
	});
}
