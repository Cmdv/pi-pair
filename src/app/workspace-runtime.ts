/** Live authority over the fresh workspace. Nothing in this module is restored from conversation/history. */
import { randomUUID } from "node:crypto";
import { busyMessage } from "../core/messages.ts";
import type { DatabaseSync } from "node:sqlite";
import { checkBinding, learningSnapshot, eligibility, type Operation, type RequestBinding } from "../core/work/lifecycle.ts";
import { fingerprint, type PlanTalk, type Workspace, type WorkRecord } from "../core/storage/model.ts";
import { WorkspaceStore, type Commit, type LocalDelta, type LocalToken, type PlanToken, type WorkToken } from "../core/storage/workspace-store.ts";
import { openWorkspaceReader } from "../core/storage/sqlite/connection.ts";
import { openGlobalWorkspaceReader } from "../core/storage/global/connection.ts";
import { captureGlobalBinding, checkGlobalBinding } from "../core/storage/global/authority.ts";
import type { GlobalWorkspaceLocation } from "../core/storage/global/location.ts";
import type { ProjectDirectory } from "../core/projects/directory.ts";
import { captureSqliteBinding, checkSqliteBinding, linkedWorkSummaries } from "../core/storage/sqlite/authority.ts";
import { targetedLocal } from "../core/storage/sqlite/history.ts";
import { scopeFor } from "../core/storage/sqlite/scope.ts";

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
	/** The cached, frozen workspace without review snapshots; never mutate it. */
	inspect(): Workspace | undefined { return this.store.inspect({ presentation: true }); }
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
		this.current(binding, controller, settlement);
		if (state) checkBinding(state, binding);
		else {
			const reader = this.global ? openGlobalWorkspaceReader(this.global.agentDirectory) : openWorkspaceReader(this.store.root); if (!reader) throw new Error("The owning workspace no longer exists.");
			try { reader.snapshot((db) => this.authorize(db, binding)); } finally { reader.close(); }
		}
	}
	/** Session, generation and cancellation, plus the project directory identity; no database read. */
	private current(binding: RequestBinding, controller?: AbortController, settlement = false) {
		this.store.directory.verify();
		if (binding.canonicalRoot !== this.store.root || binding.sessionId !== this.sessionId || binding.generation !== this.generation()) throw new Error("The owning item changed; make a fresh request.");
		if (!settlement && (!this.active() || controller?.signal.aborted)) throw new Error("This request is stopped or cancelled; make a fresh request.");
	}
	/** The binding's database-held authority, read from only the rows it names in the caller's transaction. */
	private authorize(db: DatabaseSync, binding: RequestBinding) {
		if (this.global) checkGlobalBinding(db, this.global.projectId, binding); else checkSqliteBinding(db, binding);
	}
	/**
	 * `check` runs at every connection step of each write, so it must stay cheap (no database reads);
	 * `authority` runs once inside each write transaction, where it still holds at commit.
	 */
	async guard<T>(check: () => void, edit: (store: WorkspaceStore) => Promise<T>, authority?: (db: DatabaseSync) => void): Promise<T> {
		this.acquire(); const store = new WorkspaceStore(this.store.root, { guard: check, ...(authority ? { authority } : {}), coordination: this.store.coordination, directory: this.store.directory, ...(this.global ? { global: this.global } : {}) }); store.acquire();
		try { return await edit(store); } finally { await store.release(); }
	}
	/** A store bound to one request: its live checks at every step, its database authority inside each write. */
	bound<T>(binding: RequestBinding, controller: AbortController | undefined, settlement: boolean, edit: (store: WorkspaceStore) => Promise<T>, publicationGuard?: () => void): Promise<T> {
		return this.guard(() => { this.current(binding, controller, settlement); publicationGuard?.(); }, edit, (db) => this.authorize(db, binding));
	}
	async local(binding: RequestBinding, delta: LocalDelta, controller?: AbortController, settlement = false, publicationGuard?: () => void): Promise<Commit<WorkRecord> | Commit<{ workId: string; revision: number }>> {
		if (binding.owner.kind !== "work") throw new Error("Local outcomes require an explicit Work owner.");
		// The targeted write checks the binding inside its own transaction.
		if (targetedLocal(delta)) return this.guard(() => { this.current(binding, controller, settlement); publicationGuard?.(); }, (store) => store.saveTargeted(binding, delta));
		const token: LocalToken = { workId: binding.owner.workId, contextId: binding.contextId!, authorityEpoch: binding.workEpoch!, ...(binding.planSnapshot ? { plan: binding.planSnapshot } : {}), ...(binding.pathSnapshot ? { path: { id: binding.pathSnapshot.pathId, revision: binding.pathSnapshot.revision } } : {}) };
		const receipt = await this.bound(binding, controller, settlement, (store) => store.saveLocal(token, delta), publicationGuard);
		// Acknowledge only this exact commit, never inspect/adopt an unrelated newer path or Plan revision.
		if (delta.path || delta.lessonPath) binding.pathSnapshot = learningSnapshot(receipt.value.contexts[binding.contextId!]);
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
		return this.store.sourceEffect(effect, () => this.validate(binding, controller), execute);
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
	/** The confirmed linked-Work disclosure, read inside the write transaction. */
	private impactHolds(expectedImpact: string | undefined, planId: string) {
		return (db: DatabaseSync) => { if (expectedImpact !== undefined && expectedImpact !== impactOf(linkedWorkSummaries(db, planId, scopeFor(this.global?.projectId)))) throw new Error("Linked Work changed during confirmation; review a fresh close choice."); };
	}
	async closePlan(token: PlanToken, closed: boolean, expectedImpact?: string) {
		const receipt = await this.guard(() => {}, (store) => store.setPlanClosed(token, closed), this.impactHolds(expectedImpact || undefined, token.planId));
		if (receipt.value.revision !== token.revision) this.cancelLinkedWork(token.planId);
		return receipt;
	}
	/** All selected closures publish together; stale Plan/Work snapshots or changed disclosure save nothing. */
	async closeLinked(token: PlanToken, selected: readonly WorkToken[], closePlan: boolean, expectedImpact: string) {
		const receipt = await this.guard(() => {}, (store) => store.closeLinked(token, selected, closePlan), this.impactHolds(expectedImpact, token.planId));
		for (const work of selected) this.cancel(work.workId);
		if (receipt.value.revision !== token.revision) this.cancelLinkedWork(token.planId);
		return receipt;
	}
	async rememberPlan(planId: string, entries: PlanTalk[]) { return this.guard(() => {}, (store) => store.rememberPlan(planId, entries)); }
	async markRead(workId: string, ids: string[]) { return this.guard(() => {}, (store) => store.markRead(workId, ids)); }
	async markLessonRead(workId: string, receipt: Parameters<WorkspaceStore["markLessonRead"]>[1]) { return this.guard(() => {}, (store) => store.markLessonRead(workId, receipt)); }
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
		const workId = binding.owner.workId; return this.bound(binding, controller, false, (store) => store.draftRoute(workId, draft));
	}
	async settleRoute(token: WorkToken, decision: Parameters<WorkspaceStore["settleRoute"]>[1]) {
		const receipt = await this.guard(() => { if (!this.idle(token.workId)) throw new Error(busyMessage()); }, (store) => store.settleRoute(token, decision));
		this.cancel(token.workId); return receipt;
	}
	async begin(token: WorkToken, contextId: string) { return this.guard(() => {}, (store) => store.setParticipation(token, contextId, true)); }
	async acceptWorkTask(token: WorkToken, taskId: string, done = true, guard = () => {}) {
		return this.guard(() => { guard(); if (!this.idle(token.workId)) throw new Error("Stop and drain this Work before changing task completion."); }, (store) => store.setWorkTaskDone(token, taskId, done));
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
const impactOf = (works: readonly Pick<WorkRecord, "id" | "title" | "status">[]) => JSON.stringify(works.map(({ id, title, status }) => ({ id, title, status })).sort((a, b) => a.id.localeCompare(b.id)));
export const planImpact = (state: Workspace, planId: string) => impactOf(Object.values(state.works).filter((work) => work.planId === planId));
export { eligibility };
