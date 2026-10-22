/** What each menu offers, from the plan, the work state and how the last run ended. Pure: the labels and the actions behind them are menus.ts. */
import type { TaskView } from "./plan.ts";
import type { End, Progress } from "./status.ts";

export type Action =
	| "start" | "continue" | "prompt" | "check" | "view" | "review" | "complete" | "reopen" | "planning" // Task progress
	| "discuss" | "answer" | "decisions" | "prepare" | "approve" // Spec planning
	| "close"; // Beside recorded changes

/** A task's actions in VIEW. CHANGES: this session recorded model changes for it. */
export function taskActions(view: "planning" | "progress", task: TaskView, { progress, changes }: { progress: Progress; changes: boolean }): Action[] {
	const offer = (rules: [Action, boolean][]) => rules.filter(([, when]) => when).map(([action]) => action);
	if (view === "planning") return offer([
		["discuss", true],
		["answer", task.openQuestions > 0],
		["decisions", task.answered > 0],
		["prepare", task.outlined && !task.hasBrief && task.openQuestions === 0], // A brief that exists is revised by discussing the task.
		["approve", task.ready && !task.approved],
	]);
	const workable = task.approved && !task.completed;
	return offer([
		[progress.started ? "continue" : "start", workable],
		["prompt", workable],
		["check", !!progress.started && !task.completed],
		[progress.outcome === "ready" ? "review" : "view", changes],
		["complete", workable],
		["reopen", task.completed],
		["planning", !task.approved && !task.completed], // A changed or unapproved brief is approved in Spec planning.
	]);
}

/** The menu after a work run. Finished (an explicit report) offers completion only for a saved task; an interim checkpoint never does. */
export function handBack(end: End, { task }: { task: boolean }): Action[] {
	if (end === "ready") return task ? ["review", "complete", "prompt"] : ["review", "prompt"];
	if (end === "checkpoint") return ["view", "continue", "prompt"];
	return [];
}
/** The controls beside recorded changes: Review changes (finished) or View changes (interim). */
export const viewerActions = (kind: "review" | "view", { task }: { task: boolean }): Action[] =>
	kind === "review" ? [...(task ? ["complete" as const] : []), "prompt", "close"] : ["continue", "prompt", "close"];

/** What changed since the user approved this task, said where its next action is. */
export function notices(task: TaskView): string[] {
	const said: string[] = [];
	if (task.changedSinceApproval) said.push(task.completed ? "The brief or its decisions changed after this task was completed. Reopen it to work on it again."
		: "The brief or its decisions changed since you approved them: approve the brief again in Spec planning before working on it.");
	if (task.goalChanged) said.push("The goal changed since this brief was approved: check it still fits.");
	return said;
}
