/** Bounded, read-only diff presentation. Never used to apply changes. */
import { filePatch, lineCounts } from "../../../integrations/pi/file-patch.ts";
import type { DiffFile } from "../../../../protocol/diff.ts";
import { safeText, wrap } from "../../theme/paint.ts";
import type { Ctx } from "../../shell/state.ts";

/** Display only: preserve the exact patch separately for editor snapshots and copy operations. */
export function gutterDiff(p: Ctx["p"], patch: string, width: number): string[] {
	const lines = safeText(patch).split("\n"), numbers = [...patch.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)];
	const digits = Math.max(2, ...numbers.flatMap((m) => [String(Number(m[1]) + Number(m[2] ?? 1)).length, String(Number(m[3]) + Number(m[4] ?? 1)).length]));
	let old = 0, next = 0, hunks = 0;
	const out: string[] = [];
	for (const line of lines) {
		const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
		if (hunk) { old = Number(hunk[1]); next = Number(hunk[2]); if (hunks++) out.push(p.fg("dim", " …")); continue; }
		if (!hunks) { if (line.startsWith("Large change:")) out.push(...wrap(p.fg("muted", line), width)); continue; }
		const mark = line[0];
		if (![" ", "+", "-"].includes(mark)) { if (line.startsWith("\\")) out.push(...wrap(p.fg("muted", line.slice(1).trim()), width)); continue; }
		const left = mark === "+" ? "" : String(old++), right = mark === "-" ? "" : String(next++);
		const prefix = `${left.padStart(digits)} ${right.padStart(digits)} │ ${mark} `;
		const tone = mark === "+" ? "success" : mark === "-" ? "warning" : "text";
		out.push(...wrap(line.slice(1), Math.max(1, width - prefix.length)).map((part, row) => `${p.fg("dim", row ? " ".repeat(digits * 2 + 1) + " │   " : prefix)}${p.fg(tone, part)}`));
	}
	return out.length ? out : wrap(p.fg("muted", "No content changes."), width);
}

const counts = new WeakMap<DiffFile, ReturnType<typeof lineCounts>>();
/** Counts belong to the exact endpoints, never the renderer's replacement block or current checkout. */
export function diffCounts(file: DiffFile): ReturnType<typeof lineCounts> {
	if (counts.has(file)) return counts.get(file);
	const result = file.unavailable || file.before === undefined || file.after === undefined ? undefined : lineCounts(file.before ?? "", file.after);
	counts.set(file, result); return result;
}
export function countLabel(file: DiffFile): string {
	const count = diffCounts(file);
	return count ? `+${count.added} −${count.removed}` : "Line counts unavailable (bounded diff).";
}

/** One immutable comparison and one layout are retained; scrolling does no diff work. */
export function reviewText() {
	let source: DiffFile | undefined, text = "", key: unknown[] | undefined, rows: string[] = [];
	const read = (file: DiffFile | undefined) => {
		if (source !== file) { source = file; text = file && !file.unavailable ? safeText(filePatch(file)) : ""; key = undefined; }
		return text;
	};
	return {
		text: read,
		lines(file: DiffFile | undefined, c: Pick<Ctx, "p" | "t" | "w">, width: number) {
			const text = read(file), next = [file, width, c.t, c.t.colors, c.t.appearance, c.t.getColorMode(), c.p.active];
			if (!key || next.some((value, i) => value !== key![i])) { rows = gutterDiff(c.p, text, width); key = next; }
			return rows;
		},
	};
}
