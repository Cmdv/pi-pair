/** Full-model request authority for one project, read inside the caller's fresh SQLite transaction. */
import type { DatabaseSync } from "node:sqlite";
import { checkBinding, type Operation, type RequestBinding } from "../../work/lifecycle.ts";
import { taskHash } from "../../plans/plan.ts";
import { fingerprint } from "../model.ts";
import { readSqliteWorkspace } from "../sqlite/snapshot.ts";

function stateFor(db: DatabaseSync, projectId: string, canonicalRoot: string) {
	if (!db.isTransaction) throw new Error("Global request authority requires a transaction.");
	const project = db.prepare("SELECT root FROM projects WHERE id = ?").get(projectId);
	if (!project || project.root !== canonicalRoot) throw new Error("The captured project root changed. Make a fresh explicit request.");
	return readSqliteWorkspace(db, { projectId, omitReviews: true });
}

/** Captures only freshly validated state. Session, lease and effect ownership remain the caller's responsibility. */
export function captureGlobalBinding(db: DatabaseSync, projectId: string, session: Pick<RequestBinding, "canonicalRoot" | "sessionId" | "generation" | "requestId">, input: { owner: RequestBinding["owner"]; contextId?: string; operation: Operation; taskId?: string; cardIds?: string[] }): RequestBinding {
	const state = stateFor(db, projectId, session.canonicalRoot);
	if (!state) throw new Error("Create a Plan or Work before delivering a request.");
	const binding: RequestBinding = { ...session, workspaceId: state.id, owner: structuredClone(input.owner), operation: input.operation };
	if (input.owner.kind === "plan") {
		const plan = state.plans[input.owner.planId]; if (!plan) throw new Error("The owning Plan no longer exists.");
		const task = input.taskId && plan.tasks.find((item) => item.id === input.taskId);
		if (input.taskId && !task) throw new Error("The captured task no longer exists.");
		binding.planSnapshot = { planId: plan.id, revision: plan.revision, ...(task ? { taskId: task.id, taskHash: taskHash(task) } : {}) };
	} else {
		const work = state.works[input.owner.workId]; if (!work) throw new Error("The owning Work no longer exists.");
		const context = work.contexts[input.contextId ?? work.selectedContextId]; if (!context) throw new Error("The captured context is not owned by this Work.");
		binding.contextId = context.id; binding.workEpoch = work.authorityEpoch;
		const taskId = context.binding.kind === "plan-task" ? context.binding.taskId : undefined;
		if (work.planId && (taskId || input.operation === "implement" || input.operation === "guide" || input.operation === "append")) {
			const plan = state.plans[work.planId]; if (!plan) throw new Error("The owning Plan no longer exists.");
			const task = taskId && plan.tasks.find((item) => item.id === taskId);
			binding.planSnapshot = { planId: plan.id, revision: plan.revision, ...(task ? { taskId: task.id, taskHash: taskHash(task) } : {}) };
		}
		if (context.binding.kind === "work-task") {
			const id = context.binding.taskId, task = work.outline?.find((task) => task.id === id);
			if (!task) throw new Error("The captured Work-local task no longer exists.");
			binding.taskSnapshot = { taskId: task.id, taskHash: fingerprint(task) };
		}
		if (context.path) binding.pathSnapshot = { pathId: context.path.id, revision: context.path.revision, stepId: context.path.steps[context.path.position]?.id };
		if (input.cardIds?.length) {
			binding.cards = {};
			for (const id of input.cardIds) {
				const card = work.cards[id]; if (!card || card.contextId !== context.id) throw new Error("The card is not owned by this request's Work/context.");
				binding.cards[id] = fingerprint(card);
			}
		}
	}
	checkBinding(state, binding); return binding;
}

export function checkGlobalBinding(db: DatabaseSync, projectId: string, binding: RequestBinding): void {
	checkBinding(stateFor(db, projectId, binding.canonicalRoot), binding);
}
