/** Repository and ephemeral presentation for the existing pure task/card/journey algorithms.
 * No legacy files are read, imported or written. A presentation is never a saveable workspace snapshot. */
import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { defaultProfile, type Profile, type Settings } from "./settings.ts";
import type { Plan } from "./plan.ts";
import { emptyWork, type Work } from "./work.ts";
import { reasoningFor } from "./lesson.ts";
import { fingerprint, localEvidence, type Goal, type LocalContext, type PlanRecord, type PlanTalk, type ScopedHistory, type ScopedJourney, type ScopedCard, type Workspace, type WorkRecord } from "./workspace-model.ts";
import { WorkspaceStore, type LocalDelta, type PlanToken } from "./workspace-store.ts";
import { openWorkspaceReader } from "./workspace-sqlite-connection.ts";
import { openGlobalWorkspaceReader } from "./global-workspace-connection.ts";
import { listGlobalProjects, type GlobalProject } from "./global-workspace-catalog.ts";
import type { GlobalWorkspaceLocation } from "./global-workspace-location.ts";
import { planTalkPage, readCardsPage, readReview, reviewPage, type Page } from "./workspace-sqlite-read.ts";
import { catalogPage } from "./workspace-sqlite-catalog.ts";
import { readSqliteWorkspace } from "./workspace-sqlite-snapshot.ts";
import type { DatabaseSync } from "node:sqlite";
import { InvalidWorkspace } from "./workspace-model.ts";
export const WORK_TASK = "work";
export const MAX_WORK_TITLE = 40;
export type Entry = { id: string; kind: "plan" | "work"; title: string; created: string; changed: string; open: boolean; note: string; onPlan: boolean; planId?: string; planTitle?: string; sessions: string[]; used?: boolean; status?: WorkRecord["status"]; learning?: boolean; hasPath?: boolean; profile?: Profile; taskTotal?: number; acceptedTotal?: number; linkedCount?: number; project?: GlobalProject };
export type WorkView = Work & { origin?: { record: WorkRecord; contextId: string } };
const activeProjects = new Map<string, GlobalWorkspaceLocation>();
/** Register only after explicit startup and any local handoff succeeds. */
export function useGlobalProject(cwd: string, location: GlobalWorkspaceLocation) { activeProjects.set(realpathSync(cwd), location); }
export function activeProject(cwd: string) { return activeProjects.get(realpathSync(cwd)); }
/** Read saved project choices without creating storage or changing the active project. */
export function globalProjects(cwd: string): GlobalProject[] {
	const location = activeProject(cwd); if (!location) return [];
	const reader = openGlobalWorkspaceReader(location.agentDirectory); if (!reader) return [];
	try { return reader.snapshot(listGlobalProjects); } finally { reader.close(); }
}
/** Cross-project presentation only. No location is registered and no write authority is returned. */
export function projectEntries(cwd: string, selection: "all" | string): Entry[] {
	const active = activeProject(cwd); if (!active) return entries(cwd);
	const reader = openGlobalWorkspaceReader(active.agentDirectory); if (!reader) return [];
	try { return reader.snapshot((db) => {
		const projects = listGlobalProjects(db).filter((project) => selection === "all" || project.id === selection);
		return projects.flatMap((project) => {
			const result: Entry[] = [];
			for (const kind of ["plan", "work"] as const) {
				let after: string | undefined;
				do { const page = catalogPage(db, kind, { after, limit: 200, projectId: project.id }); result.push(...page.items.map((item) => ({ ...item, project }))); after = page.next; } while (after !== undefined);
			}
			return result;
		});
	}); } finally { reader.close(); }
}
/** Read one saved project for a preview; it must never become execution authority. */
export function projectPresentation(cwd: string, projectId: string): Workspace | undefined {
	const active = activeProject(cwd); if (!active) return undefined;
	const reader = openGlobalWorkspaceReader(active.agentDirectory); if (!reader) return undefined;
	try { return reader.snapshot((db) => listGlobalProjects(db).some((project) => project.id === projectId) ? readSqliteWorkspace(db, { projectId, omitReviews: true }) : undefined); }
	finally { reader.close(); }
}
export const repository = (cwd: string, guard?: () => void) => {
	const global = activeProject(cwd);
	return new WorkspaceStore(global?.project.root ?? cwd, { ...(global ? { global } : {}), ...(guard ? { guard } : {}) });
};
const readerFor = (cwd: string) => { const global = activeProject(cwd); return global ? openGlobalWorkspaceReader(global.agentDirectory) : openWorkspaceReader(cwd); };
/** A synchronous UI pass reads each workspace presentation and catalog once. Nested
 * drawing/navigation helpers share those reads only until this pass ends; otherwise
 * dozens of ownership/title checks reopen SQLite while scrolling a single page.
 * Outside a UI pass every read is fresh. Repository writes and live authority checks
 * always use default, uncached inspection, never these presentation caches. */
let frame: { snapshots: Map<string, Workspace | undefined>; catalogs: Map<string, Entry[]> } | undefined;
export function painting<T>(paint: () => T): T {
	if (frame) return paint();
	frame = { snapshots: new Map(), catalogs: new Map() };
	try { return paint(); } finally { frame = undefined; }
}
export const snapshot = (cwd: string): Workspace | undefined => {
	if (!frame) return repository(cwd).inspect({ presentation: true });
	if (!frame.snapshots.has(cwd)) frame.snapshots.set(cwd, repository(cwd).inspect({ presentation: true }));
	return frame.snapshots.get(cwd);
};
export function entries(cwd: string): Entry[] {
	if (!frame) return readEntries(cwd);
	if (!frame.catalogs.has(cwd)) frame.catalogs.set(cwd, readEntries(cwd));
	return frame.catalogs.get(cwd)!;
}
function readEntries(cwd: string): Entry[] {
	const reader = readerFor(cwd); if (!reader) return [];
	try { return reader.snapshot((db) => {
		const result: Entry[] = [];
		for (const kind of ["plan", "work"] as const) {
			let after: string | undefined;
			do { const page = catalogPage(db, kind, { after, limit: 200, projectId: activeProject(cwd)?.projectId }); result.push(...page.items); after = page.next; } while (after !== undefined);
		}
		return result;
	}); } finally { reader.close(); }
}
function pages<T>(cwd: string, query: (db: DatabaseSync, after?: number) => Page<T>): T[] {
	const reader = readerFor(cwd); if (!reader) return [];
	try { return reader.snapshot((db) => {
		const items: T[] = []; let after: number | undefined;
		do { const page = query(db, after); items.push(...page.items); after = page.next; } while (after !== undefined);
		return items;
	}); } finally { reader.close(); }
}
export const entryOf = (cwd: string, id: string) => entries(cwd).find((entry) => entry.id === id);
export const displayTitle = (entry: Entry) => entry.title;
export const readIndex = (cwd: string) => ({ entries: entries(cwd) });
export const planIdOf = (cwd: string, id: string): string => { const state = snapshot(cwd), planId = state?.plans[id] ? id : state?.works[id]?.planId; if (!planId) throw new Error("This Work has no live Plan link."); return planId; };
/** A Plan's saved discussion; `task` picks one task's, undefined the whole Plan's. */
export const planTalk = (cwd: string, planId: string, task?: string): PlanTalk[] => pages(cwd, (db, after) => planTalkPage(db, planId, task, { after, limit: 200, projectId: activeProject(cwd)?.projectId }));
/** Load only the selected Work/context's review snapshots, never as execution authority. */
export function reviewsFor(cwd: string, workId: string, contextId: string) {
	const reader = readerFor(cwd); if (!reader) return [];
	try {
		return reader.snapshot((db) => {
			const owner = { workId, contextId }, reviews = []; let after: number | undefined;
			do {
				const page = reviewPage(db, owner, { after, limit: 200, projectId: activeProject(cwd)?.projectId });
				for (const id of page.items) { const review = readReview(db, owner, id, activeProject(cwd)?.projectId); if (!review) throw new InvalidWorkspace("missing SQLite review payload."); reviews.push(review); }
				after = page.next;
			} while (after !== undefined);
			return reviews;
		});
	} finally { reader.close(); }
}
/** Cards the user has read in a Work (lesson and Work cards alike). */
export const readCards = (cwd: string, workId: string): Set<string> => new Set(pages(cwd, (db, after) => readCardsPage(db, workId, { after, limit: 200, projectId: activeProject(cwd)?.projectId })) );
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
async function write<T>(cwd: string, edit: (store: WorkspaceStore) => Promise<T>, guard = () => {}) { const store = repository(cwd, guard); store.acquire(); try { return await edit(store); } finally { await store.release(); } }
export async function createPlan(cwd: string, title: string, goal: string) { const receipt = await write(cwd, (store) => store.createPlan({ title, goal })); return entryOf(cwd, receipt.value.id)!; }
export async function createWork(cwd: string, title: string, input: { intent?: string; profile?: Profile; planId?: string; plan?: PlanToken; learningGoals?: Goal[] } = {}, guard = () => {}) {
	const record = !input.plan && input.planId ? planRecord(cwd, input.planId) : undefined;
	const plan = input.plan ?? (record ? { planId: record.id, revision: record.revision } : undefined);
	const receipt = await write(cwd, (store) => store.createWork({ title, ...(input.intent?.trim() ? { intent: input.intent.trim() } : {}), ...(input.profile ? { profile: input.profile } : {}), ...(plan ? { plan } : {}), ...(input.learningGoals ? { learningGoals: input.learningGoals } : {}) }), guard); return entryOf(cwd, receipt.value.id)!;
}
export async function saveDefaults(cwd: string, settings: Settings) { const state = snapshot(cwd); return write(cwd, (store) => store.updateDefaults(state?.defaults.revision ?? 0, profileOf(settings, state?.defaults.profile))); }
export async function savePlan(cwd: string, id: string, plan: Plan, revision: number, guard = () => {}) {
	const record = planRecord(cwd, id); if (record.revision !== revision) throw new Error("The captured Plan revision changed; request again.");
	const store = repository(cwd, guard); store.acquire();
	try { const receipt = await store.editPlan({ planId: record.id, revision }, { title: plan.title, goal: plan.goal, tasks: plan.tasks }); return { plan: loadPlan(cwd, id), receipt, warning: receipt.warnings.join(" ") }; } finally { await store.release(); }
}
