/** Presentation-only interruption feedback. A notice is never a Run, a saved answer, or authority to retry. */
import { randomUUID } from "node:crypto";
import type { Scope } from "../requests/run.ts";
export type PlanningNotice = { kind: "outline" | "draft"; task?: string; reason: "stopped" | "failed" | "unfinished"; detail: string; scope?: Scope };
type Entry = { id: string; notice?: PlanningNotice };
type Saved = { load(cwd: string, planId: string, task?: string): Entry | undefined; save(cwd: string, planId: string, task: string | undefined, entry: Entry): Promise<void> };

export class PlanningRecovery {
	/** Only a pending write may shadow storage. Keep the same notice object (and local scope)
	 * while its saved ID matches, so an open Details dialog can't dismiss a newer failure. */
	private readonly notices = new Map<string, Entry & { pending?: boolean }>();
	private readonly saved: Saved;
	constructor(saved: Saved) { this.saved = saved; }
	private key(cwd: string, planId: string, task?: string) { return JSON.stringify([cwd, planId, task ?? null]); }
	get(cwd: string, planId: string, task?: string) {
		const key = this.key(cwd, planId, task), local = this.notices.get(key);
		if (local?.pending) return local.notice;
		const saved = this.saved.load(cwd, planId, task);
		if (saved && saved.id === local?.id) return local.notice;
		if (saved) this.notices.set(key, saved); else if (local) this.notices.delete(key);
		return saved?.notice;
	}
	private async publish(cwd: string, planId: string, task: string | undefined, notice?: PlanningNotice) {
		const entry = { id: `notice:${randomUUID()}`, notice, pending: true };
		this.notices.set(this.key(cwd, planId, task), entry);
		try { await this.saved.save(cwd, planId, task, entry); } finally { entry.pending = false; }
	}
	record(cwd: string, planId: string, notice: PlanningNotice) { return this.publish(cwd, planId, notice.task, notice); }
	dismiss(cwd: string, planId: string, task?: string) { if (this.get(cwd, planId, task)) return this.publish(cwd, planId, task); }
}
