import { readFile } from "node:fs/promises";
import type { ToolResultEvent } from "@earendil-works/pi-coding-agent";

/** Lines as the editor counts them (pair_show_code rejects anything past this): a final newline ends the last line instead of
 * starting another. Pi's reader splits on "\n", so it counts one more for such files, in its "of N" notices too. */
export const lineCount = (text: string) => text.split("\n").length - (text === "" || text.endsWith("\n") ? 1 : 0);

/** A read result plus the whole file's line count, so the model never guesses where the file ends. Pi's own text stays as it is.
 * Undefined, meaning leave the result alone, for images, binary or unreadable files. */
export async function withLineCount(path: string, content: ToolResultEvent["content"]) {
	if (content.some(({ type }) => type === "image")) return undefined;
	const text = await readFile(path, "utf8").catch(() => undefined);
	if (text === undefined || text.includes("\0")) return undefined; // NUL covers an image Pi could not attach.
	const lines = lineCount(text);
	return [...content, { type: "text" as const, text: `[${lines} line${lines === 1 ? "" : "s"} total]` }];
}
