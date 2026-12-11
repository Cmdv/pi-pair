/** A read-only description of two recorded versions. Never used to apply a change. */
import { generateUnifiedPatch } from "@earendil-works/pi-coding-agent";
import type { DiffFile } from "../../../protocol/diff.ts";

/** Exact shortest-edit line totals, or unknown when the work budget is exhausted.
 * Independent of the full-replacement preview: its synthetic +/- rows are not churn. */
export function lineCounts(before: string, after: string): { added: number; removed: number } | undefined {
	if (before === after) return { added: 0, removed: 0 };
	if (before.length + after.length > 1024 * 1024) return;
	const lines = (text: string) => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
	const old = lines(before), next = lines(after);
	let start = 0, a = old.length, b = next.length;
	while (start < a && start < b && old[start] === next[start]) start++;
	while (a > start && b > start && old[a - 1] === next[b - 1]) { a--; b--; }
	const n = a - start, m = b - start;
	if (!n || !m) return { added: m, removed: n };
	const limit = Math.min(n + m, 2048), offset = limit + 1, frontier = new Int32Array(limit * 2 + 3);
	let work = 0;
	for (let d = 0; d <= limit; d++) for (let k = -d; k <= d; k += 2) {
		if (++work > 2_000_000) return;
		let x = k === -d || k !== d && frontier[offset + k - 1] < frontier[offset + k + 1]
			? frontier[offset + k + 1] : frontier[offset + k - 1] + 1;
		let y = x - k;
		while (x < n && y < m && old[start + x] === next[start + y]) {
			if (++work > 2_000_000) return;
			x++; y++;
		}
		frontier[offset + k] = x;
		if (x >= n && y >= m) return { added: (d + m - n) / 2, removed: (d + n - m) / 2 };
	}
}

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
