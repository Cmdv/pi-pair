/** A draft addition batch and its exact shared impact. No consent is persisted or reusable. */
import { Type } from "typebox";
import { Value } from "typebox/value";
import { appendTasks, newPlan, type AddedTask } from "./plan.ts";
import { fingerprint, nextRevision, type Workspace } from "../storage/model.ts";

export const appendSchema = Type.Object({ tasks: Type.Array(Type.Object({
	name: Type.String({ minLength: 1 }), text: Type.Optional(Type.String()), brief: Type.Optional(Type.String()), research: Type.Optional(Type.String()),
	questions: Type.Optional(Type.Array(Type.Object({ q: Type.String({ minLength: 1 }), options: Type.Optional(Type.Array(Type.String({ minLength: 1 }))) }, { additionalProperties: false }))),
}, { additionalProperties: false }), { minItems: 1, maxItems: 20 }), before: Type.Optional(Type.String({ minLength: 1 })) }, { additionalProperties: false });
export type AppendBatch = Readonly<{ planId: string; revision: number; tasks: readonly Readonly<AddedTask>[]; before?: string; digest: string; linked: readonly string[]; reopen: boolean }>;
export const linkedWorkIds = (state: Workspace, planId: string) => Object.values(state.works).filter((work) => work.planId === planId).map((work) => work.id).sort();
export function validateAdditions(input: unknown): AddedTask[] {
	if (!Value.Check(appendSchema, input)) throw new Error("Add 1–20 drafts with names, optional text, brief, research and open questions only.");
	if (input.tasks.some((task) => !task.name.trim() || task.questions?.some((question) => !question.q.trim() || question.options?.some((option) => !option.trim())))) throw new Error("Each addition needs a nonblank name and nonblank questions and options.");
	return structuredClone(input.tasks);
}
export function freezeAppend(state: Workspace, planId: string, revision: number, input: unknown): AppendBatch {
	const tasks = validateAdditions(input), before = (input as { before?: string }).before, plan = state.plans[planId];
	if (!plan || plan.revision !== revision) throw new Error("The captured Plan changed. Make a fresh explicit addition request.");
	if (plan.initialOutline === "drafting") throw new Error("Finish the initial task set before adding later drafts.");
	if (before && !plan.tasks.some((task) => task.id === before)) throw new Error("Choose an existing task as the insertion point.");
	for (const task of tasks) Object.freeze(task);
	Object.freeze(tasks);
	return Object.freeze({ planId, revision, tasks, ...(before ? { before } : {}), digest: fingerprint({ tasks, before }), linked: Object.freeze(linkedWorkIds(state, planId)), reopen: plan.closed });
}
export function checkAppend(state: Workspace, batch: AppendBatch) {
	const plan = state.plans[batch.planId];
	if (!plan || plan.revision !== batch.revision || plan.closed !== batch.reopen || fingerprint({ tasks: batch.tasks, before: batch.before }) !== batch.digest || fingerprint(linkedWorkIds(state, batch.planId)) !== fingerprint(batch.linked) || batch.before && !plan.tasks.some((task) => task.id === batch.before)) throw new Error("The captured append payload, Plan or linked Work set changed. Nothing was saved; make a fresh explicit addition request.");
}
/** Allocate from the durable cursor, never the maximum currently visible task number. */
export function allocatedAdditions(tasks: readonly Readonly<AddedTask>[], cursor: number) {
	const prepared = appendTasks(newPlan("Additions", ""), tasks.map((task) => ({ ...task }))).tasks;
	for (const task of prepared) { task.id = String(cursor); cursor = nextRevision(cursor); }
	return { tasks: prepared, nextTaskId: cursor };
}
/** Deliberately narrow native Work-chat entry. Quoted, hypothetical and ordinary implementation requests grant nothing. */
export const explicitAddition = (text: string) => /^(?:(?:can|could|would) you\s+)?(?:please\s+)?(?:add|append)\s+(?:(?:a|an|new|another|more|some|one|two|three|four|five|\d+)\s+)*(?:tasks?|work items?)\b/i.test(text.trim());
/** A direct Plan-wide request must plainly ask to change sequence, never infer it from task discussion. */
export const explicitReorder = (text: string) => /^(?:(?:can|could|would) you\s+)?(?:please\s+)?(?:reorder|move|rearrange|swap|put|change the order of)\s+(?:(?:the|my|plan|these)\s+)*(?:tasks?|work items?)\b/i.test(text.trim());
