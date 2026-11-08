/** Opt-in storage benchmark, not a test or a submit-latency measurement.
 * Run: node --expose-gc test/bench-workspace.ts [1 10 50 100]
 * Only synthetic temporary workspaces are written; your saved workspace is never read.
 */
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { WorkspaceStore } from "../src/core/workspace-store.ts";
import { checkWorkspace } from "../src/core/workspace-model.ts";

const sizes = process.argv.slice(2).length ? process.argv.slice(2).map(Number) : [1, 10, 50, 100];
if (sizes.some((size) => !Number.isSafeInteger(size) || size < 1 || size > 200)) throw new Error("Choose whole MiB sizes between 1 and 200.");
const MiB = 1024 * 1024, repeats = 3;
const median = (values: number[]) => +[...values].sort((a, b) => a - b)[Math.floor(values.length / 2)].toFixed(2);
const sample = (fn: () => unknown) => {
	const times: number[] = [];
	for (let i = 0; i < repeats; i++) {
		global.gc?.(); const start = performance.now(); fn(); times.push(performance.now() - start);
	}
	return median(times);
};
const rows: Record<string, number>[] = [];
for (const size of sizes) {
	const root = mkdtempSync(join(tmpdir(), "pair-storage-bench-")), store = new WorkspaceStore(root);
	try {
		store.acquire();
		const work = (await store.createWork({ title: "Synthetic benchmark" })).value;
		const state = store.inspect()!;
		// Two before/after comparisons per batch: about 1 MiB, well below the per-batch 8 MiB budget.
		const before = "x".repeat(MiB / 4), after = before.slice(0, -1) + "y";
		state.reviews = { [work.id]: Array.from({ length: size }, (_, i) => {
			const files = [0, 1].map((j) => ({ path: `src/example-${i}-${j}.ts`, before, after }));
			return { id: randomUUID(), contextId: work.selectedContextId, request: i + 1, partial: false, files, recorded: files.map((file) => file.path) };
		}) };
		checkWorkspace(state);
		const serialized = JSON.stringify(state, null, 2) + "\n";
		writeFileSync(store.stateFile, serialized); // Only the generated temporary workspace, while holding its lease.
		global.gc?.();
		const start = performance.now(); store.inspect(); const firstInspectMs = +(performance.now() - start).toFixed(2);
		const inspectMs = sample(() => store.inspect());
		const validateMs = sample(() => checkWorkspace(state));
		const serializeMs = sample(() => JSON.stringify(state, null, 2));
		const commits: number[] = []; let revision = work.revision;
		for (let i = 0; i < repeats; i++) {
			global.gc?.(); const start = performance.now();
			const receipt = await store.updateWork({ workId: work.id, revision }, { intent: `Benchmark change ${i}` });
			commits.push(performance.now() - start); revision = receipt.value.revision;
		}
		rows.push({ MiB: +(Buffer.byteLength(serialized) / MiB).toFixed(2), batches: size,
			firstInspectMs, warmInspectMs: inspectMs, validateMs, serializeMs, commitMedianMs: median(commits), commitMaxMs: +Math.max(...commits).toFixed(2) });
	} finally { await store.release(); rmSync(root, { recursive: true, force: true }); }
}
console.log(JSON.stringify({ node: process.version, platform: `${process.platform}/${process.arch}`, repeats, workload: "synthetic review snapshots; one Work; two file comparisons per MiB", units: "milliseconds, except MiB and batches", rows }, null, 2));
