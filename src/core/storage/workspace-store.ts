/** Canonical workspace persistence. SQLite serializes writes; effects and cancellation stay session-local. */
import { randomUUID } from "node:crypto";
import { constants, closeSync, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync, type BigIntStats } from "node:fs";
import { WorkspaceLeaseError } from "./lease.ts";
export { WorkspaceLeaseError } from "./lease.ts";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { recordAnswers, submitAnswers, approved, markdown, taskHash, taskTitle, type Plan, type Task } from "../plans/plan.ts";
import { allocatedAdditions, checkAppend, validateAdditions, type AppendBatch } from "../plans/append.ts";
import type { Profile } from "../work/profile.ts";
import { codeChunk } from "../work/cards.ts";
import type { Snapshot } from "../learning/precheck.ts";
import { lessonsOf } from "../learning/lesson.ts";
import { checkLessonReadReceipt, type LessonPath, type LessonReadReceipt } from "../learning/lesson-model.ts";
import type { SavedReview } from "../work/reviews.ts";
import { contextPath, lessonReadKey, checkWorkspace, emptyWorkspace, fingerprint, nextRevision, type Focus, type Goal, type LocalContext, type Route, type PlanRecord, type PlanTalk, type ScopedEvidence, type ScopedHistory, type ScopedJourney, type ScopedCard, type WorkRecord, type Workspace } from "./model.ts";
import { openWorkspaceReader, openWorkspaceWriter, type WorkspaceSqliteWriter } from "./sqlite/connection.ts";
import { inspectSqliteWorkspace, readSqliteWorkspace } from "./sqlite/snapshot.ts";
import { publishSqliteWorkspace } from "./sqlite/publish.ts";
import { markSqliteRead, rememberSqlitePlan, rememberSqliteSession } from "./sqlite/append.ts";
import type { SessionOwner, SessionReference } from "./global/sessions.ts";
import { saveSqliteReview } from "./sqlite/review.ts";
import { appendSqliteMessages, saveSqliteLocal, type LocalPublished } from "./sqlite/history.ts";
import type { DatabaseSync } from "node:sqlite";
import type { RequestBinding } from "../work/lifecycle.ts";
import type { ProjectRoot } from "../projects/root.ts";
import { ProjectDirectory } from "../projects/directory.ts";
import { openGlobalWorkspaceReader, openGlobalWorkspaceWriter } from "./global/connection.ts";
import { publishGlobalWorkspace } from "./global/publish.ts";
import { assertGlobalProject } from "./global/project.ts";
import { importGlobalWorkspace } from "./global/import.ts";

// Display snapshots are never used for write or request authority. A database revision
// plus file identity/version keeps editor-only frames stable while detecting outside saves.
const presentationCache = new Map<string, { version: string; state: Workspace | undefined }>();
function freezePresentation<T>(value: T): T {
	if (value && typeof value === "object" && !Object.isFrozen(value)) {
		for (const child of Object.values(value)) freezePresentation(child);
		Object.freeze(value);
	}
	return value;
}
/** The presentation after a targeted local write: only the written rows change. Matches a fresh read of the same rows. */
function patchLocal(state: Workspace, change: LocalPublished): Workspace | undefined {
	const old = state.works[change.work.id]; if (!old) return undefined;
	const work: WorkRecord = { ...change.work, contexts: change.context ? { ...old.contexts, [change.context.id]: change.context } : old.contexts,
		history: [...old.history, ...change.history], cards: old.cards, evidence: { ...old.evidence, ...Object.fromEntries(change.evidence.map((item) => [item.id, item])) } };
	return { ...state, revision: change.to, works: { ...state.works, [work.id]: work } };
}
function presentationVersion(file: string): string {
	return ["", "-wal", "-shm", "-journal"].map((suffix) => {
		try { const s = lstatSync(file + suffix, { bigint: true }); return `${s.dev}:${s.ino}:${s.size}:${s.mtimeNs}:${s.ctimeNs}`; }
		catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return "missing"; throw error; }
	}).join("|");
}

export class StaleWorkspaceWrite extends Error {
	constructor(message = "The captured record changed; make a fresh explicit request.") { super(message); this.name = "StaleWorkspaceWrite"; }
}
export type PlanToken = { planId: string; revision: number };
export type WorkToken = { workId: string; revision: number };
export type LocalToken = { workId: string; authorityEpoch: number; contextId: string; plan?: PlanToken; path?: { id: string; revision: number } };
export type Commit<T> = { committed: true; workspaceId: string; revision: number; value: T; warnings: string[] };
export type PublishPoint = "before-temp" | "after-temp" | "before-replace" | "after-replace" | "projection";
export type EffectOwner = { workId: string; planId?: string; contextId?: string; cardIds?: string[] };
/** Shared only by a runtime and its guarded stores, never by project or process. */
export type WorkspaceCoordination = { queue: Promise<void>; effect?: EffectOwner & { id: string; drained: Promise<void> } };
export type StoreOptions = {
	coordination?: WorkspaceCoordination;
	/** Reuse the session's original directory identity in every guarded transaction. */
	directory?: ProjectDirectory;
	/** Synchronous fail-closed admission/publication check; no model/editor waits inside the queue. Runs at every connection step, so keep it cheap. */
	guard?: () => void;
	/** Database-held authority, checked once inside each write transaction before its change. */
	authority?: (db: DatabaseSync) => void;
	/** Explicit global backend; callers must resolve and bind the canonical project identity. */
	global?: { agentDirectory: string; projectId: string; project: ProjectRoot };
	/** Fault injection only. Production callers must not perform effects or waits here. */
	fault?: (point: PublishPoint) => void;
};

const identity = (stat: { dev: number | bigint; ino: number | bigint }) => `${stat.dev}:${stat.ino}`;
const clone = <T>(value: T): T => structuredClone(value);
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT";
function directory(path: string, create: boolean): boolean {
	try {
		const stat = lstatSync(path);
		if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`Unsafe workspace directory: ${path}`);
		return true;
	} catch (error) {
		if (!missing(error)) throw error;
		if (!create) return false;
		try { mkdirSync(path, { mode: 0o700 }); } catch (cause) { if ((cause as NodeJS.ErrnoException).code !== "EEXIST") throw cause; }
		return directory(path, false);
	}
}
function withRegular<T>(path: string, read: (fd: number, stat: BigIntStats) => T): T | undefined {
	let fd: number | undefined;
	try {
		const before = lstatSync(path, { bigint: true });
		if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1n) throw new Error(`Unsafe workspace file: ${path}`);
		fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
		const stat = fstatSync(fd, { bigint: true });
		if (!stat.isFile() || identity(stat) !== identity(before)) throw new Error(`Workspace file changed while opening: ${path}`);
		return read(fd, stat);
	} catch (error) { if (missing(error)) return undefined; throw error; }
	finally { if (fd !== undefined) closeSync(fd); }
}
const readRegular = (path: string) => withRegular(path, (fd) => readFileSync(fd, "utf8"));
function planMarkdown(plan: PlanRecord): string {
	return markdown({ version: 1, title: plan.title, goal: plan.goal, created: plan.created, revision: plan.revision, ...(plan.closed ? { closed: true } : {}), tasks: plan.tasks })
		.replace("from plan.json", "from workspace.sqlite");
}
function planAt(state: Workspace, token: PlanToken): PlanRecord {
	const plan = state.plans[token.planId];
	if (!plan || plan.revision !== token.revision) throw new StaleWorkspaceWrite("The captured Plan changed or was deleted; make a fresh explicit request.");
	return plan;
}
function workAt(state: Workspace, token: WorkToken): WorkRecord {
	const work = state.works[token.workId];
	if (!work || work.revision !== token.revision) throw new StaleWorkspaceWrite("The captured Work changed or was deleted; make a fresh explicit request.");
	return work;
}
function localAt(state: Workspace, token: LocalToken): WorkRecord {
	const work = state.works[token.workId];
	if (!work || work.authorityEpoch !== token.authorityEpoch || work.selectedContextId !== token.contextId || !work.contexts[token.contextId]) throw new StaleWorkspaceWrite("The captured Work/context authority changed; make a fresh explicit request.");
	if (token.plan) { planAt(state, token.plan); if (work.planId !== token.plan.planId) throw new StaleWorkspaceWrite("The Work's Plan link changed."); }
	if (work.contexts[token.contextId].binding.kind === "plan-task" && !token.plan) throw new StaleWorkspaceWrite("Task-local writes need their captured Plan revision.");
	const path = contextPath(work.contexts[token.contextId]);
	if (token.path && (path?.id !== token.path.id || path.revision !== token.path.revision)) throw new StaleWorkspaceWrite("The captured path changed; make a fresh explicit request.");
	return work;
}
function linkable(plan: PlanRecord) {
	if (plan.initialOutline === "drafting") throw new Error("Finish the initial task set before linking this Plan to Work.");
	if (plan.closed || !plan.tasks.length || !plan.tasks.every(approved)) throw new Error("Link requires an open, nonempty Plan with every task accepted.");
}
function changeEpoch(work: WorkRecord) { work.authorityEpoch = nextRevision(work.authorityEpoch); }
function onlyFields(value: object, allowed: string[]) {
	for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new Error(`Unsupported storage delta field: ${key}`);
}
/** Settlement may append source evidence, never revise the guidance or its recorded history. */
function assessedGuidance(cardId: string, snapshot: Snapshot, cards: WorkRecord["cards"], updates: LocalDelta["cards"]): boolean {
	const before = cards[cardId], change = updates?.find(({ value }) => value.id === cardId);
	if (!before || !change || change.expected !== fingerprint(before)) return false;
	const { revisions: prior, ...original } = before, { revisions: after, ...updated } = change.value;
	if (!after || !isDeepStrictEqual(original, updated)) return false;
	const revision = (value: typeof after[number]) => ({ text: value.text, path: value.path, start_line: value.start_line, end_line: value.end_line, code: value.code });
	const at = { text: before.text, path: before.path, start_line: before.start_line, end_line: before.end_line };
	if (prior) {
		if (after.length !== prior.length + 1 || !isDeepStrictEqual(after.slice(0, prior.length), prior)) return false;
	} else if (after.length < 1 || after.length > 2 || !isDeepStrictEqual(revision(after[0]), { ...at, code: before.code })) return false;
	const source = snapshot[before.path], chunk = codeChunk(before, source?.text == null ? null : Buffer.from(source.text), source?.digest ?? undefined);
	return isDeepStrictEqual(revision(after.at(-1)!), { ...at, code: chunk });
}
/** A new revision may teach/settle/continue, but may not rewrite already recorded teaching or results. */
function preservePath(previous: ScopedJourney, next: ScopedJourney, cards: WorkRecord["cards"], updates: LocalDelta["cards"]) {
	const preserve = (condition: boolean) => { if (!condition) throw new StaleWorkspaceWrite("Saved teaching, attempts and outcomes cannot be rewritten."); };
	preserve(next.position >= previous.position);
	for (const [index, step] of previous.steps.entries()) {
		if (index >= previous.position && !step.cards && !step.check && !step.code && !step.lessons) continue;
		// A missed question inserts a fresh step after it; everything already reached keeps its place.
		const after = index > previous.position ? next.steps.find((item) => item.id === step.id) : next.steps[index];
		// Read cards are improved in place (the learner keeps the result), never removed or reordered.
		preserve(!!after && after.id === step.id && after.title === step.title && after.expectation === step.expectation && (step.cards ?? []).every((card, i) => after.cards?.[i]?.id === card.id && after.cards[i].from === card.from));
		if (!after) continue;
		// Lessons keep their identity and order (an older step's one lesson included); their cards and arrivals only grow at the end.
		const lessons = lessonsOf(step), now = after.lessons ?? lessonsOf(after);
		if (step.lessons || after.lessons) preserve(lessons.every((lesson, i) => now[i]?.id === lesson.id && lesson.cards.every((id, j) => now[i].cards[j] === id)
			&& (lesson.arrived ?? []).every((id, j) => now[i].arrived?.[j] === id)));
		if (step.check) {
			const { attempt, continued, ...question } = step.check, current = after.check;
			preserve(!!current && isDeepStrictEqual(question, current && (({ attempt: _attempt, continued: _continued, ...rest }) => rest)(current)));
			preserve(!attempt || isDeepStrictEqual(attempt, current?.attempt)); preserve(!continued || !!current?.continued);
		}
		if (step.code) {
			preserve(step.code.card === after.code?.card && (!step.code.continued || !!after.code?.continued));
			for (const [index, attempt] of step.code.attempts.entries()) {
				const current = after.code?.attempts[index];
				preserve(!!current && (attempt.state !== "checking" ? isDeepStrictEqual(attempt, current) :
					attempt.id === current.id && (attempt.guidance === current.guidance || (current.state === "passed" || current.state === "failed") && assessedGuidance(step.code.card, attempt.snapshot, cards, updates)) && isDeepStrictEqual(attempt.snapshot, current.snapshot) && (!attempt.result || isDeepStrictEqual(attempt.result, current.result))));
			}
		}
	}
}
function preserveLessons(previous: LessonPath, next: LessonPath, cards: WorkRecord["cards"], updates: LocalDelta["cards"]) {
	const preserve = (condition: unknown) => { if (!condition) throw new StaleWorkspaceWrite("Saved lessons, attempts and outcomes cannot be rewritten."); };
	preserve(next.position >= previous.position);
	for (const [index, lesson] of previous.lessons.entries()) {
		if (index > previous.position && lesson.state === "untaught") continue;
		const after = next.lessons[index];
		preserve(after?.id === lesson.id && (lesson.state !== "taught" || after.state === "taught"));
		for (const [i, step] of lesson.steps.entries()) {
			const current = after.steps[i]; preserve(current?.id === step.id && current.kind === step.kind);
			if (step.kind === "question") {
				preserve(current.kind === "question"); if (current.kind !== "question") continue;
				const { attempt, ...key } = step.question, { attempt: now, ...nextKey } = current.question;
				preserve(isDeepStrictEqual(key, nextKey) && (!attempt || isDeepStrictEqual(attempt, now)));
			}
			if (step.kind === "try") {
				preserve(current.kind === "try"); if (current.kind !== "try") continue;
				const { attempts, ...key } = step.check, { attempts: now, ...nextKey } = current.check;
				preserve(isDeepStrictEqual(key, nextKey));
				for (const [j, attempt] of attempts.entries()) {
					const saved = now[j]; preserve(saved);
					preserve(attempt.state !== "checking" ? isDeepStrictEqual(attempt, saved) : attempt.id === saved.id && isDeepStrictEqual(attempt.snapshot, saved.snapshot)
						&& (attempt.guidance === saved.guidance || ["passed", "failed"].includes(saved.state) && assessedGuidance(step.check.card, attempt.snapshot, cards, updates))
						&& (!attempt.result || isDeepStrictEqual(attempt.result, saved.result)));
				}
			}
		}
	}
}
export type LocalDelta = {
	history?: ScopedHistory[];
	cards?: { value: ScopedCard; expected: string | null }[];
	evidence?: ScopedEvidence[];
	path?: ScopedJourney;
	lessonPath?: LessonPath;
	progress?: LocalContext["progress"];
	tracked?: WorkRecord["tracked"];
	sessionProvenance?: WorkRecord["sessionProvenance"];
};

/** Constructing/inspecting does not create directories, a lease or an empty envelope. */
export class WorkspaceStore {
	readonly root: string;
	readonly dir: string;
	readonly stateFile: string;
	readonly coordination: WorkspaceCoordination;
	readonly directory: ProjectDirectory;
	private storageIdentity?: string;
	private releasing = false;
	private readonly options: StoreOptions;
	constructor(root: string, options: StoreOptions = {}) {
		this.directory = options.directory ?? new ProjectDirectory(root);
		if (options.directory && root !== options.directory.root) throw new Error("Workspace root does not match its captured project directory.");
		this.root = this.directory.root;
		if (options.global && (options.global.project.root !== this.root || realpathSync(options.global.agentDirectory) !== options.global.agentDirectory || !/^[a-zA-Z0-9_-]+$/.test(options.global.projectId))) throw new Error("Global workspace requires canonical directories and a safe project identity.");
		this.dir = options.global ? join(options.global.agentDirectory, "pi-pair") : join(this.root, ".pi", "pi-pair");
		this.stateFile = join(this.dir, "workspace.sqlite"); this.options = options;
		this.coordination = options.coordination ?? { queue: Promise.resolve() };
	}
	private directories(create: boolean): boolean {
		this.directory.verify();
		if (this.options.global && realpathSync(this.options.global.agentDirectory) !== this.options.global.agentDirectory) throw new Error("Canonical agent directory changed.");
		for (const path of this.options.global ? [this.dir] : [join(this.root, ".pi"), this.dir]) if (!directory(path, create)) return false;
		return true;
	}
	/** Full validated inspection is a cold path; it never supplies cached execution authority. */
	inspect(options?: { presentation: true }): Workspace | undefined {
		if (!this.directories(false)) return undefined;
		const global = this.options.global, reader = global ? openGlobalWorkspaceReader(global.agentDirectory) : openWorkspaceReader(this.root); if (!reader) return undefined;
		try {
			if (!options?.presentation) return global ? reader.snapshot((db) => { assertGlobalProject(db, global.projectId, global.project, true); return readSqliteWorkspace(db, { projectId: global.projectId }); }) : inspectSqliteWorkspace(reader);
			return reader.snapshot((db) => {
				if (global) assertGlobalProject(db, global.projectId, global.project, true);
				const row = global ? db.prepare("SELECT id, revision FROM workspace WHERE project_id = ?").get(global.projectId) : db.prepare("SELECT id, revision FROM workspace WHERE singleton = 1").get();
				const version = `${presentationVersion(this.stateFile)}:${JSON.stringify(row ?? null)}`, cacheKey = this.presentationKey();
				const cached = presentationCache.get(cacheKey); if (cached?.version === version) return cached.state;
				const state = freezePresentation(readSqliteWorkspace(db, { omitReviews: true, projectId: global?.projectId }));
				presentationCache.set(cacheKey, { version, state }); return state;
			});
		} finally { reader.close(); }
	}
	private presentationKey() { return `${this.dir}:${this.options.global?.projectId ?? this.root}`; }
	/**
	 * After this store's own commit from revision `from` to `to`, advance a presentation snapshot
	 * that was current before it instead of re-reading every row. Each write revises the project
	 * workspace, so a matching revision before and after means no other writer touched these rows.
	 */
	private advancePresentation(from: number, to: number, next: (state: Workspace) => Workspace | undefined) {
		const key = this.presentationKey(), cached = presentationCache.get(key), global = this.options.global;
		if (!cached?.state || cached.state.revision !== from) return;
		try {
			const version = presentationVersion(this.stateFile), reader = global ? openGlobalWorkspaceReader(global.agentDirectory) : openWorkspaceReader(this.root); if (!reader) return;
			try {
				reader.snapshot((db) => {
					const row = global ? db.prepare("SELECT id, revision FROM workspace WHERE project_id = ?").get(global.projectId) : db.prepare("SELECT id, revision FROM workspace WHERE singleton = 1").get();
					const state = row?.id === cached.state!.id && row.revision === to ? next(cached.state!) : undefined;
					if (state) presentationCache.set(key, { version: `${version}:${JSON.stringify(row)}`, state: freezePresentation(state) });
				});
			} finally { reader.close(); }
		} catch { /* The next inspection simply reads afresh. */ }
	}
	/**
	 * Inside a transaction: the cached presentation if the database file is untouched since it was
	 * read or advanced, which equals a fresh read without reviews. Frozen; clone before changing it.
	 */
	private unchangedPresentation(db: DatabaseSync): Workspace | undefined {
		const global = this.options.global, cached = presentationCache.get(this.presentationKey()); if (!cached?.state) return undefined;
		const row = global ? db.prepare("SELECT id, revision FROM workspace WHERE project_id = ?").get(global.projectId) : db.prepare("SELECT id, revision FROM workspace WHERE singleton = 1").get();
		return cached.version === `${presentationVersion(this.stateFile)}:${JSON.stringify(row ?? null)}` ? cached.state : undefined;
	}
	/** Bind this store to the current storage directory without reserving the project. */
	acquire(): void {
		if (this.releasing) throw new WorkspaceLeaseError("This workspace store is closing.");
		if (this.storageIdentity) { this.assertActive(); return; }
		this.directories(true); this.storageIdentity = identity(lstatSync(this.dir));
	}
	private assertActive(): WorkspaceCoordination {
		if (!this.storageIdentity) throw new WorkspaceLeaseError("Acquire the workspace store before a mutable request or source effect.");
		if (!this.directories(false) || identity(lstatSync(this.dir)) !== this.storageIdentity) throw new WorkspaceLeaseError("Workspace storage target changed; writer authority was lost.");
		return this.coordination;
	}
	/** Call only after this runtime has cancelled and drained its own requests/effects. */
	async release(): Promise<void> {
		if (!this.storageIdentity) return;
		this.releasing = true; await this.coordination.queue; this.storageIdentity = undefined;
	}
	/** Only tiny synchronous validation/registration runs here; never hold this queue across an external wait. */
	coordinate<T>(check: (state: Workspace | undefined) => T): Promise<T> {
		if (this.releasing) return Promise.reject(new WorkspaceLeaseError("This workspace store is closing."));
		const coordination = this.assertActive();
		const pending = coordination.queue.then(() => { this.assertActive(); this.options.guard?.(); return check(this.inspect()); });
		coordination.queue = pending.then(() => undefined, () => undefined); return pending;
	}
	/** Copy a validated local snapshot into an empty global project; never replace existing global records. */
	async importLocal(source: WorkspaceStore): Promise<{ imported: boolean; warnings: string[] }> {
		const global = this.options.global;
		if (!global || source.options.global || source.root !== this.root || source === this) throw new Error("Import requires the same project in a local and a global store.");
		const sourceGuard = () => {
			source.assertActive();
			if (source.hasEffect()) throw new WorkspaceLeaseError("Stop and drain this session before importing its workspace.");
		};
		sourceGuard();
		const snapshot = await source.coordinate((state) => { sourceGuard(); return state && clone(state); });
		if (!snapshot) return { imported: false, warnings: [] };
		const lease = this.assertActive();
		const pending = lease.queue.then(() => {
			const guard = () => {
				this.assertActive(); this.options.guard?.(); sourceGuard();
				if (!isDeepStrictEqual(source.inspect(), snapshot)) throw new StaleWorkspaceWrite("The local workspace changed during import; nothing was copied.");
			};
			guard();
			const writer = openGlobalWorkspaceWriter(global.agentDirectory, guard, () => this.assertActive());
			let result: { imported: boolean; warnings: string[] };
			try {
				const receipt = writer.write((db) => {
					assertGlobalProject(db, global.projectId, global.project, true);
					if (readSqliteWorkspace(db, { projectId: global.projectId })) return false;
					importGlobalWorkspace(db, global.projectId, global.project, snapshot);
					return true;
				});
				result = { imported: receipt.value, warnings: receipt.warnings };
			} catch (error) {
				try { writer.close(); } catch (close) { throw new AggregateError([error, close], "Import cleanup failed; inspect before retrying."); }
				throw error;
			}
			try { writer.close(); } catch (error) { result.warnings.push(`Committed; database close failed: ${(error as Error).message}`); }
			return result;
		});
		lease.queue = pending.then(() => undefined, () => undefined);
		return pending;
	}
	/**
	 * Track this session's effect outside its queue. Other sessions can continue independently.
	 * `check` reads only the authority it needs; it runs in the queue and again just before `execute`.
	 */
	async sourceEffect<T>(owner: EffectOwner, check: () => void, execute: () => Promise<T>): Promise<T> {
		const lease = this.assertActive(), id = randomUUID(); let drained!: () => void;
		const done = new Promise<void>((resolve) => { drained = resolve; });
		if (this.releasing) throw new WorkspaceLeaseError("This workspace store is closing.");
		const registered = lease.queue.then(() => {
			this.assertActive(); this.options.guard?.(); check();
			if (lease.effect) throw new WorkspaceLeaseError("A guarded source mutation is executing. Stop and drain it, then make a fresh request.");
			lease.effect = { ...owner, id, drained: done };
		});
		lease.queue = registered.then(() => undefined, () => undefined); await registered;
		try { this.assertActive(); check(); return await execute(); }
		finally { if (lease.effect?.id === id) delete lease.effect; drained(); }
	}
	hasEffect(workId?: string, planId?: string): boolean { const effect = this.coordination.effect; return !!effect && (!workId || effect.workId === workId) && (!planId || effect.planId === planId); }
	async drainEffects(): Promise<void> { await this.coordination.effect?.drained; }
	private checkEffect(before: Workspace | undefined, state: Workspace) {
		const effect = this.coordination.effect; if (!effect) return;
		const old = before?.works[effect.workId], work = state.works[effect.workId];
		const planChanged = effect.planId && !isDeepStrictEqual(before?.plans[effect.planId], state.plans[effect.planId]);
		const localChanged = effect.contextId && !isDeepStrictEqual(contextPath(old?.contexts[effect.contextId]), contextPath(work?.contexts[effect.contextId])) || effect.cardIds?.some((id) => !isDeepStrictEqual(old?.cards[id], work?.cards[id]));
		if (planChanged || localChanged || old && (!work || old.authorityEpoch !== work.authorityEpoch)) throw new WorkspaceLeaseError("This control affects an executing source effect. Stop and drain it, then make a fresh control action; nothing was saved.");
	}
	private mutate<T>(delta: (state: Workspace) => T): Promise<Commit<T>> {
		if (this.releasing) return Promise.reject(new WorkspaceLeaseError("This workspace store is closing."));
		let lease: WorkspaceCoordination; try { lease = this.assertActive(); } catch (error) { return Promise.reject(error); }
		const pending = lease.queue.then(() => {
			this.assertActive(); this.options.guard?.();
			let before: Workspace | undefined, state: Workspace | undefined, value: T;
			const guard = () => { this.assertActive(); this.options.guard?.(); if (state) this.checkEffect(before, state); }, global = this.options.global;
			const writer = global ? openGlobalWorkspaceWriter(global.agentDirectory, guard, () => this.assertActive(), this.options.authority) : openWorkspaceWriter(this.root, guard, () => this.assertActive(), this.options.authority);
			let warnings: string[];
			try {
				const receipt = writer.write((db) => {
					// Read and apply the delta under BEGIN IMMEDIATE. Unrelated writers must not
					// cause whole-project stale failures; captured record tokens still must match.
					if (global) assertGlobalProject(db, global.projectId, global.project, true);
					before = this.unchangedPresentation(db) ?? readSqliteWorkspace(db, { omitReviews: true, projectId: global?.projectId });
					state = clone(before ?? emptyWorkspace()); value = delta(state);
					for (const [id, plan] of Object.entries(state.plans)) {
						const old = before?.plans[id];
						if (!old) plan.revision = 1;
						else if (!isDeepStrictEqual(old, plan)) {
							// First-use bookkeeping belongs to the linked Work, not the Plan's activity date.
							const contentChanged = !isDeepStrictEqual({ ...old, usedAt: undefined }, { ...plan, usedAt: undefined });
							plan.revision = nextRevision(old.revision);
							if (contentChanged) plan.changed = new Date().toISOString();
						}
					}
					for (const [id, work] of Object.entries(state.works)) {
						const old = before?.works[id];
						if (!old) work.revision = 1;
						else if (!isDeepStrictEqual(old, work)) { work.revision = nextRevision(old.revision); work.changed = new Date().toISOString(); }
					}
					state.revision = nextRevision(before?.revision ?? 0); checkWorkspace(state); this.checkEffect(before, state);
					this.options.fault?.("before-temp");
					// `before` was read in this same write transaction, so publication need not read it again.
					if (global) publishGlobalWorkspace(db, global.projectId, global.project, before, state, { preserveReviews: true, current: true });
					else publishSqliteWorkspace(db, before, state, { preserveReviews: true, current: true });
					this.options.fault?.("after-temp"); this.options.fault?.("before-replace");
				});
				warnings = receipt.warnings;
			} catch (error) {
				try { writer.close(); } catch (close) { throw new AggregateError([error, close], "Workspace connection cleanup failed; inspect before retrying."); }
				throw error;
			}
			try { writer.close(); } catch (error) { warnings.push(`Committed; database close failed: ${(error as Error).message}`); }

			try { this.options.fault?.("after-replace"); } catch (error) { warnings.push(`Committed; post-publication notification failed: ${(error as Error).message}`); }
			try { this.options.fault?.("projection"); this.project(before, state!, warnings); } catch (error) { warnings.push(`Committed; generated Markdown not refreshed: ${(error as Error).message}`); }
			const result = { committed: true as const, workspaceId: state!.id, revision: state!.revision, value: clone(value!), warnings };
			// Publication verified that a fresh read equals `state`; nothing else holds it now.
			if (before) this.advancePresentation(before.revision, state!.revision, () => state);
			return result;
		});
		lease.queue = pending.then(() => undefined, () => undefined);
		return pending;
	}
	private project(before: Workspace | undefined, state: Workspace, warnings: string[]) {
		const ids = new Set([...Object.keys(before?.plans ?? {}), ...Object.keys(state.plans)]);
		for (const id of ids) {
			const old = before?.plans[id], plan = state.plans[id];
			if (isDeepStrictEqual(old, plan)) continue;
			try {
				this.assertActive();
				const exports = join(this.dir, "exports"); directory(exports, true);
				const projects = this.options.global ? join(exports, "projects") : exports; if (this.options.global) directory(projects, true);
				const owned = this.options.global ? join(projects, this.options.global.projectId) : exports; if (this.options.global) directory(owned, true);
				const plans = join(owned, "plans"); directory(plans, true);
				const file = join(plans, `${id}.md`), current = readRegular(file), previous = old && planMarkdown(old), next = plan && planMarkdown(plan);
				if (current === next) continue;
				if (current !== undefined && current !== previous) { warnings.push(`Committed; dirty generated Markdown left unchanged: ${file}`); continue; }
				if (!plan) { if (current !== undefined) unlinkSync(file); continue; }
				const temporary = join(plans, `.${id}-${randomUUID()}.tmp`);
				let fd: number | undefined;
				try {
					fd = openSync(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
					writeFileSync(fd, next!); closeSync(fd); fd = undefined;
					this.assertActive(); directory(exports, false); directory(plans, false);
					if (readRegular(file) !== current) throw new Error("Generated Markdown changed before replacement.");
					renameSync(temporary, file);
				} finally { if (fd !== undefined) closeSync(fd); try { unlinkSync(temporary); } catch { /* disposable projection */ } }
			} catch (error) { warnings.push(`Committed; generated Markdown not refreshed for ${id}: ${(error as Error).message}`); }
		}
	}
	createPlan(input: { title: string; goal: string; tasks?: Task[]; initialOutline?: Plan["initialOutline"] }): Promise<Commit<PlanRecord>> {
		const frozen = clone(input);
		return this.mutate((state) => {
			const tasks = frozen.tasks ?? [], max = Math.max(0, ...tasks.map((task) => Number(task.id)));
			for (const task of tasks) task.name = taskTitle(task.name);
			if (frozen.initialOutline === "ready" && (!tasks.length || tasks.some((task) => !task.text.trim()))) throw new Error("Save every initial task draft before marking the set ready.");
			const plan: PlanRecord = { id: randomUUID(), revision: 0, created: new Date().toISOString(), title: frozen.title, goal: frozen.goal, closed: false, nextTaskId: nextRevision(max), tasks, ...(frozen.initialOutline ? { initialOutline: frozen.initialOutline } : {}) };
			state.plans[plan.id] = plan; return plan;
		});
	}
	createWork(input: { title: string; intent?: string; profile?: Profile; learningGoals?: Goal[]; plan?: PlanToken }): Promise<Commit<WorkRecord>> {
		const frozen = clone(input);
		return this.mutate((state) => {
			const plan = frozen.plan ? planAt(state, frozen.plan) : undefined; if (plan) linkable(plan);
			if (plan && Object.values(state.works).some((work) => work.planId === plan.id && work.title.trim().toLowerCase() === frozen.title.trim().toLowerCase())) throw new Error("A Work from this Plan already uses that name.");
			const id = randomUUID(), contextId = randomUUID();
			const work: WorkRecord = { id, revision: 0, authorityEpoch: 0, title: frozen.title, ...(frozen.intent !== undefined ? { intent: frozen.intent } : {}), created: new Date().toISOString(), status: "open",
				...(plan ? { planId: plan.id } : {}), profile: frozen.profile ?? clone(state.defaults.profile), learningGoals: frozen.learningGoals ?? [], selectedContextId: contextId,
				contexts: { [contextId]: { id: contextId, binding: { kind: "work" }, participates: false, progress: "idle", targets: [] } }, history: [], cards: {}, evidence: {}, tracked: {}, sessionProvenance: [] };
			if (plan && !plan.usedAt) plan.usedAt = work.created;
			state.works[id] = work; return work;
		});
	}
	updateDefaults(revision: number, profile: Profile): Promise<Commit<Workspace["defaults"]>> {
		const frozen = clone(profile);
		return this.mutate((state) => {
			if (state.defaults.revision !== revision) throw new StaleWorkspaceWrite("Defaults changed; reopen the draft.");
			if (!isDeepStrictEqual(state.defaults.profile, frozen)) state.defaults = { revision: nextRevision(revision), profile: frozen };
			return state.defaults;
		});
	}
	/** Only finalized, impact-bound batches enter this narrow delta; there is no whole-Plan replacement. */
	appendPlan(batch: AppendBatch): Promise<Commit<PlanRecord>> {
		const frozen = clone(batch); validateAdditions({ tasks: frozen.tasks, ...(frozen.before ? { before: frozen.before } : {}) });
		return this.mutate((state) => {
			checkAppend(state, frozen);
			const plan = state.plans[frozen.planId], additions = allocatedAdditions(frozen.tasks, plan.nextTaskId);
			const position = frozen.before ? plan.tasks.findIndex((task) => task.id === frozen.before) : plan.tasks.length;
			if (position < 0) throw new Error("The chosen insertion task is no longer in this Plan. Make a fresh addition request.");
			plan.tasks.splice(position, 0, ...additions.tasks); plan.nextTaskId = additions.nextTaskId; plan.closed = false;
			return plan;
		});
	}
	/** The user's own answers to one task's questions, new or changed. Only this path may replace a recorded answer:
	 * definition edits (and so model writes) still cannot. Everything else about the task stays as it is. */
	answerPlanQuestions(token: PlanToken, taskId: string, answers: Readonly<Record<string, string>>): Promise<Commit<PlanRecord>> {
		const captured = clone(token), frozen = clone(answers);
		return this.mutate((state) => {
			const plan = planAt(state, captured);
			if (plan.closed) throw new Error("Reopen the Plan before answering its questions.");
			if (plan.initialOutline === "drafting") throw new Error("Initial tasks cannot be approved or answered before the set is ready.");
			plan.tasks = recordAnswers(plan, taskId, frozen).tasks; return plan;
		});
	}
	/** Acknowledge a delivered answer request, never merely opening or cancelling the session chooser. */
	submitPlanAnswers(token: PlanToken, taskId: string, answers: Readonly<Record<string, string>>): Promise<Commit<PlanRecord>> {
		const captured = clone(token), frozen = clone(answers);
		return this.mutate((state) => {
			const plan = planAt(state, captured);
			if (plan.closed) throw new Error("Reopen the Plan before submitting its answers.");
			plan.tasks = submitAnswers(plan, taskId, frozen).tasks; return plan;
		});
	}
	/** A bounded order-only delta keeps task objects, IDs, answers and approvals intact. */
	reorderPlan(token: PlanToken, ids: readonly string[]): Promise<Commit<PlanRecord>> {
		const captured = clone(token), order = clone(ids);
		return this.mutate((state) => {
			const plan = planAt(state, captured);
			if (plan.closed) throw new Error("Reopen the Plan before changing its task order.");
			if (plan.initialOutline === "drafting") throw new Error("Finish the initial task set before changing its order.");
			if (order.length !== plan.tasks.length || new Set(order).size !== order.length || !order.every((id) => plan.tasks.some((task) => task.id === id))) throw new Error("A reorder must include every existing task ID exactly once.");
			const byId = new Map(plan.tasks.map((task) => [task.id, task]));
			plan.tasks = order.map((id) => byId.get(id)!); return plan;
		});
	}
	/** Definition edits for open Plans, including shared Plans. Additions/order have separate guarded flows. */
	editPlan(token: PlanToken, changes: { title?: string; goal?: string; tasks?: Task[]; initialOutline?: Plan["initialOutline"] }): Promise<Commit<PlanRecord>> {
		const captured = clone(token), frozen = clone(changes);
		return this.mutate((state) => {
			onlyFields(frozen, ["title", "goal", "tasks", "initialOutline"]);
			const plan = planAt(state, captured);
			if (frozen.initialOutline === "drafting" && plan.initialOutline !== "drafting") throw new Error("The initial task set cannot return to drafting.");
			if (plan.initialOutline === "drafting" && frozen.initialOutline === "ready" && (!(frozen.tasks ?? plan.tasks).length || (frozen.tasks ?? plan.tasks).some((task) => !task.text.trim()))) throw new Error("Save every initial task draft before marking the set ready.");
			if (plan.initialOutline === "drafting" && frozen.tasks?.some((task) => task.approved || task.questions.some((question) => question.answer !== undefined))) throw new Error("Initial tasks cannot be approved or answered before the set is ready.");
			if (plan.closed && (frozen.goal !== undefined && frozen.goal !== plan.goal || frozen.tasks !== undefined && !isDeepStrictEqual(frozen.tasks, plan.tasks))) throw new Error("Reopen the Plan before editing its definitions.");
			if (plan.usedAt && frozen.tasks) {
				if (frozen.tasks.length !== plan.tasks.length || frozen.tasks.some((task, i) => task.id !== plan.tasks[i].id)) throw new Error("Shared Plan task IDs and order must stay fixed; additions use the guarded append operation.");
				for (const [i, task] of frozen.tasks.entries()) {
					const old = plan.tasks[i];
					if (task.approved !== old.approved) {
						const { approved: _before, fresh: _oldFresh, added: _oldAdded, ...oldBody } = old;
						const { approved: _after, fresh: _newFresh, added: _newAdded, ...newBody } = task;
						if (!task.approved || !approved(task) || !isDeepStrictEqual(oldBody, newBody)) throw new Error(`Task ${old.id} acceptance cannot be rewritten by a definition edit.`);
					}
				}
			}
			if (frozen.tasks) {
				for (const task of frozen.tasks) {
					const old = plan.tasks.find((item) => item.id === task.id);
					if (task.name !== old?.name) task.name = taskTitle(task.name);
				}
				for (const old of plan.tasks) {
					const task = frozen.tasks.find((task) => task.id === old.id);
					if (!isDeepStrictEqual(task?.pendingAnswers, old.pendingAnswers)) throw new Error("Answer submission state cannot be overwritten by a definition edit.");
					for (const question of old.questions.filter((question) => question.answer !== undefined)) if (!task?.questions.some((next) => isDeepStrictEqual(next, question))) throw new Error("Recorded user answers cannot be overwritten.");
				}
				for (const task of frozen.tasks) if (!plan.tasks.some((old) => old.id === task.id)) {
					if (task.pendingAnswers) throw new Error("New draft tasks cannot introduce answer submission state.");
					if (Number(task.id) < plan.nextTaskId) throw new Error("Task IDs are never reused.");
				}
				plan.nextTaskId = Math.max(plan.nextTaskId, nextRevision(Math.max(0, ...frozen.tasks.map((task) => Number(task.id)))));
			}
			Object.assign(plan, frozen); return plan;
		});
	}
	setPlanClosed(token: PlanToken, closed: boolean): Promise<Commit<PlanRecord>> {
		const captured = clone(token); return this.mutate((state) => { const plan = planAt(state, captured); plan.closed = closed; return plan; });
	}
	/** One explicit decision closes only the selected linked Works and optionally the Plan. All captured revisions commit together. */
	closeLinked(token: PlanToken, selected: readonly WorkToken[], closePlan: boolean): Promise<Commit<PlanRecord>> {
		const captured = clone(token), works = clone(selected);
		return this.mutate((state) => {
			const plan = planAt(state, captured);
			if (new Set(works.map((work) => work.workId)).size !== works.length) throw new Error("Select each linked Work only once.");
			const chosen = works.map((token) => workAt(state, token));
			if (chosen.some((work) => work.planId !== plan.id)) throw new Error("A selected Work is no longer linked to this Plan. Review a fresh choice.");
			if (closePlan) plan.closed = true;
			for (const work of chosen) if (work.status !== "finished") { work.status = "finished"; changeEpoch(work); }
			return plan;
		});
	}
	updateWork(token: WorkToken, changes: Partial<Pick<WorkRecord, "title" | "intent" | "profile" | "status" | "learningGoals" | "selectedContextId">>): Promise<Commit<WorkRecord>> {
		const captured = clone(token), frozen = clone(changes);
		return this.mutate((state) => {
			onlyFields(frozen, ["title", "intent", "profile", "status", "learningGoals", "selectedContextId"]);
			const work = workAt(state, captured);
			if (Object.entries(frozen).some(([key, value]) => key !== "title" && !isDeepStrictEqual(work[key as keyof WorkRecord], value))) changeEpoch(work);
			Object.assign(work, frozen);
			if (Object.hasOwn(frozen, "intent") && !frozen.intent?.trim()) delete work.intent;
			return work;
		});
	}
	selectTask(token: WorkToken, planToken: PlanToken | undefined, taskId: string): Promise<Commit<WorkRecord>> {
		const captured = clone(token), capturedPlan = planToken && clone(planToken);
		return this.mutate((state) => {
			const work = workAt(state, captured), plan = capturedPlan ? planAt(state, capturedPlan) : undefined;
			if (work.planId ? work.planId !== plan?.id || !plan.tasks.some((task) => task.id === taskId) : !work.outline?.some((task) => task.id === taskId)) throw new Error("Select a task of this Work's current task source.");
			let context = Object.values(work.contexts).find((context) => (context.binding.kind === "plan-task" || context.binding.kind === "work-task") && context.binding.taskId === taskId);
			if (!context) { const id = randomUUID(); context = { id, binding: plan ? { kind: "plan-task", planId: plan.id, taskId } : { kind: "work-task", taskId }, participates: false, progress: "idle", targets: [] }; work.contexts[id] = context; }
			if (work.selectedContextId !== context.id) { work.selectedContextId = context.id; changeEpoch(work); } return work;
		});
	}
	/** Completion belongs to one Work, never its Plan, another Work or a report outcome. */
	setWorkTaskDone(token: WorkToken, taskId: string, done: boolean): Promise<Commit<WorkRecord>> {
		const captured = clone(token);
		return this.mutate((state) => {
			const work = workAt(state, captured), plan = work.planId ? state.plans[work.planId] : undefined;
			const task = (plan?.tasks ?? work.outline)?.find((task) => task.id === taskId);
			if (!task) throw new Error("Choose a task from this Work's current task source.");
			if (work.status !== "open") throw new Error("Reopen Work before changing task completion.");
			if (done && plan && !approved(plan.tasks.find((task) => task.id === taskId)!)) throw new Error("Accept this task in the Plan before completing it in this Work.");
			const completed = new Set(work.completedTasks);
			if (completed.has(taskId) === done) return work;
			if (done) completed.add(taskId); else completed.delete(taskId);
			if (completed.size) work.completedTasks = [...completed]; else delete work.completedTasks;
			// Old requests in this Work cannot revive after complete/reopen; sibling bindings stay valid.
			changeEpoch(work); return work;
		});
	}
	/** A proposed route is only a draft: it changes no goal, context or authority until the user accepts it. */
	draftRoute(workId: string, draft: Omit<Route, "status" | "planRevision">): Promise<Commit<WorkRecord>> {
		const frozen = clone(draft);
		return this.mutate((state) => {
			const work = state.works[workId], plan = work?.planId ? state.plans[work.planId] : undefined;
			if (!work || !work.profile.learning.enabled) throw new Error("A learning route needs this Work with Learning On.");
			if (plan && (frozen.tasks.some((task) => !plan.tasks.some((item) => item.id === task.taskId) || task.name !== undefined || task.text !== undefined) || frozen.targets.length)) throw new Error("Route the Plan's own tasks; put what the user writes on each task.");
			if (!plan) {
				if (frozen.tasks.length && frozen.targets.length) throw new Error("Put what the user writes on each standalone task, not the whole Work.");
				for (const task of frozen.tasks) {
					const existing = work.outline?.find((item) => item.id === task.taskId);
					if (!existing && (!task.name?.trim() || !task.text?.trim())) throw new Error("New standalone tasks need a name and a concrete learning or build outcome.");
					if (!existing) task.name = taskTitle(task.name!);
					if (existing && (task.name !== undefined && task.name !== existing.name || task.text !== undefined && task.text !== existing.text)) throw new Error("An existing task's definition cannot be rewritten by a route proposal.");
				}
				if (work.outline?.some((task) => !frozen.tasks.some((item) => item.taskId === task.id))) throw new Error("Keep the existing task outline and its progress when proposing a new route.");
			}
			work.route = { status: "draft", ...frozen, ...(plan ? { planRevision: plan.revision } : {}) }; return work;
		});
	}
	/** Accepting copies the route into the Work's goals and per-task contexts; skipping keeps learning task by task. */
	settleRoute(token: WorkToken, decision: { status: "accepted"; focus: Record<string, Focus> } | { status: "skipped" }): Promise<Commit<WorkRecord>> {
		const captured = clone(token), frozen = clone(decision);
		return this.mutate((state) => {
			const work = workAt(state, captured), plan = work.planId ? state.plans[work.planId] : undefined;
			if (frozen.status === "skipped") { work.route = { status: "skipped", basis: "", goals: [], targets: [], tasks: [] }; return work; }
			const route = work.route;
			if (route?.status !== "draft") throw new Error("There is no proposed route to accept.");
			if (plan && route.planRevision !== plan.revision) throw new Error("The Plan changed since this route was proposed. Ask again for a fresh route.");
			if (!plan && route.tasks.length) work.outline = route.tasks.map((item) => work.outline?.find((task) => task.id === item.taskId) ?? { id: item.taskId, name: item.name!, text: item.text! });
			for (const item of route.tasks) {
				item.focus = frozen.focus[item.taskId] ?? item.focus;
				let context = Object.values(work.contexts).find((context) => (context.binding.kind === "plan-task" || context.binding.kind === "work-task") && context.binding.taskId === item.taskId);
				if (!context) { const id = randomUUID(); context = { id, binding: plan ? { kind: "plan-task", planId: plan.id, taskId: item.taskId } : { kind: "work-task", taskId: item.taskId }, participates: false, progress: "idle", targets: [] }; work.contexts[id] = context; }
				if (context.focus !== item.focus && (context.participates || contextPath(context))) throw new Error("A started task keeps its learning/build choice; use the task's existing learning controls.");
				context.focus = item.focus; context.targets = item.focus === "learn" ? item.targets : [];
			}
			if (!plan) {
				const goal = Object.values(work.contexts).find((context) => context.binding.kind === "work")!;
				goal.targets = route.targets;
				if (!route.tasks.length) goal.focus = "learn";
			}
			const known = new Set(work.learningGoals.filter((goal) => goal.status === "active").map((goal) => goal.text.trim().toLowerCase()));
			for (const text of route.goals) if (!known.has(text.trim().toLowerCase())) work.learningGoals.push({ id: randomUUID(), text: text.trim(), origin: "explicit", status: "active", evidenceIds: [] });
			route.status = "accepted"; changeEpoch(work); return work;
		});
	}
	updateTargets(token: WorkToken, contextId: string, targets: string[]): Promise<Commit<WorkRecord>> {
		const captured = clone(token), frozen = clone(targets);
		return this.mutate((state) => {
			const work = workAt(state, captured), context = work.contexts[contextId];
			if (!context) throw new Error("Choose an owned context before editing targets.");
			if (!isDeepStrictEqual(context.targets, frozen)) { context.targets = frozen; changeEpoch(work); } return work;
		});
	}
	setParticipation(token: WorkToken, contextId: string, participates: boolean): Promise<Commit<WorkRecord>> {
		const captured = clone(token);
		return this.mutate((state) => {
			const work = workAt(state, captured), context = work.contexts[contextId];
			if (work.status !== "open" || !context || work.selectedContextId !== contextId) throw new Error("Participation needs this open Work's selected live context.");
			if (context.participates !== participates) { context.participates = participates; changeEpoch(work); } return work;
		});
	}
	linkWork(token: WorkToken, planToken: PlanToken): Promise<Commit<WorkRecord>> {
		const captured = clone(token), capturedPlan = clone(planToken);
		return this.mutate((state) => {
			const work = workAt(state, captured), plan = planAt(state, capturedPlan);
			if (work.planId || work.outline) throw new Error("A Work with an existing task source cannot be linked to another Plan.");
			linkable(plan); work.planId = plan.id; if (!plan.usedAt) plan.usedAt = new Date().toISOString(); changeEpoch(work); return work;
		});
	}
	/** Bounded mutations use the session's queue and a short SQLite transaction. */
	private narrow<T>(change: (writer: WorkspaceSqliteWriter) => Commit<T>, after?: (receipt: Commit<T>) => void): Promise<Commit<T>> {
		if (this.releasing) return Promise.reject(new WorkspaceLeaseError("This workspace store is closing."));
		let lease: WorkspaceCoordination; try { lease = this.assertActive(); } catch (error) { return Promise.reject(error); }
		const pending = lease.queue.then(() => {
			this.assertActive(); this.options.guard?.();
			const guard = () => { this.assertActive(); this.options.guard?.(); }, global = this.options.global;
			const writer = global ? openGlobalWorkspaceWriter(global.agentDirectory, guard, () => this.assertActive(), this.options.authority) : openWorkspaceWriter(this.root, guard, () => this.assertActive(), this.options.authority);
			let receipt: Commit<T>;
			try { receipt = change(writer); } catch (error) {
				try { writer.close(); } catch (close) { throw new AggregateError([error, close], "Workspace connection cleanup failed; inspect before retrying."); }
				throw error;
			}
			try { writer.close(); } catch (error) { receipt.warnings.push(`Committed; database close failed: ${(error as Error).message}`); }
			after?.(receipt); return receipt;
		});
		lease.queue = pending.then(() => undefined, () => undefined); return pending;
	}
	/** Ordinary request messages append without reading unrelated history or review snapshots. */
	appendMessages(binding: RequestBinding, history: ScopedHistory[], evidence: ScopedEvidence[] = []): Promise<Commit<{ workId: string; revision: number }>> {
		const captured = clone(binding), messages = clone(history), proof = clone(evidence);
		return this.narrow((writer) => appendSqliteMessages(writer, captured, messages, proof, this.options.global?.projectId));
	}
	/** Request-owned messages, file changes, progress, tracked files and session provenance, without reading the rest of the workspace. */
	saveTargeted(binding: RequestBinding, delta: LocalDelta): Promise<Commit<{ workId: string; revision: number }>> {
		const captured = clone(binding), frozen = clone(delta); let published: LocalPublished | undefined;
		return this.narrow((writer) => saveSqliteLocal(writer, captured, frozen, this.options.global?.projectId, (change) => { published = change; }),
			() => { if (published) { const change = published; this.advancePresentation(change.to - 1, change.to, (state) => patchLocal(state, change)); } });
	}
	/** Machine-local resume metadata: no Work/Plan revision or executable owner is restored. */
	rememberSession(owner: SessionOwner, session: SessionReference): Promise<Commit<SessionReference>> {
		const global = this.options.global, captured = clone(owner), reference = clone(session);
		if (!global) return Promise.reject(new Error("Pi session references require the global workspace."));
		// Session pointers are not part of the presentation; only the revision moves.
		return this.narrow((writer) => rememberSqliteSession(writer, captured, reference, global.projectId, global.project),
			(receipt) => this.advancePresentation(receipt.revision - 1, receipt.revision, (state) => ({ ...state, revision: receipt.revision })));
	}
	/** Saves Plan discussion without loading unrelated payloads. */
	rememberPlan(planId: string, entries: PlanTalk[]): Promise<Commit<number>> {
		const frozen = clone(entries); return this.narrow((writer) => rememberSqlitePlan(writer, planId, frozen, this.options.global?.projectId, this.options.global?.project));
	}
	/** Marks cards read without revising the Work. */
	markRead(workId: string, ids: string[]): Promise<Commit<number>> {
		const frozen = [...ids]; return this.narrow((writer) => markSqliteRead(writer, workId, frozen, this.options.global?.projectId, this.options.global?.project));
	}
	/** Scoped Step receipts share the existing read collection, never the Work/path revision. */
	markLessonRead(workId: string, receipt: LessonReadReceipt): Promise<Commit<string>> {
		const frozen = clone(receipt);
		return this.mutate((state) => {
			const work = state.works[workId], path = work?.contexts[frozen.contextId]?.lessonPath;
			if (!path || frozen.workId !== workId) throw new Error("Read receipt belongs to another Work/context.");
			const key = lessonReadKey(checkLessonReadReceipt(path, frozen));
			state.read ??= {}; const read = state.read[workId] ??= []; if (!read.includes(key)) read.push(key);
			return key;
		});
	}
	/** Review snapshots are checked and committed independently of unrelated reviews. */
	saveReview(workId: string, review: SavedReview, expected: string | null): Promise<Commit<SavedReview>> {
		const frozen = clone(review); return this.narrow((writer) => saveSqliteReview(writer, workId, frozen, expected, this.options.global?.projectId, this.options.global?.project));
	}
	deleteWork(token: WorkToken): Promise<Commit<string>> {
		const captured = clone(token); return this.mutate((state) => { const work = workAt(state, captured); delete state.works[work.id]; if (state.read) delete state.read[work.id]; if (state.reviews) delete state.reviews[work.id]; return work.id; });
	}
	deletePlan(token: PlanToken): Promise<Commit<string>> {
		const captured = clone(token); return this.mutate((state) => {
			const plan = planAt(state, captured);
			const linked = Object.values(state.works).filter((work) => work.planId === plan.id);
			if (linked.length) throw new Error(`This Plan can't be deleted while these Works are linked: ${linked.map((work) => work.title).join(", ")}. Delete those Works separately first.`);
			delete state.plans[plan.id]; if (state.talk) delete state.talk[plan.id]; return plan.id;
		});
	}
	/** Request-owned narrow deltas merge into latest Work. History alone does not stale a request. */
	saveLocal(token: LocalToken, delta: LocalDelta): Promise<Commit<WorkRecord>> {
		const captured = clone(token), frozen = clone(delta);
		return this.mutate((state) => {
			onlyFields(frozen, ["history", "cards", "evidence", "path", "lessonPath", "progress", "tracked", "sessionProvenance"]);
			const work = localAt(state, captured), context = work.contexts[captured.contextId];
			const owning = (value: { workId: string; contextId: string }) => { if (value.workId !== work.id || value.contextId !== context.id) throw new Error("Local delta belongs to a different Work/context."); };
			if (frozen.path || frozen.lessonPath || frozen.history?.some((entry) => entry.pathId) || frozen.cards?.some((card) => card.value.pathId) || frozen.evidence?.some((evidence) => evidence.pathId)) {
				if (contextPath(context) && !captured.path) throw new StaleWorkspaceWrite("Capture the current path before saving path-scoped data.");
			}
			if (frozen.path && (frozen.lessonPath || context.lessonPath) || frozen.lessonPath && context.path) throw new StaleWorkspaceWrite("Learning formats cannot be mixed or implicitly converted.");
			if (frozen.lessonPath) {
				owning(frozen.lessonPath); const previous = context.lessonPath;
				if (previous ? frozen.lessonPath.id !== previous.id || frozen.lessonPath.revision !== nextRevision(previous.revision) || frozen.lessonPath.approach !== previous.approach : frozen.lessonPath.revision !== 1) throw new StaleWorkspaceWrite("Path identity/revision changed.");
				if (previous) preserveLessons(previous, frozen.lessonPath, work.cards, frozen.cards);
				context.lessonPath = frozen.lessonPath;
			}
			if (frozen.path) {
				owning(frozen.path);
				if (context.path ? frozen.path.id !== context.path.id || frozen.path.revision !== nextRevision(context.path.revision) || frozen.path.approach !== context.path.approach : frozen.path.revision !== 1) throw new StaleWorkspaceWrite("Path identity/revision changed.");
				if (context.path) preservePath(context.path, frozen.path, work.cards, frozen.cards);
				context.path = frozen.path;
			}
			for (const entry of frozen.history ?? []) { owning(entry); if (work.history.some((old) => old.id === entry.id)) throw new StaleWorkspaceWrite("History id already exists; do not replay an uncertain commit."); work.history.push(entry); }
			for (const { value, expected } of frozen.cards ?? []) {
				owning(value); const old = work.cards[value.id];
				if ((old ? fingerprint(old) : null) !== expected) throw new StaleWorkspaceWrite("Guidance/card changed; make a fresh check.");
				work.cards[value.id] = value;
			}
			for (const evidence of frozen.evidence ?? []) { owning(evidence); if (work.evidence[evidence.id]) throw new StaleWorkspaceWrite("Evidence id already exists."); work.evidence[evidence.id] = evidence; }
			if (frozen.progress !== undefined) context.progress = frozen.progress;
			Object.assign(work.tracked, frozen.tracked ?? {});
			for (const session of frozen.sessionProvenance ?? []) { if (session.contextId !== context.id) throw new Error("Session provenance belongs to another context."); if (!work.sessionProvenance.some((old) => isDeepStrictEqual(old, session))) work.sessionProvenance.push(session); }
			return work;
		});
	}
}
