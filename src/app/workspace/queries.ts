/** Read-only application models. Drawing shares one synchronous pass; these reads never authorize mutations. */
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { Plan } from "../../core/plans/plan.ts";
import { defaultProfile } from "../../core/work/profile.ts";
import { emptyWork } from "../../core/work/work.ts";
import { projectWork, settingsOf, type WorkView } from "../../core/work/presentation.ts";
import { InvalidWorkspace, type PlanRecord, type PlanTalk, type Workspace, type WorkRecord } from "../../core/storage/model.ts";
import type { Entry } from "../../core/storage/catalog.ts";
import { openGlobalWorkspaceReader } from "../../core/storage/global/connection.ts";
import { lastSession as readLastSession, type SessionOwner, type SessionReference } from "../../core/storage/global/sessions.ts";
import { listGlobalProjects, type GlobalProject } from "../../core/storage/global/catalog.ts";
import { assertGlobalProject } from "../../core/storage/global/project.ts";
import { planTalkPage, readCardsPage, readReview, reviewPage, type Page } from "../../core/storage/sqlite/read.ts";
import { catalogPage } from "../../core/storage/sqlite/catalog.ts";
import { readSqliteWorkspace } from "../../core/storage/sqlite/snapshot.ts";
import { activeProject, readerFor, repository } from "./connection.ts";
export { activeProject } from "./connection.ts";
export type { Entry } from "../../core/storage/catalog.ts";
export * from "../../core/work/presentation.ts";

/** A saved resume pointer is presentation only, never permission to adopt or switch. */
export function lastSession(cwd: string, owner: SessionOwner): SessionReference | undefined {
	const location = activeProject(cwd), reader = location && openGlobalWorkspaceReader(location.agentDirectory);
	if (!reader || !location) return;
	try { return reader.snapshot((db) => readLastSession(db, location.projectId, owner)); } finally { reader.close(); }
}

/** Read saved project choices without creating storage or changing the active project. */
export function globalProjects(cwd: string): GlobalProject[] {
	const location = activeProject(cwd); if (!location) return [];
	const reader = openGlobalWorkspaceReader(location.agentDirectory); if (!reader) return [];
	try { return reader.snapshot((db) => {
		assertGlobalProject(db, location.projectId, location.project, true);
		return listGlobalProjects(db);
	}); } finally { reader.close(); }
}
/** Cross-project presentation only. No location is registered and no write authority is returned. */
export function projectEntries(cwd: string, selection: "all" | string): Entry[] {
	const key = JSON.stringify([cwd, selection]);
	if (frame?.projectCatalogs.has(key)) return frame.projectCatalogs.get(key)!;
	const result = readProjectEntries(cwd, selection);
	frame?.projectCatalogs.set(key, result);
	return result;
}
function readProjectEntries(cwd: string, selection: "all" | string): Entry[] {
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
	const key = JSON.stringify([cwd, projectId]);
	if (frame?.projectSnapshots.has(key)) return frame.projectSnapshots.get(key);
	const active = activeProject(cwd), reader = active && openGlobalWorkspaceReader(active.agentDirectory);
	if (!reader) return undefined;
	try {
		const value = reader.snapshot((db) => listGlobalProjects(db).some((project) => project.id === projectId) ? readSqliteWorkspace(db, { projectId, omitReviews: true }) : undefined);
		frame?.projectSnapshots.set(key, value); return value;
	} finally { reader.close(); }
}
/** A synchronous UI pass reads each workspace presentation, Work projection and catalog once. Nested
 * drawing/navigation helpers share those reads only until this pass ends; otherwise
 * dozens of ownership/title checks reopen SQLite while scrolling a single page.
 * Outside a UI pass every read is fresh. Repository writes and live authority checks
 * always use default, uncached inspection, never these presentation caches. */
let frame: { snapshots: Map<string, Workspace | undefined>; works: Map<string, WorkView>; catalogs: Map<string, Entry[]>; readCards: Map<string, string[]>; projectSnapshots: Map<string, Workspace | undefined>; projectCatalogs: Map<string, Entry[]> } | undefined;
export function painting<T>(paint: () => T): T {
	if (frame) return paint();
	frame = { snapshots: new Map(), works: new Map(), catalogs: new Map(), readCards: new Map(), projectSnapshots: new Map(), projectCatalogs: new Map() };
	try { return paint(); } finally { frame = undefined; }
}
export const snapshot = (cwd: string): Workspace | undefined => {
	if (!frame) return repository(cwd).inspect({ presentation: true });
	if (!frame.snapshots.has(cwd)) frame.snapshots.set(cwd, repository(cwd).inspect({ presentation: true }));
	return frame.snapshots.get(cwd);
};
/** A cheap freshness key for the library under Pi's prompt or dialog; never execution authority. */
export const catalogStamp = (cwd: string) => repository(cwd).catalogStamp();
export function entries(cwd: string): Entry[] {
	if (!frame) return readEntries(cwd);
	if (!frame.catalogs.has(cwd)) frame.catalogs.set(cwd, readEntries(cwd));
	return frame.catalogs.get(cwd)!;
}
function readEntries(cwd: string): Entry[] {
	const reader = readerFor(cwd); if (!reader) return [];
	try { return reader.snapshot((db) => {
		const location = activeProject(cwd), result: Entry[] = [];
		if (location) assertGlobalProject(db, location.projectId, location.project, true);
		for (const kind of ["plan", "work"] as const) {
			let after: string | undefined;
			do { const page = catalogPage(db, kind, { after, limit: 200, projectId: location?.projectId }); result.push(...page.items); after = page.next; } while (after !== undefined);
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
const savedTalk = (cwd: string, planId: string, task?: string): PlanTalk[] => pages(cwd, (db, after) => planTalkPage(db, planId, task, { after, limit: 200, projectId: activeProject(cwd)?.projectId }));
/** A Plan's saved discussion; `task` picks one task's, undefined the whole Plan's. Drafting notices beside it are not discussion. */
export const planTalk = (cwd: string, planId: string, task?: string): PlanTalk[] => savedTalk(cwd, planId, task).filter((entry) => !entry.notice);
/** Index each immutable presentation's discussion once. Another writer's append produces a new array;
 * unchanged frames need neither a separate database read nor a scan through the Plan's history. */
const noticeIndex = new WeakMap<PlanTalk[], Map<string | undefined, PlanTalk>>();
export function planNotice(cwd: string, planId: string, task?: string) {
	const talk = snapshot(cwd)?.talk?.[planId]; if (!talk) return;
	let byTask = noticeIndex.get(talk);
	if (!byTask) {
		byTask = new Map();
		for (const entry of talk) if (entry.notice) byTask.set(entry.task, entry);
		noticeIndex.set(talk, byTask);
	}
	const latest = byTask.get(task);
	return latest?.notice && latest.notice.reason !== "cleared" ? { ...latest.notice, id: latest.id, time: latest.time } : undefined;
}
/** Load only the selected Work/context's review snapshots, never as execution authority. */
export function reviewsFor(cwd: string, workId: string, contextId: string, projectId = activeProject(cwd)?.projectId) {
	const reader = readerFor(cwd); if (!reader) return [];
	try {
		return reader.snapshot((db) => {
			const owner = { workId, contextId }, reviews = []; let after: number | undefined;
			do {
				const page = reviewPage(db, owner, { after, limit: 200, projectId });
				for (const id of page.items) { const review = readReview(db, owner, id, projectId); if (!review) throw new InvalidWorkspace("missing SQLite review payload."); reviews.push(review); }
				after = page.next;
			} while (after !== undefined);
			return reviews;
		});
	} finally { reader.close(); }
}
/** Cards the user has read in a Work (lesson and Work cards alike). */
export function readCards(cwd: string, workId: string): Set<string> {
	const key = JSON.stringify([cwd, workId]);
	let items = frame?.readCards.get(key);
	if (!items) {
		items = pages(cwd, (db, after) => readCardsPage(db, workId, { after, limit: 200, projectId: activeProject(cwd)?.projectId }));
		frame?.readCards.set(key, items);
	}
	// Callers may add local markers; those must not affect another reader in this frame.
	return new Set(items);
}
/** Read another project's saved card markers without adopting or changing that project. */
export function projectReadCards(cwd: string, projectId: string, workId: string): Set<string> {
	const active = activeProject(cwd), reader = active && openGlobalWorkspaceReader(active.agentDirectory);
	if (!reader) return new Set();
	try { return reader.snapshot((db) => {
		const items = new Set<string>(); let after: number | undefined;
		do { const page = readCardsPage(db, workId, { after, limit: 200, projectId }); for (const id of page.items) items.add(id); after = page.next; } while (after !== undefined);
		return items;
	}); } finally { reader.close(); }
}
export const planRecord = (cwd: string, id: string): PlanRecord => { const plan = snapshot(cwd)?.plans[planIdOf(cwd, id)]; if (!plan) throw new Error("Broken live Plan reference."); return plan; };
export const workRecord = (cwd: string, id: string): WorkRecord => { const work = snapshot(cwd)?.works[id]; if (!work) throw new Error("The owning Work no longer exists."); return work; };
export const planFile = (cwd: string, _id?: string) => repository(cwd).stateFile;
export const workFileOf = planFile;
export const planMarkdown = (cwd: string, id: string) => {
	const project = activeProject(cwd);
	return join(repository(cwd).dir, "exports", ...(project ? ["projects", project.projectId] : []), "plans", `${planIdOf(cwd, id)}.md`);
};
export function loadPlan(cwd: string, id: string): Plan { const plan = planRecord(cwd, id); return { version: 1, title: plan.title, goal: plan.goal, created: plan.created, revision: plan.revision, ...(plan.closed ? { closed: true } : {}), ...(plan.initialOutline ? { initialOutline: plan.initialOutline } : {}), tasks: structuredClone(plan.tasks) }; }
/** Shared task-source projection. Local outlines are not Plans and carry no canonical approval. */
export function presentationTasks(state: Workspace, id: string): Plan {
	const work = state.works[id], plan = state.plans[work?.planId ?? id];
	if (!work || work.planId) {
		if (!plan) throw new Error("Broken live Plan reference.");
		return { version: 1, title: plan.title, goal: plan.goal, created: plan.created, revision: plan.revision, ...(plan.closed ? { closed: true } : {}), ...(plan.initialOutline ? { initialOutline: plan.initialOutline } : {}), tasks: structuredClone(plan.tasks) };
	}
	return { version: 1, title: work.title, goal: work.intent ?? work.learningGoals.filter((goal) => goal.status === "active").map((goal) => goal.text).join("; "),
		created: work.created, revision: work.revision, tasks: (work.outline ?? []).map((task) => ({ ...structuredClone(task), questions: [] })) };
}
export function loadTasks(cwd: string, id: string): Plan {
	const state = snapshot(cwd); if (!state) throw new Error("The owning Work no longer exists.");
	return presentationTasks(state, id);
}
export const defaults = (cwd: string) => settingsOf(snapshot(cwd)?.defaults.profile ?? defaultProfile());
export function loadWork(cwd: string, id: string, contextId?: string): WorkView {
	const key = JSON.stringify([cwd, id, contextId]);
	if (frame?.works.has(key)) return frame.works.get(key)!;
	const state = snapshot(cwd), record = state?.plans[id] ? undefined : workRecord(cwd, id);
	const value = record ? projectWork(record, contextId, record.planId ? state?.plans[record.planId] : undefined) : emptyWork(defaults(cwd));
	frame?.works.set(key, value);
	return value;
}
