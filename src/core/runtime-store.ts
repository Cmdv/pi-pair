/** Repository and ephemeral presentation for the existing pure task/card/journey algorithms.
 * No legacy files are read, imported or written. A presentation is never a saveable workspace snapshot. */
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { defaultProfile, type Profile, type Settings } from "./settings.ts";
import type { Plan } from "./plan.ts";
import { emptyWork, type Work } from "./work.ts";
import { reasoningFor } from "./lesson.ts";
import { fingerprint, localEvidence, type Goal, type LocalContext, type PlanRecord, type PlanTalk, type ScopedHistory, type ScopedJourney, type ScopedCard, type Workspace, type WorkRecord } from "./workspace-model.ts";
import { WorkspaceStore, type LocalDelta, type PlanToken } from "./workspace-store.ts";
export const WORK_TASK = "work";
export const MAX_WORK_TITLE = 40;
export type Entry = { id: string; kind: "plan" | "work"; title: string; created: string; changed: string; open: boolean; note: string; onPlan: boolean; planId?: string; planTitle?: string; sessions: string[]; used?: boolean; status?: WorkRecord["status"]; learning?: boolean; hasPath?: boolean; profile?: Profile; taskTotal?: number; acceptedTotal?: number; linkedCount?: number };
export type WorkView = Work & { origin?: { record: WorkRecord; contextId: string } };
export const repository = (cwd: string) => new WorkspaceStore(cwd);
/** A synchronous UI pass checks the saved file once, reusing its immutable presentation while unchanged.
 * Nested drawing/navigation helpers share it only until this pass ends. Outside a UI pass every read is fresh;
 * repository writes and live authority checks always use default, uncached inspection. */
let frame: Map<string, Workspace | undefined> | undefined;
export function painting<T>(paint: () => T): T {
	if (frame) return paint();
	frame = new Map();
	try { return paint(); } finally { frame = undefined; }
}
export const snapshot = (cwd: string): Workspace | undefined => {
	if (!frame) return repository(cwd).inspect();
	if (!frame.has(cwd)) frame.set(cwd, repository(cwd).inspect({ presentation: true }));
	return frame.get(cwd);
};
export function entries(cwd: string): Entry[] {
	const state = snapshot(cwd); if (!state) return [];
	return [...Object.values(state.plans).map((plan): Entry => {
		const acceptedTotal = plan.tasks.filter((task) => task.done).length, linkedCount = Object.values(state.works).filter((work) => work.planId === plan.id).length;
		return { id: plan.id, kind: "plan", title: plan.title, created: plan.created, changed: plan.created, open: !plan.closed, onPlan: true, planId: plan.id, used: !!plan.usedAt, sessions: [], taskTotal: plan.tasks.length, acceptedTotal, linkedCount, note: `${acceptedTotal}/${plan.tasks.length} accepted · ${linkedCount} linked work` };
	}), ...Object.values(state.works).map((work): Entry => ({ id: work.id, kind: "work", title: work.title, created: work.created, changed: work.created, open: work.status !== "finished", status: work.status, onPlan: !!work.planId, ...(work.planId ? { planId: work.planId, planTitle: state.plans[work.planId].title } : {}), sessions: [...new Set(work.sessionProvenance.map((entry) => entry.sessionId))], profile: structuredClone(work.profile), learning: work.profile.learning.enabled, hasPath: Object.values(work.contexts).some((context) => !!context.path), note: `${work.status} · ${work.planId ? `Plan: ${state.plans[work.planId].title}` : "No plan"}` }))];
}
export const entryOf = (cwd: string, id: string) => entries(cwd).find((entry) => entry.id === id);
export const displayTitle = (entry: Entry) => entry.title;
export const readIndex = (cwd: string) => ({ entries: entries(cwd) });
export const planIdOf = (cwd: string, id: string): string => { const state = snapshot(cwd), planId = state?.plans[id] ? id : state?.works[id]?.planId; if (!planId) throw new Error("This Work has no live Plan link."); return planId; };
/** A Plan's saved discussion; `task` picks one task's, undefined the whole Plan's. */
export const planTalk = (cwd: string, planId: string, task?: string): PlanTalk[] => (snapshot(cwd)?.talk?.[planId] ?? []).filter((entry) => entry.task === task);
/** Cards the user has read in a Work (lesson and Work cards alike). */
export const readCards = (cwd: string, workId: string): Set<string> => new Set(snapshot(cwd)?.read?.[workId] ?? []);
export const planRecord = (cwd: string, id: string): PlanRecord => { const plan = snapshot(cwd)?.plans[planIdOf(cwd, id)]; if (!plan) throw new Error("Broken live Plan reference."); return plan; };
export const workRecord = (cwd: string, id: string): WorkRecord => { const work = snapshot(cwd)?.works[id]; if (!work) throw new Error("The owning Work no longer exists."); return work; };
export const planFile = (cwd: string, _id?: string) => repository(cwd).stateFile;
export const workFileOf = planFile;
export const planMarkdown = (cwd: string, id: string) => join(repository(cwd).dir, "exports", "plans", `${planIdOf(cwd, id)}.md`);
export function loadPlan(cwd: string, id: string): Plan { const plan = planRecord(cwd, id); return { version: 1, title: plan.title, goal: plan.goal, created: plan.created, revision: plan.revision, ...(plan.closed ? { closed: true } : {}), tasks: structuredClone(plan.tasks) }; }
export function settingsOf(profile: Profile): Settings { return { ...profile, learning: profile.learning.enabled ? profile.learning.approach === "checked" ? "lesson" : "explain" : "off" }; }
export function profileOf(settings: Settings, saved = defaultProfile()): Profile { return { ...settings, learning: { enabled: settings.learning !== "off", approach: settings.learning === "off" ? saved.learning.approach : settings.learning === "explain" ? "explain" : "checked" } }; }
export const defaults = (cwd: string) => settingsOf(snapshot(cwd)?.defaults.profile ?? defaultProfile());
export const contextTask = (context: LocalContext) => context.binding.kind === "plan-task" ? context.binding.taskId : undefined;
export function loadWork(cwd: string, id: string, contextId?: string): WorkView {
	const state = snapshot(cwd); if (state?.plans[id]) return emptyWork(defaults(cwd)); // Read-only Plan presentation, never a default Work record.
	const record = workRecord(cwd, id), plan = record.planId ? state?.plans[record.planId] : undefined;
	return projectWork(record, contextId, plan);
}
/** The learning goal names what is learnt: explicit goals, then intent, then the linked task and Plan goal; the title is the last resort. */
export function goalOf(record: WorkRecord, context: LocalContext, plan?: PlanRecord): string {
	const goals = record.learningGoals.filter((goal) => goal.status === "active").map((goal) => goal.text).join("; ");
	if (goals || record.intent) return goals || record.intent!;
	const binding = context.binding, task = binding.kind === "plan-task" ? plan?.tasks.find((item) => item.id === binding.taskId)?.name : binding.kind === "historical-task" ? binding.taskTitle : undefined;
	return [task, plan?.goal].filter(Boolean).join(" · ") || record.title;
}
export function projectWork(record: WorkRecord, contextId = record.selectedContextId, plan?: PlanRecord): WorkView {
	const context = record.contexts[contextId]; if (!context) throw new Error("This context is not owned by the Work.");
	const task = contextTask(context), scope = task ? { task } : {}, key = task ?? WORK_TASK;
	const cards = Object.fromEntries(Object.values(record.cards).filter((card) => card.contextId === context.id).map(({ workId: _workId, contextId: _contextId, pathId: _pathId, step: _step, ...card }) => [card.id, { ...card, ...scope }]));
	const history = record.history.filter((entry) => entry.contextId === context.id).map(({ workId: _workId, contextId: _contextId, pathId: _pathId, evidenceIds: _evidenceIds, ...entry }) => ({ ...entry, ...scope }));
	const path = context.path, journey = path && (({ id: _id, workId: _workId, contextId: _contextId, approach: _approach, ...journey }) => ({ ...journey, evidence: path.evidence.map((id) => record.evidence[id].historyId) }))(path);
	return { ...emptyWork(settingsOf(record.profile)), origin: { record, contextId: context.id }, styleChosen: true, ...(task ? { selection: task } : {}), cards, history, tracked: record.tracked,
		progress: { [key]: context.progress === "idle" ? {} : { started: true, outcome: context.progress === "handed-back" || context.progress === "finished" ? "ready" : "paused" } },
		...(record.profile.learning.enabled || journey ? { lesson: { goal: goalOf(record, context, plan), depth: (path?.approach ?? record.profile.learning.approach) === "checked" ? "deep" : "lesson", ...(journey ? { paths: { [task ?? "0"]: journey } } : {}) } } : {}) };
}
/** Convert only changed local fields into owned deltas. Never publish the presentation or recapture its authority. */
export type CodeAttribution = { authorship: "user" | "model" | "mixed" | "unknown"; contribution?: string };
export function localDelta(before: WorkView, next: Work, attribution?: CodeAttribution): LocalDelta {
	const origin = before.origin; if (!origin) throw new Error("Plan presentation is not a mutable Work.");
	const work = origin.record, context = work.contexts[origin.contextId], owner = { workId: work.id, contextId: context.id }, task = contextTask(context), key = task ?? WORK_TASK;
	if (!isDeepStrictEqual(before.settings, next.settings) || before.selection !== next.selection) throw new Error("Profile and selection require explicit Work control operations.");
	if (Object.keys(before.cards).some((id) => !next.cards[id])) throw new Error("Dismiss cards with the explicit scoped dismissal operation.");
	const journey = next.lesson?.paths?.[task ?? "0"], previous = before.lesson?.paths?.[task ?? "0"];
	const pathId = context.path?.id ?? (journey ? randomUUID() : undefined);
	const scope = (entry: { step?: string; check?: string }) => entry.step || entry.check ? { pathId } : {};
	const history: ScopedHistory[] = (next.history ?? []).filter((entry) => !(before.history ?? []).some((old) => old.id === entry.id)).map(({ task: _task, ...entry }) => ({ ...entry, ...owner, ...scope(entry) }));
	const reasoningIds = new Set(reasoningFor(next, task).map((entry) => entry.id));
	const evidence = history.flatMap((entry) => {
		const refs = { ...owner, ...(entry.pathId ? { pathId: entry.pathId } : {}), ...(entry.step ? { step: entry.step } : {}), ...(entry.check ? { check: entry.check } : {}), historyId: entry.id };
		if (!entry.check && reasoningIds.has(entry.id)) return [localEvidence({ ...refs, kind: "reasoning", outcome: "reported", authorship: "user" })];
		const step = journey?.steps.find((step) => step.id === entry.step);
		if (entry.id === `${step?.check?.id}:answer` && step?.check?.attempt) return [localEvidence({ ...refs, kind: "question", outcome: step.check.attempt.correct ? "demonstrated" : "difficulty", authorship: "user" })];
		const attempt = step?.code?.attempts.find((attempt) => entry.id === `${attempt.id}:result` && ["passed", "failed"].includes(attempt.state));
		if (attempt) return [localEvidence({ ...refs, kind: "code", outcome: attempt.state === "passed" ? "demonstrated" : "difficulty", authorship: attribution?.authorship ?? "unknown", ...(attribution?.contribution ? { contribution: attribution.contribution } : {}) })];
		if (entry.who === "Model" && entry.report) return [localEvidence({ ...refs, kind: "delivery", outcome: entry.report.status, authorship: "model" })];
		return [];
	});
	const savedEvidence = [...Object.values(work.evidence), ...evidence];
	let path: ScopedJourney | undefined;
	if (journey && !isDeepStrictEqual(journey, previous)) {
		path = { ...journey, ...owner, id: pathId!, approach: context.path?.approach ?? work.profile.learning.approach, evidence: journey.evidence.map((historyId) => { const found = savedEvidence.find((entry) => entry.contextId === context.id && entry.historyId === historyId && (entry.kind === "reasoning" || entry.kind === "question")); if (!found) throw new Error("A path needs genuine reasoning from this Work/context."); return found.id; }) };
	}
	const cards = Object.values(next.cards).filter((card) => !isDeepStrictEqual(card, before.cards[card.id])).map(({ task: _task, ...card }) => {
		const old = work.cards[card.id]; const value: ScopedCard = { ...card, ...owner, ...(old?.pathId ? { pathId: old.pathId, step: old.step } : {}) };
		return { value, expected: old ? fingerprint(old) : null };
	});
	const progress = next.progress[key], oldProgress = before.progress[key];
	return { ...(history.length ? { history } : {}), ...(cards.length ? { cards } : {}), ...(evidence.length ? { evidence } : {}), ...(path ? { path } : {}),
		...(!isDeepStrictEqual(progress, oldProgress) ? { progress: progress?.outcome === "ready" ? "handed-back" : progress?.started ? "active" : "idle" } : {}),
		...(!isDeepStrictEqual(next.tracked, before.tracked) ? { tracked: next.tracked } : {}) };
}
async function write<T>(cwd: string, edit: (store: WorkspaceStore) => Promise<T>, guard = () => {}) { const store = new WorkspaceStore(cwd, { guard }); store.acquire(); try { return await edit(store); } finally { await store.release(); } }
export async function createPlan(cwd: string, title: string, goal: string) { const receipt = await write(cwd, (store) => store.createPlan({ title, goal })); return entryOf(cwd, receipt.value.id)!; }
export async function createWork(cwd: string, title: string, input: { intent?: string; profile?: Profile; planId?: string; plan?: PlanToken; learningGoals?: Goal[] } = {}, guard = () => {}) {
	const record = !input.plan && input.planId ? planRecord(cwd, input.planId) : undefined;
	const plan = input.plan ?? (record ? { planId: record.id, revision: record.revision } : undefined);
	const receipt = await write(cwd, (store) => store.createWork({ title, ...(input.intent?.trim() ? { intent: input.intent.trim() } : {}), ...(input.profile ? { profile: input.profile } : {}), ...(plan ? { plan } : {}), ...(input.learningGoals ? { learningGoals: input.learningGoals } : {}) }), guard); return entryOf(cwd, receipt.value.id)!;
}
export async function saveDefaults(cwd: string, settings: Settings) { const state = snapshot(cwd); return write(cwd, (store) => store.updateDefaults(state?.defaults.revision ?? 0, profileOf(settings, state?.defaults.profile))); }
export async function savePlan(cwd: string, id: string, plan: Plan, revision: number, guard = () => {}) {
	const record = planRecord(cwd, id); if (record.revision !== revision) throw new Error("The captured Plan revision changed; request again.");
	const store = new WorkspaceStore(cwd, { guard }); store.acquire();
	try { const receipt = await store.editPlan({ planId: record.id, revision }, { title: plan.title, goal: plan.goal, tasks: plan.tasks }); return { plan: loadPlan(cwd, id), receipt, warning: receipt.warnings.join(" ") }; } finally { await store.release(); }
}
