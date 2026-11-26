/** Presentation-only interruption feedback. A notice is never a Run, a saved answer, or authority to retry.
 * The latest notice for a task (or the outline) is also saved beside the Plan, so Activity still explains it after Pair restarts;
 * this process's copy keeps the failed request's scope, which a saved one doesn't have. */
import type { Scope } from "../requests/run.ts";
export type PlanningNotice = { kind: "outline" | "draft"; task?: string; reason: "stopped" | "failed" | "unfinished"; detail: string; scope?: Scope };
type Saved = { load(cwd: string, planId: string, task?: string): PlanningNotice | undefined; save(cwd: string, planId: string, task: string | undefined, notice?: PlanningNotice): Promise<unknown> };

export class PlanningRecovery {
	/** null: none, including one withdrawn in this process before its save landed. */
	private readonly notices = new Map<string, PlanningNotice | null>();
	private readonly saved?: Saved;
	constructor(saved?: Saved) { this.saved = saved; }
	private key(cwd: string, planId: string, task?: string) { return JSON.stringify([cwd, planId, task ?? null]); }
	get(cwd: string, planId: string, task?: string) {
		const key = this.key(cwd, planId, task);
		if (!this.notices.has(key)) this.notices.set(key, this.saved?.load(cwd, planId, task) ?? null);
		return this.notices.get(key) ?? undefined;
	}
	record(cwd: string, planId: string, notice: PlanningNotice) { this.notices.set(this.key(cwd, planId, notice.task), notice); return this.saved?.save(cwd, planId, notice.task, notice); }
	dismiss(cwd: string, planId: string, task?: string) {
		const had = this.get(cwd, planId, task);
		this.notices.set(this.key(cwd, planId, task), null);
		return had ? this.saved?.save(cwd, planId, task) : undefined;
	}
}
