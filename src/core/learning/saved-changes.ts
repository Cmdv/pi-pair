/** Comparison baselines are saved evidence, never a reread of whatever happens to be on disk now. */
import { guidanceVersion } from "./code.ts";
import { relevantFiles, type Card } from "../work/cards.ts";
import type { Snapshot } from "./precheck.ts";

type Attempt = { state: string; guidance: string; snapshot: Snapshot };
export function assessedBaseline(card: Card, attempts: readonly Attempt[] = []): Record<string, string | null> {
	const last = attempts.findLast((attempt) => ["passed", "failed"].includes(attempt.state) && attempt.guidance === guidanceVersion(card));
	return last ? Object.fromEntries(Object.entries(last.snapshot).map(([path, source]) => [path, source.digest])) : { ...card.baselines };
}
/** Undefined means a newly named file has not been assessed, not that it was assessed as absent. */
export function namedBaseline(card: Card, attempts: readonly Attempt[] = []): Record<string, string | null | undefined> {
	const baseline = assessedBaseline(card, attempts);
	return Object.fromEntries(relevantFiles(card).map((path) => [path, baseline[path]]));
}
export const savedChangeHint = (files: readonly string[], changed: readonly string[]) => changed.length
	? `Saved change found in ${changed.join(", ")}.` : `Save a change to ${files.join(", ")} first.`;
