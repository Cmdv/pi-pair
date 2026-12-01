/** Resolve by source anchors, not remembered line numbers. A moved/ambiguous example must fail before installation. */
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { sha256 } from "../../../src/core/files/hash.ts";
import { codeChunk } from "../../../src/core/work/cards.ts";

function pin(root: string, path: string, first: string, last = first) {
	const absolute = join(root, path);
	if (realpathSync(absolute) !== absolute) throw new Error(`Refusing redirected gallery source: ${path}`);
	const bytes = readFileSync(absolute), source = bytes.toString("utf8"), lines = source.split("\n");
	const line = (anchor: string) => {
		const matches = lines.flatMap((text, i) => text.startsWith(anchor) ? [i + 1] : []);
		if (matches.length !== 1) throw new Error(`Expected one anchor in ${path}: ${anchor}`);
		return matches[0];
	};
	const at = { path, start_line: line(first), end_line: line(last) }, digest = sha256(bytes);
	if (at.end_line < at.start_line) throw new Error(`Reversed anchors in ${path}`);
	const code = codeChunk(at, bytes, digest);
	if (!code.text) throw new Error(`Cannot capture ${path}: ${code.unavailable}`);
	return { at, digest, code, source };
}
export function gallerySources(root: string) {
	const rule = pin(root, "src/core/work/profile.ts", "export const effectiveRun =");
	const acceptance = pin(root, "src/core/plans/plan.ts", "export const validPendingAnswers =", "export const approved =");
	const test = pin(root, "test/status.test.ts", 'test("TDD fixes running', '\tassert.equal(effectiveRun({ ...tdd, create: "with" }');
	// An illustrative earlier snapshot of this exact test. Never write it to the checkout.
	const lines = test.source.split("\n"); lines[test.at.end_line - 1] = "\t// Still missing: what happens when TDD is deselected?";
	return { rule, acceptance, test, beforeTest: lines.join("\n") };
}
export type Sources = ReturnType<typeof gallerySources>;
export type Pin = Sources["rule"];
