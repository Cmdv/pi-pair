/** What each menu offers, from the plan, the work state and how the last run ended. Pure: the labels and the actions behind them are menus.ts.
 * Actions come in order, the next step first. */
import type { TaskView } from "./plan.ts";
import type { End, Progress } from "./status.ts";

export type Action =
	| "start" | "continue" | "prompt" | "check" | "view" | "review" | "complete" | "reopen" | "plan" // Work
	| "discuss" | "answer" | "decisions" | "prepare" | "approve" // Plan
	| "close"; // Beside recorded changes

const offer = (rules: [Action, boolean][]) => rules.filter(([, when]) => when).map(([action]) => action);

/** A task's actions in VIEW. CHANGES: this session recorded model changes for it. */
export function taskActions(view: "plan" | "work", task: TaskView, { progress, changes }: { progress: Progress; changes: boolean }): Action[] {
	// Planning goes one task at a time: answer its questions, prepare its brief, approve it. Discussing is always there, never automatic.
	if (view === "plan") return offer([
		["answer", task.openQuestions > 0],
		["prepare", task.outlined && !task.hasBrief && task.openQuestions === 0], // A brief that exists is revised by discussing the task.
		["approve", task.ready && !task.approved],
		["discuss", true],
		["decisions", task.answered > 0],
	]);
	if (task.completed) return offer([["reopen", true], ["review", changes], ["plan", true]]);
	if (!task.approved) return offer([["plan", true], ["check", !!progress.started], ["view", changes]]); // Approved again in Plan.
	if (progress.outcome === "ready") return offer([["review", changes], ["complete", true], ["continue", true], ["prompt", true], ["check", true], ["plan", true]]);
	if (progress.started) return offer([["continue", true], ["prompt", true], ["view", changes], ["check", true], ["complete", true], ["plan", true]]);
	return offer([["start", true], ["prompt", true], ["complete", true], ["plan", true]]); // Completion needs no report.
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
		: "The brief or its decisions changed since you approved them: approve the brief again before working on it.");
	if (task.goalChanged) said.push("The goal changed since this brief was approved: check it still fits.");
	return said;
}
