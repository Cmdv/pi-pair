/** Canonical native Try rows are saved with the path, never restored from a model transcript. */
import { appendHistory } from "../../core/work/history.ts";
import { lessonHistoryId, lessonTryFeedback } from "../../core/storage/lesson-history.ts";
import type { LessonPath } from "../../core/learning/lesson-model.ts";
import type { TryTarget } from "../../core/learning/lesson-try.ts";
import type { Work } from "../../core/work/work.ts";
export function withTryHistory(work: Work, path: LessonPath, target: Pick<TryTarget, "lesson" | "step">) {
	const step = path.lessons.find((lesson) => lesson.id === target.lesson)?.steps.find((step) => step.id === target.step);
	if (step?.kind !== "try") throw new Error("The captured Try is no longer available.");
	let next = work;
	for (const attempt of step.check.attempts) {
		const scope = { time: Date.now(), channel: "learn" as const, lesson: target.lesson, step: step.id, check: step.check.id, attempt: attempt.id, workCard: step.check.card };
		const checking = lessonHistoryId(path.id, attempt.id, "checking"), result = lessonHistoryId(path.id, attempt.id, "result");
		if (!next.history?.some((row) => row.id === checking)) next = appendHistory(next, { ...scope, id: checking, kind: "message", who: "You", action: true, text: "Check my saved code changes" });
		if (attempt.state !== "checking" && !next.history?.some((row) => row.id === result)) next = appendHistory(next, { ...scope, id: result, kind: "message", who: "Model", text: lessonTryFeedback(attempt) });
	}
	return { ...next, lessonPath: path };
}
