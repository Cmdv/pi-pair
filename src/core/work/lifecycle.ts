/** Shared lifecycle policy. Display routes and historical evidence are deliberately not inputs granting execution. */
import { approved, taskHash } from "../plans/plan.ts";
import { contextPath, fingerprint, type LocalContext, type PlanRecord, type WorkRecord, type Workspace } from "../storage/model.ts";
import { taskCompleted } from "./status.ts";

export type Operation = "plan-draft" | "implement" | "implement-step" | "implement-task" | "guide" | "teach" | "assess" | "feedback" | "progress" | "append";
export type RequestBinding = {
	workspaceId: string; canonicalRoot: string; sessionId: string; generation: number; requestId: string;
	owner: { kind: "plan"; planId: string } | { kind: "work"; workId: string };
	operation: Operation; contextId?: string; workEpoch?: number;
	planSnapshot?: { planId: string; revision: number; taskId?: string; taskHash?: string };
	taskSnapshot?: { taskId: string; taskHash: string };
	pathSnapshot?: { pathId: string; revision: number; stepId?: string; lessonId?: string };
	cards?: Record<string, string>;
};
export function eligibility(work: Pick<WorkRecord, "status" | "profile" | "planId" | "outline" | "completedTasks">, context: LocalContext, plan: PlanRecord | undefined, operation: Operation): string | undefined {
	if (operation === "progress" || operation === "append") return undefined;
	if (operation === "teach" || operation === "assess") return !work.profile.learning.enabled ? "Turn Learning On before starting teaching or assessment." : context.focus === "build" ? "Turn learning on for this task first." : undefined;
	if (operation === "feedback") return undefined;
	if (operation === "implement-step" && (!work.profile.learning.enabled || context.focus === "build")) return "Turn learning on before handing over an exercise.";
	if (operation === "implement-task" && context.binding.kind === "work") return "Choose an approved or accepted task before handing over its implementation.";
	if (work.status !== "open") return "Delivery is finished. Reopen Work before further implementation; learning can continue separately.";
	if (work.planId && !plan) return "Broken live Plan reference; normal execution is blocked.";
	if (context.binding.kind !== "work" && taskCompleted(work, context.binding.taskId)) return "This task is done in this Work. Reopen task before further delivery; learning remains available.";
	if (context.binding.kind === "plan-task") {
		const task = plan?.tasks.find((task) => task.id === (context.binding.kind === "plan-task" ? context.binding.taskId : ""));
		if (!task || !approved(task)) return "Implementation needs the selected task's current valid approval.";
	}
	if (context.binding.kind === "work-task") {
		const id = context.binding.taskId, task = work.outline?.find((task) => task.id === id);
		if (!task || work.planId) return "Implementation needs the selected Work-local task's accepted definition.";
	}
	if (operation === "implement" && work.profile.driver !== "model") return "You are driving; this request may guide or check, not implement.";
	if (!context.participates) return "Begin work explicitly in this context before implementation or guidance.";
	return undefined;
}
/** Stable progress-unit identity: Lessons in v2, steps only for retained legacy paths. */
export function learningSnapshot(context: LocalContext): RequestBinding["pathSnapshot"] {
	const path = contextPath(context); if (!path) return;
	return { pathId: path.id, revision: path.revision, ...(context.lessonPath ? { lessonId: context.lessonPath.lessons[path.position]?.id } : { stepId: context.path!.steps[path.position]?.id }) };
}
/** Only these persisted fields participate in request authority; callers must still read them freshly. */
export type AuthorityState = Pick<Workspace, "id" | "plans"> & { works: Record<string, Pick<WorkRecord, "id" | "status" | "profile" | "planId" | "authorityEpoch" | "selectedContextId" | "contexts" | "cards" | "outline" | "completedTasks">> };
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
		if (binding.operation === "plan-draft" && owned.closed) stale("The Plan is closed; reopen it before changing definitions.");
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
	const path = contextPath(context), capturedPath = binding.pathSnapshot, current = learningSnapshot(context);
	if (capturedPath ? path?.id !== capturedPath.pathId || path.revision !== capturedPath.revision || current?.stepId !== capturedPath.stepId || current?.lessonId !== capturedPath.lessonId : !!path) stale("The captured learning path changed.");
	for (const [id, digest] of Object.entries(binding.cards ?? {})) if (!work.cards[id] || fingerprint(work.cards[id]) !== digest) stale("The captured guidance changed.");
	if (binding.operation === "implement-step") {
		const cards = Object.keys(binding.cards ?? {}), lesson = context.lessonPath?.lessons[context.lessonPath.position];
		if (!cards.length || !cards.every(card => lesson?.steps.some(step => step.kind === "try" && step.check.card === card))) stale("Exercise implementation needs captured current-Lesson Exercises and their guidance.");
	}
	const why = eligibility(work, context, work.planId ? state.plans[work.planId] : undefined, binding.operation); if (why) stale(why);
}
