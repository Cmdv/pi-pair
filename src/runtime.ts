/** Live authority over the fresh workspace. Nothing in this module is restored from conversation/history. */
import { randomUUID } from "node:crypto";
import { checkBinding, eligibility, type Operation, type RequestBinding } from "./core/lifecycle.ts";
import { taskHash } from "./core/plan.ts";
import { fingerprint, type PlanTalk, type Workspace, type WorkRecord } from "./core/workspace-model.ts";
import { WorkspaceStore, type Commit, type LocalDelta, type LocalToken, type PlanToken, type WorkToken } from "./core/workspace-store.ts";

type Live = { binding: RequestBinding; controller: AbortController; open: () => boolean };
type Owner = { sessionId: string; cancel: () => void; drained: () => Promise<void> };
const owners = new Map<string, Owner>(), live = new Set<Live>();
export class WorkspaceRuntime {
	readonly store: WorkspaceStore;
	readonly sessionId: string;
	private acquired = false;
	private readonly active: () => boolean;
	private readonly generation: () => number;
	constructor(root: string, sessionId: string = randomUUID(), active = () => true, generation = () => 0) {
		this.store = new WorkspaceStore(root); this.sessionId = sessionId; this.active = active; this.generation = generation;
	}
	inspect(): Workspace | undefined { return this.store.inspect(); }
	acquire() { this.store.acquire(); this.acquired = true; }
	private key(workId: string) { return `${this.store.root}:${workId}`; }
	claim(workId: string) {
		this.acquire();
		const key = this.key(workId), owner = owners.get(key);
		if (owner && owner.sessionId !== this.sessionId) throw new Error("Another live session owns this Work. Explicitly transfer ownership after stopping and draining that session.");
		owners.set(key, { sessionId: this.sessionId, cancel: () => this.cancel(workId), drained: () => this.store.drainEffects() });
	}
	async transfer(workId: string) {
		this.acquire();
		await this.store.coordinate(() => {
			if (this.store.hasEffect(workId)) throw new Error("Stop and drain the old owner's source effect, then request ownership again.");
			const key = this.key(workId), owner = owners.get(key);
			if (owner && owner.sessionId !== this.sessionId) { owner.cancel(); owners.delete(key); }
			this.claim(workId);
		});
	}
	capture(input: { owner: RequestBinding["owner"]; contextId?: string; operation: Operation; taskId?: string; cardIds?: string[]; requestId?: string }): RequestBinding {
		this.acquire(); const state = this.inspect(); if (!state) throw new Error("Create a Plan or Work before delivering a request.");
		const binding: RequestBinding = { workspaceId: state.id, canonicalRoot: this.store.root, sessionId: this.sessionId, generation: this.generation(), requestId: input.requestId ?? randomUUID(), owner: structuredClone(input.owner), operation: input.operation };
		if (input.owner.kind === "plan") {
			const plan = state.plans[input.owner.planId]; if (!plan) throw new Error("The owning Plan no longer exists.");
			binding.planSnapshot = { planId: plan.id, revision: plan.revision, ...(input.taskId ? { taskId: input.taskId, taskHash: (() => { const task = plan.tasks.find((task) => task.id === input.taskId); if (!task) throw new Error("The captured task no longer exists."); return taskHash(task); })() } : {}) };
		} else {
			const work = state.works[input.owner.workId]; if (!work) throw new Error("The owning Work no longer exists.");
			this.claim(work.id); const context = work.contexts[input.contextId ?? work.selectedContextId]; if (!context) throw new Error("The captured context is not owned by this Work.");
			binding.contextId = context.id; binding.workEpoch = work.authorityEpoch;
			const taskId = context.binding.kind === "plan-task" ? context.binding.taskId : undefined;
			const needsPlan = taskId || input.operation === "implement" || input.operation === "guide" || input.operation === "append";
			if (work.planId && needsPlan) {
				const plan = state.plans[work.planId]; if (!plan) throw new Error("Broken live Plan reference.");
				const task = taskId && plan.tasks.find((task) => task.id === taskId);
				binding.planSnapshot = { planId: plan.id, revision: plan.revision, ...(task ? { taskId: task.id, taskHash: taskHash(task) } : {}) };
			}
			if (context.path) binding.pathSnapshot = { pathId: context.path.id, revision: context.path.revision, stepId: context.path.steps[context.path.position]?.id };
			if (input.cardIds?.length) binding.cards = Object.fromEntries(input.cardIds.map((id) => { const card = work.cards[id]; if (!card || card.contextId !== context.id) throw new Error("The card is not owned by this request's Work/context."); return [id, fingerprint(card)]; }));
		}
		checkBinding(state, binding); return binding;
	}
	register(binding: RequestBinding, controller: AbortController, open: () => boolean) { const request = { binding, controller, open }; live.add(request); return () => live.delete(request); }
	validate(binding: RequestBinding, controller?: AbortController, settlement = false, state = this.inspect()) {
		if (binding.canonicalRoot !== this.store.root || binding.sessionId !== this.sessionId || binding.generation !== this.generation()) throw new Error("The owning session/generation changed; make a fresh request.");
		if (!settlement && (!this.active() || controller?.signal.aborted)) throw new Error("This request is stopped or cancelled; make a fresh request.");
		if (binding.owner.kind === "work" && owners.get(this.key(binding.owner.workId))?.sessionId !== this.sessionId) throw new Error("This session no longer owns the Work.");
		checkBinding(state, binding);
	}
	async guard<T>(check: () => void, edit: (store: WorkspaceStore) => Promise<T>): Promise<T> {
		this.acquire(); const store = new WorkspaceStore(this.store.root, { guard: check }); store.acquire();
		try { return await edit(store); } finally { await store.release(); }
	}
	async local(binding: RequestBinding, delta: LocalDelta, controller?: AbortController, settlement = false, publicationGuard?: () => void): Promise<Commit<WorkRecord>> {
		if (binding.owner.kind !== "work") throw new Error("Local outcomes require an explicit Work owner.");
		const token: LocalToken = { workId: binding.owner.workId, contextId: binding.contextId!, authorityEpoch: binding.workEpoch!, ...(binding.planSnapshot ? { plan: binding.planSnapshot } : {}), ...(binding.pathSnapshot ? { path: { id: binding.pathSnapshot.pathId, revision: binding.pathSnapshot.revision } } : {}) };
		const receipt = await this.guard(() => { this.validate(binding, controller, settlement); publicationGuard?.(); }, (store) => store.saveLocal(token, delta));
		// Acknowledge only this exact commit, never inspect/adopt an unrelated newer path or Plan revision.
		if (delta.path) { const path = receipt.value.contexts[binding.contextId!].path!; binding.pathSnapshot = { pathId: path.id, revision: path.revision, stepId: path.steps[path.position]?.id }; }
		for (const { value } of delta.cards ?? []) if (binding.cards?.[value.id]) binding.cards[value.id] = fingerprint(receipt.value.cards[value.id]);
		return receipt;
	}
	async sourceEffect<T>(binding: RequestBinding, controller: AbortController, execute: () => Promise<T>): Promise<T> {
		if (binding.owner.kind !== "work" || binding.operation !== "implement") throw new Error("Teaching, assessment and inspection never grant implementation effects.");
		const effect = { workId: binding.owner.workId, contextId: binding.contextId, cardIds: Object.keys(binding.cards ?? {}), ...(binding.planSnapshot ? { planId: binding.planSnapshot.planId } : {}) };
		return this.store.sourceEffect(effect, (state) => this.validate(binding, controller, false, state), async () => { this.validate(binding, controller); return execute(); });
	}
	cancel(workId?: string, planId?: string) {
		for (const request of live) if (request.binding.canonicalRoot === this.store.root && (workId ? request.binding.owner.kind === "work" && request.binding.owner.workId === workId : planId ? request.binding.planSnapshot?.planId === planId : request.binding.sessionId === this.sessionId)) request.controller.abort();
	}
	private idle(workId?: string, planId?: string) {
		return ![...live].some((request) => request.binding.canonicalRoot === this.store.root && request.open() && !request.controller.signal.aborted && (workId ? request.binding.owner.kind === "work" && request.binding.owner.workId === workId : request.binding.planSnapshot?.planId === planId && request.binding.operation === "implement"));
	}
	async closePlan(token: PlanToken, closed: boolean, expectedImpact?: string) {
		return this.guard(() => { if (expectedImpact && expectedImpact !== planImpact(this.inspect()!, token.planId)) throw new Error("Linked Work changed during confirmation; review a fresh close choice."); if (closed && !this.idle(undefined, token.planId)) throw new Error("Stop/cancel and drain linked implementation, including queued requests, then make a fresh close action."); }, (store) => store.setPlanClosed(token, closed));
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
	async acceptTask(token: PlanToken, taskId: string, done = true) { const receipt = await this.guard(() => {}, (store) => store.setTaskDone(token, taskId, done)); this.cancel(undefined, token.planId); return receipt; }
	async selectTask(token: WorkToken, plan: PlanToken, taskId: string) { const receipt = await this.guard(() => {}, (store) => store.selectTask(token, plan, taskId)); this.cancel(token.workId); return receipt; }
	async dispose() {
		this.cancel(); await this.store.drainEffects();
		for (const [key, owner] of owners) if (owner.sessionId === this.sessionId) owners.delete(key);
		for (const request of live) if (request.binding.sessionId === this.sessionId) live.delete(request);
		if (this.acquired) await this.store.release();
	}
}
export function workspaceRuntime(root: string, sessionId: string, active: () => boolean, generation: () => number) { return new WorkspaceRuntime(root, sessionId, active, generation); }
export const planImpact = (state: Workspace, planId: string) => JSON.stringify(Object.values(state.works).filter((work) => work.planId === planId).map(({ id, title, status }) => ({ id, title, status })).sort((a, b) => a.id.localeCompare(b.id)));
export { eligibility };
