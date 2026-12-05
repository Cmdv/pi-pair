/** Work-owned review evidence, one batch per Build interval of a Work's goal or task.
 * The first edit or new Work card opens an interval; an implemented or blocked report closes it, even when empty; pauses keep collecting.
 * Session-local marks describe exact comparisons, never acceptance or permission to write. */
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { MAX_WHY, type DiffFile } from "../../protocol/diff.ts";
import { boundedReviewFiles, comparisonKey, MAX_INTERVAL_CARDS, type SavedReview } from "../core/work/reviews.ts";
export { comparisonKey } from "../core/work/reviews.ts";
import { landing } from "../permissions/path/target.ts";
import type { HistoryEntry } from "../core/work/history.ts";
import { projectReviewPath, reviewFiles } from "../integrations/editor/diff.ts";
import { recordedChanges, type ReviewSlice } from "./source-effects.ts";
import type { Run, Report } from "./requests/run.ts";

export type ReviewBatch = {
	id: string; request: number; partial: boolean; slices: ReviewSlice[]; why: Map<string, string>; reviewed: Set<string>;
	report?: Report; reportId?: string;
	/** File overviews actually opened in this interval. Never used for edit permissions or handback acceptance. */
	viewed?: Set<string>;
	/** Session-local inventory revision; publishing a completed edit never persists or grants authority. */
	revision?: number;
	/** Restored presentation data only: never reconstructed into an executable Slice. */
	saved?: Pick<SavedReview, "files" | "recorded" | "approved" | "omittedFiles">;
	receipt?: SavedReview;
	/** The new Work cards made while this interval was open, in creation order.
	 * Undefined for an interval saved before membership was recorded: it stays unknown rather than partly listed. */
	cards?: string[];
};
export type ReviewGroup = { id: string; label: string; batch?: ReviewBatch; report?: Report };
export function keepReview(batches: ReviewBatch[], run: Pick<Run, "id" | "historyId" | "slice" | "report">, partial: boolean) {
	if (!run.slice?.after.size && !run.report) return;
	let batch = batches.at(-1);
	if (!batch || batch.report || batch.reportId) {
		batch = { id: run.historyId, request: run.id, partial, slices: [], why: new Map(), reviewed: new Set(), cards: [] };
		batches.push(batch);
	}
	batch.request = run.id; batch.partial = partial;
	batch.revision = (batch.revision ?? 0) + 1;
	if (run.slice?.after.size) {
		const existing = batch.slices.find((entry) => entry.slice === run.slice);
		if (existing) existing.partial = partial;
		else batch.slices.push({ request: run.id, slice: run.slice, partial });
	}
	if (run.report) {
		batch.report = run.report; batch.reportId = run.historyId;
		for (const { path, why } of run.report.changes) batch.why.set(path, why);
	}
}
/** A new Work card joins the open interval, or opens one. Returns the interval to save, or nothing when it was already listed
 * or the open interval predates recorded membership (the card then stays reachable from its task or Work, never half-listed). */
export function keepCard(batches: ReviewBatch[], run: Pick<Run, "id" | "historyId">, card: string): ReviewBatch | undefined {
	let batch = batches.at(-1);
	if (!batch || batch.report || batch.reportId) {
		batch = { id: run.historyId, request: run.id, partial: true, slices: [], why: new Map(), reviewed: new Set(), cards: [] };
		batches.push(batch);
	}
	if (!batch.cards || batch.cards.includes(card) || batch.cards.length >= MAX_INTERVAL_CARDS) return;
	batch.cards.push(card); batch.request = run.id;
	batch.revision = (batch.revision ?? 0) + 1;
	return batch;
}
export function restoreReviews(saved: SavedReview[], history: HistoryEntry[]): ReviewBatch[] {
	return saved.map((review) => {
		const report = review.reportId ? history.find((entry) => entry.id.startsWith(`${review.reportId}:`) && entry.report)?.report : undefined;
		return { id: review.id, request: review.request, partial: review.partial, slices: [], saved: review, receipt: review,
			why: new Map(report?.changes.map(({ path, why }) => [path, why])), reviewed: new Set(), report, reportId: review.reportId,
			...(review.cards ? { cards: review.cards.slice() } : {}) };
	});
}
export function saveReview(root: string, batch: ReviewBatch, contextId: string): SavedReview {
	const inventory = reviewInventory(root, { batch, report: batch.report }), files = boundedReviewFiles(inventory.files);
	return { id: batch.id, contextId, request: batch.request, partial: batch.partial, ...(batch.reportId ? { reportId: batch.reportId } : {}),
		files, approved: files.filter((file) => !file.unavailable && inventory.approved.has(comparisonKey(file))).map(comparisonKey),
		recorded: [...inventory.recorded], ...(inventory.omittedFiles ? { omittedFiles: true } : {}),
		...(batch.cards ? { cards: batch.cards.slice() } : {}),
	};
}
/** Include known net-zero project writes, without putting outside paths in a receipt. */
function recordedPaths(root: string, batch?: ReviewBatch) {
	const recorded = new Set(batch?.saved?.recorded);
	for (const { slice } of batch?.slices ?? []) for (const target of slice.after.keys()) {
		const path = projectReviewPath(root, target);
		if (path) recorded.add(path);
	}
	return recorded;
}
/** Saved reports retain their place even when older versions saved no snapshots. */
export function reviewGroups(batches: ReviewBatch[], history: HistoryEntry[]): ReviewGroup[] {
	const groups: ReviewGroup[] = history.filter((entry) => entry.report && entry.report.status !== "reviewed" && !entry.workCard).map((entry, i) => {
		const batch = batches.find((batch) => batch.reportId && entry.id.startsWith(`${batch.reportId}:`));
		return { id: batch?.id ?? entry.id, label: `Handback ${i + 1}${entry.report!.status === "blocked" ? " · blocked" : ""}`, report: entry.report!, batch };
	});
	for (const batch of batches) if (!groups.some((group) => group.batch === batch)) groups.push({
		id: batch.id, label: batch.report ? `Handback ${groups.length + 1}` : "In-progress changes", batch, report: batch.report,
	});
	return groups;
}
/** The intervals worth showing: those with file changes, new Work cards or a handback (even an empty one). */
export const changeGroups = (batches: ReviewBatch[], history: HistoryEntry[]): ReviewGroup[] => reviewGroups(batches, history).filter(({ batch, report }) =>
	!!report || !!batch && (!!batch.reportId || batch.slices.length > 0 || !!batch.saved?.files.length || !!batch.saved?.recorded.length || !!batch.cards?.length));
export function reviewInventory(root: string, group: Pick<ReviewGroup, "batch" | "report">) {
	root = realpathSync.native(root);
	const files: DiffFile[] = (group.batch?.saved?.files ?? []).map((file) => ({ ...file, requests: file.requests?.slice() }));
	const approved = new Set(group.batch?.saved?.approved), missing = new Set<string>(), changes = recordedChanges(group.batch?.slices ?? []);
	// Writes may be permitted outside the project. Don't reread or encode those files for review.
	const evidence = changes.filter(({ target }) => projectReviewPath(root, target) !== undefined);
	let omittedFiles = !!group.batch?.saved?.omittedFiles || evidence.length !== changes.length;
	for (const [index, file] of (group.batch ? reviewFiles(root, evidence, group.batch.why) : []).entries()) {
		const previous = files.findLast((entry) => entry.path === file.path), reviewed = evidence[index].reviewed && !file.unavailable;
		if (previous && !previous.unavailable && !file.unavailable && previous.after === file.before) {
			const covered = approved.delete(comparisonKey(previous)) && reviewed;
			previous.after = file.after; previous.requests = [...previous.requests ?? [], ...file.requests ?? []];
			if (covered) approved.add(comparisonKey(previous));
		} else { files.push(file); if (reviewed) approved.add(comparisonKey(file)); }
	}
	for (let i = files.length - 1; i >= 0; i--) if (!files[i].unavailable && files[i].before === files[i].after) files.splice(i, 1);
	for (const file of files) {
		const why = group.batch?.why.get(file.path)?.trim().slice(0, MAX_WHY); if (why) file.why = why;
		if (file.unavailable) continue;
		const target = resolve(root, file.path);
		if (landing(root, file.path) !== target) {
			delete file.before; delete file.after; file.unavailable = "The recorded file's resolved location changed.";
		} else {
			try { file.changedSince = readFileSync(target, "utf8") !== file.after; }
			catch (error) { file.changedSince = true; if ((error as NodeJS.ErrnoException).code === "ENOENT") missing.add(file.path); }
		}
	}
	const recorded = recordedPaths(root, group.batch), reportedPaths = new Map<string, string>();
	// A report's path list cannot stand in for a snapshot. A known net-zero change needs no review.
	for (const { path, why } of group.report?.changes ?? []) {
		if (recorded.has(path)) continue;
		const target = landing(root, path), projectPath = target && projectReviewPath(root, target);
		if (!projectPath) { omittedFiles = true; continue; }
		if (!reportedPaths.has(projectPath)) reportedPaths.set(projectPath, path);
		if (!recorded.has(projectPath) && !files.some((file) => file.path === projectPath)) files.push({
			path: projectPath, why, unavailable: "No snapshot was saved for this reported file. Older handbacks cannot be reconstructed safely.",
		});
	}
	// A shell deletion may be reported without a captured comparison. Identify current
	// absence separately: never invent a snapshot, follow an outside path or treat a
	// read/access failure (or a dangling symlink) as a deletion.
	for (const file of files) if (file.unavailable) {
		const path = reportedPaths.get(file.path) ?? file.path, target = resolve(root, path);
		if (!projectReviewPath(root, target) || landing(root, path) !== resolve(root, file.path)) continue;
		try { lstatSync(target); }
		catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") missing.add(file.path); }
	}
	const available = new Set(files.filter((file) => !file.unavailable).map(comparisonKey));
	for (const key of approved) if (!available.has(key)) approved.delete(key);
	const reviewed = new Set([...approved, ...group.batch?.reviewed ?? []]);
	// One selected interval's own new Work cards, by ID; undefined when its membership was never recorded.
	return { files, cards: group.batch?.cards?.slice(), recorded, omittedFiles, approved, reviewed, missing, unavailable: !!group.report && !group.batch,
		notice: omittedFiles ? "Some changes aren't shown. Diffs are limited to project files."
			: group.report && !group.batch ? "No snapshots were saved for this handback. Older reports cannot reconstruct their before/after text. Review coverage is unknown."
			: files.length ? undefined : "No file changes were recorded for this handback.",
		unreviewed: new Set(files.filter((file) => file.unavailable || !reviewed.has(comparisonKey(file))).map((file) => file.path)).size };
}

/** One read-only overview per file in the chosen interval, from its first recorded baseline in this context
 * to that interval's last result. Never feed these projections back into saved receipts or permission checks. */
export function intervalOverview(root: string, groups: ReviewGroup[], group: ReviewGroup) {
	const { files: records, missing, notice } = reviewInventory(root, group);
	const last = new Map(records.map((file) => [file.path, file])), first = new Map<string, DiffFile>();
	const collect = (files: DiffFile[]) => {
		for (const file of files) if (last.has(file.path) && !first.has(file.path)) first.set(file.path, file);
	};
	for (const earlier of groups) {
		if (earlier.id === group.id || first.size === last.size) break;
		// A closed receipt already holds frozen endpoints. Legacy report-only paths have no known baseline.
		const receipt = earlier.batch?.receipt;
		if (!receipt) collect(reviewInventory(root, earlier).files);
		else {
			collect(receipt.files);
			for (const { path } of earlier.report?.changes ?? []) {
				if (last.has(path) && !first.has(path) && !receipt.recorded.includes(path)) first.set(path, { path, unavailable: "No baseline was saved for this file." });
			}
		}
	}
	collect(records);
	const files = [...last.values()].map((end): DiffFile => {
		const start = first.get(end.path)!;
		if (end.unavailable) return end;
		if (start.unavailable || start.before === undefined) return { path: end.path, why: end.why, unavailable: start.unavailable ?? "No baseline was saved for this file." };
		return { path: end.path, before: start.before, after: end.after, why: end.why, changedSince: end.changedSince };
	});
	return { files, missing, notice };
}
