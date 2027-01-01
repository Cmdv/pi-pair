/** Pure projections for the task/card/journey algorithms. A projection is never a saveable workspace. */
import { defaultProfile, type Profile, type Settings } from "./profile.ts";
import { emptyWork, type Work } from "./work.ts";
import type { Progress } from "./status.ts";
import type { LocalContext, PlanRecord, WorkRecord } from "../storage/model.ts";
import type { LessonPath } from "../learning/lesson-model.ts";

export const WORK_TASK = "work";
/** Work Learning is a master switch, not a rewrite of saved task preferences. */
export function learningEnabled(record: WorkRecord, context?: LocalContext) {
	return record.profile.learning.enabled && context?.focus !== "build";
}
export function learningActive(work: WorkView) {
	const origin = work.origin;
	return !!origin && learningEnabled(origin.record, origin.record.contexts[origin.contextId]);
}
/** A paused Exercise is not an ordinary Build card, even for bulk checks. */
export function pausedExerciseCards(work: WorkView) {
	const ids = new Set<string>();
	if (!learningActive(work)) {
		for (const lesson of work.lessonPath?.lessons ?? []) for (const step of lesson.steps) if (step.kind === "try") ids.add(step.check.card);
		for (const path of Object.values(work.lesson?.paths ?? {})) for (const step of path?.steps ?? []) if (step.code) ids.add(step.code.card);
	}
	return ids;
}
export const MAX_WORK_TITLE = 40;
export type WorkView = Work & { origin?: { record: WorkRecord; contextId: string }; lessonPath?: LessonPath };
export function settingsOf(profile: Profile): Settings { return { ...profile, learning: profile.learning.enabled ? profile.learning.approach === "checked" ? "lesson" : "explain" : "off" }; }
export function profileOf(settings: Settings, saved = defaultProfile()): Profile { return { ...settings, learning: { enabled: settings.learning !== "off", approach: settings.learning === "off" ? saved.learning.approach : settings.learning === "explain" ? "explain" : "checked" } }; }
export const contextTask = (context: LocalContext) => context.binding.kind === "plan-task" || context.binding.kind === "work-task" ? context.binding.taskId : undefined;
/** The learning goal names what is learnt: explicit goals, then intent, then the linked task and Plan goal; the title is the last resort. */
export function goalOf(record: WorkRecord, context: LocalContext, plan?: PlanRecord): string {
	const goals = record.learningGoals.filter((goal) => goal.status === "active").map((goal) => goal.text).join("; ");
	if (goals || record.intent) return goals || record.intent!;
	const binding = context.binding, task = binding.kind === "plan-task" ? plan?.tasks.find((item) => item.id === binding.taskId)?.name : binding.kind === "work-task" ? record.outline?.find((item) => item.id === binding.taskId)?.name : undefined;
	return [task, plan?.goal].filter(Boolean).join(" · ") || record.title;
}
export function taskProgressOf(progress: LocalContext["progress"] = "idle"): Progress {
	if (progress === "idle") return {};
	if (progress === "handed-back" || progress === "finished") return { started: true, outcome: "ready" };
	return progress === "interrupted" ? { started: true, outcome: "interrupted" } : { started: true };
}
export function projectWork(record: WorkRecord, contextId = record.selectedContextId, plan?: PlanRecord): WorkView {
	const context = record.contexts[contextId]; if (!context) throw new Error("This context is not owned by the Work.");
	const task = contextTask(context), scope = task ? { task } : {}, key = task ?? WORK_TASK;
	const cards = Object.fromEntries(Object.values(record.cards).filter((card) => card.contextId === context.id).map(({ workId: _workId, contextId: _contextId, pathId: _pathId, lesson: _lesson, step: _step, ...card }) => [card.id, { ...card, ...scope }]));
	const history = record.history.filter((entry) => entry.contextId === context.id).map(({ workId: _workId, contextId: _contextId, pathId: _pathId, evidenceIds: _evidenceIds, ...entry }) => ({ ...entry, ...scope }));
	const path = context.path, journey = path && (({ id: _id, workId: _workId, contextId: _contextId, approach: _approach, ...journey }) => ({ ...journey, evidence: path.evidence.map((id) => record.evidence[id].historyId) }))(path);
	return { ...emptyWork(settingsOf(record.profile)), origin: { record, contextId: context.id }, styleChosen: true, ...(task ? { selection: task } : {}), cards, history, tracked: record.tracked,
		...(context.lessonPath ? { lessonPath: structuredClone(context.lessonPath) } : {}),
		progress: { [key]: taskProgressOf(context.progress) }, ...(record.completedTasks ? { completedTasks: [...record.completedTasks] } : {}),
		...(record.profile.learning.enabled || journey ? { lesson: { goal: goalOf(record, context, plan), depth: (path?.approach ?? record.profile.learning.approach) === "checked" ? "deep" : "lesson", ...(journey ? { paths: { [task ?? "0"]: journey } } : {}) } } : {}) };
}
