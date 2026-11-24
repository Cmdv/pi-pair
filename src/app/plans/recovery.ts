/** Presentation-only interruption feedback. A notice is never a Run, a saved answer, or authority to retry. */
import type { Scope } from "../requests/run.ts";
export type PlanningNotice = { kind: "outline" | "draft"; task?: string; reason: "stopped" | "failed" | "unfinished"; detail: string; scope?: Scope };

export class PlanningRecovery {
	private readonly notices = new Map<string, PlanningNotice>();
	private key(cwd: string, planId: string, task?: string) { return JSON.stringify([cwd, planId, task ?? null]); }
	get(cwd: string, planId: string, task?: string) { return this.notices.get(this.key(cwd, planId, task)); }
	record(cwd: string, planId: string, notice: PlanningNotice) { this.notices.set(this.key(cwd, planId, notice.task), notice); }
	dismiss(cwd: string, planId: string, task?: string) { this.notices.delete(this.key(cwd, planId, task)); }
}
