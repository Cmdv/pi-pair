/** Explicit session opt-in, captured V2 owners and Work-local semantic history. */
import { randomUUID } from "node:crypto";
import { explicitAddition } from "./core/append.ts";
import { readFileSync, realpathSync } from "node:fs";
import { relative } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { askEach, askTabs, type Answers, type Question } from "./ask.ts";
import { clear } from "./adapter.ts";
import { Conversation, ROUTE, contentText, type Message, type Said } from "./core/conversation.ts";
import { appendHistory, continuation, historyFor, type HistoryEntry } from "./core/history.ts";
import { sha256 } from "./core/hash.ts";
import { continueAnswer, currentStep, journeyFor, readNext, reasoningFor, submitAnswer, viewJourney } from "./core/lesson.ts";
import { projectFiles } from "./core/fs.ts";
import { LearningMemory } from "./core/memory.ts";
import { memoryEvidence } from "./core/lesson-memory.ts";
import { beginCode, codeGuidance, finishCode, guidanceVersion, nextCode } from "./core/lesson-code.ts";
import type { Snapshot } from "./core/precheck.ts";
import { advanceBaselines, openGuidance, relevantFiles, setDone } from "./core/notes.ts";
import { findTask, stateOf, taskText, type Plan } from "./core/plan.ts";
import { checkFeedback, shouldAdvance, warning } from "./core/precheck.ts";
import { classifyEnd, labelOf, settle, start, type End } from "./core/status.ts";
import * as store from "./core/runtime-store.ts";
import type { Work } from "./core/work.ts";
import type { RequestBinding } from "./core/lifecycle.ts";
import { lessonDepth } from "./core/settings.ts";
import { compareTracked, factsOf, record, type Seen } from "./core/tracked.ts";
import { within, type ReviewSlice } from "./effects.ts";
import { Editor } from "./editor.ts";
import { Runs, type Purpose, type Run, type Scope } from "./run.ts";
import { eligibility, workspaceRuntime, type WorkspaceRuntime } from "./runtime.ts";
import type { Context } from "./prompt.ts";
import { Queue, TALK, type Home } from "./view/routing.ts";
import { landing } from "./permissions/path/target.ts";

export const ENTRY = "pi-pair", CONTRACT = "pi-pair-contract";
type Saved = { subject?: string; selection?: string; named?: string; tools?: string[] };
export type LessonTarget = { subject: string; task?: string; generation: number; depth?: "lesson" | "deep"; planRevision?: number; revision: number; step: string; question: string; guidance?: string; binding: RequestBinding };
export class Shell {
	active = false; on = false;
	subject?: string; selection?: string; named?: string; tools?: string[];
	generation = 0; checking = false;
	readonly runs = new Runs(); readonly queue = new Queue(); readonly conversation = new Conversation(); readonly editor = new Editor();
	readonly ledger = new Map<string, { slices: ReviewSlice[]; why: Map<string, string> }>();
	askInView?: (questions: Question[], signal: AbortSignal, title: string, home: Home) => Promise<Answers>;
	offerClosePlan?: (ctx: ExtensionContext) => void;
	changed = () => {}; problem = (_error: unknown) => {};
	returned?: { subject: string; contextId: string; facts: string[]; seen: Record<string, Seen>; missing: string[] };
	private sessionId = randomUUID(); private workspace?: WorkspaceRuntime;
	readonly pi: ExtensionAPI;
	constructor(pi: ExtensionAPI) { this.pi = pi; }
	runtime(cwd: string) {
		if (this.workspace && this.workspace.store.root !== realpathSync(cwd)) throw new Error("The owning project changed; stop and restore before using another workspace.");
		return this.workspace ??= workspaceRuntime(cwd, this.sessionId, () => this.active, () => this.generation);
	}
	async dispose() { this.runs.clear(); this.queue.clear(); await this.workspace?.dispose(); this.workspace = undefined; }
	async sourceEffect<T>(cwd: string, run: Run | undefined, execute: () => Promise<T>): Promise<T> {
		if (run?.binding) return this.runtime(cwd).sourceEffect(run.binding, run.controller, execute);
		const runtime = this.runtime(cwd), generation = this.generation;
		runtime.acquire();
		const check = () => { if (!this.active || generation !== this.generation || run && (!run.open || run.controller.signal.aborted)) throw new Error("The source request stopped or changed; nothing was executed."); };
		return runtime.store.sourceEffect({ workId: `native:${this.sessionId}` }, check, async () => { check(); return execute(); });
	}
	entry = (cwd: string) => this.subject ? store.entryOf(cwd, this.subject) : undefined;
	load = (cwd: string, subject = this.subject!) => store.loadPlan(cwd, subject);
	file = (cwd: string, subject = this.subject!) => store.planFile(cwd, subject);
	work = (cwd: string, subject = this.subject!, contextId?: string) => store.loadWork(cwd, subject, contextId);
	settings = (cwd: string) => this.subject ? this.work(cwd).settings : store.defaults(cwd);
	taskKey = (task?: string, subject = this.subject) => `${subject ?? ""}:${this.workspace?.inspect()?.works[subject ?? ""]?.selectedContextId ?? task ?? ""}`;
	selectedTask(cwd: string) {
		if (!this.entry(cwd)?.onPlan) return;
		if (this.entry(cwd)?.kind === "work") { const work = store.workRecord(cwd, this.subject!), context = work.contexts[work.selectedContextId]; return context.binding.kind === "plan-task" ? findTask(this.load(cwd), context.binding.taskId) : undefined; }
		return findTask(this.load(cwd), this.selection ?? "");
	}
	refusal(cwd: string, run?: Run): string | undefined {
		if (run?.append && (run.append.originSubject !== this.subject || run.generation !== this.generation)) return "The originating append owner changed; make a fresh explicit addition request.";
		if (!run?.binding) return run?.scope.subject ? "This request has no captured workspace owner." : undefined;
		try { if (run.append?.origin) this.runtime(cwd).validate(run.append.origin, run.controller); this.runtime(cwd).validate(run.binding, run.controller); } catch (error) { return (error as Error).message; }
	}
	async saveWork(cwd: string, work: Work, subject = this.subject!, request?: Run | RequestBinding, settlement = false, publicationGuard?: () => void, attribution?: store.CodeAttribution) {
		const origin = (work as store.WorkView).origin;
		if (!origin || origin.record.id !== subject) throw new Error("A local save needs its original Work/context presentation.");
		const before = store.projectWork(origin.record, origin.contextId), runtime = this.runtime(cwd);
		if (!isDeepStrictEqual(before.settings, work.settings)) {
			if (request) throw new Error("A model request cannot change its own profile.");
			await runtime.controlWork({ workId: subject, revision: origin.record.revision }, { profile: store.profileOf(work.settings, origin.record.profile) }); this.changed(); return;
		}
		const run = request && "controller" in request ? request : undefined;
		const binding = run?.binding ?? (request && !("controller" in request) ? request : undefined) ?? runtime.capture({ owner: { kind: "work", workId: subject }, contextId: origin.contextId, operation: "progress" });
		if (binding.owner.kind !== "work" || binding.owner.workId !== subject || binding.contextId !== origin.contextId || binding.workEpoch !== origin.record.authorityEpoch) throw new Error("Local result belongs to another Work/context or a stale epoch.");
		if (!request && store.workRecord(cwd, subject).revision !== origin.record.revision) throw new Error("The UI action's Work changed; retry explicitly.");
		const delta = store.localDelta(before, work, attribution); if (!Object.keys(delta).length) return;
		const receipt = await runtime.local(binding, delta, run?.controller, settlement, publicationGuard);
		for (const warning of receipt.warnings) this.problem(warning); this.changed();
	}
	async changeWork(cwd: string, subject: string, edit: (work: Work) => Work, guard = () => true, request?: Run | RequestBinding, settlement = false) {
		if (!guard() || !store.entryOf(cwd, subject)) return;
		const work = this.work(cwd, subject), next = edit(work);
		if (!guard()) throw new Error("This action changed or was cancelled.");
		if (next !== work) await this.saveWork(cwd, next, subject, request, settlement);
	}
	async remember(cwd: string, run: Run, entry: Pick<HistoryEntry, "id" | "kind" | "who" | "text"> & { note?: string; time?: number; action?: true; probe?: true; report?: HistoryEntry["report"] }) {
		const subject = run.scope.workId, channel = run.home.key; if (run.append || !subject || channel !== "work" && channel !== "learn") return;
		await this.changeWork(cwd, subject, (work) => appendHistory(work, { ...entry, time: entry.time ?? Date.now(), channel, ...(run.scope.task ? { task: run.scope.task } : {}), ...(run.scope.note ? { note: run.scope.note } : {}), ...(run.lesson?.step ? { step: run.lesson.step } : {}) }), () => !this.refusal(cwd, run) && run.open, run);
	}
	async captureMessage(cwd: string, message: Message) {
		const run = this.runs.serving; if (!run || !run.open || this.refusal(cwd, run)) return;
		let text = "", who: HistoryEntry["who"] = "Model", id: string | undefined;
		if (message.role === "user") { who = "You"; text = contentText(message.content); id = `${run.historyId}:request`; }
		else if (message.role === "custom" && message.customType === ENTRY) { who = "You"; text = (message.details as { label?: string } | undefined)?.label ?? run.text; id = `${run.historyId}:request`; }
		else if (message.role === "assistant") text = message.content.flatMap((part) => part.type === "text" ? [part.text] : []).join("\n");
		if (text.trim()) await this.remember(cwd, run, { id: id ?? `${run.historyId}:message:${sha256(Buffer.from(JSON.stringify(message)))}`, kind: "message", who, text, time: message.timestamp, ...(message.role === "custom" ? { action: true } : {}) });
	}
	page(cwd: string, key: string): Said[] {
		if (!this.subject || this.entry(cwd)?.kind === "plan" || key !== "work" && key !== "learn") return this.conversation.page(key);
		const work = this.work(cwd), contextId = work.origin!.contextId, task = work.selection;
		const home: Home = { key, place: key, label: key === "work" ? "Work" : "Learning" };
		const saved: Said[] = historyFor(work, key, task).map((item) => ({ id: item.id, who: item.who, text: item.text, time: item.time, home, kind: "said", ...(item.report ? { report: item.report } : {}), ...(item.kind === "note" ? { note: item.note } : {}) }));
		const live = this.conversation.page(key).filter((item) => item.scope?.workId === this.subject && item.scope?.contextId === contextId && (!item.scope.note || !!work.notes[item.scope.note]) && !item.note && (item.kind === "tool" || item.kind === "thinking" || item.id.startsWith("stream:")));
		return [...saved, ...live].sort((a, b) => a.time - b.time);
	}
	persist() { this.pi.appendEntry(ENTRY, { subject: this.subject, selection: this.selection, named: this.named, tools: this.tools } satisfies Saved); }
	async restore(ctx: ExtensionContext) {
		this.active = this.on = false; await this.dispose(); this.generation++; this.sessionId = `${ctx.sessionManager.getSessionId()}:${randomUUID()}`;
		this.ledger.clear(); this.returned = undefined; this.nextInput = undefined; this.checking = false;
		const branch = ctx.sessionManager.getBranch(), data = (branch.findLast((entry) => entry.type === "custom" && entry.customType === ENTRY) as { data?: Saved } | undefined)?.data;
		this.subject = data?.subject && store.entryOf(ctx.cwd, data.subject) ? data.subject : undefined;
		this.selection = this.subject && this.entry(ctx.cwd)?.kind === "work" ? this.work(ctx.cwd).selection : data?.selection;
		this.named = data?.named; this.tools = Array.isArray(data?.tools) && data.tools.every((name) => typeof name === "string") ? data.tools : undefined;
		this.conversation.restore(branch); // Display provenance only: no lease, owner, queue, reads or provisional grant.
	}
	select(ctx: ExtensionContext, id: string) {
		if (this.subject && this.subject !== id) throw new Error("This session already has an owner. Open the other item in a new session.");
		if (!store.entryOf(ctx.cwd, id)) throw new Error("The selected Plan/Work no longer exists.");
		this.subject = id; this.selection = this.entry(ctx.cwd)?.kind === "work" ? this.work(ctx.cwd).selection : undefined;
		this.persist(); void this.returnCheck(ctx); this.changed();
	}
	async selectTask(ctx: ExtensionContext, id: string) {
		if (this.entry(ctx.cwd)?.kind === "work") { const work = store.workRecord(ctx.cwd, this.subject!), plan = store.planRecord(ctx.cwd, this.subject!); await this.runtime(ctx.cwd).selectTask({ workId: work.id, revision: work.revision }, { planId: plan.id, revision: plan.revision }, id); }
		this.selection = id; this.persist(); this.changed();
	}
	async changePlan(ctx: ExtensionContext, edit: (plan: Plan) => Plan, subject = this.subject!) {
		const plan = this.load(ctx.cwd, subject), next = edit(plan), generation = this.generation;
		this.runtime(ctx.cwd); // Passive Plan actions also need the correct editor paths before the wait.
		const guard = () => { if (!this.active || generation !== this.generation || subject !== this.subject) throw new Error("The Plan action stopped or changed; make a fresh action."); };
		await this.requireSavedPlan(subject); guard();
		const saved = await store.savePlan(ctx.cwd, subject, next, plan.revision, guard); if (saved.warning) this.problem(saved.warning); this.changed();
	}
	lessonOpen(cwd: string, subject = this.subject, task?: string) {
		if (!this.active || !subject || subject !== this.subject) return false;
		const work = store.snapshot(cwd)?.works[subject]; if (!work) return false;
		return store.contextTask(work.contexts[work.selectedContextId]) === task && !eligibility(work, work.contexts[work.selectedContextId], work.planId ? store.snapshot(cwd)?.plans[work.planId] : undefined, "teach");
	}
	memoryCurrent(run: Run) { return !run.memoryRecall || !!run.memoryRecallSnapshot && new LearningMemory().available(run.memoryRecallSnapshot); }
	canTeach(cwd: string, run?: Run): boolean {
		return !!run && run.open && run.generation === this.generation && (run.purpose === "guide" && !run.scope.note || run.purpose === "feedback" && !!run.codeCheck && run.codeCheck.connection === this.editor.connection) && run.home.key === "learn" && !!run.scope.workId && this.lessonOpen(cwd, run.scope.workId, run.scope.task) && !this.refusal(cwd, run) && this.memoryCurrent(run);
	}
	lessonTarget(cwd: string, revision: number, step: string, question: string): LessonTarget {
		const work = this.work(cwd), note = work.notes[question], binding = this.runtime(cwd).capture({ owner: { kind: "work", workId: this.subject! }, operation: "assess", ...(note ? { noteIds: [note.id] } : {}) });
		return { subject: this.subject!, task: work.selection, generation: this.generation, depth: lessonDepth(work.settings), planRevision: binding.planSnapshot?.revision, revision, step, question, binding, ...(note ? { guidance: guidanceVersion(note) } : {}) };
	}
	private uiIdle(ctx: ExtensionContext, binding: RequestBinding) { this.runtime(ctx.cwd).validate(binding); if (!ctx.isIdle() || this.runs.serving?.open || this.runs.pending.some((run) => run.open) || this.queue.length) throw new Error("Finish or stop the current request before this learning action."); }
	async nextReading(ctx: ExtensionContext, revision: number, step: string) {
		const target = this.lessonTarget(ctx.cwd, revision, step, "reading"); this.uiIdle(ctx, target.binding);
		const work = this.work(ctx.cwd); if (currentStep(journeyFor(work, target.task))?.id !== step) throw new Error("The reading step changed.");
		await this.saveWork(ctx.cwd, readNext(work, target.task, revision), target.subject, target.binding); this.continueTeaching(ctx, target);
	}
	async submitLessonAnswer(ctx: ExtensionContext, target: LessonTarget, choice: string) { await this.answer(ctx, target, choice); }
	async continueLessonAnswer(ctx: ExtensionContext, target: LessonTarget) { await this.answer(ctx, target); }
	private async answer(ctx: ExtensionContext, target: LessonTarget, choice?: string) {
		this.uiIdle(ctx, target.binding); const work = this.work(ctx.cwd, target.subject);
		const next = choice === undefined ? continueAnswer(work, target.task, target.revision, target.step, target.question) : submitAnswer(work, target.task, target.revision, target.step, target.question, choice);
		await this.saveWork(ctx.cwd, next, target.subject, target.binding); if (choice === undefined) this.continueTeaching(ctx, target);
	}
	private continueTeaching(ctx: ExtensionContext, target: LessonTarget) {
		if (currentStep(journeyFor(this.work(ctx.cwd, target.subject), target.task))) this.dispatch(ctx, "Continue from the saved feedback and current step only. Actual results are evidence, not mastery. Do not retry a single-attempt question.", { key: "learn", place: "learn", label: "Learning" }, "guide", { subject: target.subject, task: target.task }, "Continue learning");
		else this.offerClosePlan?.(ctx);
	}
	async lessonCode(ctx: ExtensionContext, target: LessonTarget, advance = false, signal?: AbortSignal, identify = false) {
		this.uiIdle(ctx, target.binding); signal?.throwIfAborted(); const connection = this.editor.connection;
		const work = this.work(ctx.cwd, target.subject), journey = journeyFor(work, target.task), step = currentStep(journey);
		if (journey?.revision !== target.revision || step?.id !== target.step || step.code?.note !== target.question) throw new Error("The captured code step changed.");
		const note = codeGuidance(work, target.task, target.question), previous = step.code.attempts.at(-1);
		if (advance) {
			if (previous?.state !== "passed") throw new Error("A completed passing check is required for Next.");
			const guard = await this.verifyLessonSource(ctx.cwd, previous.snapshot, connection); this.uiIdle(ctx, target.binding); signal?.throwIfAborted();
			await this.saveWork(ctx.cwd, nextCode(work, target.task, target.revision, target.step, previous.id), target.subject, target.binding, false, guard); this.continueTeaching(ctx, target); return;
		}
		let attribution: store.CodeAttribution | undefined;
		if (identify) {
			const choices = ["Unknown authorship", "My changes", "Model-authored changes", "Mixed changes"];
			const cancelled = signal ?? new AbortController().signal;
			const answer = (await this.ask(ctx, [{ label: "Authorship", closed: true, question: "Whose saved changes are being checked? This is your attribution, not proof of independent understanding. Assistance stays unknown. A source pass alone never establishes learner achievement.", options: choices }], cancelled, "Identify code contribution", { key: "learn", place: "learn", label: "Learn" }))[0];
			this.uiIdle(ctx, target.binding); cancelled.throwIfAborted(); if (!answer) return;
			attribution = { authorship: answer.answer === choices[1] ? "user" : answer.answer === choices[2] ? "model" : "unknown" };
			if (answer.answer === choices[3]) {
				const response = (await this.ask(ctx, [{ label: "Your part", question: "Type the concrete part you actually changed or reasoned about. Mixed artifacts cannot stand for independent implementation. Do not paste code or secrets.", options: ["Cancel check", "Leave authorship unknown"] }], cancelled, "Identify your contribution", { key: "learn", place: "learn", label: "Learn" }))[0];
				this.uiIdle(ctx, target.binding); cancelled.throwIfAborted(); if (!response || response.answer === "Cancel check") return;
				if (response.answer !== "Leave authorship unknown") { const contribution = response.answer.trim(); if (!contribution || contribution.length > 2000) throw new Error("Identify a concrete contribution in 1–2000 characters."); attribution = { authorship: "mixed", contribution }; }
			}
		}
		const baselines = previous && ["failed", "passed"].includes(previous.state) && previous.guidance === guidanceVersion(note) ? Object.fromEntries(Object.entries(previous.snapshot).map(([path, source]) => [path, source.digest])) : note.baselines!;
		const verdict = await checkFeedback(relevantFiles(note), baselines, { read: projectFiles(ctx.cwd).read, modified: (paths) => this.editor.modified(paths) });
		if (!verdict.ok) throw new Error(warning(verdict)); const guard = await this.verifyLessonSource(ctx.cwd, verdict.snapshot, connection); this.uiIdle(ctx, target.binding); signal?.throwIfAborted();
		const next = beginCode(work, target.task, target.revision, target.step, verdict.snapshot); await this.saveWork(ctx.cwd, next, target.subject, target.binding, false, guard);
		const saved = journeyFor(next, target.task)!, request = await this.newRun(ctx.cwd, "Assess only the captured saved code against its guidance. Use pair_lesson action assess; do not edit or advance. The result remains provisional until settlement.", { key: "learn", place: "learn", label: "Learning" }, "feedback", { subject: target.subject, task: target.task, note: note.id }, target.binding);
		request.codeCheck = { attempt: currentStep(saved)!.code!.attempts.at(-1)!.id, note, snapshot: verdict.snapshot, connection, ...(attribution ? { attribution } : {}) }; request.lesson = { revision: saved.revision, step: target.step }; this.send(request, "Check my changes");
	}
	async verifyLessonSource(cwd: string, snapshot: Snapshot, connection = this.editor.connection) {
		const verdict = await checkFeedback(Object.keys(snapshot), {}, { read: projectFiles(cwd).read, modified: (paths) => this.editor.modified(paths) }); if (!verdict.ok) throw new Error(warning(verdict));
		const connected = await connection;
		if (connection !== this.editor.connection || connected?.signal.aborted || Object.keys(snapshot).some((path) => verdict.snapshot[path]?.digest !== snapshot[path].digest)) throw new Error("Saved source or editor connection changed; check the code again.");
		const root = realpathSync(cwd), captured = structuredClone(snapshot);
		// No asynchronous editor/file waits in the storage queue. Recheck saved bytes and connection
		// synchronously at admission and publication after the awaited unsaved-buffer verification.
		return () => {
			if (connection !== this.editor.connection || connected?.signal.aborted) throw new Error("The editor connection changed before assessment publication.");
			for (const [path, source] of Object.entries(captured)) {
				const target = landing(root, path); if (!target || !within(root, target)) throw new Error("The assessed source location changed.");
				let bytes: Buffer | null;
				try { bytes = readFileSync(target); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; bytes = null; }
				if ((bytes ? sha256(bytes) : null) !== source.digest) throw new Error("The assessed source changed before publication; make a fresh check.");
			}
		};
	}
	async finishLessonCode(ctx: ExtensionContext, run: Run, aborted: boolean) {
		if (!run.codeCheck || !run.binding || !run.scope.workId || !run.lesson?.step) return;
		try { this.runtime(ctx.cwd).validate(run.binding, undefined, true); } catch { return; }
		const check = run.codeCheck, work = this.work(ctx.cwd, run.scope.workId), journey = journeyFor(work, run.scope.task), step = currentStep(journey), attempt = step?.code?.attempts.at(-1);
		if (!journey || step?.id !== run.lesson.step || attempt?.id !== check.attempt || attempt.state !== "checking") return;
		let valid = !aborted && run.open && !run.controller.signal.aborted && this.canTeach(ctx.cwd, run) && journey.revision === run.lesson.revision && !!work.notes[check.note.id] && guidanceVersion(work.notes[check.note.id]) === attempt.guidance;
		let publicationGuard: (() => void) | undefined;
		if (valid) try { publicationGuard = await this.verifyLessonSource(ctx.cwd, check.snapshot, check.connection); } catch { valid = false; }
		valid &&= !run.controller.signal.aborted && this.canTeach(ctx.cwd, run);
		try { await this.saveWork(ctx.cwd, finishCode(work, run.scope.task, journey.revision, step.id, check.attempt, valid), run.scope.workId, run, true, valid ? publicationGuard : undefined, check.attribution); } catch (error) { if (!this.refusal(ctx.cwd, run)) throw error; }
	}
	purposeFor(cwd: string, home: Home): Purpose {
		const entry = this.entry(cwd); if (!entry || home.key === "talk") return "ordinary";
		if (entry.kind === "plan") return entry.used || !entry.open ? "progress" : "plan";
		if (home.place === "learn") return "guide";
		return this.settings(cwd).driver === "model" ? "work" : "guide";
	}
	scopeFor(cwd: string, home: Home, purpose: Purpose): Scope {
		if (!this.subject || home.key === "talk") return {};
		const entry = this.entry(cwd), work = entry?.kind === "work" ? store.workRecord(cwd, this.subject) : undefined;
		const task = home.key.startsWith("task:") ? home.key.slice(5) : work ? store.contextTask(work.contexts[work.selectedContextId]) : undefined;
		return { subject: this.subject, ...(work ? { workId: work.id, contextId: work.selectedContextId, ...(work.planId ? { planId: work.planId } : {}) } : { planId: this.subject }), ...(task ? { task } : {}), ...(purpose === "plan" ? { step: "discuss" } : {}) };
	}
	async newRun(cwd: string, text: string, home: Home, purpose = this.purposeFor(cwd, home), scope = this.scopeFor(cwd, home, purpose), captured?: RequestBinding): Promise<Run> {
		let binding = captured; const entry = scope.subject ? store.entryOf(cwd, scope.subject) : undefined;
		const addition = scope.step === "append" || !captured && home.key === "work" && !!entry && entry.kind === "work" && explicitAddition(text);
		if (addition) {
			const planId = entry?.kind === "plan" ? entry.id : entry?.planId;
			if (!planId || !store.planRecord(cwd, planId).usedAt) throw new Error("Append needs this Work's used Plan; normal drafting retains discussion and approval.");
			if (scope.appendRevision !== undefined && store.planRecord(cwd, planId).revision !== scope.appendRevision) throw new Error("The Plan changed while preparing additions. Make a fresh explicit addition request.");
			purpose = "plan"; scope = { ...scope, planId, step: "append" };
		}
		if (entry) {
			const runtime = this.runtime(cwd), work = entry.kind === "work" ? store.workRecord(cwd, entry.id) : undefined;
			const operation = addition ? "append" : purpose === "plan" ? "plan-draft" : purpose === "progress" || purpose === "ordinary" ? "progress" : home.place === "learn" ? purpose === "feedback" ? "assess" : "teach" : purpose === "feedback" ? "feedback" : purpose === "work" ? "implement" : "guide";
			if (work) {
				const context = work.contexts[work.selectedContextId]; scope = { ...scope, workId: work.id, contextId: context.id, ...(work.planId ? { planId: work.planId } : {}), task: store.contextTask(context) };
				if (!binding && (operation === "implement" || operation === "guide")) {
					const why = eligibility(work, { ...context, participates: true }, work.planId ? store.snapshot(cwd)?.plans[work.planId] : undefined, operation); if (why) throw new Error(why);
					runtime.claim(work.id);
					if (!context.participates) {
						const planRevision = work.planId ? store.planRecord(cwd, work.planId).revision : undefined;
						const receipt = await runtime.begin({ workId: work.id, revision: work.revision }, context.id);
						const current = store.workRecord(cwd, work.id);
						if (current.authorityEpoch !== receipt.value.authorityEpoch || current.selectedContextId !== context.id || (work.planId && store.planRecord(cwd, work.planId).revision !== planRevision)) throw new Error("The requested Work or Plan changed while starting. Make a fresh explicit request.");
					}
				}
			} else scope = { ...scope, planId: entry.id };
			binding ??= runtime.capture({ owner: work ? { kind: "work", workId: work.id } : { kind: "plan", planId: entry.id }, operation, taskId: scope.task, ...(scope.note ? { noteIds: [scope.note] } : {}) }); runtime.validate(binding);
		}
		if (!addition && purpose === "plan" && entry && !scope.task && !this.load(cwd, entry.id).tasks.length) scope = { ...scope, step: "outline" };
		const originEntry = addition && this.subject !== entry?.id ? this.entry(cwd) : undefined;
		const origin = originEntry ? this.runtime(cwd).capture({ owner: originEntry.kind === "work" ? { kind: "work", workId: originEntry.id } : { kind: "plan", planId: originEntry.id }, operation: "progress" }) : undefined;
		const run = this.runs.create(purpose, text, structuredClone(scope), this.settings(cwd), binding?.planSnapshot?.revision); run.binding = binding; run.home = structuredClone(home); run.generation = this.generation;
		if (addition) run.append = { originSubject: this.subject, ...(origin ? { origin } : {}), phase: "ready" };
		if (binding) {
			const targetOff = this.runtime(cwd).register(binding, run.controller, () => run.open), originOff = origin && this.runtime(cwd).register(origin, run.controller, () => run.open);
			run.unregister = () => { targetOff(); originOff?.(); };
		}
		if (this.canTeach(cwd, run)) {
			const work = this.work(cwd, run.scope.workId), journey = journeyFor(work, run.scope.task), step = currentStep(journey); run.lesson = { revision: journey?.revision ?? 0, step: step?.id };
			try { const memory = new LearningMemory().snapshot(); if (memory.enabled) { run.memory = memory; run.memoryTopic = [work.lesson?.goal, text, step?.title, step?.content, ...reasoningFor(work, run.scope.task).slice(-10).map((entry) => entry.text)].filter(Boolean).join("\n"); } } catch { /* Memory remains optional. */ }
		}
		return run;
	}
	route(home: Home, scope?: Scope) { const display = home.key !== "talk" && scope?.subject ? structuredClone(scope) : null; this.pi.appendEntry(ROUTE, { ...home, scope: display }); this.conversation.route(home); }
	private send(run: Run, label: string) { run.queued = false; const why = run.binding ? this.refusal(run.binding.canonicalRoot, run) : undefined; if (why) { run.close(); throw new Error(why); } run.custom = true; this.route(run.home, run.scope); this.pi.sendMessage({ customType: ENTRY, content: run.text, display: true, details: { run: run.id, home: run.home, label } }, { triggerTurn: true }); this.changed(); }
	private runtimeRoot() { return this.workspace!.store.root; }
	dispatch(ctx: ExtensionContext, text: string, home: Home, purpose?: Purpose, scope?: Scope, label = text): void {
		void this.newRun(ctx.cwd, text, home, purpose, scope).then((run) => {
			const send = () => { try { this.send(run, label); } catch (error) { this.problem(error); } };
			if (!ctx.isIdle() || this.runs.pending.filter((pending) => pending.open).length > 1 || this.queue.length) { run.queued = true; this.queue.push({ label, home, task: run.scope.task, approval: run.scope.step === "approve", run: send }); } else send(); this.changed();
		}).catch(this.problem);
	}
	nextInput?: Run;
	queueInput(text: string, run: Run, images?: import("@earendil-works/pi-ai").ImageContent[]) {
		run.queued = true;
		this.queue.push({ label: text, home: run.home, task: run.scope.task, run: () => { const why = run.binding ? this.refusal(run.binding.canonicalRoot, run) : undefined; if (why) { run.close(); this.problem(why); return; } this.nextInput = run; this.pi.sendUserMessage(images?.length ? [{ type: "text", text }, ...images] : text, { expandPromptTemplates: true }); } }); this.changed();
	}
	async delivered(ctx: ExtensionContext, run: Run) {
		const why = this.refusal(ctx.cwd, run); if (why) { run.close(); this.problem(why); return; }
		if (run.append) { this.changed(); return; }
		if ((run.purpose === "work" || run.purpose === "guide") && run.scope.workId) {
			await this.progress(ctx.cwd, run, () => start()); const title = this.entry(ctx.cwd)?.title; if (title && (!this.pi.getSessionName() || this.pi.getSessionName() === this.named)) { this.pi.setSessionName(title); this.named = title; this.persist(); }
		}
		if (run.binding?.owner.kind === "work") await this.runtime(ctx.cwd).local(run.binding, { sessionProvenance: [{ sessionId: ctx.sessionManager.getSessionId(), contextId: run.binding.contextId! }] }, run.controller);
		const returned = this.returned; if (returned && returned.subject === run.scope.workId && returned.contextId === run.scope.contextId) { run.facts = returned.facts; this.returned = undefined; }
		this.changed();
	}
	contextFor(cwd: string, run: Run): Context {
		const why = this.refusal(cwd, run); if (why) return { facts: [why] };
		const work = run.scope.workId ? this.work(cwd, run.scope.workId, run.scope.contextId) : undefined, note = run.scope.note && work?.notes[run.scope.note];
		const context: Context = { facts: run.facts, ...(work && (run.home.key === "work" || run.home.key === "learn") ? { history: continuation(work, run.home.key, run.scope.task) } : {}), ...(run.codeCheck ? { note: { id: run.codeCheck.note.id, text: run.codeCheck.note.text, code: JSON.stringify(run.codeCheck.snapshot) } } : run.feedback ? { note: { id: run.feedback.notes.map((note) => note.id).join(", "), text: run.feedback.notes.map((note) => note.text).join("\n"), code: JSON.stringify(run.feedback.snapshot) } } : note ? { note: { id: note.id, text: note.text, code: "The saved location is context, not current source proof." } } : {}) };
		if (work?.origin) { context.intent = work.origin.record.intent; context.objectives = work.origin.record.learningGoals.filter((goal) => goal.status === "active").map(({ text, origin }) => ({ text, origin })); }
		if (work?.lesson && run.home.key === "learn") { context.goal = work.lesson.goal; if (this.canTeach(cwd, run)) context.lesson = { checked: !!lessonDepth(run.settings) || work.lesson.depth === "deep", journey: viewJourney(journeyFor(work, run.scope.task)), evidence: reasoningFor(work, run.scope.task).slice(-10).map(({ id, text }) => ({ id, text })), ...(run.memory ? { memoryEvidence: memoryEvidence(work, run.scope.task).slice(-10).map(({ id, kind, outcome, observedAt }) => ({ id, kind, outcome, observedAt })) } : {}), ...(run.memoryRecall ? { memoryRecall: structuredClone(run.memoryRecall) } : {}) }; }
		if (!run.scope.planId) return context;
		const plan = this.load(cwd, run.scope.planId), task = run.scope.task ? findTask(plan, run.scope.task) : undefined;
		return { ...context, goal: context.goal ?? plan.goal, ...(task ? { task: { id: task.id, name: task.name, text: taskText(task) } } : {}), others: plan.tasks.filter((other) => other !== task).map((other) => `${other.id}: ${other.name} (${stateOf(other)})`) };
	}
	async progress(cwd: string, run: Run, change: (value: Work["progress"][string]) => Work["progress"][string]) {
		if (!run.scope.workId) return; const work = this.work(cwd, run.scope.workId), key = run.scope.task ?? store.WORK_TASK;
		await this.saveWork(cwd, { ...work, progress: { ...work.progress, [key]: change(work.progress[key] ?? {}) } }, run.scope.workId, run);
	}
	label(cwd: string, task = this.selectedTask(cwd)) {
		if (!this.subject || this.entry(cwd)?.kind === "plan") return;
		const work = this.work(cwd), running = this.runs.serving;
		return labelOf({ progress: work.progress[task?.id ?? store.WORK_TASK] ?? {}, completed: task?.done ?? this.entry(cwd)?.status === "finished", running: !!running?.open && running.scope.workId === this.subject && running.scope.contextId === work.origin?.contextId });
	}
	async settled(ctx: ExtensionContext, aborted: boolean): Promise<{ run: Run; end: End } | undefined> {
		const run = this.runs.serving; if (!run) { this.runs.settle(false); return; }
		const end = classifyEnd({ aborted, report: run.report?.status, changes: !!run.slice?.after.size });
		try {
			if (run.open && !this.refusal(ctx.cwd, run) && run.scope.workId) {
				if (run.feedback) await this.changeWork(ctx.cwd, run.scope.workId, (work) => { let next: Work = work; for (const note of run.feedback!.notes) if (work.notes[note.id] && shouldAdvance({ aborted, noteUpdated: run.notesUpdated.has(note.id) })) next = { ...next, notes: advanceBaselines(next.notes, note.id, Object.fromEntries(relevantFiles(note).map((path) => [path, run.feedback!.snapshot[path]]))) }; return next; }, () => !this.refusal(ctx.cwd, run), run);
				if (run.purpose === "work" || run.purpose === "guide") await this.progress(ctx.cwd, run, (current) => settle(current, end));
			}
			if (run.slice?.after.size) { const key = `${run.scope.workId}:${run.scope.contextId}`, kept = this.ledger.get(key) ?? { slices: [], why: new Map<string, string>() }; kept.slices.push({ request: run.id, slice: run.slice, partial: end !== "ready" }); for (const { path, why } of run.report?.changes ?? []) kept.why.set(path, why); this.ledger.set(key, kept); }
		} finally { this.runs.settle(false); run.unregister?.(); this.changed(); }
		return { run, end };
	}
	next(ctx: ExtensionContext) { const generation = this.generation; setTimeout(() => { try { if (generation === this.generation && ctx.isIdle()) this.queue.next()?.run(); } catch (error) { this.problem(error); } }, 0); }
	async returnCheck(ctx: ExtensionContext) {
		const subject = this.subject, generation = this.generation; if (!subject || this.entry(ctx.cwd)?.kind !== "work") return;
		try { const work = this.work(ctx.cwd), contextId = work.origin!.contextId; if (!Object.keys(work.tracked).length) return; const files = projectFiles(ctx.cwd), report = await compareTracked(work.tracked, { stat: files.stat, modified: (paths) => this.editor.modified(paths) }), facts = factsOf(report), seen = await record(report.changed, files); if (!facts.length || generation !== this.generation) return; this.returned = { subject, contextId, facts, seen, missing: report.missing }; ctx.ui.notify(`Since Pair last worked here: ${facts.join("; ")}.`, "info"); } catch (error) { if (generation === this.generation) this.problem(error); }
	}
	async ask(ctx: ExtensionContext, questions: Question[], signal: AbortSignal, title: string, home = this.runs.serving?.home ?? TALK): Promise<Answers> { if (this.askInView && this.on && ctx.mode === "tui") return this.askInView(questions, signal, title, home); return ctx.mode === "tui" ? askTabs(ctx.ui, questions, signal, title) : askEach(ctx.ui, questions, signal, title); }
	requireSavedPlan(subject = this.subject!) { const root = this.workspace?.store.root; if (!root) return Promise.resolve(); return this.editor.requireSaved([relative(root, this.file(root, subject)), relative(root, store.planMarkdown(root, subject))], "The authoritative workspace and generated Plan projection"); }
	async showNote(ctx: ExtensionContext, id: string) { const note = this.work(ctx.cwd).notes[id], connected = await this.editor.connection; if (!note) throw new Error("This note is no longer here."); if (!connected?.capabilities.has("show")) throw new Error("No editor is connected to highlight this note."); const { show } = await import("./adapter.ts"); await show(connected.send, [{ path: note.path, start_line: note.start_line, end_line: note.end_line }], connected.signal); }
	async clearHighlight() { const connected = await this.editor.connection; if (connected?.capabilities.has("clear")) await clear(connected.send, { all: true }, connected.signal); }
	async markDone(ctx: ExtensionContext, id: string, done: boolean, signal: AbortSignal) { signal.throwIfAborted(); const work = this.work(ctx.cwd), binding = this.runtime(ctx.cwd).capture({ owner: { kind: "work", workId: this.subject! }, operation: "feedback", noteIds: [id] }); await this.saveWork(ctx.cwd, { ...work, notes: setDone(work.notes, id, done) }, this.subject, binding); }
	async dismissNote(_ctx: ExtensionContext, _id: string, signal: AbortSignal) { signal.throwIfAborted(); throw new Error("Scoped note dismissal is not enabled yet; saved learning evidence must not be orphaned. You can mark the note done."); }
	async checkNotes(ctx: ExtensionContext, ids?: string[], signal = new AbortController().signal) {
		if (this.checking || !ctx.isIdle() || !this.subject) throw new Error("Choose an idle Work before checking changes.");
		const subject = this.subject, work = this.work(ctx.cwd), notes = (ids ?? openGuidance(Object.values(work.notes)).map((note) => note.id)).map((id) => { const note = work.notes[id]; if (!note || note.kind !== "guidance") throw new Error("There is no owned guidance note to check."); return note; });
		if (!notes.length) throw new Error("There is no open guidance to check."); const task = work.selection, journey = journeyFor(work, task), step = currentStep(journey);
		if (notes.length === 1 && step?.code?.note === notes[0].id && this.lessonOpen(ctx.cwd, subject, task)) return this.lessonCode(ctx, this.lessonTarget(ctx.cwd, journey!.revision, step.id, notes[0].id), false, signal);
		const binding = this.runtime(ctx.cwd).capture({ owner: { kind: "work", workId: subject }, operation: "feedback", noteIds: notes.map((note) => note.id) }); this.checking = true;
		try { await this.editor.require("buffer_state"); const paths = [...new Set(notes.flatMap(relevantFiles))], verdict = await checkFeedback(paths, {}, { modified: (paths) => this.editor.modified(paths), read: projectFiles(ctx.cwd).read }); if (!verdict.ok) throw new Error(warning(verdict)); signal.throwIfAborted(); this.uiIdle(ctx, binding); const changed = notes.filter((note) => relevantFiles(note).some((path) => !Object.hasOwn(note.baselines ?? {}, path) || note.baselines![path] !== verdict.snapshot[path].digest)); if (!changed.length) throw new Error("No saved source changes found."); const home: Home = { key: "work", place: "work", label: "Work" }, run = await this.newRun(ctx.cwd, "Check only the identified saved snapshots against the guidance; do not implement.", home, "feedback", { subject, task, ...(changed.length === 1 ? { note: changed[0].id } : {}) }, binding); run.feedback = { notes: changed, snapshot: verdict.snapshot }; this.send(run, "Check my changes"); } finally { this.checking = false; }
	}
}
