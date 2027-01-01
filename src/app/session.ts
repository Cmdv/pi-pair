/** Explicit session opt-in, captured owners and Work-local semantic history. */
import { randomUUID } from "node:crypto";
import { busyMessage } from "../core/messages.ts";
import { explicitAddition, explicitReorder } from "../core/plans/append.ts";
import { realpathSync } from "node:fs";
import { projectAvailable, projectSelection } from "./workspace/connection.ts";
import { DRIVE_UNAVAILABLE } from "../core/projects/directory.ts";
import { relative } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { ExtensionAPI, ExtensionContext, SessionEntry } from "@earendil-works/pi-coding-agent";
import { askEach, askTabs, type Answers, type Question } from "../integrations/pi/ask.ts";
import { clear } from "../integrations/editor/adapter.ts";
import type { Range } from "../integrations/editor/protocol.ts";
import { Conversation, ROUTE, contentText, type Message, type Said } from "./conversation.ts";
import { appendHistory, changeLabel, historyFor, type ChatChange, type HistoryEntry } from "../core/work/history.ts";
import { fileChangeId, savedWorkChat } from "./work-chat.ts";
import * as saved from "../core/work/saved.ts";
import { sha256 } from "../core/files/hash.ts";
import { currentLesson, expectLessonRevision, viewLessonPath } from "../core/learning/lesson-model.ts";
import { lessonNeedsPreparation, tryNeedsCompletion } from "../core/learning/lesson-gate.ts";
import { answerLessonQuestion, type QuestionTarget } from "../core/learning/lesson-question.ts";
import { approveLessonTry, beginLessonTry, finishLessonTry, lessonTry, type TryTarget } from "../core/learning/lesson-try.ts";
import { handoff, type Handoff, type TaskHandoff } from "../core/learning/handoff.ts";
import { withTryHistory } from "./learning/try.ts";
import { referenceIds, sameThread } from "../core/learning/subjects.ts";
import { cardIds, continueAnswer, currentStep, findLesson, journeyFor, lessonOfCard, lessonsOf, readNext, reasoningFor, stepOfCard, submitAnswer, taught, viewJourney, nextLesson, lessonStart, type NextLesson } from "../core/learning/lesson.ts";
import { checkLessonHistory, lessonHistoryId, lessonQuestionAnswer, lessonQuestionFeedback } from "../core/storage/lesson-history.ts";
import { projectFiles } from "../core/files/project-files.ts";
import { LearningMemory } from "../core/memory/memory.ts";
import { memoryEvidence } from "../core/memory/evidence.ts";
import { beginCode, codeGuidance, finishCode, guidanceVersion, nextCode } from "../core/learning/code.ts";
import type { Snapshot } from "../core/learning/precheck.ts";
import { pausedExerciseCards } from "../core/work/presentation.ts";
import { advanceBaselines, openGuidance, relevantFiles, setDone } from "../core/work/cards.ts";
import { findTask, initialOutlineReady, stateOf, taskHash, taskText, type Plan } from "../core/plans/plan.ts";
import { shouldAdvance } from "../core/learning/precheck.ts";
import { userMessage } from "../core/messages.ts";
import { taskLabel } from "./requests/task-status.ts";
import { classifyEnd, settle, start, type End } from "../core/work/status.ts";
import * as store from "./workspace.ts";
import type { Work } from "../core/work/work.ts";
import type { RequestBinding } from "../core/work/lifecycle.ts";
import { lessonDepth } from "../core/work/profile.ts";
import { compareTracked, factsOf, record, type Seen } from "../core/work/tracked.ts";
import { contextPath, fingerprint, readReceipt } from "../core/storage/model.ts";
import { keepCard, keepReview, restoreReviews, saveReview, type ReviewBatch } from "./reviews.ts";
import { Editor } from "../integrations/editor/connection.ts";
import { Runs, type Purpose, type Run, type Scope } from "./requests/run.ts";
import { PlanningRecovery } from "./plans/recovery.ts";
import { eligibility, workspaceRuntime, type WorkspaceRuntime } from "./workspace-runtime.ts";
import type { Check, Context } from "./requests/prompt.ts";
import { Queue, TALK, type Home } from "./requests/routing.ts";
import { codeSources, createLearningSources, type ConfirmSavedFiles, type ReportedOutput, type SourceCheck } from "./learning/source.ts";
import { savedChanges } from "./learning/saved-changes.ts";

export const ENTRY = "pi-pair", CONTRACT = "pi-pair-contract", BRIEF = "pi-pair-brief";
/** Whether this session already holds the conversation `talk` (Work id, mode and task): a brief was written for it, or, in sessions from
 * before briefs, the model replied while it was the open conversation. Pi's compaction drops both, so history is offered again then. */
/** Plan discussion homes: "plan" for the whole Plan, "task:N" for one of its tasks. */
export const planHome = (key: string): { task?: string } | undefined => key === "plan" ? {} : /^task:[1-9][0-9]*$/.test(key) ? { task: key.slice(5) } : undefined;
export function heard(entries: SessionEntry[], talk: string) {
	let here = false;
	for (const entry of entries) {
		if (entry.type === "custom_message" && entry.customType === BRIEF && (entry.details as { talk?: string } | undefined)?.talk === talk) return true;
		if (entry.type === "custom" && entry.customType === ROUTE) {
			const home = entry.data as { key?: string; scope?: { workId?: string; subject?: string; task?: string } | null } | undefined;
			here = `${home?.scope?.workId ?? home?.scope?.subject}:${home?.key}:${home?.scope?.task ?? ""}` === talk;
		} else if (here && entry.type === "message" && entry.message.role === "assistant") return true;
	}
	return false;
}
type Saved = { subject?: string; selection?: string; named?: string; tools?: string[] };
export type PromptRequest = { text: string; home: Home; purpose?: Purpose; scope?: Scope; label: string; systemNote: boolean };
export type LessonAdvanceTarget = NextLesson & { binding: RequestBinding };
export type NativeQuestionTarget = QuestionTarget & { binding: RequestBinding };
export type NativeTryTarget = TryTarget & { binding: RequestBinding };
export type LessonTarget = { subject: string; task?: string; generation: number; depth?: "lesson" | "deep"; planRevision?: number; revision: number; step: string; question: string; guidance?: string; binding: RequestBinding };
export class Shell {
	active = false; on = false;
	subject?: string; selection?: string; named?: string; tools?: string[];
	generation = 0; checking = false;
	private retargeting = false; private preparing = 0;
	private nextTimer?: ReturnType<typeof setTimeout>;
	readonly runs = new Runs(); readonly queue = new Queue(); readonly conversation = new Conversation(); readonly editor = new Editor();
	/** The latest unfinished drafting outcome per task or outline, kept beside its Plan so a restart still explains it. Saving never
	 * changes the Plan's revision; a read that can't reach the workspace shows nothing rather than failing the page. */
	readonly planningRecovery = new PlanningRecovery({
		load: (cwd, planId, task) => {
			try { const saved = store.planNotice(cwd, planId, task); return saved && saved.reason !== "cleared" ? { id: saved.id, notice: { kind: saved.kind, ...(task ? { task } : {}), reason: saved.reason, detail: saved.detail ?? "" } } : undefined; }
			catch { return undefined; }
		},
		save: async (cwd, planId, task, { id, notice }) => {
			try {
				const reason = notice ? notice.reason === "unfinished" ? "incomplete" : notice.reason : "cleared";
				await this.runtime(cwd).rememberPlan(planId, [{ id, time: Date.now(), ...(task ? { task } : {}), who: "Model",
					text: `${task ? `Task ${task} drafting` : "Initial outlining"} ${reason}`, notice: notice ? { kind: notice.kind, reason: notice.reason, detail: notice.detail.slice(0, 4000) } : { kind: task ? "draft" : "outline", reason: "cleared" } }]);
				this.changed();
			} catch (error) { this.problem(error); }
		},
	});
	private readonly learningSources = createLearningSources(this);
	readonly ledger = new Map<string, ReviewBatch[]>();
	/** Hold plain user intent before admission; the view may choose/switch the native session and replay it. */
	requestSession?: (ctx: ExtensionContext, request: PromptRequest) => boolean;
	/** Direct model actions (unlike local grades or navigation) can wait before they mutate the Work. */
	holdModelAction?: (label: string, retry: () => unknown) => boolean;
	askInView?: (questions: Question[], signal: AbortSignal, title: string, home: Home) => Promise<Answers>;
	confirmSavedFiles?: ConfirmSavedFiles;
	/** One explicitly selected output draft, bound to the exact owning Step and saved target revision. */
	private tryOutputDraft?: { target: TryTarget; guidance: string; output: ReportedOutput };
	tryOutput(target: TryTarget, card: import("../core/work/cards.ts").Card): ReportedOutput | undefined {
		const draft = this.tryOutputDraft;
		return draft && (["workId", "contextId", "pathId", "revision", "lesson", "step", "check"] as const).every(key => draft.target[key] === target[key]) && draft.guidance === guidanceVersion(card) ? draft.output : undefined;
	}
	async attachNativeTryOutput(ctx: ExtensionContext, target: NativeTryTarget, input: (initial: string) => Promise<string | undefined>) {
		this.uiIdle(ctx, target.binding);
		const work = this.work(ctx.cwd), origin = work.origin!, step = lessonTry(work.lessonPath!, target, { workId: origin.record.id, contextId: origin.contextId, evidence: origin.record.evidence, cards: origin.record.cards });
		const card = codeGuidance(work, work.selection, step.check.card);
		if (!tryNeedsCompletion(step, card) || step.show || this.checking) throw new Error("This Exercise is not available for an output attachment.");
		this.checking = true; this.changed();
		try {
			const snapshot = await this.learningSources.outputSource(ctx.cwd, card), connection = this.editor.connection;
			this.uiIdle(ctx, target.binding);
			const text = await input(this.tryOutput(target, card)?.text ?? "");
			if (text === undefined) return;
			if (text.trim().length > 16000) throw new Error("Attach at most 16000 characters of selected output.");
			const current = await this.learningSources.outputSource(ctx.cwd, card);
			this.uiIdle(ctx, target.binding);
			if (connection !== this.editor.connection || !isDeepStrictEqual(snapshot, current)) throw new Error("The target or editor changed while attaching output; attach it again.");
			const { binding: _binding, ...owner } = target;
			this.tryOutputDraft = text.trim() ? { target: owner, guidance: guidanceVersion(card), output: { text: text.trim(), snapshot: structuredClone(snapshot) } } : undefined;
		} finally { this.checking = false; this.changed(); }
	}
	offerClosePlan?: (ctx: ExtensionContext) => void;
	/** A finished step's next one is being written: the view shows the task's steps (only if Learning is already on screen). */
	changed = () => {}; problem = (_error: unknown) => {};
	private bookkeeping: Promise<void> = Promise.resolve();
	/**
	 * Saves Pi need not wait for (delivery bookkeeping, captured messages) run one at a time, in
	 * event order, so the model request and tools start at once. Failures go to Activity.
	 */
	behind(task: () => Promise<void>): void { this.bookkeeping = this.bookkeeping.then(task).catch((error: unknown) => this.problem(error)); }
	/** Settlement and stopping read what those saves wrote. */
	caughtUp(): Promise<void> { return this.bookkeeping; }
	returned?: { subject: string; contextId: string; facts: string[]; seen: Record<string, Seen>; missing: string[] };
	private sessionId = randomUUID(); private workspace?: WorkspaceRuntime;
	readonly pi: ExtensionAPI;
	constructor(pi: ExtensionAPI) { this.pi = pi; }
	runtime(cwd: string) {
		const selected = projectSelection(cwd), root = selected?.directory.root ?? realpathSync(cwd);
		if (this.workspace && this.workspace.store.root !== root) throw new Error("The owning project changed; stop and restore before using another workspace.");
		return this.workspace ??= workspaceRuntime(root, this.sessionId, () => this.active, () => this.generation, selected?.location, selected?.directory);
	}
	private unavailable = false;
	projectChanged = (_available: boolean) => {};
	/** Observe the live pin, never a cached mount path. Losing it revokes the old generation even if the original directory returns. */
	projectReady(cwd: string) {
		const ready = projectAvailable(cwd);
		if (this.active && this.unavailable === ready) {
			this.unavailable = !ready; // Publish before notifying the UI: cancelling a prompt can synchronously redraw.
			if (!ready) {
				this.generation++; this.unwatch(); this.conversation.failPending(); this.runs.clear(); this.queue.clear();
				this.nextInput = undefined; this.returned = undefined;
			}
			this.projectChanged(ready);
		}
		return ready;
	}
	async dispose() { clearTimeout(this.nextTimer); this.nextTimer = undefined; this.unwatch(); this.conversation.failPending(); this.runs.clear(); this.queue.clear(); await this.workspace?.dispose(); this.workspace = undefined; }
	private readonly savedFiles = savedChanges(() => this.changed());
	/** A display-only lease: a frame which no longer shows the target releases all its observations. */
	beginSavedChanges() { this.savedFiles.begin(); }
	endSavedChanges() { this.savedFiles.end(); }
	savedChangeStatus(cwd: string, owner: string, against: Record<string, string | null | undefined>) { return this.savedFiles.observe(cwd, owner, against); }
	/** Compatibility for callers displaying only a changed-file list. Never checks or saves. */
	editedSince(cwd: string, against: Record<string, string | null>, owner = "legacy") { const status = this.savedChangeStatus(cwd, owner, against); return status.pending || status.error ? undefined : status.changed; }
	unwatch() { this.savedFiles.clear(); }
	async commandEffect<T>(cwd: string, run: Run | undefined, execute: () => Promise<T>): Promise<T> {
		return run?.binding ? this.runtime(cwd).commandEffect(run.binding, run.controller, execute) : this.sourceEffect(cwd, run, execute);
	}
	async sourceEffect<T>(cwd: string, run: Run | undefined, execute: () => Promise<T>): Promise<T> {
		if (run?.binding) return this.runtime(cwd).sourceEffect(run.binding, run.controller, execute);
		const runtime = this.runtime(cwd), generation = this.generation;
		runtime.acquire();
		const check = () => { if (!this.active || generation !== this.generation || run && (!run.open || run.controller.signal.aborted)) throw new Error("The source request stopped or changed; nothing was executed."); };
		return runtime.store.sourceEffect({ workId: `native:${this.sessionId}` }, check, async () => { check(); return execute(); });
	}
	entry = (cwd: string) => this.subject ? store.entryOf(cwd, this.subject) : undefined;
	load = (cwd: string, subject = this.subject!) => store.loadTasks(cwd, subject);
	file = (cwd: string, subject = this.subject!) => store.planFile(cwd, subject);
	work = (cwd: string, subject = this.subject!, contextId?: string) => store.loadWork(cwd, subject, contextId);
	settings = (cwd: string) => this.subject ? this.work(cwd).settings : store.defaults(cwd);
	taskKey = (task?: string, subject = this.subject) => `${subject ?? ""}:${(this.workspace ? store.snapshot(this.workspace.store.root) : undefined)?.works[subject ?? ""]?.selectedContextId ?? task ?? ""}`;
	/** Lazy presentation restore only: no Run, source proof, permission or reviewed mark is revived. */
	reviewBatches(cwd: string, workId = this.subject, contextId?: string, projectId?: string): ReviewBatch[] {
		const state = projectId ? store.projectPresentation(cwd, projectId) : store.snapshot(cwd), work = workId ? state?.works[workId] : undefined;
		if (!work || !state) return [];
		contextId ??= work.selectedContextId;
		const key = `${projectId ? `${projectId}:` : ""}${work.id}:${contextId}`;
		if (!this.ledger.has(key)) {
			const history = work.history.filter((entry) => entry.contextId === contextId), reviews = store.reviewsFor(cwd, work.id, contextId, projectId);
			for (const review of reviews) if (review.reportId && !history.some((entry) => entry.report && entry.id.startsWith(`${review.reportId}:`))) throw new Error("Review handback belongs to another context or is missing.");
			this.ledger.set(key, restoreReviews(reviews, history));
		}
		return this.ledger.get(key)!;
	}
	/** Publish completed guarded writes for live browsing; durable review receipts still wait for settlement. */
	publishChanges(cwd: string, run: Run) {
		if (!run.scope.workId || !run.scope.contextId || !run.slice?.after.size) return;
		try {
			keepReview(this.reviewBatches(cwd, run.scope.workId, run.scope.contextId), run, true);
			this.changed();
		} catch (error) { this.problem(error); } // Presentation failure must not report an already-saved edit as failed.
	}
	/** A new Build card belongs to the interval it was made in. Save its membership now, under the request's captured Work/context,
	 * so it survives even if the request ends before any edit or handback. Learning guidance and lesson requests keep their own place. */
	async recordCard(cwd: string, run: Run, card: string) {
		const { workId, contextId } = run.scope;
		if (!workId || !contextId || run.home.key !== "work" || run.lesson || run.scope.workCard || run.feedback) return;
		try {
			const batch = keepCard(this.reviewBatches(cwd, workId, contextId), run, card); if (!batch) return;
			this.changed();
			if (!run.binding) throw new Error("The interval has no captured Work owner.");
			const review = saveReview(cwd, batch, contextId);
			const receipt = await this.runtime(cwd).bound(run.binding, run.controller, false,
				(store) => store.saveReview(workId, review, batch.receipt ? fingerprint(batch.receipt) : null));
			batch.receipt = receipt.value;
		} catch (error) { this.problem(`Card saved; its place in this Build interval could not be saved: ${(error as Error).message}`); }
	}
	/** The source effect succeeded. Chat keeps its name and destination; the Interval owns the comparison. */
	async rememberFileChange(cwd: string, run: Run, call: string, tool: ChatChange["tool"], path: string) {
		const binding = run.binding;
		if (binding?.owner.kind !== "work" || !binding.contextId || binding.operation !== "implement" || run.home.key !== "work") return;
		try {
			const change: ChatChange = { tool, path };
			const receipt = await this.runtime(cwd).local(binding, { history: [{ workId: binding.owner.workId, contextId: binding.contextId,
				id: fileChangeId(run.historyId, call), time: Date.now(), kind: "file-change", who: "Model", channel: "work", text: changeLabel(change), change,
				...(run.scope.workCard ? { workCard: run.scope.workCard } : {}) }] }, run.controller);
			for (const warning of receipt.warnings) this.problem(warning);
		} catch (error) { this.problem(`File saved; its chat note could not be saved: ${(error as Error).message}`); }
	}
	selectedTask(cwd: string) {
		if (this.entry(cwd)?.kind === "work") { const work = store.workRecord(cwd, this.subject!), id = store.contextTask(work.contexts[work.selectedContextId]); return id ? findTask(this.load(cwd), id) : undefined; }
		if (!this.entry(cwd)?.onPlan) return;
		return findTask(this.load(cwd), this.selection ?? "");
	}
	refusal(cwd: string, run?: Run): string | undefined {
		if (!this.projectReady(cwd)) return DRIVE_UNAVAILABLE;
		if (run?.append && (run.append.originSubject !== this.subject || run.generation !== this.generation)) return "The originating append owner changed; make a fresh explicit addition request.";
		if (!run?.binding) return run?.scope.subject ? "This request has no captured workspace owner." : undefined;
		try { if (run.append?.origin) this.runtime(cwd).validate(run.append.origin, run.controller); this.runtime(cwd).validate(run.binding, run.controller); } catch (error) { return (error as Error).message; }
		return undefined;
	}
	async saveWork(cwd: string, work: store.WorkView, subject = this.subject!, request?: Run | RequestBinding, settlement = false, publicationGuard?: () => void, attribution?: store.CodeAttribution) {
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
	async changeWork(cwd: string, subject: string, edit: (work: store.WorkView) => store.WorkView, guard = () => true, request?: Run | RequestBinding, settlement = false, publicationGuard?: () => void) {
		if (!guard() || !store.entryOf(cwd, subject)) return;
		// A request changes the context it was sent from, never whichever is selected when it settles.
		const contextId = request && "controller" in request ? request.scope.contextId : undefined;
		const work = this.work(cwd, subject, contextId), next = edit(work);
		if (!guard()) throw new Error("This action changed or was cancelled.");
		if (next !== work) await this.saveWork(cwd, next, subject, request, settlement, publicationGuard);
	}
	async remember(cwd: string, run: Run, entry: Pick<HistoryEntry, "id" | "kind" | "who" | "text"> & { workCard?: string; time?: number; action?: true; probe?: true; report?: HistoryEntry["report"] }) {
		// A learning probe is learning history even when teaching starts from the Work chat.
		const subject = run.scope.workId, channel = entry.probe ? "learn" : run.home.key; if (run.append) return;
		if (!subject && run.scope.planId && planHome(channel)) {
			if (this.refusal(cwd, run) || !run.open) return;
			const task = planHome(channel)!.task;
			await this.runtime(cwd).rememberPlan(run.scope.planId, [{ id: entry.id, time: entry.time ?? Date.now(), ...(task ? { task } : {}), who: entry.who, text: entry.text, ...(entry.action ? { action: true as const } : {}) }]);
			this.changed(); return;
		}
		if (!subject || channel !== "work" && channel !== "learn") return;
		await this.changeWork(cwd, subject, (work) => {
			// The captured subject, not current focus or the current teaching position, owns a reply.
			if (work.lessonPath) {
				const { lesson, stepId, pathId } = run.scope, path = work.lessonPath, at = path.lessons.findIndex((part) => part.id === lesson), part = path.lessons[at];
				if (pathId && pathId !== path.id || lesson && (!part || at > path.position) || stepId && !part?.steps.some((step) => step.id === stepId)) throw new Error("The learning subject changed; this message was not saved.");
				return appendHistory(work, { ...entry, time: entry.time ?? Date.now(), channel: lesson ? "learn" : channel, ...(run.scope.task ? { task: run.scope.task } : {}), ...(lesson ? { lesson } : {}), ...(stepId ? { step: stepId } : {}) });
			}
			const { card, lesson, stepId } = run.scope, journey = journeyFor(work, run.scope.task);
			const step = card ? journey?.steps[stepOfCard(journey, card)]?.id : stepId;
			if ((card || lesson || stepId) && (!step || !journey?.steps.some((item) => item.id === step) || lesson && !card && !lessonsOf(journey.steps.find((item) => item.id === step)).some((item) => item.id === lesson)))
				throw new Error("The lesson this conversation is about is no longer in the path; this message was not saved.");
			// Teaching can enter from either task view; step dialogue keeps the existing learning channel.
			return appendHistory(work, { ...entry, time: entry.time ?? Date.now(), channel: step ? "learn" : channel, ...(run.scope.task ? { task: run.scope.task } : {}), ...(run.scope.workCard ? { workCard: run.scope.workCard } : {}), ...(step ? { step } : {}), ...(card && step ? { card } : {}), ...(lesson && !card && step ? { lesson } : {}) });
		}, () => !this.refusal(cwd, run) && run.open, run);
	}
	async captureMessage(cwd: string, message: Message, run = this.runs.serving) {
		if (!run || !run.open || this.refusal(cwd, run)) return;
		let text = "", who: HistoryEntry["who"] = "Model", id: string | undefined;
		if (message.role === "user") { who = "You"; text = contentText(message.content); id = `${run.historyId}:request`; }
		// Check my changes is already in the card's conversation as the check itself.
		else if (message.role === "custom" && message.customType === ENTRY && (run.codeCheck && run.purpose === "feedback" || (message.details as { systemNote?: boolean } | undefined)?.systemNote)) return;
		else if (message.role === "custom" && message.customType === ENTRY) { who = "You"; text = (message.details as { label?: string } | undefined)?.label ?? run.text; id = `${run.historyId}:request`; }
		else if (message.role === "assistant" && message.stopReason !== "error") text = message.content.flatMap((part) => part.type === "text" ? [part.text] : []).join("\n");
		if (text.trim()) {
			await this.remember(cwd, run, { id: id ?? `${run.historyId}:message:${sha256(Buffer.from(JSON.stringify(message)))}`, kind: "message", who, text, time: message.timestamp, ...(message.role === "custom" ? { action: true } : {}) });
			if (who === "Model") run.hasReply = true;
		}
	}
	page(cwd: string, key: string): Said[] {
		const entry = this.subject ? this.entry(cwd) : undefined, plan = planHome(key);
		if (plan && entry) return this.planPage(cwd, entry.kind === "plan" ? entry.id : entry.planId, key, plan.task);
		if (!this.subject || entry?.kind === "plan" || key !== "work" && key !== "learn") return this.conversation.page(key);
		const work = this.work(cwd), contextId = work.origin!.contextId, saved = savedWorkChat(work, key);
		const savedIds = new Set(saved.map((item) => item.id));
		const live = this.conversation.page(key).filter((item) => !savedIds.has(item.kind === "tool" && item.scope?.historyId ? fileChangeId(item.scope.historyId, item.id) : item.id) && item.scope?.workId === this.subject && item.scope?.contextId === contextId && (!item.scope.workCard || !!work.cards[item.scope.workCard]) && !item.workCard && (item.delivery || item.kind === "tool" || item.kind === "thinking" || item.systemNote || item.interruption || item.id.startsWith("stream:")));
		return [...saved, ...live].sort((a, b) => a.time - b.time);
	}
	/** A Plan's saved discussion, with this session's live tool activity. Sessions from before it was saved keep their transcript. */
	private planPage(cwd: string, planId: string | undefined, key: string, task?: string): Said[] {
		const live = this.conversation.page(key).filter((item) => item.scope ? item.scope.planId === planId && item.scope.task === task : !item.delivery), saved = planId && store.entryOf(cwd, planId) ? store.planTalk(cwd, planId, task) : [];
		if (!saved.length) return live;
		const home: Home = { key, place: task ? "task" : "plan", label: key }, first = saved[0].time;
		const said: Said[] = saved.map((item) => ({ id: item.id, who: item.who, text: item.text, time: item.time, home, kind: "said", ...(item.id.endsWith(":question") ? { question: true as const } : {}) }));
		const savedIds = new Set(saved.map((item) => item.id));
		const rest = live.filter((item) => !savedIds.has(item.id) && (item.delivery || item.time < first || item.kind === "tool" || item.kind === "thinking" || item.interruption || item.id.startsWith("stream:")));
		return [...rest, ...said].sort((a, b) => a.time - b.time);
	}
	persist() { this.pi.appendEntry(ENTRY, { subject: this.subject, selection: this.selection, named: this.named, tools: this.tools } satisfies Saved); }
	async restore(ctx: ExtensionContext) {
		this.active = this.on = this.unavailable = false; await this.dispose(); this.generation++; this.sessionId = `${ctx.sessionManager.getSessionId()}:${randomUUID()}`;
		this.ledger.clear(); this.returned = undefined; this.nextInput = undefined; this.checking = false;
		const branch = ctx.sessionManager.getBranch(), data = (branch.findLast((entry) => entry.type === "custom" && entry.customType === ENTRY) as { data?: Saved } | undefined)?.data;
		this.subject = data?.subject && projectAvailable(ctx.cwd) && store.entryOf(ctx.cwd, data.subject) ? data.subject : undefined;
		this.selection = this.subject && this.entry(ctx.cwd)?.kind === "work" ? this.work(ctx.cwd).selection : data?.selection;
		this.named = data?.named; this.tools = Array.isArray(data?.tools) && data.tools.every((name) => typeof name === "string") ? data.tools : undefined;
		this.conversation.restore(branch); // Display provenance only: no lease, owner, queue, reads or provisional grant.
	}
	/** Cover input admission's render yield as well as asynchronous request binding. */
	holdAdmission(): () => void {
		if (this.retargeting) throw new Error(busyMessage());
		this.preparing++;
		return () => { this.preparing--; };
	}
	requireIdle(ctx: ExtensionContext) {
		if (!ctx.isIdle() || this.retargeting || this.preparing || this.runs.serving?.open || this.runs.pending.some((run) => run.open) || this.queue.length || this.checking) throw new Error(busyMessage());
	}
	/** Explicitly adopt or stop an item: retain Pi's transcript, not the old owner's authority. */
	async retarget(ctx: ExtensionContext, id?: string) {
		this.requireIdle(ctx);
		if (id && !store.entryOf(ctx.cwd, id)) throw new Error("The selected Plan/Work no longer exists.");
		if (this.subject === id) return;
		this.retargeting = true;
		const generation = ++this.generation;
		try {
			await this.dispose(); // Drain effects and release the previous Work's ownership before adopting another.
			if (!this.active || generation !== this.generation || !ctx.isIdle()) throw new Error("The current item changed during confirmation. Choose the item again.");
			if (id && !store.entryOf(ctx.cwd, id)) throw new Error("The selected Plan/Work no longer exists.");
			this.ledger.clear(); this.returned = undefined; this.nextInput = undefined;
			this.subject = undefined; this.selection = undefined;
			if (id) this.select(ctx, id);
			else {
				this.conversation.scope = undefined; this.nameItem();
				this.persist(); this.route(TALK); this.changed();
			}
		} finally { this.retargeting = false; }
	}
	/** Pi accepts the empty string to clear a title. A manual title is never Pair's to change. */
	syncName(cwd: string) {
		const before = this.named;
		this.nameItem(this.entry(cwd)?.title);
		if (this.named !== before) this.persist();
	}
	private nameItem(title?: string) {
		const current = this.pi.getSessionName();
		if (current && current !== this.named) { this.named = undefined; return; }
		if ((current || undefined) !== title) this.pi.setSessionName(title ?? "");
		this.named = title;
	}
	select(ctx: ExtensionContext, id: string) {
		if (this.subject && this.subject !== id) throw new Error("Start the item before sending it a request.");
		if (!store.entryOf(ctx.cwd, id)) throw new Error("The selected Plan/Work no longer exists.");
		this.subject = id; this.selection = this.entry(ctx.cwd)?.kind === "work" ? this.work(ctx.cwd).selection : undefined;
		this.nameItem(this.entry(ctx.cwd)?.title); this.persist(); void this.returnCheck(ctx).catch(this.problem); this.changed();
	}
	async selectTask(ctx: ExtensionContext, id: string) {
		if (this.entry(ctx.cwd)?.kind === "work") { if (this.selectedTask(ctx.cwd)?.id === id) return; this.requireIdle(ctx); const work = store.workRecord(ctx.cwd, this.subject!), plan = work.planId ? store.planRecord(ctx.cwd, this.subject!) : undefined; await this.runtime(ctx.cwd).selectTask({ workId: work.id, revision: work.revision }, plan ? { planId: plan.id, revision: plan.revision } : undefined, id); }
		this.selection = id; this.persist(); this.changed();
	}
	async reorderPlan(ctx: ExtensionContext, order: readonly string[], subject = this.subject!, expected?: number, actionGuard = () => {}) {
		const plan = this.load(ctx.cwd, subject), generation = this.generation;
		if (expected !== undefined && plan.revision !== expected) throw new Error("The Plan order changed while choosing a move. Make a fresh choice.");
		this.runtime(ctx.cwd);
		const guard = () => { if (!this.active || generation !== this.generation || subject !== this.subject) throw new Error("The Plan action stopped or changed; make a fresh action."); actionGuard(); };
		await this.requireSavedPlan(subject); guard();
		const saved = await store.reorderPlan(ctx.cwd, subject, order, plan.revision, guard); if (saved.warning) this.problem(saved.warning); this.changed();
		return saved;
	}
	async changePlan(ctx: ExtensionContext, edit: (plan: Plan) => Plan, subject = this.subject!) {
		const plan = this.load(ctx.cwd, subject), next = edit(plan), generation = this.generation, owner = this.subject;
		this.runtime(ctx.cwd); // Passive Plan actions also need the correct editor paths before the wait.
		const guard = () => { if (!this.active || generation !== this.generation || owner !== this.subject) throw new Error("The Plan action stopped or changed; make a fresh action."); };
		await this.requireSavedPlan(subject); guard();
		const saved = await store.savePlan(ctx.cwd, subject, next, plan.revision, guard); if (saved.warning) this.problem(saved.warning); this.changed();
	}
	/** The user's answers to one task's questions, new or changed (see answerPlan). */
	async answerPlan(ctx: ExtensionContext, task: string, answers: Record<string, string>, subject = this.subject!) {
		const plan = this.load(ctx.cwd, subject), generation = this.generation, owner = this.subject;
		this.runtime(ctx.cwd);
		const guard = () => { if (!this.active || generation !== this.generation || owner !== this.subject) throw new Error("The Plan action stopped or changed; make a fresh action."); };
		await this.requireSavedPlan(subject); guard();
		const saved = await store.answerPlan(ctx.cwd, subject, task, answers, plan.revision, guard); if (saved.warning) this.problem(saved.warning); this.changed();
	}
	lessonOpen(cwd: string, subject = this.subject, task?: string) {
		if (!this.active || !subject || subject !== this.subject) return false;
		const work = store.snapshot(cwd)?.works[subject]; if (!work) return false;
		return store.contextTask(work.contexts[work.selectedContextId]) === task && !eligibility(work, work.contexts[work.selectedContextId], work.planId ? store.snapshot(cwd)?.plans[work.planId] : undefined, "teach");
	}
	memoryCurrent(run: Run) { return !run.memoryRecall || !!run.memoryRecallSnapshot && new LearningMemory().available(run.memoryRecallSnapshot); }
	canTeach(cwd: string, run?: Run): boolean {
		return !!run && run.open && run.generation === this.generation && (run.purpose === "guide" && !run.scope.workCard || run.purpose === "feedback" && !!run.codeCheck && run.codeCheck.connection === this.editor.connection) && (run.home.key === "learn" || run.binding?.operation === "teach") && !!run.scope.workId && this.lessonOpen(cwd, run.scope.workId, run.scope.task) && !this.refusal(cwd, run) && this.memoryCurrent(run);
	}
	canProbe(cwd: string, run: Run): boolean { return !!run.lesson && this.canTeach(cwd, run); }
	lessonTarget(cwd: string, revision: number, step: string, question: string): LessonTarget {
		const work = this.work(cwd), card = work.cards[question], binding = this.runtime(cwd).capture({ owner: { kind: "work", workId: this.subject! }, operation: "assess", ...(card ? { cardIds: [card.id] } : {}) });
		return { subject: this.subject!, task: work.selection, generation: this.generation, depth: lessonDepth(work.settings), planRevision: binding.planSnapshot?.revision, revision, step, question, binding, ...(card ? { guidance: guidanceVersion(card) } : {}) };
	}
	private uiIdle(ctx: ExtensionContext, binding: RequestBinding) { this.runtime(ctx.cwd).validate(binding); if (!ctx.isIdle() || this.runs.serving?.open || this.runs.pending.some((run) => run.open) || this.queue.length) throw new Error(busyMessage()); }
	/** Capture one explicit native Next, with the displayed owner, revision and Lesson identity. */
	nextLessonTarget(cwd: string, expected: NextLesson): LessonAdvanceTarget {
		if (expected.workId !== this.subject) throw new Error("Next lesson belongs to another Work.");
		const work = this.work(cwd), path = work.lessonPath;
		if (!path || work.origin!.contextId !== expected.contextId) throw new Error("Next lesson belongs to another learning context.");
		const binding = this.runtime(cwd).capture({ owner: { kind: "work", workId: expected.workId }, contextId: expected.contextId, operation: "teach",
			cardIds: path.lessons[path.position]?.steps.flatMap((step) => step.kind === "try" ? [step.check.card] : []) ?? [] });
		return { ...expected, binding };
	}
	/** Check completion never calls this. The reader consumes the returned first-step destination only after commit. */
	async nextLesson(ctx: ExtensionContext, target: LessonAdvanceTarget) {
		this.uiIdle(ctx, target.binding);
		if (target.workId !== this.subject || target.binding.owner.kind !== "work" || target.binding.owner.workId !== target.workId || target.binding.contextId !== target.contextId) throw new Error("Next lesson belongs to another Work/context.");
		const work = this.work(ctx.cwd), record = work.origin!.record, context = record.contexts[target.contextId], path = context?.lessonPath;
		if (!path || work.origin!.contextId !== target.contextId) throw new Error("The current lesson context changed.");
		checkLessonHistory(record, context);
		const next = nextLesson(path, target, { workId: record.id, contextId: context.id, evidence: record.evidence, cards: record.cards });
		await this.saveWork(ctx.cwd, { ...work, lessonPath: next }, record.id, target.binding);
		return lessonStart(next);
	}
	/** Explicit Start, or the preparation requested by an explicit Next after its destination is saved. */
	async startNativeLesson(ctx: ExtensionContext, target: NextLesson) {
		const work = this.work(ctx.cwd), path = work.lessonPath, lesson = path && currentLesson(path);
		if (!path || target.workId !== this.subject || work.origin?.contextId !== target.contextId || lesson?.id !== target.lesson) throw new Error("The current Lesson changed. Open it again before starting.");
		expectLessonRevision(path, target);
		if (!lessonNeedsPreparation(path, lesson)) return;
		this.requireIdle(ctx);
		if (this.holdModelAction?.("Start lesson", () => this.startNativeLesson(ctx, target))) return;
		const binding = this.runtime(ctx.cwd).capture({ owner: { kind: "work", workId: target.workId }, contextId: target.contextId, operation: "teach" });
		const where = { pathId: path.id, lesson: lesson.id };
		const run = await this.newRun(ctx.cwd, "Prepare this current Lesson. Keep its existing Steps; teach Read/Code content only where needed and prepare a Try or Question for Guided practice. Do not repeat saved teaching or advance.",
			{ key: "learn", place: "learn", label: `Lesson ${path.position + 1}`, ...where }, "guide", { subject: target.workId, task: work.selection, ...where, write: true }, binding);
		try {
			if (!ctx.isIdle() || this.runs.serving?.open || this.runs.pending.some((pending) => pending.open && pending !== run) || this.queue.length || this.checking) throw new Error(busyMessage());
			this.send(run, "Start lesson");
		} catch (error) { run.close(); throw error; }
	}
	async handoffTry(ctx: ExtensionContext, target: Handoff) {
		const { binding } = this.nextLessonTarget(ctx.cwd, target); this.uiIdle(ctx, binding);
		if (this.checking) throw new Error("Wait for the saved-file check to finish.");
		const work = this.work(ctx.cwd);
		if (target.implement) {
			if (target.scope === "task" || target.scope === "step" && !target.step || !target.show) throw new Error("Choose current coding Exercises to implement.");
			const path = work.lessonPath!, origin = work.origin!;
			const selected = path.lessons[path.position]?.steps.filter(step => step.kind === "try" && tryNeedsCompletion(step, work.cards[step.check.card]) && (target.scope !== "step" || step.id === target.step)) ?? [];
			if (!selected.length) throw new Error("There are no pending coding Exercises here.");
			const expected = selected.map(step => {
				if (step.kind !== "try") throw new Error("Choose a coding Exercise.");
				const captured = { ...target, step: step.id, check: step.check.id };
				lessonTry(path, captured, { workId: origin.record.id, contextId: origin.contextId, evidence: origin.record.evidence, cards: origin.record.cards });
				return captured;
			});
			const cards = selected.flatMap(step => step.kind === "try" ? [step.check.card] : []);
			if (target.exercises?.length !== expected.length || expected.some((step, i) => !target.exercises?.some(captured => captured.step === step.step && captured.check === step.check && captured.guidance === binding.cards?.[cards[i]]))) throw new Error("The captured Exercises or guidance changed. Review the scope again.");
			if (this.holdModelAction?.("Implement Exercises", () => this.handoffTry(ctx, target))) return;
			const runtime = this.runtime(ctx.cwd), context = origin.record.contexts[origin.contextId];
			const why = eligibility(origin.record, { ...context, participates: true }, origin.record.planId ? store.snapshot(ctx.cwd)?.plans[origin.record.planId] : undefined, "implement-step"); if (why) throw new Error(why);
			let epoch = origin.record.authorityEpoch;
			if (!context.participates) {
				const receipt = await runtime.bound(binding, undefined, false, (storage) => storage.setParticipation({ workId: target.workId, revision: origin.record.revision }, target.contextId, true));
				epoch = receipt.value.authorityEpoch;
			}
			const implementation = runtime.capture({ owner: { kind: "work", workId: target.workId }, contextId: target.contextId, operation: "implement-step", cardIds: cards });
			if (implementation.workEpoch !== epoch || implementation.pathSnapshot?.pathId !== target.pathId || implementation.pathSnapshot.revision !== target.revision || implementation.pathSnapshot.lessonId !== target.lesson
				|| implementation.planSnapshot?.revision !== binding.planSnapshot?.revision || implementation.taskSnapshot?.taskHash !== binding.taskSnapshot?.taskHash
				|| cards.some(card => implementation.cards?.[card] !== binding.cards?.[card])) throw new Error("These Exercises changed while handing them over. Choose them again.");
			const where = { pathId: path.id, lesson: target.lesson, ...(target.scope === "step" ? { stepId: target.step } : {}) }, label = target.scope === "step" ? "Model implements step" : "Model implements steps";
			const run = await this.newRun(ctx.cwd, label, { key: "learn", place: "learn", label, ...where }, "work", { subject: target.workId, task: work.selection, ...where }, implementation);
			run.implementation = { kind: "exercises", targets: expected };
			try {
				if (!ctx.isIdle() || this.runs.serving?.open || this.runs.pending.some((pending) => pending.open && pending !== run) || this.queue.length || this.checking) throw new Error(busyMessage());
				this.send(run, label, true);
			} catch (error) { run.close(); throw error; }
			return;
		}
		const { next, missing } = handoff(work.lessonPath!, target);
		if (missing.length && this.holdModelAction?.("Prepare example", () => this.handoffTry(ctx, target))) return;
		await this.saveWork(ctx.cwd, { ...work, lessonPath: next }, target.workId, binding);
		if (!missing.length) return;
		// Older Tries have no pre-authored example. Generate only the missing material on explicit request.
		this.uiIdle(ctx, binding);
		const label = `Show me this ${target.scope}`, where = { lesson: target.lesson, ...(target.step ? { stepId: target.step } : {}) };
		const run = await this.newRun(ctx.cwd, label, { key: "learn", place: "learn", label, ...where }, "guide", { subject: target.workId, task: work.selection, pathId: next.id, ...where }, binding);
		run.examples = missing;
		try { this.send(run, label, true); } catch (error) { run.close(); throw error; }
	}
	/** An explicit task-brief handoff; delivery never fabricates learning completion. */
	async handoffTask(ctx: ExtensionContext, target: TaskHandoff) {
		if (target.workId !== this.subject) throw new Error("This task belongs to another Work.");
		const work = this.work(ctx.cwd), origin = work.origin!, context = origin.record.contexts[origin.contextId];
		if (origin.contextId !== target.contextId || store.contextTask(context) !== target.task) throw new Error("The selected task changed. Open its menu again.");
		const runtime = this.runtime(ctx.cwd), binding = runtime.capture({ owner: { kind: "work", workId: target.workId }, contextId: target.contextId, operation: "progress" });
		this.uiIdle(ctx, binding);
		if (this.checking) throw new Error("Wait for the saved-file check to finish.");
		const matches = (captured: RequestBinding) => (captured.planSnapshot?.taskHash ?? captured.taskSnapshot?.taskHash) === target.definition && captured.planSnapshot?.revision === target.planRevision;
		if (!matches(binding)) throw new Error("The approved task brief changed. Review it again before implementation.");
		if (this.holdModelAction?.("Implement task", () => this.handoffTask(ctx, target))) return;
		const why = eligibility(origin.record, { ...context, participates: true }, origin.record.planId ? store.snapshot(ctx.cwd)?.plans[origin.record.planId] : undefined, "implement-task"); if (why) throw new Error(why);
		let epoch = origin.record.authorityEpoch;
		if (!context.participates) {
			const receipt = await runtime.bound(binding, undefined, false, storage => storage.setParticipation({ workId: target.workId, revision: origin.record.revision }, target.contextId, true));
			epoch = receipt.value.authorityEpoch;
		}
		const implementation = runtime.capture({ owner: { kind: "work", workId: target.workId }, contextId: target.contextId, operation: "implement-task" });
		if (implementation.workEpoch !== epoch || !matches(implementation)) throw new Error("The task changed while handing it over. Choose it again.");
		const label = "Model implements task";
		const run = await this.newRun(ctx.cwd, label, { key: "work", place: "learn", label, overview: true }, "work", { subject: target.workId, task: target.task }, implementation);
		run.implementation = { kind: "task", target: structuredClone(target) };
		try {
			if (!ctx.isIdle() || this.runs.serving?.open || this.runs.pending.some(pending => pending.open && pending !== run) || this.queue.length || this.checking) throw new Error(busyMessage());
			this.send(run, label, true);
		} catch (error) { run.close(); throw error; }
	}
	async nextReading(ctx: ExtensionContext, revision: number, step: string) {
		const target = this.lessonTarget(ctx.cwd, revision, step, "reading"); this.uiIdle(ctx, target.binding);
		const work = this.work(ctx.cwd); if (currentStep(journeyFor(work, target.task))?.id !== step) throw new Error("The reading step changed.");
		await this.saveWork(ctx.cwd, readNext(work, target.task, revision), target.subject, target.binding); this.continueTeaching(ctx, target);
	}
	/** Save the single attempt and feedback only. The user chooses Next separately, for either outcome. */
	async submitLessonAnswer(ctx: ExtensionContext, target: LessonTarget, choice: string) {
		this.uiIdle(ctx, target.binding); const work = this.work(ctx.cwd, target.subject);
		await this.saveWork(ctx.cwd, submitAnswer(work, target.task, target.revision, target.step, target.question, choice), target.subject, target.binding);
	}
	nativeQuestionTarget(cwd: string, expected: QuestionTarget): NativeQuestionTarget {
		const work = this.work(cwd);
		if (expected.workId !== this.subject || expected.contextId !== work.origin!.contextId || expected.pathId !== work.lessonPath?.id) throw new Error("This Question belongs to another Work/context/path.");
		return { ...expected, binding: this.runtime(cwd).capture({ owner: { kind: "work", workId: expected.workId }, contextId: expected.contextId, operation: "assess" }) };
	}
	async submitNativeQuestion(ctx: ExtensionContext, target: NativeQuestionTarget, choice: string) {
		this.uiIdle(ctx, target.binding);
		const work = this.work(ctx.cwd), origin = work.origin!;
		if (target.workId !== this.subject || target.contextId !== origin.contextId || target.binding.owner.kind !== "work" || target.binding.owner.workId !== target.workId || target.binding.contextId !== target.contextId || !work.lessonPath) throw new Error("This Question's owning context changed.");
		checkLessonHistory(origin.record, origin.record.contexts[origin.contextId]);
		const path = answerLessonQuestion(work.lessonPath, target, choice, { workId: origin.record.id, contextId: origin.contextId, evidence: origin.record.evidence, cards: origin.record.cards });
		const step = path.lessons[path.position].steps.find((step) => step.id === target.step)!;
		if (step.kind !== "question") throw new Error("The Question changed.");
		const question = step.question, attempt = question.attempt!, scope = { channel: "learn" as const, lesson: target.lesson, step: target.step, check: question.id, attempt: attempt.id, time: Date.now() };
		let next = appendHistory(work, { ...scope, id: lessonHistoryId(path.id, attempt.id, "answer"), kind: "answer", who: "You", text: lessonQuestionAnswer(question) });
		next = appendHistory(next, { ...scope, id: lessonHistoryId(path.id, attempt.id, "feedback"), kind: "message", who: "Model", text: lessonQuestionFeedback(question) });
		await this.saveWork(ctx.cwd, { ...next, lessonPath: path }, target.workId, target.binding);
	}
	nativeTryTarget(cwd: string, expected: TryTarget): NativeTryTarget {
		const work = this.work(cwd), origin = work.origin!;
		if (expected.workId !== this.subject || expected.contextId !== origin.contextId || expected.pathId !== work.lessonPath?.id) throw new Error("This Try belongs to another Work/context/path.");
		const step = lessonTry(work.lessonPath, expected, { workId: origin.record.id, contextId: origin.contextId, evidence: origin.record.evidence, cards: origin.record.cards });
		return { ...expected, binding: this.runtime(cwd).capture({ owner: { kind: "work", workId: expected.workId }, contextId: expected.contextId, operation: "teach", cardIds: [step.check.card] }) };
	}
	/** User-confirmed, saved as an override rather than assessed evidence. */
	async approveNativeTry(ctx: ExtensionContext, target: NativeTryTarget) {
		this.requireIdle(ctx);
		this.runtime(ctx.cwd).validate(target.binding);
		const work = this.work(ctx.cwd), origin = work.origin!, path = work.lessonPath;
		if (!path || target.workId !== this.subject || target.contextId !== origin.contextId) throw new Error("This Try's owning context changed.");
		const record = origin.record, context = record.contexts[origin.contextId];
		checkLessonHistory(record, context);
		const next = approveLessonTry(path, target, { workId: record.id, contextId: context.id, evidence: record.evidence, cards: record.cards });
		await this.saveWork(ctx.cwd, withTryHistory(work, next, target), target.workId, target.binding);
	}
	async checkNativeTry(ctx: ExtensionContext, target: NativeTryTarget, signal?: AbortSignal) {
		this.uiIdle(ctx, target.binding);
		if (this.holdModelAction?.("Check Exercise", () => this.checkNativeTry(ctx, target, signal))) return;
		if (this.checking) throw new Error("A saved-file check is already waiting.");
		this.checking = true; this.changed();
		try {
			const work = this.work(ctx.cwd), origin = work.origin!, path = work.lessonPath!;
			const links = { workId: origin.record.id, contextId: origin.contextId, evidence: origin.record.evidence, cards: origin.record.cards };
			const step = lessonTry(path, target, links), card = codeGuidance(work, work.selection, step.check.card);
			const { binding: _binding, ...owner } = target, output = this.tryOutput(owner, card);
			const source = await this.learningSources.pressTryCheck(ctx.cwd, step.check, card, output, this.confirmSavedFiles, signal ?? new AbortController().signal);
			if (!source) return;
			const guard = await this.verifyLessonSource(ctx.cwd, source.snapshot, source.connection, source);
			this.uiIdle(ctx, target.binding); signal?.throwIfAborted();
			const next = beginLessonTry(path, target, card, source.snapshot, links, output?.text);
			await this.saveWork(ctx.cwd, withTryHistory(work, next, target), target.workId, target.binding, false, guard);
			const native = { pathId: path.id, lesson: target.lesson, step: target.step, check: target.check }, attempt = next.lessons[next.position].steps.find((part) => part.id === step.id);
			if (attempt?.kind !== "try") throw new Error("The Try changed.");
			const label = `Check: ${step.title}`, home: Home = { key: "learn", place: "learn", label, step: next.position + 1, lesson: target.lesson, stepId: step.id };
			const run = await this.newRun(ctx.cwd, "Check my saved code changes", home, "feedback", { subject: target.workId, task: work.selection, lesson: target.lesson, stepId: step.id }, target.binding);
			run.codeCheck = { native, attempt: attempt.check.attempts.at(-1)!.id, card: structuredClone(card), snapshot: source.snapshot, connection: source.connection, source };
			run.lesson = { native: true, pathId: path.id, lesson: target.lesson, revision: next.revision };
			try { guard(); signal?.throwIfAborted(); run.controller.signal.throwIfAborted(); this.send(run, label); } catch (error) { run.close(); throw error; }
		} finally { this.checking = false; this.changed(); }
	}
	private async finishNativeTry(ctx: ExtensionContext, run: Run, aborted: boolean) {
		const check = run.codeCheck!, native = check.native!, work = this.work(ctx.cwd, run.scope.workId, run.scope.contextId), origin = work.origin!, path = work.lessonPath;
		if (!path || path.id !== native.pathId || path.lessons[path.position]?.id !== native.lesson) return;
		const step = path.lessons[path.position].steps.find((part) => part.id === native.step);
		if (step?.kind !== "try" || step.check.id !== native.check || step.check.attempts.at(-1)?.id !== check.attempt) return;
		let valid = !aborted && !run.controller.signal.aborted && this.canTeach(ctx.cwd, run) && path.revision === run.lesson?.revision && !!work.cards[check.card.id] && guidanceVersion(work.cards[check.card.id]) === step.check.attempts.at(-1)!.guidance;
		let guard: (() => void) | undefined;
		if (valid) try { guard = await this.verifyLessonSource(ctx.cwd, check.snapshot, check.connection, check.source); } catch { valid = false; }
		valid &&= !run.controller.signal.aborted && this.canTeach(ctx.cwd, run);
		const expected = { ...native, workId: origin.record.id, contextId: origin.contextId, revision: path.revision };
		const next = finishLessonTry(path, expected, check.attempt, valid, { workId: origin.record.id, contextId: origin.contextId, evidence: origin.record.evidence, cards: origin.record.cards });
		await this.saveWork(ctx.cwd, withTryHistory(work, next, native), origin.record.id, run, true, valid ? guard : undefined);
	}
	/** Explicit Next for retained legacy question steps; it never inserts or skips a review. */
	async continueLessonAnswer(ctx: ExtensionContext, target: LessonTarget) {
		this.uiIdle(ctx, target.binding); const work = this.work(ctx.cwd, target.subject);
		await this.saveWork(ctx.cwd, continueAnswer(work, target.task, target.revision, target.step, target.question), target.subject, target.binding);
		this.continueTeaching(ctx, target);
	}
	/** After explicit Next, request the next legacy step. Already-saved reviews remain ordinary path entries. */
	continueTeaching(ctx: ExtensionContext, target: Pick<LessonTarget, "subject" | "task">) {
		const journey = journeyFor(this.work(ctx.cwd, target.subject), target.task), step = currentStep(journey);
		if (!journey || !step) return;
		const n = journey.position + 1, what = step.expectation === "answer" ? "then its one question" : step.expectation === "code" ? "then the code the user writes, as guidance linked with action code" : "and nothing to check";
		const text = step.review ? `Step ${n} reviews the question the user just missed. Read the saved answer and feedback, write one short card that repairs that misconception, then ask one fresh question on the same idea in a different scenario. Never repeat the missed question.`
			// A request that stopped after saving the cards is finished, not re-taught: teach would add the same cards again.
			: taught(step) ? `Finish step ${n}: ${step.title}. Its cards are already saved; do not teach them again. Add only ${step.expectation === "answer" ? "its one question" : "the code the user writes, as guidance linked with action code"}. Build on`
			: `Write step ${n}: ${step.title}. Save its cards with pair_lesson action teach, ${what}. Build on what the user's earlier answers and code actually showed; results are evidence, not mastery.`;
		this.dispatch(ctx, text, { key: "learn", place: "learn", label: `Step ${n}`, step: n, stepId: step.id }, "guide", { subject: target.subject, task: target.task, stepId: step.id, write: true }, `Writing step ${n}: ${step.title}`, true);
	}
	/** The learning source service owns file selection, reads and source/editor verification. */
	async supplyFiles(cwd: string, run: Run) { return this.learningSources.supplyFiles(cwd, run); }
	async lessonCode(ctx: ExtensionContext, target: LessonTarget, advance = false, signal?: AbortSignal) {
		this.uiIdle(ctx, target.binding); signal?.throwIfAborted(); const connection = this.editor.connection;
		const work = this.work(ctx.cwd, target.subject), journey = journeyFor(work, target.task), step = currentStep(journey);
		if (journey?.revision !== target.revision || step?.id !== target.step || step.code?.card !== target.question) throw new Error("The captured code step changed.");
		const card = codeGuidance(work, target.task, target.question), previous = step.code.attempts.at(-1);
		if (advance) {
			if (previous?.state !== "passed") throw new Error("A completed passing check is required for Next.");
			// Next consumes an already-settled pass, not consent for another assessment.
			const guard = this.editor.expected || !!(await connection) ? await this.verifyLessonSource(ctx.cwd, previous.snapshot, connection) : undefined; this.uiIdle(ctx, target.binding); signal?.throwIfAborted();
			await this.saveWork(ctx.cwd, nextCode(work, target.task, target.revision, target.step, previous.id), target.subject, target.binding, false, guard); this.continueTeaching(ctx, target); return;
		}
		if (this.checking) throw new Error("A saved-file check is already waiting.");
		if (this.holdModelAction?.("Check Exercise", () => this.lessonCode(ctx, target, false, signal))) return;
		this.checking = true;
		try {
			const source = await this.learningSources.pressCodeCheck(ctx.cwd, step, card, this.confirmSavedFiles, signal ?? new AbortController().signal);
			if (!source) return; // Cancel consumes neither the saved change nor an attempt.
			const guard = await this.verifyLessonSource(ctx.cwd, source.snapshot, source.connection, source); this.uiIdle(ctx, target.binding); signal?.throwIfAborted();
			const next = beginCode(work, target.task, target.revision, target.step, source.snapshot); await this.saveWork(ctx.cwd, next, target.subject, target.binding, false, guard);
			// A lean request: only the captured contract and saved bytes, never permission to write.
			const saved = journeyFor(next, target.task)!, request = await this.newRun(ctx.cwd, "Check my changes.", { key: "learn", place: "learn", label: "Learning", card: card.id }, "feedback", { subject: target.subject, task: target.task, workCard: card.id, card: card.id }, target.binding);
			request.codeCheck = { attempt: currentStep(saved)!.code!.attempts.at(-1)!.id, card, snapshot: source.snapshot, connection: source.connection, source }; request.lesson = { revision: saved.revision, step: target.step };
			try { guard(); signal?.throwIfAborted(); this.send(request, "Check my changes"); } catch (error) { request.close(); throw error; }
		} finally { this.checking = false; }
	}
	async verifyLessonSource(cwd: string, snapshot: Snapshot, connection = this.editor.connection, source?: SourceCheck) { return this.learningSources.verifyLessonSource(cwd, snapshot, connection, source); }
	async finishLessonCode(ctx: ExtensionContext, run: Run, aborted: boolean) {
		if (!run.codeCheck || !run.binding || !run.scope.workId || !run.lesson) return;
		try { this.runtime(ctx.cwd).validate(run.binding, undefined, true); } catch { return; }
		if (run.codeCheck.native) { await this.finishNativeTry(ctx, run, aborted); return; }
		if (!run.lesson.step) return;
		const check = run.codeCheck, work = this.work(ctx.cwd, run.scope.workId), journey = journeyFor(work, run.scope.task), step = currentStep(journey), attempt = step?.code?.attempts.at(-1);
		if (!journey || step?.id !== run.lesson.step || attempt?.id !== check.attempt || attempt.state !== "checking") return;
		let valid = !aborted && run.open && !run.controller.signal.aborted && this.canTeach(ctx.cwd, run) && journey.revision === run.lesson.revision && !!work.cards[check.card.id] && guidanceVersion(work.cards[check.card.id]) === attempt.guidance;
		let publicationGuard: (() => void) | undefined;
		if (valid) try { publicationGuard = await this.verifyLessonSource(ctx.cwd, check.snapshot, check.connection, check.source); } catch { valid = false; }
		valid &&= !run.controller.signal.aborted && this.canTeach(ctx.cwd, run);
		try {
			const next = finishCode(work, run.scope.task, journey.revision, step.id, check.attempt, valid);
			await this.saveWork(ctx.cwd, next, run.scope.workId, run, true, valid ? publicationGuard : undefined);
		} catch (error) { if (!this.refusal(ctx.cwd, run)) throw error; }
	}
	purposeFor(cwd: string, home: Home): Purpose {
		const entry = this.entry(cwd); if (!entry || home.key === "talk") return "ordinary";
		if (entry.kind === "plan") return !entry.open ? "progress" : "plan";
		if (home.place === "tasks") return "progress";
		// Asking about a card is discussion; an existing Work-level path keeps its shared teaching entry too.
		const work = store.workRecord(cwd, entry.id), context = work.contexts[work.selectedContextId];
		if (home.place === "learn" || home.card || context.focus !== "build" && this.settings(cwd).learning !== "off" && (context.focus === "learn" || !store.contextTask(context) && !!contextPath(context))) return "guide";
		return this.settings(cwd).driver === "model" ? "work" : "guide";
	}
	scopeFor(cwd: string, home: Home, purpose: Purpose): Scope {
		if (!this.subject || home.key === "talk") return {};
		const entry = this.entry(cwd), work = entry?.kind === "work" ? store.workRecord(cwd, this.subject) : undefined;
		const task = home.key.startsWith("task:") ? home.key.slice(5) : work ? store.contextTask(work.contexts[work.selectedContextId]) : undefined;
		return { subject: this.subject, ...(work ? { workId: work.id, contextId: work.selectedContextId, ...(work.planId ? { planId: work.planId } : {}) } : { planId: this.subject }), ...(task ? { task } : {}), ...(purpose === "plan" ? { step: "discuss" } : {}), ...(home.card && work ? home.place === "work" || home.reference ? { workCard: home.card } : { card: home.card } : {}),
			...(work && home.place === "learn" ? { ...(home.pathId ? { pathId: home.pathId } : {}), ...(home.stepId ? { stepId: home.stepId } : {}), ...(home.lesson ? { lesson: home.lesson } : {}) } : {}) };
	}
	/** The step, lesson and card a learning message was sent from, checked against the path as saved now: a card names its lesson and
	 * step too. One that changed or is gone refuses the request instead of letting its reply or cards land somewhere else. */
	private lessonScope(cwd: string, workId: string, contextId: string, scope: Scope): Pick<Scope, "pathId" | "stepId" | "lesson"> {
		const work = this.work(cwd, workId, contextId), journey = journeyFor(work, scope.task), stale = () => new Error("That lesson changed since this was written. Open it again and send your message again.");
		if (work.lessonPath) {
			const path = work.lessonPath, at = path.lessons.findIndex((lesson) => lesson.id === scope.lesson), lesson = path.lessons[at];
			if (scope.pathId && scope.pathId !== path.id || !lesson || at > path.position || scope.card || scope.workCard || scope.stepId && !lesson.steps.some((step) => step.id === scope.stepId)) throw stale();
			return { pathId: path.id, lesson: lesson.id, ...(scope.stepId ? { stepId: scope.stepId } : {}) };
		}
		if (scope.workCard && !scope.card && (!scope.stepId || !referenceIds(work.origin!.record, contextId, scope.stepId).includes(scope.workCard))) throw stale();
		if (scope.card) {
			const step = journey?.steps[stepOfCard(journey, scope.card)], lesson = lessonOfCard(step, scope.card);
			if (!step || !lesson || scope.lesson && scope.lesson !== lesson.id || scope.stepId && scope.stepId !== step.id) throw stale();
			return { stepId: step.id, lesson: lesson.id };
		}
		if (scope.lesson) { const found = findLesson(journey, scope.lesson); if (!found || scope.stepId && scope.stepId !== found.step.id) throw stale(); return { stepId: found.step.id, lesson: scope.lesson }; }
		if (!journey?.steps.some((step) => step.id === scope.stepId)) throw stale();
		return { stepId: scope.stepId };
	}
	async newRun(cwd: string, text: string, home: Home, purpose = this.purposeFor(cwd, home), scope = this.scopeFor(cwd, home, purpose), captured?: RequestBinding): Promise<Run> {
		const release = this.holdAdmission();
		try {
			// A displayed destination is not authority. Never admit a Work-labelled Talk fallback.
			if (home.key !== "talk" && (!scope.subject || !this.ownsDestination(cwd, scope.subject, scope.step) || home.subject && home.subject !== scope.subject || home.contextId && home.contextId !== scope.contextId)) {
				throw new Error("This conversation is not bound to the selected Work or Plan. Activate it and send the prompt again.");
			}
			if (scope.submittedAnswers) {
				const task = scope.subject && this.entry(cwd)?.kind === "plan" && scope.task && findTask(this.load(cwd, scope.subject), scope.task);
				if (purpose !== "plan" || !task || Object.entries(scope.submittedAnswers).some(([id, answer]) => !task.questions.some((q) => q.id === id && q.answer === answer)))
					throw new Error("These answers changed before submission. Review the saved answers and submit them again.");
			}
			if (home.key === "route" || "route" in scope) throw new Error("This learning setup is no longer available. Open the task or goal instead.");
			return await this.prepareRun(cwd, text, home, purpose, scope, captured);
		} finally { release(); }
	}
	private async prepareRun(cwd: string, text: string, home: Home, purpose: Purpose, scope: Scope, captured?: RequestBinding): Promise<Run> {
		let binding = captured; const entry = scope.subject ? store.entryOf(cwd, scope.subject) : undefined;
		const addition = scope.step === "append" || !captured && home.key === "work" && !!entry && entry.kind === "work" && explicitAddition(text);
		if (!captured && !addition && purpose === "plan" && home.key === "plan" && entry?.kind === "plan" && !scope.task && explicitReorder(text)) scope = { ...scope, step: "reorder" };
		if (addition) {
			const planId = entry?.kind === "plan" ? entry.id : entry?.planId;
			if (!planId || entry?.kind === "work" && !store.planRecord(cwd, planId).usedAt) throw new Error("Additions need the owned Plan or a Work linked to a used Plan.");
			if (scope.appendRevision !== undefined && store.planRecord(cwd, planId).revision !== scope.appendRevision) throw new Error("The Plan changed while preparing additions. Make a fresh explicit addition request.");
			purpose = "plan"; scope = { ...scope, planId, step: "append" };
		}
		if (entry) {
			if (entry.kind === "plan" && scope.task && store.planRecord(cwd, entry.id).initialOutline === "drafting") throw new Error("The initial task set is still being outlined. Browse drafts here; discuss or answer a task once the set is ready.");
			const runtime = this.runtime(cwd), work = entry.kind === "work" ? store.workRecord(cwd, entry.id) : undefined;
			const operation = addition ? "append" : purpose === "plan" ? "plan-draft" : purpose === "progress" || purpose === "ordinary" ? "progress" : home.place === "learn" || purpose === "guide" && !scope.workCard && !!work?.profile.learning.enabled && work.contexts[work.selectedContextId].focus !== "build" ? purpose === "feedback" ? "assess" : "teach" : purpose === "feedback" ? "feedback" : purpose === "work" ? "implement" : "guide";
			if (work) {
				const context = work.contexts[work.selectedContextId]; scope = { ...scope, workId: work.id, contextId: context.id, ...(work.planId ? { planId: work.planId } : {}), task: store.contextTask(context) };
				if (scope.card || scope.lesson || scope.stepId) scope = { ...scope, ...this.lessonScope(cwd, work.id, context.id, scope) };
				if (!binding && (operation === "implement" || operation === "guide")) {
					const why = eligibility(work, { ...context, participates: true }, work.planId ? store.snapshot(cwd)?.plans[work.planId] : undefined, operation); if (why) throw new Error(why);
					runtime.acquire();
					if (!context.participates) {
						const planRevision = work.planId ? store.planRecord(cwd, work.planId).revision : undefined;
						const receipt = await runtime.begin({ workId: work.id, revision: work.revision }, context.id);
						const current = store.workRecord(cwd, work.id);
						if (current.authorityEpoch !== receipt.value.authorityEpoch || current.selectedContextId !== context.id || (work.planId && store.planRecord(cwd, work.planId).revision !== planRevision)) throw new Error("The requested Work or Plan changed while starting. Make a fresh explicit request.");
					}
				}
			} else scope = { ...scope, planId: entry.id };
			binding ??= runtime.capture({ owner: work ? { kind: "work", workId: work.id } : { kind: "plan", planId: entry.id }, operation, taskId: scope.task, ...(scope.workCard ? { cardIds: [scope.workCard] } : {}) }); runtime.validate(binding);
		}
		if (!addition && purpose === "plan" && entry?.kind === "plan" && !scope.task) {
			const plan = this.load(cwd, entry.id);
			if (plan.initialOutline === "drafting" || !plan.tasks.length && plan.initialOutline === undefined) scope = { ...scope, step: "outline" };
		}
		const originEntry = addition && this.subject !== entry?.id ? this.entry(cwd) : undefined;
		const origin = originEntry ? this.runtime(cwd).capture({ owner: originEntry.kind === "work" ? { kind: "work", workId: originEntry.id } : { kind: "plan", planId: originEntry.id }, operation: "progress" }) : undefined;
		const settings = this.settings(cwd), local = scope.workId && scope.contextId ? store.workRecord(cwd, scope.workId).contexts[scope.contextId] : undefined;
		const run = this.runs.create(purpose, text, structuredClone(scope), local?.focus === "build" ? { ...settings, learning: "off" } : settings, binding?.planSnapshot?.revision); run.binding = binding; run.home = structuredClone(home); run.generation = this.generation;
		if (addition) run.append = { originSubject: this.subject, ...(origin ? { origin } : {}), phase: "ready" };
		if (binding) {
			const targetOff = this.runtime(cwd).register(binding, run.controller, () => run.open), originOff = origin && this.runtime(cwd).register(origin, run.controller, () => run.open);
			run.unregister = () => { targetOff(); originOff?.(); };
		}
		if (this.canTeach(cwd, run)) {
			const work = this.work(cwd, run.scope.workId), journey = journeyFor(work, run.scope.task), step = currentStep(journey), path = work.lessonPath;
			run.lesson = path ? { native: true, pathId: path.id, revision: path.revision, lesson: run.scope.lesson ?? path.lessons[path.position]?.id } : { revision: journey?.revision ?? 0, step: step?.id };
			if (purpose === "guide" && run.scope.card && step?.code?.card === run.scope.card) run.capture = await this.learningSources.capture(cwd, work, run.scope.task, step);
			try {
				const store = new LearningMemory();
				run.memory = store.snapshot(); run.memoryProject = store.project(cwd);
				run.memoryTopic = [work.lesson?.goal, text, step?.title, ...(step?.cards ?? []).map((card) => `${card.title}\n${card.body}`), ...reasoningFor(work, run.scope.task).slice(-10).map((entry) => entry.text)].filter(Boolean).join("\n");
			} catch { /* An unavailable store must not stop local learning or authorize memory tools. */
				run.memory = undefined; run.memoryProject = undefined; run.memoryTopic = undefined;
			}
		}
		return run;
	}
	route(home: Home, scope?: Scope) { const display = home.key !== "talk" && scope?.subject ? structuredClone(scope) : null; this.pi.appendEntry(ROUTE, { ...home, scope: display }); this.conversation.route(home, scope); }
	/** A Plan request that waited its turn starts on the Plan as it is now: the requests before it moved the Plan's revision with their
	 * saves, which is no reason to refuse it. Only a change to its own task (or a deleted Plan) still makes it stale. */
	private catchUp(run: Run): string | undefined {
		const binding = run.binding, snapshot = binding?.planSnapshot;
		if (!binding || !snapshot || binding.owner.kind !== "plan" || binding.operation !== "plan-draft") return undefined;
		const plan = store.snapshot(binding.canonicalRoot)?.plans[snapshot.planId];
		if (!plan) return undefined;
		if (plan.usedAt && plan.revision !== snapshot.revision) return "This shared Plan changed while the request waited. Review its current definitions and send a fresh request.";
		if (snapshot.taskId && !plan.tasks.some((task) => task.id === snapshot.taskId && taskHash(task) === snapshot.taskHash)) return `Task ${snapshot.taskId} changed while this request waited. Read it again and send the request again.`;
		snapshot.revision = plan.revision; run.revision = plan.revision;
		return undefined;
	}
	private send(run: Run, label: string, systemNote = false) { const late = run.queued ? this.catchUp(run) : undefined; run.queued = false; const why = late ?? (run.binding ? this.refusal(run.binding.canonicalRoot, run) : undefined); if (why) { run.close(); throw new Error(why); } run.custom = true; this.route(run.home, run.scope); this.pi.sendMessage({ customType: ENTRY, content: run.text, display: true, details: { run: run.id, home: run.home, label, ...(systemNote ? { systemNote: true } : {}) } }, { triggerTurn: true }); this.changed(); }
	/** Continue the saved outline after an explicit retry, with a new run and fresh guards. */
	async retryPlanOutline(ctx: ExtensionContext, revision: number) {
		this.requireIdle(ctx);
		const entry = this.entry(ctx.cwd), plan = entry?.kind === "plan" && this.load(ctx.cwd, entry.id);
		if (!entry?.open || !plan || plan.revision !== revision || initialOutlineReady(plan)) throw new Error("The Plan outline changed. Review its saved drafts before trying again.");
		const home: Home = { key: "plan", place: "plan", label: `Plan · ${plan.title}`, subject: entry.id };
		const run = await this.newRun(ctx.cwd, `Continue the unfinished Plan outline from its saved goal, task drafts, research and recorded answers. Preserve those answers and existing task IDs. Finish drafting the initial task set; do not start Work or implementation. Do not duplicate saved tasks or invent an answer. Read the recorded conversation and choices first.${!plan.tasks.length ? " Turn the chosen idea into one named draft task for review and Accept. If no idea was chosen, ask the user rather than selecting one. Mark the outline ready only after saving the actual task draft." : ""}\n\nGoal: ${plan.goal}`, home, "plan", { subject: entry.id, planId: entry.id, step: "outline" });
		try { this.send(run, "Try again · Plan outline"); this.changed(); }
		catch (error) { run.close(); throw error; }
	}
	/** Try again is a fresh, idle Plan discussion. Never replay a failed call or its authority. */
	async retryPlanTask(ctx: ExtensionContext, id: string, revision: number) {
		this.requireIdle(ctx);
		const entry = this.entry(ctx.cwd), plan = entry?.kind === "plan" && this.load(ctx.cwd, entry.id);
		const task = plan && plan.tasks.find((row) => row.id === id);
		if (!entry?.open || !plan || plan.initialOutline === "drafting" || plan.revision !== revision || !task) throw new Error("The Plan task changed. Review the current draft before trying again.");
		const home: Home = { key: `task:${id}`, place: "task", label: `Task ${id} · ${task.name}`, subject: entry.id };
		const run = await this.newRun(ctx.cwd, `Continue drafting task ${id} from its current saved text, brief and answers. Preserve other tasks.`, home);
		try {
			if (!ctx.isIdle() || this.runs.serving?.open || this.queue.length || this.subject !== entry.id || run.revision !== revision) throw new Error("The request or Plan changed. Review the current task before trying again.");
			this.send(run, `Try again · Task ${id}`, false);
		} catch (error) { run.close(); throw error; }
	}
	/** Appending to a linked Plan stays in its Work's conversation; every other destination needs session ownership. */
	ownsDestination(cwd: string, subject: string, step?: Scope["step"]) {
		return subject === this.subject || step === "append" && this.entry(cwd)?.kind === "work" && this.entry(cwd)?.planId === subject;
	}
	dispatch(ctx: ExtensionContext, text: string, home: Home, purpose?: Purpose, scope?: Scope, label = text, systemNote = false): boolean {
		if (this.requestSession?.(ctx, { text, home, purpose, scope, label, systemNote })) return false;
		void this.newRun(ctx.cwd, text, home, purpose, scope).then((run) => {
			const send = () => { try { this.send(run, label, systemNote); } catch (error) { this.problem(error); } };
			if (!ctx.isIdle() || this.runs.pending.filter((pending) => pending.open).length > 1 || this.queue.length) { run.queued = true; this.queue.push({ label, home, task: run.scope.task, run: send }); } else send(); this.changed();
		}).catch(this.problem);
		return true;
	}
	/** Creation is an explicit idle start: surface admission errors to the saved-Work recovery dialog. */
	async dispatchStart(ctx: ExtensionContext, text: string, home: Home, purpose?: Purpose, scope?: Scope, label = text, systemNote = false) {
		if (this.requestSession?.(ctx, { text, home, purpose, scope, label, systemNote })) return;
		this.requireIdle(ctx);
		const run = await this.newRun(ctx.cwd, text, home, purpose, scope);
		try {
			if (!ctx.isIdle() || this.runs.serving?.open || this.runs.pending.some((pending) => pending.open && pending !== run) || this.queue.length || this.checking) throw new Error(busyMessage());
			this.send(run, label, systemNote); this.changed();
		} catch (error) { run.close(); throw error; }
	}
	nextInput?: Run;
	queueInput(text: string, run: Run, images?: import("@earendil-works/pi-ai").ImageContent[]) {
		run.queued = true;
		this.queue.push({ label: text, home: run.home, task: run.scope.task, run: () => { const why = this.catchUp(run) ?? (run.binding ? this.refusal(run.binding.canonicalRoot, run) : undefined); if (why) { run.close(); this.problem(why); return; } this.nextInput = run; this.pi.sendUserMessage(images?.length ? [{ type: "text", text }, ...images] : text, { expandPromptTemplates: true }); } }); this.changed();
	}
	/** Delivered Submit only: publish its acknowledgement before the model can write, and advance just this run's own revision. */
	async receivePlanAnswers(ctx: ExtensionContext, run: Run) {
		const answers = run.scope.submittedAnswers, binding = run.binding, task = run.scope.task;
		if (!answers || !task || binding?.owner.kind !== "plan" || !binding.planSnapshot) return;
		const guard = () => {
			const why = this.refusal(ctx.cwd, run);
			if (!this.active || !run.open || run.controller.signal.aborted || run.generation !== this.generation || why) throw new Error(why ?? "This answer request has stopped. Submit the saved answers again.");
		};
		guard();
		const saved = await store.submitPlanAnswers(ctx.cwd, binding.owner.planId, task, answers, binding.planSnapshot.revision, guard);
		run.revision = saved.receipt.value.revision; binding.planSnapshot.revision = saved.receipt.value.revision;
		if (saved.warning) this.problem(saved.warning); this.changed();
	}
	async delivered(ctx: ExtensionContext, run: Run) {
		const why = this.refusal(ctx.cwd, run); if (why) { run.close(); this.problem(why); return; }
		if (run.append) { this.changed(); return; }
		const owner = run.scope.subject && store.entryOf(ctx.cwd, run.scope.subject), file = ctx.sessionManager.getSessionFile();
		if (owner && file) await store.rememberSession(ctx.cwd, { kind: owner.kind, id: owner.id }, { id: ctx.sessionManager.getSessionId(), file, usedAt: new Date().toISOString() }, () => {
			if (!this.active || !run.open || run.controller.signal.aborted || run.generation !== this.generation || this.subject !== owner.id) throw new Error("The current item changed before its conversation reference could be saved.");
		});
		if ((run.purpose === "work" || run.purpose === "guide") && run.scope.workId) {
			await this.progress(ctx.cwd, run, () => start());
		}
		if (run.binding?.owner.kind === "work") await this.runtime(ctx.cwd).local(run.binding, { sessionProvenance: [{ sessionId: ctx.sessionManager.getSessionId(), contextId: run.binding.contextId! }] }, run.controller);
		this.claimFacts(run);
		this.changed();
	}
	/** What moved on since Pair last looked goes to the first request back in that Work, once; its brief is written before delivery. */
	claimFacts(run: Run) { const returned = this.returned; if (returned && returned.subject === run.scope.workId && returned.contextId === run.scope.contextId) { run.facts = returned.facts; this.returned = undefined; } }
	/** Check my changes in one lean request: the card, its answer key, earlier feedback, what was said on the card since, and the saved files. */
	private checkContext(work: Work, run: Run): Check | undefined {
		const check = run.codeCheck!;
		if (check.native) {
			const native = check.native, path = (work as store.WorkView).lessonPath, step = path?.lessons.find((part) => part.id === native.lesson)?.steps.find((part) => part.id === native.step);
			if (step?.kind !== "try" || step.check.id !== native.check) return undefined;
			const index = step.check.attempts.findIndex(attempt => attempt.id === check.attempt), attempt = step.check.attempts[index];
			if (!attempt || attempt.state !== "checking") return undefined;
			const before = step.check.attempts.slice(0, index).filter(attempt => ["failed", "passed"].includes(attempt.state));
			return { step: step.title, card: check.card.text, at: `${check.card.path}:${check.card.start_line}-${check.card.end_line}`, expect: step.check.expect, files: codeSources(check.card, check.snapshot), earlier: before.slice(-2).map(attempt => attempt.result!.feedback), said: [], singleTarget: true, ...(attempt.reported ? { reported: attempt.reported } : {}) };
		}
		const step = journeyFor(work, run.scope.task)?.steps.find((item) => item.code?.attempts.some((attempt) => attempt.id === check.attempt));
		if (!step?.code) return undefined;
		const before = step.code.attempts.slice(0, step.code.attempts.findIndex((attempt) => attempt.id === check.attempt)).filter((attempt) => attempt.result);
		const last = before.at(-1), since = last ? work.history?.find((entry) => entry.id === `${last.id}:result`)?.time ?? 0 : 0;
		const said = (work.history ?? []).filter((entry) => entry.channel === "learn" && entry.task === run.scope.task && entry.card === check.card.id && !entry.check && entry.kind === "message" && entry.time > since && entry.text.trim())
			.slice(-6).map((entry) => `${entry.who === "You" ? "User" : "You"}: ${entry.text.trim().slice(0, 800)}`);
		const at = `${check.card.path}:${check.card.start_line}${check.card.end_line !== check.card.start_line ? `-${check.card.end_line}` : ""}`;
		return { step: step.title, card: check.card.text, at, ...(step.code.expect ? { expect: step.code.expect } : {}), files: codeSources(check.card, check.snapshot), earlier: before.slice(-2).map((attempt) => attempt.result!.feedback), said };
	}
	/** What this request knows. The saved dialogue comes only when the session has not seen this conversation yet (`history`); after that the
	 * session holds it and a short index of the task's cards keeps them current. */
	contextFor(cwd: string, run: Run, history = true): Context {
		const why = this.refusal(cwd, run); if (why) return { facts: [why] };
		const work = run.scope.workId ? this.work(cwd, run.scope.workId, run.scope.contextId) : undefined, card = run.scope.workCard && work?.cards[run.scope.workCard];
		const check = run.codeCheck && run.purpose === "feedback" && work ? this.checkContext(work, run) : undefined; if (check) return { check };
		if (run.codeCheck?.native) return { facts: ["The captured Exercise check is no longer available. Do not import chat or other files to reconstruct it."] };
		if (run.examples) {
			const lesson = work?.lessonPath?.lessons.find(part => part.id === run.scope.lesson);
			return { examples: (lesson?.steps ?? []).flatMap(step => {
				if (step.kind !== "try" || !step.show || step.example || !run.examples!.includes(step.id)) return [];
				const guide = work?.cards[step.check.card];
				return [{ id: step.id, title: step.title, body: step.body, ...(guide ? { at: `${guide.path}:${guide.start_line}-${guide.end_line}` } : {}) }];
			}) };
		}
		const talk = work && (run.home.key === "work" || run.home.key === "learn") ? run.home.key : undefined;
		const cards = talk ? Object.values(work!.cards).filter((item) => item.task === run.scope.task).map((item) => `${item.id} · ${item.kind} · ${item.path}:${item.start_line} · ${item.done ? "done" : "open"}`) : [];
		const said = history ? saved.recent(this.messages(cwd, run, undefined, run.scope.task, run.home.key === "learn")) : "";
		const context: Context = { facts: run.facts, ...(said ? { history: said } : {}), ...(cards.length ? { cards } : {}), ...(run.codeCheck ? { card: { id: run.codeCheck.card.id, text: run.codeCheck.card.text, code: JSON.stringify(run.codeCheck.snapshot) } } : run.feedback ? { card: { id: run.feedback.cards.map((card) => card.id).join(", "), text: run.feedback.cards.map((card) => card.text).join("\n"), code: JSON.stringify(run.feedback.snapshot) } } : card ? { card: { id: card.id, text: card.text, code: "The saved location is context, not current source proof." } } : {}) };
		if (work?.origin) {
			context.intent = work.origin.record.intent; context.objectives = work.origin.record.learningGoals.filter((goal) => goal.status === "active").map(({ text, origin }) => ({ text, origin }));
			const local = work.origin.record.contexts[work.origin.contextId];
			if (local?.focus) context.taskLearning = { focus: local.focus, targets: local.targets };
		}
		if (work?.lesson && (run.home.key === "learn" || this.canTeach(cwd, run))) { context.goal = work.lesson.goal; if (this.canTeach(cwd, run)) { const journey = journeyFor(work, run.scope.task), about = run.scope.stepId ? journey?.steps.findIndex((step) => step.id === run.scope.stepId) ?? -1 : run.scope.card ? stepOfCard(journey, run.scope.card) : -1;
			// Full cards for the current step and the one a card conversation is about; titles for the rest, which the model wrote earlier.
			context.lesson = { checked: !!lessonDepth(run.settings) || work.lesson.depth === "deep", journey: viewJourney(journey, journey ? [journey.position, ...(about >= 0 ? [about] : [])] : []), evidence: reasoningFor(work, run.scope.task).slice(-10).map(({ id, text }) => ({ id, text })), ...(run.memory ? { memoryEvidence: memoryEvidence(work, run.scope.task).slice(-10).map(({ id, kind, outcome, observedAt }) => ({ id, kind, outcome, observedAt })) } : {}), ...(run.memoryRecall ? { memoryRecall: structuredClone(run.memoryRecall) } : {}) }; } }
		if (work?.lessonPath && run.implementsStep) {
			const origin = work.origin!;
			context.implementation = run.implementation?.kind === "exercises" ? run.implementation.targets.map(target => {
				const step = lessonTry(work.lessonPath!, target, { workId: origin.record.id, contextId: origin.contextId, evidence: origin.record.evidence, cards: origin.record.cards }), guide = work.cards[step.check.card];
				return { id: step.id, title: step.title, body: step.body, at: `${guide.path}:${guide.start_line}-${guide.end_line}`, guidance: guide.text, expect: step.check.expect };
			}) : [];
		}
		if (work?.lessonPath && this.canTeach(cwd, run)) context.lesson = { checked: work.lessonPath.approach === "checked", path: viewLessonPath(work.lessonPath), evidence: reasoningFor(work, run.scope.task).slice(-10).map(({ id, text }) => ({ id, text })) };
		if (run.files?.length) context.files = run.files;
		if (run.capture && work) context.capture = "why" in run.capture ? { why: run.capture.why } : { ...(currentStep(journeyFor(work, run.scope.task))?.code?.expect ? { expect: currentStep(journeyFor(work, run.scope.task))!.code!.expect } : {}), files: codeSources(run.capture.card, run.capture.snapshot) };
		if (work?.origin && run.scope.task && history) {
			const general = Object.values(work.origin.record.contexts).find((item) => item.binding.kind === "work")!;
			const decisions = saved.recent(work.origin.record.history.filter((entry) => entry.contextId === general.id && entry.kind !== "file-change").map((entry) => ({ who: entry.who, text: entry.text, time: entry.time, ...(entry.action ? { action: true as const } : {}) })));
			if (decisions) context.history = ["Earlier goal discussion (historical context, not assessment evidence):", decisions, context.history].filter(Boolean).join("\n\n");
		}
		if (!run.scope.planId && !work?.origin?.record.outline) return context;
		const plan = this.load(cwd, run.scope.workId ?? run.scope.planId!), task = run.scope.task ? findTask(plan, run.scope.task) : undefined;
		return { ...context, goal: context.intent || context.objectives?.length ? context.goal ?? plan.goal : plan.goal, ...(task ? { task: { id: task.id, name: task.name, text: taskText(task) } } : {}), others: plan.tasks.filter((other) => other !== task).map((other) => `${other.id}: ${other.name} (${stateOf(other)})`) };
	}
	/** A conversation's saved messages: the Work's, by mode and task, or the Plan's, whole or one task's. */
	messages(cwd: string, run: Run, mode?: "work" | "learn", task = run.scope.task, threadOnly = false): saved.Message[] {
		if (run.scope.workId) {
			const record = store.workRecord(cwd, run.scope.workId), context = task === run.scope.task ? run.scope.contextId : Object.values(record.contexts).find((item) => store.contextTask(item) === task)?.id;
			if (task !== run.scope.task && !context) return [];
			const channel = mode ?? (run.home.key === "learn" ? "learn" : "work");
			return historyFor(this.work(cwd, run.scope.workId, context), channel, task).filter((entry) => entry.kind !== "card" && entry.kind !== "file-change" && !entry.probe && (!threadOnly || sameThread({ stepId: entry.step, lesson: entry.lesson, card: entry.card ?? entry.workCard ?? entry.check }, { stepId: run.scope.stepId, lesson: run.scope.lesson, card: run.scope.card ?? run.scope.workCard }))).map((entry) => ({ who: entry.who, text: entry.text, time: entry.time,
				...(entry.action ? { action: true as const } : {}), ...(entry.step ? { step: entry.step } : {}), ...(entry.card ? { card: entry.card } : {}), ...(entry.workCard ? { workCard: entry.workCard } : {}) }));
		}
		const plan = planHome(run.home.key);
		if (!run.scope.planId || !plan) return [];
		return store.planTalk(cwd, run.scope.planId, mode ? task : plan.task).map((entry) => ({ who: entry.who, text: entry.text, time: entry.time, ...(entry.action ? { action: true as const } : {}) }));
	}
	/** pair_read: saved conversation, a whole step, or a whole card, on request. Read-only. */
	readSaved(cwd: string, run: Run, ask: { what: "messages" | "step" | "card"; before?: number; step?: number; id?: string; task?: string; mode?: "work" | "learn" }): string {
		const task = ask.task ?? run.scope.task;
		if (ask.what === "messages") return saved.page(this.messages(cwd, run, ask.mode ?? (ask.task === undefined ? undefined : run.home.key === "learn" ? "learn" : "work"), task), ask.before);
		if (!run.scope.workId) throw new Error("Steps and cards belong to a Work; this request has none.");
		const record = store.workRecord(cwd, run.scope.workId), context = task === run.scope.task ? run.scope.contextId : Object.values(record.contexts).find((item) => store.contextTask(item) === task)?.id;
		if (task !== run.scope.task && !context) return `Task ${task} has nothing saved in this Work yet.`;
		const work = this.work(cwd, run.scope.workId, context), journey = journeyFor(work, task), messages = this.messages(cwd, run, "learn", task);
		if (work.lessonPath && ask.what === "step") {
			const path = viewLessonPath(work.lessonPath), id = ask.id ?? (ask.step ? undefined : run.scope.stepId);
			const lesson = id ? path.lessons.find((part) => part.steps.some((step) => step.id === id)) : ask.step ? path.lessons[ask.step - 1] : path.lessons.find((part) => part.id === run.scope.lesson) ?? path.lessons[path.position];
			if (!lesson) return "This learning subject is not saved in the owning context.";
			const step = id ? lesson.steps.find((step) => step.id === id) : undefined;
			return JSON.stringify({ lesson: { id: lesson.id, title: lesson.title }, ...(step ? { step } : { steps: lesson.steps }), messages: historyFor(work, "learn", task).filter((entry) => !entry.check && sameThread({ lesson: entry.lesson, stepId: entry.step }, { lesson: lesson.id, ...(step ? { stepId: step.id } : {}) })).map(({ who, text }) => ({ who, text })) });
		}
		if (ask.what === "card") { if (!ask.id) throw new Error("Name the card id."); return saved.cardText(work, journey, ask.id, [...messages, ...this.messages(cwd, run, "work", task)]); }
		if (!journey) return "This task has no learning path yet.";
		return saved.stepText(work, journey, (ask.step ?? journey.position + 1) - 1, messages);
	}
	async progress(cwd: string, run: Run, change: (value: Work["progress"][string]) => Work["progress"][string]) {
		if (!run.scope.workId) return; const work = this.work(cwd, run.scope.workId), key = run.scope.task ?? store.WORK_TASK;
		await this.saveWork(cwd, { ...work, progress: { ...work.progress, [key]: change(work.progress[key] ?? {}) } }, run.scope.workId, run);
	}
	label(cwd: string, task = this.selectedTask(cwd), next = false) {
		if (!this.subject || this.entry(cwd)?.kind !== "work") return;
		return taskLabel(store.workRecord(cwd, this.subject), task, this.runs, next);
	}
	/** Capture only the result of a delivered Plan request. Display feedback cannot resume its Run or approve a task.
	 * Returns the save of the notice (or its withdrawal) beside the Plan, if any. */
	private settlePlanning(cwd: string, run: Run, aborted: boolean) {
		const { planId, task, step } = run.scope;
		if (run.purpose !== "plan" || !planId || !["outline", "discuss"].includes(step ?? "")) return;
		const plan = store.snapshot(cwd)?.plans[planId];
		if (!plan) return;
		const outline = step === "outline", unfinished = plan.initialOutline === "drafting" || plan.initialOutline === undefined && !plan.tasks.length;
		// The explicit ready write commits the whole outline. A rejected attempt earlier in that run is history, not its outcome.
		if (outline && plan.initialOutline === "ready") return this.planningRecovery.dismiss(cwd, planId, task);
		if (!aborted && !run.planningToolError && (!outline || !unfinished)) return this.planningRecovery.dismiss(cwd, planId, task);
		if (!aborted && !run.planningToolError && this.planningRecovery.get(cwd, planId, task)) return; // Still unfinished: keep the original reason and its detail.
		const reason = aborted ? "stopped" : run.planningToolError ? "failed" : "unfinished";
		return this.planningRecovery.record(cwd, planId, { kind: outline ? "outline" : "draft", task, reason, scope: run.scope,
			detail: aborted ? "The planning request stopped before it finished. Saved drafts and recorded answers are kept, including answers not submitted yet."
				: run.planningToolError ?? "The initial task set was not marked ready before the request ended. Saved drafts remain." });
	}
	async settled(ctx: ExtensionContext, aborted: boolean): Promise<{ run: Run; end: End } | undefined> {
		const run = this.runs.serving; if (!run) { this.runs.settle(false); return; }
		const end = classifyEnd({ aborted, report: run.report?.status, changes: !!run.slice?.after.size });
		try {
			if (run.open && !this.refusal(ctx.cwd, run) && run.scope.workId) {
				if (run.feedback && !aborted) {
					try {
						const feedback = run.feedback, guard = await this.verifyLessonSource(ctx.cwd, feedback.snapshot, feedback.source.connection, feedback.source);
						await this.changeWork(ctx.cwd, run.scope.workId, (work) => { let next: Work = work; for (const card of feedback.cards) if (work.cards[card.id] && shouldAdvance({ aborted, cardUpdated: run.cardsUpdated.has(card.id) })) next = { ...next, cards: advanceBaselines(next.cards, card.id, Object.fromEntries(relevantFiles(card).map((path) => [path, feedback.snapshot[path]]))) }; return next; }, () => !this.refusal(ctx.cwd, run), run, false, guard);
					} catch (error) {
						const message = `This check was cancelled; no saved-change baseline was advanced. ${userMessage(error)}`;
						await this.remember(ctx.cwd, run, { id: `${run.historyId}:feedback-cancelled`, kind: "message", who: "Model", text: message }); ctx.ui.notify(message, "warning");
					}
				}
				if (run.purpose === "work" || run.purpose === "guide") await this.progress(ctx.cwd, run, (current) => settle(current, end));
			}
			if (run.scope.workId && run.scope.contextId && (run.slice?.after.size || run.report && run.report.status !== "reviewed" && run.home.key === "work" && !run.scope.workCard)) {
				const batches = this.reviewBatches(ctx.cwd, run.scope.workId, run.scope.contextId);
				keepReview(batches, run, end !== "ready");
				const batch = batches.at(-1)!;
				try {
					if (!run.binding) throw new Error("The review has no captured Work owner.");
					const runtime = this.runtime(ctx.cwd), review = saveReview(ctx.cwd, batch, run.scope.contextId);
					const receipt = await runtime.bound(run.binding, run.controller, true,
						(store) => store.saveReview(run.scope.workId!, review, batch.receipt ? fingerprint(batch.receipt) : null));
					batch.receipt = receipt.value;
				} catch (error) { ctx.ui.notify(`Review snapshots remain available only in the current conversation: ${String(error)}`, "warning"); }
			}
		} finally {
			let saving: Promise<unknown> | undefined;
			try { saving = store.painting(() => this.settlePlanning(ctx.cwd, run, aborted)); } catch (error) { this.problem(error); }
			this.runs.settle(false); run.unregister?.(); this.changed();
			await saving;
		}
		return { run, end };
	}
	next(ctx: ExtensionContext) {
		clearTimeout(this.nextTimer);
		const generation = this.generation;
		this.nextTimer = setTimeout(() => {
			this.nextTimer = undefined;
			try { if (generation === this.generation && ctx.isIdle()) this.queue.next()?.run(); } catch (error) { this.problem(error); }
		}, 0);
	}
	async returnCheck(ctx: ExtensionContext) {
		const subject = this.subject, generation = this.generation; if (!subject || this.entry(ctx.cwd)?.kind !== "work") return;
		try { const work = this.work(ctx.cwd), contextId = work.origin!.contextId; if (!Object.keys(work.tracked).length) return; const files = projectFiles(ctx.cwd), report = await compareTracked(work.tracked, { stat: files.stat, modified: (paths) => this.editor.modified(paths) }), facts = factsOf(report), seen = await record(report.changed, files); if (!facts.length || generation !== this.generation) return; this.returned = { subject, contextId, facts, seen, missing: report.missing }; ctx.ui.notify(`Since Pair last worked here: ${facts.join("; ")}.`, "info"); } catch (error) { if (generation === this.generation) this.problem(error); }
	}
	async ask(ctx: ExtensionContext, questions: Question[], signal: AbortSignal, title: string, home = this.runs.serving?.home ?? TALK): Promise<Answers> {
		const run = this.runs.serving;
		const decide = () => this.askInView && this.on && ctx.mode === "tui" ? this.askInView(questions, signal, title, home) : ctx.mode === "tui" ? askTabs(ctx.ui, questions, signal, title) : askEach(ctx.ui, questions, signal, title);
		return run ? run.waitForInput(decide, this.changed) : decide();
	}
	requireSavedPlan(subject = this.subject!) { const root = this.workspace?.store.root; if (!root) return Promise.resolve(); return this.editor.requireSaved([relative(root, this.file(root, subject)), relative(root, store.planMarkdown(root, subject))], "The authoritative workspace and generated Plan projection"); }
	/** Cards the user has read in the open Work. */
	readCards(cwd: string): Set<string> {
		const id = this.subject; if (!id || this.entry(cwd)?.kind !== "work") return new Set();
		return this.readCardsOf(cwd, id);
	}
	/** Cards the user has read in a Work of this project, including marks still being saved. */
	readCardsOf(cwd: string, workId: string): Set<string> { return new Set([...store.readCards(cwd, workId), ...this.reading.get(workId) ?? []]); }
	/** Cards marked read whose save is still on its way, so the next frame already counts them. */
	private reading = new Map<string, Set<string>>();
	/** Marks cards read in the open Work; saving them never touches the Work itself. */
	markRead(cwd: string, ids: string[]) {
		const id = this.subject; if (!id || this.entry(cwd)?.kind !== "work") return;
		this.markDisplayed(cwd, id, ids);
	}
	/** Marks cards read where they are shown, in the open Work or another of this project being browsed: only that Work's own lesson
	 * and Work cards. Reading changes no selection, progress, reply cue or request. */
	markDisplayed(cwd: string, id: string, ids: string[]) {
		const record = store.workRecord(cwd, id), own = new Set([...Object.keys(record.cards), ...Object.values(record.contexts).flatMap((context) => context.path?.steps.flatMap(cardIds) ?? [])]);
		const known = this.readCardsOf(cwd, id), fresh = [...new Set(ids)].filter((card) => (own.has(card) || !!readReceipt(record, card)) && !known.has(card)); if (!fresh.length) return;
		const pending = this.reading.get(id) ?? new Set<string>(); for (const card of fresh) pending.add(card); this.reading.set(id, pending);
		const settle = () => { for (const card of fresh) pending.delete(card); if (!pending.size && this.reading.get(id) === pending) this.reading.delete(id); };
		void Promise.resolve().then(async () => {
			const runtime = this.runtime(cwd), legacy = fresh.filter((key) => !key.startsWith("lesson-v2:"));
			if (legacy.length) await runtime.markRead(id, legacy);
			for (const key of fresh.filter((key) => key.startsWith("lesson-v2:"))) await runtime.markLessonRead(id, readReceipt(record, key)!);
		}).then(() => { settle(); this.changed(); }).catch((error) => { settle(); this.problem(error); });
	}
	async showCard(ctx: ExtensionContext, id: string) { const card = this.work(ctx.cwd).cards[id]; if (!card) throw new Error("This card is no longer here."); await this.showRange({ path: card.path, start_line: card.start_line, end_line: card.end_line }); }
	/** Highlights code in a temporary editor buffer that goes away when the highlight moves on. */
	async showRange(range: Range) { const connected = await this.editor.connection; if (!connected?.capabilities.has("show")) throw new Error("No supporting editor is connected to preview this source range."); const { show } = await import("../integrations/editor/adapter.ts"); await show(connected.send, [range], connected.signal); }
	/** Edit file: opens the file for real, so it stays open after highlights move on. */
	/** Edit file: the editor opens the real file with the cursor at the start of the range, and the highlight ends. */
	async editAt(range: Range) {
		const connected = await this.editor.require("open_location"), { openLocation, clear } = await import("../integrations/editor/adapter.ts");
		await openLocation(connected.send, range, connected.signal);
		if (connected.capabilities.has("clear")) await clear(connected.send, { all: true }, connected.signal);
	}
	async clearHighlight() { const connected = await this.editor.connection; if (connected?.capabilities.has("clear")) await clear(connected.send, { all: true }, connected.signal); }
	async markDone(ctx: ExtensionContext, id: string, done: boolean, signal: AbortSignal) { signal.throwIfAborted(); const work = this.work(ctx.cwd), binding = this.runtime(ctx.cwd).capture({ owner: { kind: "work", workId: this.subject! }, operation: "feedback", cardIds: [id] }); await this.saveWork(ctx.cwd, { ...work, cards: setDone(work.cards, id, done) }, this.subject, binding); }
	async dismissCard(_ctx: ExtensionContext, _id: string, signal: AbortSignal) { signal.throwIfAborted(); throw new Error("Scoped card dismissal is not enabled yet; saved learning evidence must not be orphaned. You can mark the card done."); }
	async checkCards(ctx: ExtensionContext, ids?: string[], signal = new AbortController().signal) {
		if (this.checking || !ctx.isIdle() || !this.subject) throw new Error("Choose an idle Work before checking changes.");
		const subject = this.subject, work = this.work(ctx.cwd), paused = pausedExerciseCards(work);
		if (ids?.some(id => paused.has(id))) throw new Error("Enable Learning before checking an Exercise.");
		const cards = (ids ?? openGuidance(Object.values(work.cards).filter(card => !paused.has(card.id))).map((card) => card.id)).map((id) => { const card = work.cards[id]; if (!card || card.kind !== "guidance") throw new Error("There is no owned guidance card to check."); return card; });
		if (!cards.length) throw new Error("There is no open guidance to check."); const task = work.selection, journey = journeyFor(work, task), step = currentStep(journey);
		if (cards.length === 1 && step?.code?.card === cards[0].id && this.lessonOpen(ctx.cwd, subject, task)) return this.lessonCode(ctx, this.lessonTarget(ctx.cwd, journey!.revision, step.id, cards[0].id), false, signal);
		if (this.holdModelAction?.("Check changes", () => this.checkCards(ctx, cards.map(card => card.id), signal))) return;
		const binding = this.runtime(ctx.cwd).capture({ owner: { kind: "work", workId: subject }, operation: "feedback", cardIds: cards.map((card) => card.id) }); this.checking = true;
		try {
			const paths = [...new Set(cards.flatMap(relevantFiles))], source = await this.learningSources.pressCheck(ctx.cwd, paths, {}, this.confirmSavedFiles, signal);
			if (!source) return;
			const guard = await this.verifyLessonSource(ctx.cwd, source.snapshot, source.connection, source); signal.throwIfAborted(); this.uiIdle(ctx, binding);
			const changed = cards.filter((card) => relevantFiles(card).some((path) => !Object.hasOwn(card.baselines ?? {}, path) || card.baselines![path] !== source.snapshot[path].digest));
			if (!changed.length) throw new Error("No saved source changes found.");
			const home: Home = { key: "work", place: "work", label: "Work" }, run = await this.newRun(ctx.cwd, "Check only the identified saved snapshots against the guidance; do not implement.", home, "feedback", { subject, task, ...(changed.length === 1 ? { workCard: changed[0].id } : {}) }, binding);
			run.feedback = { cards: changed, snapshot: source.snapshot, source };
			try { guard(); signal.throwIfAborted(); this.send(run, "Check my changes"); } catch (error) { run.close(); throw error; }
		} finally { this.checking = false; }
	}
}
