/** Bounded, read-only diff presentation. Never used to apply changes. */
import { filePatch } from "../../../integrations/pi/file-patch.ts";
import type { DiffFile } from "../../../../protocol/diff.ts";
import { safeText } from "../../theme/paint.ts";
import { diff } from "../sheet.ts";
import type { Ctx } from "../../shell/state.ts";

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
			if (!key || next.some((value, i) => value !== key![i])) { rows = diff(c, text, width); key = next; }
			return rows;
		},
	};
}
