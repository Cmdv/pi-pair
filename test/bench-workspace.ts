/** Opt-in SQLite storage benchmark, not a test or a submit-latency measurement.
 * Run: node --expose-gc test/bench-workspace.ts [1 10 50 100]
 * Only synthetic temporary workspaces are written; your saved workspace is never read.
 */
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { WorkspaceStore } from "../src/core/storage/workspace-store.ts";
import type { SavedReview } from "../src/core/work/reviews.ts";

const sizes = process.argv.slice(2).length ? process.argv.slice(2).map(Number) : [1, 10, 50, 100];
if (sizes.some((size) => !Number.isSafeInteger(size) || size < 1 || size > 200)) throw new Error("Choose whole MiB sizes between 1 and 200.");
const MiB = 1024 * 1024, repeats = 3;
const median = (values: number[]) => +[...values].sort((a, b) => a - b)[Math.floor(values.length / 2)].toFixed(2);
const sample = (fn: () => unknown) => {
	const times: number[] = [];
	for (let i = 0; i < repeats; i++) { global.gc?.(); const start = performance.now(); fn(); times.push(performance.now() - start); }
	return median(times);
};
const rows: Record<string, number>[] = [];
for (const size of sizes) {
	const root = mkdtempSync(join(tmpdir(), "pair-storage-bench-")), store = new WorkspaceStore(root);
	try {
		store.acquire();
		const work = (await store.createWork({ title: "Synthetic benchmark" })).value;
		const before = "x".repeat(MiB / 4), after = before.slice(0, -1) + "y";
		const review = (i: number): SavedReview => {
			const files = [0, 1].map((j) => ({ path: `src/example-${i}-${j}.ts`, before, after }));
			return { id: randomUUID(), contextId: work.selectedContextId, request: i + 1, partial: false, files, recorded: files.map((file) => file.path) };
		};
		for (let i = 0; i < size; i++) await store.saveReview(work.id, review(i), null);
		global.gc?.();
		const start = performance.now(); store.inspect(); const firstInspectMs = +(performance.now() - start).toFixed(2);
		const inspectMs = sample(() => store.inspect()), presentationMs = sample(() => store.inspect({ presentation: true }));
		const initialDatabaseMiB = +(statSync(store.stateFile).size / MiB).toFixed(2);
		const reviews: number[] = [], commits: number[] = []; let revision = work.revision;
		for (let i = 0; i < repeats; i++) {
			global.gc?.(); let start = performance.now(); await store.saveReview(work.id, review(size + i), null); reviews.push(performance.now() - start);
			global.gc?.(); start = performance.now();
			const receipt = await store.updateWork({ workId: work.id, revision }, { intent: `Benchmark change ${i}` });
			commits.push(performance.now() - start); revision = receipt.value.revision;
		}
		rows.push({ initialDatabaseMiB, initialBatches: size,
			firstInspectMs, warmInspectMs: inspectMs, warmPresentationMs: presentationMs,
			reviewAppendMedianMs: median(reviews), workUpdateMedianMs: median(commits), workUpdateMaxMs: +Math.max(...commits).toFixed(2) });
	} finally { await store.release(); rmSync(root, { recursive: true, force: true }); }
}
console.log(JSON.stringify({ node: process.version, platform: `${process.platform}/${process.arch}`, repeats, workload: "synthetic review snapshots; one Work; two file comparisons per MiB; each timed review adds another batch", units: "milliseconds, except MiB and batches", rows }, null, 2));
