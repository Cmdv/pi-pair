/** Explicit workspace mutations. Checked repository publication, not the UI cache, grants write authority. */
import type { Profile, Settings } from "../../core/work/profile.ts";
import { profileOf } from "../../core/work/presentation.ts";
import type { Plan } from "../../core/plans/plan.ts";
import type { Goal } from "../../core/storage/model.ts";
import type { WorkspaceStore, PlanToken } from "../../core/storage/workspace-store.ts";
import { activeProject, repository } from "./connection.ts";
import { WorkspaceRuntime } from "../workspace-runtime.ts";
import type { SessionOwner, SessionReference } from "../../core/storage/global/sessions.ts";
import { entryOf, loadPlan, planRecord, snapshot } from "./queries.ts";

async function write<T>(cwd: string, edit: (store: WorkspaceStore) => Promise<T>, guard = () => {}) { const store = repository(cwd, guard); store.acquire(); try { return await edit(store); } finally { await store.release(); } }
export async function createPlan(cwd: string, title: string, goal: string, initialOutline?: "drafting") { const receipt = await write(cwd, (store) => store.createPlan({ title, goal, ...(initialOutline ? { initialOutline } : {}) })); return entryOf(cwd, receipt.value.id)!; }
export async function createWork(cwd: string, title: string, input: { intent?: string; profile?: Profile; planId?: string; plan?: PlanToken; learningGoals?: Goal[] } = {}, guard = () => {}) {
	const record = !input.plan && input.planId ? planRecord(cwd, input.planId) : undefined;
	const plan = input.plan ?? (record ? { planId: record.id, revision: record.revision } : undefined);
	const receipt = await write(cwd, (store) => store.createWork({ title, ...(input.intent?.trim() ? { intent: input.intent.trim() } : {}), ...(input.profile ? { profile: input.profile } : {}), ...(plan ? { plan } : {}), ...(input.learningGoals ? { learningGoals: input.learningGoals } : {}) }), guard); return entryOf(cwd, receipt.value.id)!;
}
/** Session pointers are local metadata; legacy project-only stores have no native-session index. */
export async function rememberSession(cwd: string, owner: SessionOwner, session: SessionReference, guard = () => {}) {
	if (!activeProject(cwd)) return;
	return write(cwd, (store) => store.rememberSession(owner, session), guard);
}
export async function saveDefaults(cwd: string, settings: Settings) { const state = snapshot(cwd); return write(cwd, (store) => store.updateDefaults(state?.defaults.revision ?? 0, profileOf(settings, state?.defaults.profile))); }
export async function reorderPlan(cwd: string, id: string, order: readonly string[], revision: number, guard = () => {}) {
	const record = planRecord(cwd, id); if (record.revision !== revision) throw new Error("The captured Plan revision changed; request again.");
	const store = repository(cwd, guard); store.acquire();
	try {
		const receipt = await store.reorderPlan({ planId: id, revision }, order);
		if (record.usedAt && receipt.value.revision !== revision) new WorkspaceRuntime(cwd).cancelLinkedWork(id);
		return { plan: loadPlan(cwd, id), receipt, warning: receipt.warnings.join(" ") };
	} finally { await store.release(); }
}
/** The user's answers to one task's questions; the only way to change an answer already recorded. */
export async function answerPlan(cwd: string, id: string, taskId: string, answers: Record<string, string>, revision: number, guard = () => {}) {
	const record = planRecord(cwd, id); if (record.revision !== revision) throw new Error("The captured Plan revision changed; request again.");
	const store = repository(cwd, guard); store.acquire();
	try {
		const receipt = await store.answerPlanQuestions({ planId: record.id, revision }, taskId, answers);
		if (record.usedAt && receipt.value.revision !== revision) new WorkspaceRuntime(cwd).cancelLinkedWork(id);
		return { plan: loadPlan(cwd, id), receipt, warning: receipt.warnings.join(" ") };
	} finally { await store.release(); }
}
/** Submission bookkeeping is not a definition edit and does not cancel linked Work. */
export async function submitPlanAnswers(cwd: string, id: string, taskId: string, answers: Record<string, string>, revision: number, guard = () => {}) {
	const receipt = await write(cwd, (store) => store.submitPlanAnswers({ planId: id, revision }, taskId, answers), guard);
	return { plan: loadPlan(cwd, id), receipt, warning: receipt.warnings.join(" ") };
}
export async function savePlan(cwd: string, id: string, plan: Plan, revision: number, guard = () => {}) {
	const record = planRecord(cwd, id); if (record.revision !== revision) throw new Error("The captured Plan revision changed; request again.");
	const store = repository(cwd, guard); store.acquire();
	try {
		const receipt = await store.editPlan({ planId: record.id, revision }, { title: plan.title, goal: plan.goal, tasks: plan.tasks, ...(plan.initialOutline ? { initialOutline: plan.initialOutline } : {}) });
		if (record.usedAt && receipt.value.revision !== revision) new WorkspaceRuntime(cwd).cancelLinkedWork(id);
		return { plan: loadPlan(cwd, id), receipt, warning: receipt.warnings.join(" ") };
	} finally { await store.release(); }
}
