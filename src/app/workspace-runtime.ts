/** Live authority over the fresh workspace. Nothing in this module is restored from conversation/history. */
import { randomUUID } from "node:crypto";
import { checkBinding, eligibility, type Operation, type RequestBinding } from "../core/work/lifecycle.ts";
import { fingerprint, type PlanTalk, type Workspace, type WorkRecord } from "../core/storage/model.ts";
import { WorkspaceStore, type Commit, type LocalDelta, type LocalToken, type PlanToken, type WorkToken } from "../core/storage/workspace-store.ts";
import { openWorkspaceReader } from "../core/storage/sqlite/connection.ts";
import { openGlobalWorkspaceReader } from "../core/storage/global/connection.ts";
import { captureGlobalBinding, checkGlobalBinding } from "../core/storage/global/authority.ts";
import type { GlobalWorkspaceLocation } from "../core/storage/global/location.ts";
import type { ProjectDirectory } from "../core/projects/directory.ts";
import { captureSqliteBinding, checkSqliteBinding } from "../core/storage/sqlite/authority.ts";

type Live = { binding: RequestBinding; controller: AbortController; open: () => boolean };
export class WorkspaceRuntime {
	private readonly live = new Set<Live>();
	readonly store: WorkspaceStore;
	readonly sessionId: string;
	private acquired = false;
	private readonly active: () => boolean;
	private readonly generation: () => number;
	private readonly global?: GlobalWorkspaceLocation;
	constructor(root: string, sessionId: string = randomUUID(), active = () => true, generation = () => 0, global?: GlobalWorkspaceLocation, directory?: ProjectDirectory) {
		this.store = new WorkspaceStore(root, { global, directory }); this.sessionId = sessionId; this.active = active; this.generation = generation; this.global = global;
	}
	inspect(): Workspace | undefined { return this.store.inspect(); }
	acquire() { this.store.acquire(); this.acquired = true; }
	capture(input: { owner: RequestBinding["owner"]; contextId?: string; operation: Operation; taskId?: string; cardIds?: string[]; requestId?: string }): RequestBinding {
		this.acquire();
		const reader = this.global ? openGlobalWorkspaceReader(this.global.agentDirectory) : openWorkspaceReader(this.store.root); if (!reader) throw new Error("Create a Plan or Work before delivering a request.");
		let binding: RequestBinding;
		const session = { canonicalRoot: this.store.root, sessionId: this.sessionId, generation: this.generation(), requestId: input.requestId ?? randomUUID() };
		try { binding = reader.snapshot((db) => this.global ? captureGlobalBinding(db, this.global.projectId, session, input) : captureSqliteBinding(db, session, input)); }
		finally { reader.close(); }
		this.validate(binding); return binding;
	}
	register(binding: RequestBinding, controller: AbortController, open: () => boolean) { const request = { binding, controller, open }; this.live.add(request); return () => this.live.delete(request); }
	validate(binding: RequestBinding, controller?: AbortController, settlement = false, state?: Workspace) {
		this.store.directory.verify();
		if (binding.canonicalRoot !== this.store.root || binding.sessionId !== this.sessionId || binding.generation !== this.generation()) throw new Error("The owning session/generation changed; make a fresh request.");
		if (!settlement && (!this.active() || controller?.signal.aborted)) throw new Error("This request is stopped or cancelled; make a fresh request.");
		if (state) checkBinding(state, binding);
		else {
			const reader = this.global ? openGlobalWorkspaceReader(this.global.agentDirectory) : openWorkspaceReader(this.store.root); if (!reader) throw new Error("The owning workspace no longer exists.");
			try { reader.snapshot((db) => this.global ? checkGlobalBinding(db, this.global.projectId, binding) : checkSqliteBinding(db, binding)); } finally { reader.close(); }
		}
	}
	async guard<T>(check: () => void, edit: (store: WorkspaceStore) => Promise<T>): Promise<T> {
		this.acquire(); const store = new WorkspaceStore(this.store.root, { guard: check, coordination: this.store.coordination, directory: this.store.directory, ...(this.global ? { global: this.global } : {}) }); store.acquire();
		try { return await edit(store); } finally { await store.release(); }
	}
	async local(binding: RequestBinding, delta: LocalDelta, controller?: AbortController, settlement = false, publicationGuard?: () => void): Promise<Commit<WorkRecord> | Commit<{ workId: string; revision: number }>> {
		if (binding.owner.kind !== "work") throw new Error("Local outcomes require an explicit Work owner.");
		const ordinary = Object.keys(delta).every((key) => key === "history" || key === "evidence") && !!delta.history?.length
			&& delta.history.every((entry) => entry.kind === "message" && !entry.workCard && !entry.card && !entry.pathId && !entry.step && !entry.check)
			&& (delta.evidence ?? []).every((item) => !item.pathId && !item.step && !item.check && ["reasoning", "self-report", "delivery"].includes(item.kind));
		if (ordinary) return this.guard(() => { this.validate(binding, controller, settlement); publicationGuard?.(); }, (store) => store.appendMessages(binding, delta.history!, delta.evidence));
		const token: LocalToken = { workId: binding.owner.workId, contextId: binding.contextId!, authorityEpoch: binding.workEpoch!, ...(binding.planSnapshot ? { plan: binding.planSnapshot } : {}), ...(binding.pathSnapshot ? { path: { id: binding.pathSnapshot.pathId, revision: binding.pathSnapshot.revision } } : {}) };
		const receipt = await this.guard(() => { this.validate(binding, controller, settlement); publicationGuard?.(); }, (store) => store.saveLocal(token, delta));
		// Acknowledge only this exact commit, never inspect/adopt an unrelated newer path or Plan revision.
		if (delta.path) { const path = receipt.value.contexts[binding.contextId!].path!; binding.pathSnapshot = { pathId: path.id, revision: path.revision, stepId: path.steps[path.position]?.id }; }
		for (const { value } of delta.cards ?? []) if (binding.cards?.[value.id]) binding.cards[value.id] = fingerprint(receipt.value.cards[value.id]);
		return receipt;
	}
	async sourceEffect<T>(binding: RequestBinding, controller: AbortController, execute: () => Promise<T>): Promise<T> {
		if (binding.owner.kind !== "work" || binding.operation !== "implement") throw new Error("Teaching, assessment and inspection never grant implementation effects.");
		return this.commandEffect(binding, controller, execute);
	}
	/** Already permission-checked shell execution can have effects without granting edit/write authority. */
	async commandEffect<T>(binding: RequestBinding, controller: AbortController, execute: () => Promise<T>): Promise<T> {
		const planId = binding.owner.kind === "plan" ? binding.owner.planId : binding.planSnapshot?.planId;
		const effect = { workId: binding.owner.kind === "work" ? binding.owner.workId : `plan:${binding.owner.planId}`, contextId: binding.contextId,
			cardIds: Object.keys(binding.cards ?? {}), ...(planId ? { planId } : {}) };
		return this.store.sourceEffect(effect, (state) => this.validate(binding, controller, false, state), async () => { this.validate(binding, controller); return execute(); });
	}
	cancel(workId?: string, planId?: string) {
		for (const request of this.live) if (request.binding.canonicalRoot === this.store.root && (workId ? request.binding.owner.kind === "work" && request.binding.owner.workId === workId : planId ? request.binding.planSnapshot?.planId === planId : request.binding.sessionId === this.sessionId)) request.controller.abort();
	}
	/** Cancel this instance's linked Work requests. Other instances detect stale bindings at their next guard. */
	cancelLinkedWork(planId: string) {
		for (const request of this.live) if (request.binding.canonicalRoot === this.store.root && request.binding.owner.kind === "work" && request.binding.planSnapshot?.planId === planId) request.controller.abort();
	}
	private idle(workId?: string, planId?: string) {
		return ![...this.live].some((request) => request.binding.canonicalRoot === this.store.root && request.open() && !request.controller.signal.aborted && (workId ? request.binding.owner.kind === "work" && request.binding.owner.workId === workId : request.binding.planSnapshot?.planId === planId && request.binding.operation === "implement"));
	}
	async closePlan(token: PlanToken, closed: boolean, expectedImpact?: string) {
		const receipt = await this.guard(() => { if (expectedImpact && expectedImpact !== planImpact(this.inspect()!, token.planId)) throw new Error("Linked Work changed during confirmation; review a fresh close choice."); }, (store) => store.setPlanClosed(token, closed));
		if (receipt.value.revision !== token.revision) this.cancelLinkedWork(token.planId);
		return receipt;
	}
	/** All selected closures publish together; stale Plan/Work snapshots or changed disclosure save nothing. */
	async closeLinked(token: PlanToken, selected: readonly WorkToken[], closePlan: boolean, expectedImpact: string) {
		const receipt = await this.guard(() => {
			if (expectedImpact !== planImpact(this.inspect()!, token.planId)) throw new Error("Linked Work changed during confirmation; review a fresh close choice.");
		}, (store) => store.closeLinked(token, selected, closePlan));
		for (const work of selected) this.cancel(work.workId);
		if (receipt.value.revision !== token.revision) this.cancelLinkedWork(token.planId);
		return receipt;
	}
	async detach(token: WorkToken, plan: PlanToken) { return this.guard(() => { if (!this.idle(token.workId)) throw new Error("Stop and drain this Work before detaching it."); }, (store) => store.detachWork(token, plan)); }
	async rememberPlan(planId: string, entries: PlanTalk[]) { return this.guard(() => {}, (store) => store.rememberPlan(planId, entries)); }
	async markRead(workId: string, ids: string[]) { return this.guard(() => {}, (store) => store.markRead(workId, ids)); }
	async deleteWork(token: WorkToken) { return this.guard(() => { if (!this.idle(token.workId)) throw new Error("Stop and drain this Work before deleting it."); }, (store) => store.deleteWork(token)); }
	async deletePlan(token: PlanToken) { return this.guard(() => { if (!this.idle(undefined, token.planId)) throw new Error("Stop and drain the Plan's implementation before deletion."); }, (store) => store.deletePlan(token)); }
	async controlWork(token: WorkToken, changes: Parameters<WorkspaceStore["updateWork"]>[1], guard = () => {}) {
		const epoch = this.inspect()?.works[token.workId]?.authorityEpoch;
		const receipt = await this.guard(guard, (store) => store.updateWork(token, changes));
		if (receipt.value.authorityEpoch !== epoch) this.cancel(token.workId);
		return receipt;
	}
	/** Saved by the route request itself, so it stays bound to that request's captured authority. */
	async draftRoute(binding: RequestBinding, controller: AbortController, draft: Parameters<WorkspaceStore["draftRoute"]>[1]) {
		if (binding.owner.kind !== "work") throw new Error("A learning route belongs to a Work.");
		const workId = binding.owner.workId; return this.guard(() => this.validate(binding, controller), (store) => store.draftRoute(workId, draft));
	}
	async settleRoute(token: WorkToken, decision: Parameters<WorkspaceStore["settleRoute"]>[1]) {
		const receipt = await this.guard(() => { if (!this.idle(token.workId)) throw new Error("Finish or stop the model before changing the learning route."); }, (store) => store.settleRoute(token, decision));
		this.cancel(token.workId); return receipt;
	}
	async begin(token: WorkToken, contextId: string) { return this.guard(() => {}, (store) => store.setParticipation(token, contextId, true)); }
	async acceptTask(token: PlanToken, taskId: string, done = true, guard = () => {}) { const receipt = await this.guard(guard, (store) => store.setTaskDone(token, taskId, done)); this.cancel(undefined, token.planId); return receipt; }
	async acceptWorkTask(token: WorkToken, taskId: string, done = true, guard = () => {}) {
		const receipt = await this.guard(() => { guard(); if (!this.idle(token.workId)) throw new Error("Stop and drain this Work before changing task completion."); }, (store) => store.setWorkTaskDone(token, taskId, done));
		this.cancel(token.workId); return receipt;
	}
	async selectTask(token: WorkToken, plan: PlanToken | undefined, taskId: string) {
		return this.guard(() => { if (!this.idle(token.workId)) throw new Error("Stop the running task before starting another one."); }, (store) => store.selectTask(token, plan, taskId));
	}
	async dispose() {
		this.cancel(); await this.store.drainEffects();
		this.live.clear();
		if (this.acquired) await this.store.release();
	}
}
export function workspaceRuntime(root: string, sessionId: string, active: () => boolean, generation: () => number, global?: GlobalWorkspaceLocation, directory?: ProjectDirectory) { return new WorkspaceRuntime(root, sessionId, active, generation, global, directory); }
export const planImpact = (state: Workspace, planId: string) => JSON.stringify(Object.values(state.works).filter((work) => work.planId === planId).map(({ id, title, status }) => ({ id, title, status })).sort((a, b) => a.id.localeCompare(b.id)));
export { eligibility };
