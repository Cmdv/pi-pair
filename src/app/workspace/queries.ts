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
import { listGlobalProjects, type GlobalProject } from "../../core/storage/global/catalog.ts";
import { planTalkPage, readCardsPage, readReview, reviewPage, type Page } from "../../core/storage/sqlite/read.ts";
import { catalogPage } from "../../core/storage/sqlite/catalog.ts";
import { readSqliteWorkspace } from "../../core/storage/sqlite/snapshot.ts";
import { activeProject, readerFor, repository } from "./connection.ts";
export { activeProject } from "./connection.ts";
export type { Entry } from "../../core/storage/catalog.ts";
export * from "../../core/work/presentation.ts";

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
export const defaults = (cwd: string) => settingsOf(snapshot(cwd)?.defaults.profile ?? defaultProfile());
export function loadWork(cwd: string, id: string, contextId?: string): WorkView {
	const state = snapshot(cwd); if (state?.plans[id]) return emptyWork(defaults(cwd)); // Read-only Plan presentation, never a default Work record.
	const record = workRecord(cwd, id), plan = record.planId ? state?.plans[record.planId] : undefined;
	return projectWork(record, contextId, plan);
}
