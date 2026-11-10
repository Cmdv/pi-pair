/** Bounded, read-only diff presentation. Never used to apply changes. */
import { generateUnifiedPatch } from "@earendil-works/pi-coding-agent";
import type { DiffFile } from "../../../../protocol/diff.ts";
import { safeText } from "../../theme/paint.ts";
import { diff } from "../sheet.ts";
import type { Ctx } from "../../shell/state.ts";

function patch(file: DiffFile): string {
	const before = file.before ?? "", after = file.after ?? "";
	const old = before ? before.split("\n") : [], next = after ? after.split("\n") : [];
	if (before.endsWith("\n")) old.pop(); if (after.endsWith("\n")) next.pop();
	// Myers' worst case is quadratic. Keep small patches familiar; use a lossless,
	// linear replacement block for large inputs rather than freezing or truncating.
	if (old.length + next.length <= 1000 && before.length + after.length <= 65536)
		return generateUnifiedPatch(file.path, before, after);
	const side = (lines: string[], text: string, prefix: string) => [
		...lines.map((line) => prefix + line), ...(text && !text.endsWith("\n") ? ["\\ No newline at end of file"] : []),
	];
	return ["Large change: exact full-file replacement (not a minimal diff).", `--- ${file.path}`, `+++ ${file.path}`,
		`@@ -${old.length ? 1 : 0},${old.length} +${next.length ? 1 : 0},${next.length} @@`,
		...side(old, before, "-"), ...side(next, after, "+")].join("\n");
}

/** One immutable comparison and one layout are retained; scrolling does no diff work. */
export function reviewText() {
	let source: DiffFile | undefined, text = "", key: unknown[] | undefined, rows: string[] = [];
	const read = (file: DiffFile | undefined) => {
		if (source !== file) { source = file; text = file && !file.unavailable ? safeText(patch(file)) : ""; key = undefined; }
		return text;
	};
	return {
		text: read,
		lines(file: DiffFile | undefined, c: Pick<Ctx, "p" | "t" | "w">, width: number) {
			const text = read(file), next = [file, width, c.t, c.t.colors, c.t.appearance, c.t.getColorMode(), c.p.active];
			if (!key || next.some((value, i) => value !== key![i])) { rows = diff(c, text, width); key = next; }
			return rows;
		},
	};
}
