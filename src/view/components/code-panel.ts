/** The prototype's filename-titled source panel; callers retain ownership of their source and line numbers. */
import { truncateToWidth } from "@earendil-works/pi-tui";
import { safeText, type Paint } from "../theme/paint.ts";

export function codePanel(p: Paint, path: string, width: number, lines: (innerWidth: number) => string[]): string[] {
	if (width < 6) return lines(Math.max(1, width));
	const title = p.fg("muted", ` ${truncateToWidth(safeText(path), width - 5, "…")} `);
	const body = lines(width - 4).map((line) => ` ${line} `);
	return p.box(body, width, body.length + 2, { title, tone: "borderMuted" });
}
