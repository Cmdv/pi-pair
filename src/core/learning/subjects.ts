/** A thread is the most specific saved subject, not every message below a step. */
import type { WorkRecord } from "../storage/model.ts";
import { cardIds } from "./lesson.ts";
import { findLessonStep } from "./lesson-model.ts";

export type LearningThread = { workId?: string; contextId?: string; pathId?: string; stepId?: string; lesson?: string; card?: string };
export function sameThread(a: LearningThread, b: LearningThread): boolean {
	// Old saved rows may lack owner metadata; their Work/context projection supplies that boundary.
	if ((["workId", "contextId", "pathId"] as const).some((key) => a[key] && b[key] && a[key] !== b[key])) return false;
	if (a.card || b.card) return !!a.card && a.card === b.card;
	return a.lesson === b.lesson && a.stepId === b.stepId;
}

/** Old pinned cards can have only their creation event's coordinates. Never infer a step from time or task. */
export function referenceIds(record: WorkRecord, contextId: string, stepId: string): string[] {
	const context = record.contexts[contextId], native = context?.lessonPath;
	if (native) {
		const subject = findLessonStep(native, stepId); if (!subject) return [];
		const members = new Set(native.lessons.flatMap((lesson) => lesson.steps.flatMap((step) => step.kind === "try" ? [step.check.card] : [])));
		const created = new Set(record.history.filter((row) => row.contextId === contextId && row.pathId === native.id && row.lesson === subject.lesson.id && row.step === stepId && row.kind === "card" && row.channel === "learn").map((row) => row.workCard));
		return Object.values(record.cards).filter((card) => card.contextId === contextId && !members.has(card.id) && (card.pathId ? card.pathId === native.id && card.lesson === subject.lesson.id && card.step === stepId : created.has(card.id))).map((card) => card.id);
	}
	const path = context?.path, step = path?.steps.find((part) => part.id === stepId);
	if (!path || !step) return [];
	const members = new Set(path.steps.flatMap(cardIds));
	const created = new Set(record.history.filter((row) => row.contextId === contextId && row.pathId === path.id && row.step === stepId && row.kind === "card" && row.channel === "learn").map((row) => row.workCard));
	return Object.values(record.cards).filter((card) => card.contextId === contextId && !members.has(card.id) && (card.pathId ? card.pathId === path.id && card.step === stepId : created.has(card.id))).map((card) => card.id);
}
