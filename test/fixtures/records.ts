/** Narrow workspace fixture writes; projections are never persisted as workspace records. */
import type { Plan } from "../../src/core/plans/plan.ts";
import type { Work } from "../../src/core/work/work.ts";
import { localDelta, projectWork } from "../../src/app/workspace.ts";
import { scope } from "../workspace-fixtures.ts";
import type { harness } from "./shell.ts";
type Harness = Awaited<ReturnType<typeof harness>>;
export async function savePlan(h: Harness, change: (plan: Plan) => Plan) {
	const before = h.plan(), next = change(before);
	await h.edit((storage) => storage.editPlan({ planId: h.planId, revision: before.revision }, { title: next.title, goal: next.goal, tasks: next.tasks }));
	return h.plan();
}
export async function saveLocal(h: Harness, change: (work: Work) => Work) {
	const record = h.record(), before = projectWork(record);
	await h.edit((storage) => storage.saveLocal(scope(storage, record.id), localDelta(before, change(before))));
}
