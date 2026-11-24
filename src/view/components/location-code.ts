/** Saved-file context for a learning pointer, never evidence of what the model read or what passed a check. */
import { isUtf8 } from "node:buffer";
import { closeSync, constants, fstatSync, openSync, readSync, realpathSync } from "node:fs";
import { sep } from "node:path";
import { isProjectPath } from "../../../protocol/paths.ts";
import { landing } from "../../permissions/path/target.ts";
import { safeText, wrap } from "../theme/paint.ts";
import { codePanel } from "./code-panel.ts";
import type { Ctx } from "../shell/state.ts";

type Location = { path: string; start_line: number; end_line: number };
const LIMIT = 65536, ROWS = 200;
export function locationCode(c: { ctx: { cwd: string }; p: Ctx["p"] }, at: Location, width: number): string[] {
	let fd: number | undefined;
	const unavailable = (why: string) => wrap(c.p.fg("muted", `Saved file unavailable: ${why}`), width);
	try {
		if (!isProjectPath(at.path)) return unavailable("not a project file.");
		const root = realpathSync(c.ctx.cwd), target = landing(root, at.path);
		if (!target || !target.startsWith(root + sep)) return unavailable("outside this project or missing.");
		fd = openSync(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
		if (!fstatSync(fd).isFile()) return unavailable("not a regular file.");
		const buffer = Buffer.alloc(LIMIT + 1);
		let length = 0;
		while (length < buffer.length) { const count = readSync(fd, buffer, length, buffer.length - length, length); if (!count) break; length += count; }
		const bytes = buffer.subarray(0, length);
		if (length > LIMIT) return unavailable("file exceeds 64 KiB; open it in your editor.");
		if (!isUtf8(bytes) || bytes.includes(0)) return unavailable("not UTF-8 source text.");
		const lines = bytes.toString("utf8").split("\n");
		if (at.start_line < 1 || at.end_line < at.start_line || at.end_line > lines.length) return unavailable("these lines are outside the saved file.");
		const end = Math.min(at.end_line, at.start_line + ROWS - 1), gutter = String(end).length;
		return [...wrap(c.p.fg("muted", "Saved file · current on disk"), width), ...codePanel(c.p, at.path, width, (inner) => lines.slice(at.start_line - 1, end).flatMap((line, i) => {
			const prefix = `${String(at.start_line + i).padStart(gutter)} │ `;
			return wrap(safeText(line), Math.max(1, inner - prefix.length)).map((part, row) => `${c.p.fg("dim", row ? " ".repeat(gutter) + " │ " : prefix)}${part}`);
		})), ...(end < at.end_line ? wrap(c.p.fg("muted", "More lines in your editor…"), width) : [])];
	} catch { return unavailable("the file could not be read."); }
	finally { if (fd !== undefined) closeSync(fd); }
}
