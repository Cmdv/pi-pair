/** Persist only observed outcomes. Queued and Running are never restored from storage. */
export type Progress = { started?: true; outcome?: "paused" | "ready" | "interrupted" };
export type Label = "Not started" | "Next" | "Queued" | "Running" | "Waiting for you" | "Interrupted" | "Ready for review" | "Done";
export type End = "aborted" | "ready" | "blocked" | "checkpoint" | "idle";

export function classifyEnd({ aborted, report, changes }: { aborted: boolean; report?: "implemented" | "blocked"; changes: boolean }): End {
	if (report === "implemented") return "ready";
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

/** Legacy Work lifecycle values remain readable; stopping is not task completion. */
export const workStateWord = (status: string) => status === "paused" ? "Interrupted" : status;
