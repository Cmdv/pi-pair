/** Canonical workspace persistence. All writes and source-effect admissions share one process-owned queue. */
import { randomUUID } from "node:crypto";
import { constants, closeSync, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { approved, markdown, taskHash, type Task } from "./plan.ts";
import { allocatedAdditions, checkAppend, validateAdditions, type AppendBatch } from "./append.ts";
import type { Profile } from "./settings.ts";
import { codeChunk } from "./notes.ts";
import type { Snapshot } from "./precheck.ts";
import { checkWorkspace, emptyWorkspace, fingerprint, nextRevision, parseWorkspace, type Focus, type Goal, type LocalContext, type Route, type PlanRecord, type ScopedEvidence, type ScopedHistory, type ScopedJourney, type ScopedNote, type WorkRecord, type Workspace } from "./workspace-model.ts";

export class StaleWorkspaceWrite extends Error {
	constructor(message = "The captured record changed; make a fresh explicit request.") { super(message); this.name = "StaleWorkspaceWrite"; }
}
export class WorkspaceLeaseError extends Error {
	constructor(message: string) { super(message); this.name = "WorkspaceLeaseError"; }
}
export type PlanToken = { planId: string; revision: number };
export type WorkToken = { workId: string; revision: number };
export type LocalToken = { workId: string; authorityEpoch: number; contextId: string; plan?: PlanToken; path?: { id: string; revision: number } };
export type Commit<T> = { committed: true; workspaceId: string; revision: number; value: T; warnings: string[] };
export type PublishPoint = "before-temp" | "after-temp" | "before-replace" | "after-replace" | "projection";
export type StoreOptions = {
	/** Synchronous fail-closed admission/publication check; no model/editor waits inside the queue. */
	guard?: () => void;
	/** Fault injection only. Production callers must not perform effects or waits here. */
	fault?: (point: PublishPoint) => void;
};
export type EffectOwner = { workId: string; planId?: string; contextId?: string; noteIds?: string[] };
type SourceEffect = EffectOwner & { id: string; drained: Promise<void> };
type Lease = { nonce: string; identity: string; directory: string; owners: Set<WorkspaceStore>; queue: Promise<void>; effect?: SourceEffect };
const leases = new Map<string, Lease>();
const identity = (stat: { dev: number; ino: number }) => `${stat.dev}:${stat.ino}`;
const clone = <T>(value: T): T => structuredClone(value);
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT";
const recovery = "Workspace has a writer.lock. Stop all Pair processes for this workspace, keep a backup, verify ownership, then explicitly remove a stale lock. Locks are never stolen by age or PID.";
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
function readRegular(path: string): string | undefined {
	let fd: number | undefined;
	try {
		const before = lstatSync(path);
		if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1) throw new Error(`Unsafe workspace file: ${path}`);
		fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
		const stat = fstatSync(fd);
		if (!stat.isFile() || identity(stat) !== identity(before)) throw new Error(`Workspace file changed while opening: ${path}`);
		return readFileSync(fd, "utf8");
	} catch (error) { if (missing(error)) return undefined; throw error; }
	finally { if (fd !== undefined) closeSync(fd); }
}
function planMarkdown(plan: PlanRecord): string {
	return markdown({ version: 1, title: plan.title, goal: plan.goal, created: plan.created, revision: plan.revision, ...(plan.closed ? { closed: true } : {}), tasks: plan.tasks })
		.replace("from plan.json", "from state.json");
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
	if (work.status === "closed" || work.status === "paused") throw new StaleWorkspaceWrite("Reopen or resume this Work before saving request-owned outcomes.");
	if (token.plan) { planAt(state, token.plan); if (work.planId !== token.plan.planId) throw new StaleWorkspaceWrite("The Work's Plan link changed."); }
	if (work.contexts[token.contextId].binding.kind === "plan-task" && !token.plan) throw new StaleWorkspaceWrite("Task-local writes need their captured Plan revision.");
	const path = work.contexts[token.contextId].path;
	if (token.path && (path?.id !== token.path.id || path.revision !== token.path.revision)) throw new StaleWorkspaceWrite("The captured path changed; make a fresh explicit request.");
	return work;
}
function linkable(plan: PlanRecord) {
	if (plan.closed || !plan.tasks.length || !plan.tasks.every((task) => task.done || approved(task))) throw new Error("Link requires an open, nonempty, fully approved/done Plan.");
}
function changeEpoch(work: WorkRecord) { work.authorityEpoch = nextRevision(work.authorityEpoch); }
function onlyFields(value: object, allowed: string[]) {
	for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new Error(`Unsupported storage delta field: ${key}`);
}
/** Settlement may append source evidence, never revise the guidance or its recorded history. */
function assessedGuidance(noteId: string, snapshot: Snapshot, notes: WorkRecord["notes"], updates: LocalDelta["notes"]): boolean {
	const before = notes[noteId], change = updates?.find(({ value }) => value.id === noteId);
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
function preservePath(previous: ScopedJourney, next: ScopedJourney, notes: WorkRecord["notes"], updates: LocalDelta["notes"]) {
	const preserve = (condition: boolean) => { if (!condition) throw new StaleWorkspaceWrite("Saved teaching, attempts and outcomes cannot be rewritten."); };
	preserve(next.position >= previous.position);
	for (const [index, step] of previous.steps.entries()) {
		if (index >= previous.position && !step.notes && !step.check && !step.code) continue;
		// A missed question inserts a fresh step after it; everything already reached keeps its place.
		const after = index > previous.position ? next.steps.find((item) => item.id === step.id) : next.steps[index];
		// Notes are improved in place (the learner keeps the result), never removed or reordered.
		preserve(!!after && after.id === step.id && after.title === step.title && after.expectation === step.expectation && (step.notes ?? []).every((note, i) => after.notes?.[i]?.id === note.id && after.notes[i].from === note.from));
		if (!after) continue;
		if (step.check) {
			const { attempt, continued, ...question } = step.check, current = after.check;
			preserve(!!current && isDeepStrictEqual(question, current && (({ attempt: _attempt, continued: _continued, ...rest }) => rest)(current)));
			preserve(!attempt || isDeepStrictEqual(attempt, current?.attempt)); preserve(!continued || !!current?.continued);
		}
		if (step.code) {
			preserve(step.code.note === after.code?.note && (!step.code.continued || !!after.code?.continued));
			for (const [index, attempt] of step.code.attempts.entries()) {
				const current = after.code?.attempts[index];
				preserve(!!current && (attempt.state !== "checking" ? isDeepStrictEqual(attempt, current) :
					attempt.id === current.id && (attempt.guidance === current.guidance || (current.state === "passed" || current.state === "failed") && assessedGuidance(step.code.note, attempt.snapshot, notes, updates)) && isDeepStrictEqual(attempt.snapshot, current.snapshot) && (!attempt.result || isDeepStrictEqual(attempt.result, current.result))));
			}
		}
	}
}
export type LocalDelta = {
	history?: ScopedHistory[];
	notes?: { value: ScopedNote; expected: string | null }[];
	evidence?: ScopedEvidence[];
	path?: ScopedJourney;
	progress?: LocalContext["progress"];
	tracked?: WorkRecord["tracked"];
	sessionProvenance?: WorkRecord["sessionProvenance"];
};

/** Constructing/inspecting does not create directories, a lease or an empty envelope. */
export class WorkspaceStore {
	readonly root: string;
	readonly dir: string;
	readonly stateFile: string;
	readonly lockFile: string;
	private lease?: Lease;
	private releasing = false;
	private readonly options: StoreOptions;
	constructor(root: string, options: StoreOptions = {}) {
		this.root = realpathSync(root); this.dir = join(this.root, ".pi", "pi-pair");
		this.stateFile = join(this.dir, "state.json"); this.lockFile = join(this.dir, "writer.lock"); this.options = options;
	}
	private directories(create: boolean): boolean {
		if (realpathSync(this.root) !== this.root) throw new Error("Canonical workspace target changed.");
		for (const path of [join(this.root, ".pi"), this.dir]) if (!directory(path, create)) return false;
		return true;
	}
	inspect(): Workspace | undefined {
		if (!this.directories(false)) return undefined;
		const text = readRegular(this.stateFile); return text === undefined ? undefined : parseWorkspace(text);
	}
	/** Same-process sessions share one lease and queue. A different process can still inspect. */
	acquire(): void {
		if (this.releasing) throw new WorkspaceLeaseError("This store is releasing its writer lease.");
		if (this.lease) { this.assertLease(); return; }
		this.directories(true);
		const shared = leases.get(this.root);
		if (shared) { this.lease = shared; shared.owners.add(this); try { this.assertLease(); } catch (error) { shared.owners.delete(this); this.lease = undefined; throw error; } return; }
		const nonce = randomUUID(); let fd: number;
		try { fd = openSync(this.lockFile, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600); }
		catch (error) { if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new WorkspaceLeaseError(recovery); throw error; }
		let lockIdentity: string;
		try { lockIdentity = identity(fstatSync(fd)); writeFileSync(fd, JSON.stringify({ nonce, pid: process.pid })); }
		catch (error) { closeSync(fd); throw error; }
		closeSync(fd);
		this.lease = { nonce, identity: lockIdentity, directory: identity(lstatSync(this.dir)), owners: new Set([this]), queue: Promise.resolve() };
		leases.set(this.root, this.lease);
	}
	private assertLease(): Lease {
		const lease = this.lease;
		if (!lease || !lease.owners.has(this)) throw new WorkspaceLeaseError("Acquire the workspace writer lease before a mutable request or guarded source effect.");
		if (!this.directories(false) || identity(lstatSync(this.dir)) !== lease.directory) throw new WorkspaceLeaseError("Workspace storage target changed; writer authority was lost.");
		const text = readRegular(this.lockFile);
		let nonce: unknown; try { nonce = text && JSON.parse(text).nonce; } catch { /* refuse below */ }
		if (nonce !== lease.nonce || !existsSync(this.lockFile) || identity(lstatSync(this.lockFile)) !== lease.identity) throw new WorkspaceLeaseError("Workspace writer nonce/ownership changed; stop and inspect before recovery.");
		return lease;
	}
	/** Call only after the runtime has cancelled requests/effects; this drains saved mutations, not external effects. */
	async release(): Promise<void> {
		const lease = this.lease; if (!lease) return;
		if (lease.effect && lease.owners.size === 1) throw new WorkspaceLeaseError("Stop and drain the guarded source effect before releasing the workspace.");
		this.releasing = true; await lease.queue;
		try {
			this.assertLease();
			if (lease.owners.size === 1) unlinkSync(this.lockFile);
		} finally {
			lease.owners.delete(this);
			if (!lease.owners.size && leases.get(this.root) === lease) leases.delete(this.root);
			this.lease = undefined;
		}
	}
	/** Only tiny synchronous validation/registration runs here; never hold this queue across an external wait. */
	coordinate<T>(check: (state: Workspace | undefined) => T): Promise<T> {
		if (this.releasing) return Promise.reject(new WorkspaceLeaseError("This store is releasing its writer lease."));
		const lease = this.assertLease();
		const pending = lease.queue.then(() => { this.assertLease(); this.options.guard?.(); return check(this.inspect()); });
		lease.queue = pending.then(() => undefined, () => undefined); return pending;
	}
	/** Admission and revoking commits are atomic with each other, but the effect executes outside the writer queue. */
	async sourceEffect<T>(owner: EffectOwner, check: (state: Workspace | undefined) => void, execute: () => Promise<T>): Promise<T> {
		const lease = this.assertLease(), id = randomUUID(); let drained!: () => void;
		const done = new Promise<void>((resolve) => { drained = resolve; });
		await this.coordinate((state) => {
			check(state);
			if (lease.effect) throw new WorkspaceLeaseError("A guarded source mutation is executing. Stop and drain it, then make a fresh request.");
			lease.effect = { ...owner, id, drained: done };
		});
		try { this.assertLease(); check(this.inspect()); return await execute(); }
		finally { if (lease.effect?.id === id) delete lease.effect; drained(); }
	}
	hasEffect(workId?: string, planId?: string): boolean { const effect = leases.get(this.root)?.effect; return !!effect && (!workId || effect.workId === workId) && (!planId || effect.planId === planId); }
	async drainEffects(): Promise<void> { await leases.get(this.root)?.effect?.drained; }
	private checkEffect(before: Workspace | undefined, state: Workspace) {
		const effect = this.lease?.effect; if (!effect) return;
		const old = before?.works[effect.workId], work = state.works[effect.workId];
		const planChanged = effect.planId && !isDeepStrictEqual(before?.plans[effect.planId], state.plans[effect.planId]);
		const localChanged = effect.contextId && !isDeepStrictEqual(old?.contexts[effect.contextId]?.path, work?.contexts[effect.contextId]?.path) || effect.noteIds?.some((id) => !isDeepStrictEqual(old?.notes[id], work?.notes[id]));
		if (planChanged || localChanged || old && (!work || old.authorityEpoch !== work.authorityEpoch)) throw new WorkspaceLeaseError("This control affects an executing source effect. Stop and drain it, then make a fresh control action; nothing was saved.");
	}
	private mutate<T>(delta: (state: Workspace) => T): Promise<Commit<T>> {
		if (this.releasing) return Promise.reject(new WorkspaceLeaseError("This store is releasing its writer lease."));
		let lease: Lease; try { lease = this.assertLease(); } catch (error) { return Promise.reject(error); }
		const pending = lease.queue.then(() => {
			this.assertLease(); this.options.guard?.();
			const before = this.inspect(), state = clone(before ?? emptyWorkspace()), value = delta(state);
			for (const [id, plan] of Object.entries(state.plans)) {
				const old = before?.plans[id];
				if (!old) plan.revision = 1;
				else if (!isDeepStrictEqual(old, plan)) plan.revision = nextRevision(old.revision);
			}
			for (const [id, work] of Object.entries(state.works)) {
				const old = before?.works[id];
				if (!old) work.revision = 1;
				else if (!isDeepStrictEqual(old, work)) work.revision = nextRevision(old.revision);
			}
			state.revision = nextRevision(before?.revision ?? 0); checkWorkspace(state); this.checkEffect(before, state);
			this.options.fault?.("before-temp");
			const temporary = join(this.dir, `.state-${randomUUID()}.tmp`); let fd: number | undefined;
			try {
				this.assertLease();
				fd = openSync(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
				writeFileSync(fd, JSON.stringify(state, null, 2) + "\n"); closeSync(fd); fd = undefined;
				this.options.fault?.("after-temp");
				this.options.fault?.("before-replace");
				this.assertLease(); this.options.guard?.(); this.checkEffect(before, state);
				// Detect replacement/tampering during publication hooks, even though cooperating writers hold one lease.
				if (!isDeepStrictEqual(this.inspect(), before)) throw new StaleWorkspaceWrite("Authoritative workspace changed before publication.");
				renameSync(temporary, this.stateFile); // The only commit point. No exception after this is a retry signal.
			} finally {
				if (fd !== undefined) closeSync(fd);
				try { unlinkSync(temporary); } catch (error) { if (!missing(error)) { /* disposable; never mask a committed receipt */ } }
			}
			const warnings: string[] = [];
			try { this.options.fault?.("after-replace"); } catch (error) { warnings.push(`Committed; post-publication notification failed: ${(error as Error).message}`); }
			try { this.options.fault?.("projection"); this.project(before, state, warnings); } catch (error) { warnings.push(`Committed; generated Markdown not refreshed: ${(error as Error).message}`); }
			return { committed: true as const, workspaceId: state.id, revision: state.revision, value: clone(value), warnings };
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
				this.assertLease();
				const exports = join(this.dir, "exports"), plans = join(exports, "plans"); directory(exports, true); directory(plans, true);
				const file = join(plans, `${id}.md`), current = readRegular(file), previous = old && planMarkdown(old), next = plan && planMarkdown(plan);
				if (current === next) continue;
				if (current !== undefined && current !== previous) { warnings.push(`Committed; dirty generated Markdown left unchanged: ${file}`); continue; }
				if (!plan) { if (current !== undefined) unlinkSync(file); continue; }
				const temporary = join(plans, `.${id}-${randomUUID()}.tmp`);
				let fd: number | undefined;
				try {
					fd = openSync(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
					writeFileSync(fd, next!); closeSync(fd); fd = undefined;
					this.assertLease(); directory(exports, false); directory(plans, false);
					if (readRegular(file) !== current) throw new Error("Generated Markdown changed before replacement.");
					renameSync(temporary, file);
				} finally { if (fd !== undefined) closeSync(fd); try { unlinkSync(temporary); } catch { /* disposable projection */ } }
			} catch (error) { warnings.push(`Committed; generated Markdown not refreshed for ${id}: ${(error as Error).message}`); }
		}
	}
	createPlan(input: { title: string; goal: string; tasks?: Task[] }): Promise<Commit<PlanRecord>> {
		const frozen = clone(input);
		return this.mutate((state) => {
			const tasks = frozen.tasks ?? [], max = Math.max(0, ...tasks.map((task) => Number(task.id)));
			const plan: PlanRecord = { id: randomUUID(), revision: 0, created: new Date().toISOString(), title: frozen.title, goal: frozen.goal, closed: false, nextTaskId: nextRevision(max), tasks };
			state.plans[plan.id] = plan; return plan;
		});
	}
	createWork(input: { title: string; intent?: string; profile?: Profile; learningGoals?: Goal[]; plan?: PlanToken }): Promise<Commit<WorkRecord>> {
		const frozen = clone(input);
		return this.mutate((state) => {
			const plan = frozen.plan ? planAt(state, frozen.plan) : undefined; if (plan) linkable(plan);
			const id = randomUUID(), contextId = randomUUID();
			const work: WorkRecord = { id, revision: 0, authorityEpoch: 0, title: frozen.title, ...(frozen.intent !== undefined ? { intent: frozen.intent } : {}), created: new Date().toISOString(), status: "open",
				...(plan ? { planId: plan.id } : {}), profile: frozen.profile ?? clone(state.defaults.profile), learningGoals: frozen.learningGoals ?? [], selectedContextId: contextId,
				contexts: { [contextId]: { id: contextId, binding: { kind: "work" }, participates: false, progress: "idle", targets: [] } }, history: [], notes: {}, evidence: {}, tracked: {}, sessionProvenance: [] };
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
		const frozen = clone(batch); validateAdditions({ tasks: frozen.tasks });
		return this.mutate((state) => {
			checkAppend(state, frozen);
			const plan = state.plans[frozen.planId], additions = allocatedAdditions(frozen.tasks, plan.nextTaskId);
			plan.tasks.push(...additions.tasks); plan.nextTaskId = additions.nextTaskId; plan.closed = false;
			return plan;
		});
	}
	/** Draft definitions only. Shared append uses its separate guarded delta. */
	editPlan(token: PlanToken, changes: { title?: string; goal?: string; tasks?: Task[] }): Promise<Commit<PlanRecord>> {
		const captured = clone(token), frozen = clone(changes);
		return this.mutate((state) => {
			onlyFields(frozen, ["title", "goal", "tasks"]);
			const plan = planAt(state, captured);
			if (plan.usedAt && (frozen.goal !== undefined && frozen.goal !== plan.goal || frozen.tasks !== undefined && !isDeepStrictEqual(frozen.tasks, plan.tasks))) throw new Error("Used Plan definitions are read-only; additions require the guarded append operation.");
			if (frozen.tasks) {
				for (const old of plan.tasks) {
					const task = frozen.tasks.find((task) => task.id === old.id);
					for (const question of old.questions.filter((question) => question.answer !== undefined)) if (!task?.questions.some((next) => isDeepStrictEqual(next, question))) throw new Error("Recorded user answers cannot be overwritten.");
				}
				for (const task of frozen.tasks) if (!plan.tasks.some((old) => old.id === task.id) && Number(task.id) < plan.nextTaskId) throw new Error("Task IDs are never reused.");
				plan.nextTaskId = Math.max(plan.nextTaskId, nextRevision(Math.max(0, ...frozen.tasks.map((task) => Number(task.id)))));
			}
			Object.assign(plan, frozen); return plan;
		});
	}
	setPlanClosed(token: PlanToken, closed: boolean): Promise<Commit<PlanRecord>> {
		const captured = clone(token); return this.mutate((state) => { const plan = planAt(state, captured); plan.closed = closed; return plan; });
	}
	/** Acceptance/reopening is an explicit canonical delta, never a local completion side effect. */
	setTaskDone(token: PlanToken, taskId: string, done: boolean): Promise<Commit<PlanRecord>> {
		const captured = clone(token);
		return this.mutate((state) => {
			const plan = planAt(state, captured), task = plan.tasks.find((task) => task.id === taskId);
			if (!task || !approved(task)) throw new Error("Task acceptance needs a current valid approval.");
			if (!done && plan.closed) throw new Error("Reopen the Plan explicitly before reopening a task.");
			if (done) task.done = true; else delete task.done; return plan;
		});
	}
	updateWork(token: WorkToken, changes: Partial<Pick<WorkRecord, "title" | "intent" | "profile" | "status" | "learningGoals" | "selectedContextId">>): Promise<Commit<WorkRecord>> {
		const captured = clone(token), frozen = clone(changes);
		return this.mutate((state) => {
			onlyFields(frozen, ["title", "intent", "profile", "status", "learningGoals", "selectedContextId"]);
			const work = workAt(state, captured);
			if (work.status === "closed" && !(Object.keys(frozen).length === 1 && frozen.status && frozen.status !== "closed")) throw new Error("Reopen Work before changing its saved data.");
			if (Object.entries(frozen).some(([key, value]) => key !== "title" && !isDeepStrictEqual(work[key as keyof WorkRecord], value))) changeEpoch(work);
			Object.assign(work, frozen);
			if (Object.hasOwn(frozen, "intent") && !frozen.intent?.trim()) delete work.intent;
			return work;
		});
	}
	selectTask(token: WorkToken, planToken: PlanToken, taskId: string): Promise<Commit<WorkRecord>> {
		const captured = clone(token), capturedPlan = clone(planToken);
		return this.mutate((state) => {
			const work = workAt(state, captured), plan = planAt(state, capturedPlan);
			if (work.status === "closed" || work.planId !== plan.id || !plan.tasks.some((task) => task.id === taskId)) throw new Error("Select a task of this Work's linked Plan.");
			let context = Object.values(work.contexts).find((context) => context.binding.kind === "plan-task" && context.binding.planId === plan.id && context.binding.taskId === taskId);
			if (!context) { const id = randomUUID(); context = { id, binding: { kind: "plan-task", planId: plan.id, taskId }, participates: false, progress: "idle", targets: [] }; work.contexts[id] = context; }
			if (work.selectedContextId !== context.id) { work.selectedContextId = context.id; changeEpoch(work); } return work;
		});
	}
	/** A proposed route is only a draft: it changes no goal, context or authority until the user accepts it. */
	draftRoute(workId: string, draft: Omit<Route, "status" | "planRevision">): Promise<Commit<WorkRecord>> {
		const frozen = clone(draft);
		return this.mutate((state) => {
			const work = state.works[workId], plan = work?.planId ? state.plans[work.planId] : undefined;
			if (!work || work.status === "closed" || !work.profile.learning.enabled) throw new Error("A learning route needs this open Work with Learning On.");
			if (plan ? frozen.tasks.some((task) => !plan.tasks.some((item) => item.id === task.taskId)) || frozen.targets.length : frozen.tasks.length) throw new Error(plan ? "Route the Plan's own tasks; put what the user writes on each task." : "Without a Plan, list what the user writes in targets, not tasks.");
			work.route = { status: "draft", ...frozen, ...(plan ? { planRevision: plan.revision } : {}) }; return work;
		});
	}
	/** Accepting copies the route into the Work's goals and per-task contexts; skipping keeps learning task by task. */
	settleRoute(token: WorkToken, decision: { status: "accepted"; focus: Record<string, Focus> } | { status: "skipped" }): Promise<Commit<WorkRecord>> {
		const captured = clone(token), frozen = clone(decision);
		return this.mutate((state) => {
			const work = workAt(state, captured), plan = work.planId ? state.plans[work.planId] : undefined;
			if (work.status === "closed") throw new Error("Reopen Work before changing its learning route.");
			if (frozen.status === "skipped") { work.route = { status: "skipped", basis: "", goals: [], targets: [], tasks: [] }; return work; }
			const route = work.route;
			if (route?.status !== "draft") throw new Error("There is no proposed route to accept.");
			if (plan && route.planRevision !== plan.revision) throw new Error("The Plan changed since this route was proposed. Ask again for a fresh route.");
			for (const item of route.tasks) {
				item.focus = frozen.focus[item.taskId] ?? item.focus;
				let context = Object.values(work.contexts).find((context) => context.binding.kind === "plan-task" && context.binding.taskId === item.taskId);
				if (!context) { const id = randomUUID(); context = { id, binding: { kind: "plan-task", planId: plan!.id, taskId: item.taskId }, participates: false, progress: "idle", targets: [] }; work.contexts[id] = context; }
				context.focus = item.focus; context.targets = item.focus === "learn" ? item.targets : [];
			}
			if (!plan) Object.values(work.contexts).find((context) => context.binding.kind === "work")!.targets = route.targets;
			const known = new Set(work.learningGoals.filter((goal) => goal.status === "active").map((goal) => goal.text.trim().toLowerCase()));
			for (const text of route.goals) if (!known.has(text.trim().toLowerCase())) work.learningGoals.push({ id: randomUUID(), text: text.trim(), origin: "explicit", status: "active", evidenceIds: [] });
			route.status = "accepted"; changeEpoch(work); return work;
		});
	}
	updateTargets(token: WorkToken, contextId: string, targets: string[]): Promise<Commit<WorkRecord>> {
		const captured = clone(token), frozen = clone(targets);
		return this.mutate((state) => {
			const work = workAt(state, captured), context = work.contexts[contextId];
			if (work.status === "closed" || !context) throw new Error("Reopen Work and choose an owned context before editing targets.");
			if (!isDeepStrictEqual(context.targets, frozen)) { context.targets = frozen; changeEpoch(work); } return work;
		});
	}
	setParticipation(token: WorkToken, contextId: string, participates: boolean): Promise<Commit<WorkRecord>> {
		const captured = clone(token);
		return this.mutate((state) => {
			const work = workAt(state, captured), context = work.contexts[contextId];
			if (work.status !== "open" || !context || work.selectedContextId !== contextId || context.binding.kind === "historical-task") throw new Error("Participation needs this open Work's selected live context.");
			if (context.participates !== participates) { context.participates = participates; changeEpoch(work); } return work;
		});
	}
	linkWork(token: WorkToken, planToken: PlanToken): Promise<Commit<WorkRecord>> {
		const captured = clone(token), capturedPlan = clone(planToken);
		return this.mutate((state) => {
			const work = workAt(state, captured), plan = planAt(state, capturedPlan);
			if (work.status === "closed" || work.planId) throw new Error("Explicitly detach an existing link before linking an open Work.");
			linkable(plan); work.planId = plan.id; if (!plan.usedAt) plan.usedAt = new Date().toISOString(); changeEpoch(work); return work;
		});
	}
	detachWork(token: WorkToken, planToken: PlanToken): Promise<Commit<WorkRecord>> {
		const captured = clone(token), capturedPlan = clone(planToken);
		return this.mutate((state) => {
			const work = workAt(state, captured), plan = planAt(state, capturedPlan);
			if (work.status === "closed" || work.planId !== plan.id) throw new Error("Detach requires the captured linked Work, reopened if closed.");
			for (const context of Object.values(work.contexts)) if (context.binding.kind === "plan-task") {
				const taskId = context.binding.taskId, task = plan.tasks.find((task) => task.id === taskId)!;
				context.binding = { kind: "historical-task", formerPlanId: plan.id, taskId: task.id, planTitle: plan.title, taskTitle: task.name, taskHash: taskHash(task) }; context.participates = false;
			}
			delete work.planId; changeEpoch(work); return work;
		});
	}
	deleteWork(token: WorkToken): Promise<Commit<string>> {
		const captured = clone(token); return this.mutate((state) => { const work = workAt(state, captured); delete state.works[work.id]; return work.id; });
	}
	deletePlan(token: PlanToken): Promise<Commit<string>> {
		const captured = clone(token); return this.mutate((state) => {
			const plan = planAt(state, captured);
			if (Object.values(state.works).some((work) => work.planId === plan.id)) throw new Error("Detach every linked Work explicitly before deleting this Plan.");
			delete state.plans[plan.id]; return plan.id;
		});
	}
	/** Request-owned narrow deltas merge into latest Work. History alone does not stale a request. */
	saveLocal(token: LocalToken, delta: LocalDelta): Promise<Commit<WorkRecord>> {
		const captured = clone(token), frozen = clone(delta);
		return this.mutate((state) => {
			onlyFields(frozen, ["history", "notes", "evidence", "path", "progress", "tracked", "sessionProvenance"]);
			const work = localAt(state, captured), context = work.contexts[captured.contextId];
			const owning = (value: { workId: string; contextId: string }) => { if (value.workId !== work.id || value.contextId !== context.id) throw new Error("Local delta belongs to a different Work/context."); };
			if (frozen.path || frozen.history?.some((entry) => entry.pathId) || frozen.notes?.some((note) => note.value.pathId) || frozen.evidence?.some((evidence) => evidence.pathId)) {
				if (context.path && !captured.path) throw new StaleWorkspaceWrite("Capture the current path before saving path-scoped data.");
			}
			if (frozen.path) {
				owning(frozen.path);
				if (context.path ? frozen.path.id !== context.path.id || frozen.path.revision !== nextRevision(context.path.revision) || frozen.path.approach !== context.path.approach : frozen.path.revision !== 1) throw new StaleWorkspaceWrite("Path identity/revision changed.");
				if (context.path) preservePath(context.path, frozen.path, work.notes, frozen.notes);
				context.path = frozen.path;
			}
			for (const entry of frozen.history ?? []) { owning(entry); if (work.history.some((old) => old.id === entry.id)) throw new StaleWorkspaceWrite("History id already exists; do not replay an uncertain commit."); work.history.push(entry); }
			for (const { value, expected } of frozen.notes ?? []) {
				owning(value); const old = work.notes[value.id];
				if ((old ? fingerprint(old) : null) !== expected) throw new StaleWorkspaceWrite("Guidance/note changed; make a fresh check.");
				work.notes[value.id] = value;
			}
			for (const evidence of frozen.evidence ?? []) { owning(evidence); if (work.evidence[evidence.id]) throw new StaleWorkspaceWrite("Evidence id already exists."); work.evidence[evidence.id] = evidence; }
			if (frozen.progress !== undefined) context.progress = frozen.progress;
			Object.assign(work.tracked, frozen.tracked ?? {});
			for (const session of frozen.sessionProvenance ?? []) { if (session.contextId !== context.id) throw new Error("Session provenance belongs to another context."); if (!work.sessionProvenance.some((old) => isDeepStrictEqual(old, session))) work.sessionProvenance.push(session); }
			return work;
		});
	}
}
