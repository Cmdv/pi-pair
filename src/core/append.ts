/** A finalized append batch and its exact shared impact. No consent is persisted or reusable. */
import { Type } from "typebox";
import { Value } from "typebox/value";
import { appendTasks, newPlan, type AddedTask } from "./plan.ts";
import { fingerprint, nextRevision, type Workspace } from "./workspace-model.ts";

export const appendSchema = Type.Object({ tasks: Type.Array(Type.Object({
	name: Type.String({ minLength: 1 }), text: Type.String({ minLength: 1 }), brief: Type.String({ minLength: 1 }), research: Type.Optional(Type.String()),
}, { additionalProperties: false }), { minItems: 1, maxItems: 20 }) }, { additionalProperties: false });
export type AppendBatch = Readonly<{ planId: string; revision: number; tasks: readonly Readonly<AddedTask>[]; digest: string; linked: readonly string[]; reopen: boolean }>;
export const linkedWorkIds = (state: Workspace, planId: string) => Object.values(state.works).filter((work) => work.planId === planId).map((work) => work.id).sort();
export function validateAdditions(input: unknown): AddedTask[] {
	if (!Value.Check(appendSchema, input)) throw new Error("Append needs 1–20 complete tasks, with name, text, implementation brief and optional research only.");
	if (input.tasks.some((task) => !task.name.trim() || !task.text.trim() || !task.brief.trim() || ["Done when", "Start from", "Checks"].some((heading) => !task.brief.toLowerCase().includes(heading.toLowerCase())))) throw new Error("Each addition needs nonblank name, text and a complete implementation brief (Done when, Start from, Checks).");
	return structuredClone(input.tasks);
}
export function freezeAppend(state: Workspace, planId: string, revision: number, input: unknown): AppendBatch {
	const tasks = validateAdditions(input), plan = state.plans[planId];
	if (!plan || plan.revision !== revision) throw new Error("The captured Plan changed. Make a fresh explicit addition request.");
	if (!plan.usedAt) throw new Error("Append requires a used Plan; normal drafting retains discussion and approval.");
	for (const task of tasks) Object.freeze(task);
	Object.freeze(tasks);
	return Object.freeze({ planId, revision, tasks, digest: fingerprint(tasks), linked: Object.freeze(linkedWorkIds(state, planId)), reopen: plan.closed });
}
export function checkAppend(state: Workspace, batch: AppendBatch) {
	const plan = state.plans[batch.planId];
	if (!plan || !plan.usedAt || plan.revision !== batch.revision || plan.closed !== batch.reopen || fingerprint(batch.tasks) !== batch.digest || fingerprint(linkedWorkIds(state, batch.planId)) !== fingerprint(batch.linked)) throw new Error("The captured append payload, Plan or linked Work set changed. Nothing was saved; make a fresh explicit addition request.");
}
/** Allocate from the durable cursor, never the maximum currently visible task number. */
export function allocatedAdditions(tasks: readonly Readonly<AddedTask>[], cursor: number) {
	const prepared = appendTasks(newPlan("Additions", ""), tasks.map((task) => ({ ...task }))).tasks;
	for (const task of prepared) { task.id = String(cursor); cursor = nextRevision(cursor); }
	return { tasks: prepared, nextTaskId: cursor };
}
/** Deliberately narrow native Work-chat entry. Quoted, hypothetical and ordinary implementation requests grant nothing. */
export const explicitAddition = (text: string) => /^(?:(?:can|could|would) you\s+)?(?:please\s+)?(?:add|append)\s+(?:(?:a|an|new|another|more|some|one|two|three|four|five|\d+)\s+)*(?:tasks?|work items?)\b/i.test(text.trim());
