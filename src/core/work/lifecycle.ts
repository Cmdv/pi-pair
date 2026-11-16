/** Shared lifecycle policy. Display routes and historical evidence are deliberately not inputs granting execution. */
import { approved, taskHash } from "../plans/plan.ts";
import { fingerprint, type LocalContext, type PlanRecord, type WorkRecord, type Workspace } from "../storage/model.ts";

export type Operation = "plan-draft" | "implement" | "guide" | "teach" | "assess" | "feedback" | "progress" | "append";
export type RequestBinding = {
	workspaceId: string; canonicalRoot: string; sessionId: string; generation: number; requestId: string;
	owner: { kind: "plan"; planId: string } | { kind: "work"; workId: string };
	operation: Operation; contextId?: string; workEpoch?: number;
	planSnapshot?: { planId: string; revision: number; taskId?: string; taskHash?: string };
	taskSnapshot?: { taskId: string; taskHash: string };
	pathSnapshot?: { pathId: string; revision: number; stepId?: string };
	cards?: Record<string, string>;
};
export function eligibility(work: Pick<WorkRecord, "status" | "profile" | "planId" | "outline">, context: LocalContext, plan: PlanRecord | undefined, operation: Operation): string | undefined {
	if (operation === "progress" || operation === "append") return;
	if (work.status === "paused") return "Resume Work explicitly before continuing.";
	if (operation === "teach" || operation === "assess") return work.profile.learning.enabled ? undefined : "Turn Learning On before starting teaching or assessment.";
	if (operation === "feedback") return;
	if (work.status !== "open") return "Delivery is finished. Reopen Work before further implementation; learning can continue separately.";
	if (context.binding.kind === "historical-task") return "Detached historical tasks support learning, not implementation. Choose a live context and make a fresh request.";
	if (work.planId && !plan) return "Broken live Plan reference; normal execution is blocked.";
	if (plan?.closed) return "Reopen the linked Plan explicitly before further implementation.";
	if (context.binding.kind === "plan-task") {
		const task = plan?.tasks.find((task) => task.id === (context.binding.kind === "plan-task" ? context.binding.taskId : ""));
		if (!task || !approved(task)) return "Implementation needs the selected task's current valid approval.";
		if (task.done) return "Delivery of this canonical task is accepted. Learning remains available without reopening it.";
	}
	if (context.binding.kind === "work-task") {
		const id = context.binding.taskId, task = work.outline?.find((task) => task.id === id);
		if (!task || work.planId) return "Implementation needs the selected Work-local task's accepted definition.";
		if (task.done) return "This task is complete. Learning remains available without reopening delivery.";
	}
	if (operation === "implement" && work.profile.driver !== "model") return "You are driving; this request may guide or check, not implement.";
	if (!context.participates) return "Begin work explicitly in this context before implementation or guidance.";
}
/** Only these persisted fields participate in request authority; callers must still read them freshly. */
export type AuthorityState = Pick<Workspace, "id" | "plans"> & { works: Record<string, Pick<WorkRecord, "id" | "status" | "profile" | "planId" | "authorityEpoch" | "selectedContextId" | "contexts" | "cards" | "outline">> };
export function checkBinding(state: AuthorityState | undefined, binding: RequestBinding): void {
	const stale = (why: string): never => { throw new Error(`${why} Make a fresh explicit request; a reopened record does not revive this request.`); };
	if (!state || state.id !== binding.workspaceId) return stale("The captured workspace changed.");
	const snapshot = binding.planSnapshot;
	const plan = snapshot && state.plans[snapshot.planId];
	if (snapshot && (!plan || plan.revision !== snapshot.revision)) stale("The captured Plan revision changed.");
	if (snapshot?.taskId && (!plan?.tasks.some((task) => task.id === snapshot.taskId && taskHash(task) === snapshot.taskHash))) stale("The captured canonical task changed.");
	if (binding.owner.kind === "plan") {
		const owned = state.plans[binding.owner.planId];
		if (!owned) stale("The owning Plan was deleted.");
		if (binding.operation !== "plan-draft" && binding.operation !== "progress" && binding.operation !== "append") stale("Plan ownership never grants Work implementation or learning authority.");
		if (binding.operation === "plan-draft" && (owned.usedAt || owned.closed)) stale("Used or closed Plan definitions are read-only; make an explicit append request.");
		return;
	}
	const work = state.works[binding.owner.workId], context = work?.contexts[binding.contextId!];
	if (!work || !context || work.authorityEpoch !== binding.workEpoch || work.selectedContextId !== binding.contextId) stale("The captured Work/context authority changed.");
	if (snapshot && work.planId !== snapshot.planId) stale("The captured Plan link changed.");
	if (context.binding.kind === "plan-task" && (!snapshot || snapshot.planId !== context.binding.planId || snapshot.taskId !== context.binding.taskId)) stale("The captured task/context binding changed.");
	if (context.binding.kind === "work-task") {
		const id = context.binding.taskId, task = work.outline?.find((task) => task.id === id);
		if (work.planId || !task || binding.taskSnapshot?.taskId !== id || binding.taskSnapshot.taskHash !== fingerprint(task)) stale("The captured Work-local task changed.");
	} else if (binding.taskSnapshot) stale("The captured standalone task/context binding changed.");
	const path = context.path, capturedPath = binding.pathSnapshot;
	if (capturedPath ? path?.id !== capturedPath.pathId || path.revision !== capturedPath.revision || path.steps[path.position]?.id !== capturedPath.stepId : !!path) stale("The captured learning path changed.");
	for (const [id, digest] of Object.entries(binding.cards ?? {})) if (!work.cards[id] || fingerprint(work.cards[id]) !== digest) stale("The captured guidance changed.");
	const why = eligibility(work, context, work.planId ? state.plans[work.planId] : undefined, binding.operation); if (why) stale(why);
}
