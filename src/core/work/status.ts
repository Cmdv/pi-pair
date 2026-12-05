import type { ReportStatus } from "./history.ts";

/** Persist only observed outcomes. Queued and Running are never restored from storage. */
export type Progress = { started?: true; outcome?: "ready" | "interrupted" };
export type Label = "Not started" | "Next" | "Queued" | "Running" | "Waiting for you" | "Interrupted" | "Ready for review" | "Done";
export type End = "aborted" | "ready" | "blocked" | "checkpoint" | "idle";
/** Explicit delivery acceptance in one Work, independent of Plan approval or a model outcome. */
export const taskCompleted = (work: { completedTasks?: readonly string[] }, id?: string) => !!id && !!work.completedTasks?.includes(id);

export function classifyEnd({ aborted, report, changes }: { aborted: boolean; report?: ReportStatus; changes: boolean }): End {
	if (report === "implemented" || report === "reviewed") return "ready";
	if (aborted) return "aborted";
	return report === "blocked" ? "blocked" : changes ? "checkpoint" : "idle";
}
export const start = (): Progress => ({ started: true });
export const settle = (progress: Progress, end: End): Progress => ({ ...progress, outcome: end === "ready" ? "ready" : end === "aborted" || end === "blocked" ? "interrupted" : undefined });
export const reopened = start;

export function labelOf({ progress, completed, running, queued, waiting, next }: { progress: Progress; completed: boolean; running?: boolean; queued?: boolean; waiting?: boolean; next?: boolean }): Label {
	if (completed) return "Done";
	if (waiting) return "Waiting for you";
	if (running) return "Running";
	if (queued) return "Queued";
	if (progress.outcome === "ready") return "Ready for review";
	if (progress.outcome === "interrupted") return "Interrupted";
	return progress.started ? "Waiting for you" : next ? "Next" : "Not started";
}

/** Work lifecycle is separate from request/task progress. */
export const workStateWord = (status: string) => status;
