/** Convert changed presentation fields to scoped deltas; never save a projected workspace. */
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { reasoningFor } from "../../core/learning/lesson.ts";
import { contextTask, WORK_TASK, type WorkView } from "../../core/work/presentation.ts";
import type { Work } from "../../core/work/work.ts";
import { fingerprint, localEvidence, type ScopedHistory, type ScopedJourney, type ScopedCard } from "../../core/storage/model.ts";
import type { LocalDelta } from "../../core/storage/workspace-store.ts";

export type CodeAttribution = { authorship: "user" | "model" | "mixed" | "unknown"; contribution?: string };
export function localDelta(before: WorkView, next: Work, attribution?: CodeAttribution): LocalDelta {
	const origin = before.origin; if (!origin) throw new Error("Plan presentation is not a mutable Work.");
	const work = origin.record, context = work.contexts[origin.contextId], owner = { workId: work.id, contextId: context.id }, task = contextTask(context), key = task ?? WORK_TASK;
	if (!isDeepStrictEqual(before.settings, next.settings) || before.selection !== next.selection) throw new Error("Profile and selection require explicit Work control operations.");
	if (Object.keys(before.cards).some((id) => !next.cards[id])) throw new Error("Dismiss cards with the explicit scoped dismissal operation.");
	const journey = next.lesson?.paths?.[task ?? "0"], previous = before.lesson?.paths?.[task ?? "0"];
	const pathId = context.path?.id ?? (journey ? randomUUID() : undefined);
	const scope = (entry: { step?: string; check?: string }) => entry.step || entry.check ? { pathId } : {};
	const history: ScopedHistory[] = (next.history ?? []).filter((entry) => !(before.history ?? []).some((old) => old.id === entry.id)).map(({ task: _task, ...entry }) => ({ ...entry, ...owner, ...scope(entry) }));
	const reasoningIds = new Set(reasoningFor(next, task).map((entry) => entry.id));
	const evidence = history.flatMap((entry) => {
		const refs = { ...owner, ...(entry.pathId ? { pathId: entry.pathId } : {}), ...(entry.step ? { step: entry.step } : {}), ...(entry.check ? { check: entry.check } : {}), historyId: entry.id };
		if (!entry.check && reasoningIds.has(entry.id)) return [localEvidence({ ...refs, kind: "reasoning", outcome: "reported", authorship: "user" })];
		const step = journey?.steps.find((step) => step.id === entry.step);
		if (entry.id === `${step?.check?.id}:answer` && step?.check?.attempt) return [localEvidence({ ...refs, kind: "question", outcome: step.check.attempt.correct ? "demonstrated" : "difficulty", authorship: "user" })];
		const attempt = step?.code?.attempts.find((attempt) => entry.id === `${attempt.id}:result` && ["passed", "failed"].includes(attempt.state));
		if (attempt) return [localEvidence({ ...refs, kind: "code", outcome: attempt.state === "passed" ? "demonstrated" : "difficulty", authorship: attribution?.authorship ?? "unknown", ...(attribution?.contribution ? { contribution: attribution.contribution } : {}) })];
		if (entry.who === "Model" && entry.report) return [localEvidence({ ...refs, kind: "delivery", outcome: entry.report.status, authorship: "model" })];
		return [];
	});
	const savedEvidence = [...Object.values(work.evidence), ...evidence];
	let path: ScopedJourney | undefined;
	if (journey && !isDeepStrictEqual(journey, previous)) {
		path = { ...journey, ...owner, id: pathId!, approach: context.path?.approach ?? work.profile.learning.approach, evidence: journey.evidence.map((historyId) => { const found = savedEvidence.find((entry) => entry.contextId === context.id && entry.historyId === historyId && (entry.kind === "reasoning" || entry.kind === "question")); if (!found) throw new Error("A path needs genuine reasoning from this Work/context."); return found.id; }) };
	}
	const cards = Object.values(next.cards).filter((card) => !isDeepStrictEqual(card, before.cards[card.id])).map(({ task: _task, ...card }) => {
		const old = Object.hasOwn(work.cards, card.id) ? work.cards[card.id] : undefined;
		const creation = !old && history.find((row) => row.kind === "card" && row.workCard === card.id && row.step);
		const location = old?.pathId ? { pathId: old.pathId, step: old.step } : creation ? { pathId: creation.pathId, step: creation.step } : {};
		const value: ScopedCard = { ...card, ...owner, ...location };
		return { value, expected: old ? fingerprint(old) : null };
	});
	const progress = next.progress[key], oldProgress = before.progress[key];
	return { ...(history.length ? { history } : {}), ...(cards.length ? { cards } : {}), ...(evidence.length ? { evidence } : {}), ...(path ? { path } : {}),
		...(!isDeepStrictEqual(progress, oldProgress) ? { progress: progress?.outcome === "ready" ? "handed-back" : progress?.outcome === "interrupted" ? "interrupted" : progress?.started ? "active" : "idle" } : {}),
		...(!isDeepStrictEqual(next.tracked, before.tracked) ? { tracked: next.tracked } : {}) };
}
