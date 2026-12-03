/** The rulebook's state table. Every Work and task state keeps its word beside its glyph, in the state's colour. */
import type { Label } from "../../core/work/status.ts";
import { SPIN, type Status } from "../theme/paint.ts";

const MARKS: Record<Label, [string, Status["tone"]]> = {
	"Not started": ["○", "dim"], Next: ["▸", "accent"], Queued: ["◌", "muted"], Running: ["⠸", "workTeal"],
	"Waiting for you": ["●", "controlFocus"], Interrupted: ["!", "error"], "Ready for review": ["◆", "controlFocus"], Done: ["✓", "success"],
};
export const isLabel = (word: string): word is Label => Object.hasOwn(MARKS, word);
/** A state's glyph, word and colour. Running spins only when the caller animates FRAME. */
export function stateMark(label: Label, frame?: number, reason = ""): Status {
	const [glyph, tone] = MARKS[label];
	return { word: label + reason, tone, glyph: label === "Running" && frame !== undefined ? SPIN[frame % SPIN.length] : glyph };
}
