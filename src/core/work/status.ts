/** Task status comes from events code observes, never from the model's prose. Persisted: started and the last outcome only; "working" is live. */
export type Progress = { started?: true; outcome?: "paused" | "ready" };
/** The words a task's or a work's state is said in. */
export type Label = "working" | "paused" | "handed back" | "done";
/** How a run ended: aborted (Stop), ready (explicit finished report), blocked (blocked report), checkpoint (recorded changes, no report), idle. */
export type End = "aborted" | "ready" | "blocked" | "checkpoint" | "idle";

export function classifyEnd({ aborted, report, changes }: { aborted: boolean; report?: "implemented" | "blocked"; changes: boolean }): End {
	if (report === "implemented") return "ready"; // An explicit report stands even if Stop followed it.
	if (aborted) return "aborted";
	return report === "blocked" ? "blocked" : changes ? "checkpoint" : "idle";
}
/** The user deliberately began or continued work: the outcome of any earlier run no longer applies. */
export const start = (): Progress => ({ started: true });
export const settle = (progress: Progress, end: End): Progress => ({ ...progress, outcome: end === "ready" ? "ready" : "paused" });
/** Reopening completion means more work is expected, so the task reads as paused rather than as ready. */
export const reopened = (): Progress => ({ started: true, outcome: "paused" });

export function labelOf({ progress, completed, running }: { progress: Progress; completed: boolean; running: boolean }): Label | undefined {
	if (running) return "working";
	if (completed) return "done";
	if (progress.outcome === "ready") return "handed back";
	return progress.started ? "paused" : undefined;
}
