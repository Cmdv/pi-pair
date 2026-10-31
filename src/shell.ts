/** Pair's session, scoped requests and durable semantic Work/Learn history. */
import { realpathSync } from "node:fs";
import { join, relative } from "node:path";
import { withFileMutationQueue, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { askEach, askTabs, type Answers, type Question } from "./ask.ts";
import { clear, removeNotes, noteStatus } from "./adapter.ts";
import { Conversation, ROUTE, contentText, type Message, type Said } from "./core/conversation.ts";
import { appendHistory, continuation, dismissThread, historyFor, type HistoryEntry } from "./core/history.ts";
import { sha256 } from "./core/hash.ts";
import { continueAnswer, currentStep, journeyFor, readNext, reasoningFor, submitAnswer, viewJourney } from "./core/lesson.ts";
import { projectFiles } from "./core/fs.ts";
import { LearningMemory } from "./core/memory.ts";
import { memoryEvidence } from "./core/lesson-memory.ts";
import { beginCode, codeGuidance, finishCode, guidanceVersion, nextCode } from "./core/lesson-code.ts";
import type { Snapshot } from "./core/precheck.ts";
import { advanceBaselines, openGuidance, relevantFiles, setDone } from "./core/notes.ts";
import { approved, findTask, nextTask, stateOf, taskText, workable, type Plan } from "./core/plan.ts";
import { checkFeedback, shouldAdvance, warning } from "./core/precheck.ts";
import { classifyEnd, labelOf, settle, start, type End } from "./core/status.ts";
import * as store from "./core/store.ts";
import type { Work } from "./core/work.ts";
import { lessonDepth } from "./core/settings.ts";
import { compareTracked, factsOf, record, type Seen } from "./core/tracked.ts";
import { within, type ReviewSlice } from "./effects.ts";
import { Editor } from "./editor.ts";
import { Runs, type Purpose, type Run, type Scope } from "./run.ts";
import type { Context } from "./prompt.ts";
import { Queue, TALK, type Home } from "./view/routing.ts";

export const ENTRY = "pi-pair";
export const CONTRACT = "pi-pair-contract";
type Saved = { on: boolean; subject?: string; selection?: string; named?: string; tools?: string[] };
export type LessonTarget = { subject: string; task?: string; generation: number; depth?: "lesson" | "deep"; planRevision?: number; revision: number; step: string; question: string; guidance?: string };
const tell = (ctx: ExtensionContext, message: string, level: "info" | "warning" = "warning") => { try { ctx.ui.notify(message, level); } catch { /* Retired session. */ } };

export class Shell {
	/** Explicit session opt-in; hiding the view does not stop Pair. Never restored from disk. */
	active = false;
	on = false;
	subject?: string;
	selection?: string;
	named?: string;
	tools?: string[];
	generation = 0;
	checking = false;
	readonly runs = new Runs();
	readonly queue = new Queue();
	readonly conversation = new Conversation();
	readonly editor = new Editor();
	readonly ledger = new Map<string, { slices: ReviewSlice[]; why: Map<string, string> }>();
	readonly replies = new Map<string, Scope>();
	receiveNote?: (value: unknown, signal: AbortSignal) => Promise<import("../protocol/replies.ts").ReplyResult>;
	/** The view supplies questions when open; with Pair closed Pi supplies its normal dialog. */
	askInView?: (questions: Question[], signal: AbortSignal, title: string, home: Home) => Promise<Answers>;
	changed = () => {};
	problem = (_error: unknown) => {};
	returned?: { subject: string; facts: string[]; seen: Record<string, Seen>; missing: string[] };
	readonly pi: ExtensionAPI;
	constructor(pi: ExtensionAPI) { this.pi = pi; }

	entry = (cwd: string) => this.subject ? store.entryOf(cwd, this.subject) : undefined;
	load = (cwd: string, subject = this.subject!) => store.loadPlan(cwd, subject);
	file = (cwd: string, subject = this.subject!) => store.planFile(cwd, subject);
	work = (cwd: string, subject = this.subject!) => store.loadWork(cwd, subject);
	saveWork(cwd: string, work: Work, subject = this.subject!) { store.saveWork(cwd, subject, work); this.changed(); }
	/** All history/note read-modify-writes share Pi's file queue. Recheck lifecycle inside it, never resurrect a deleted subject. */
	async changeWork(cwd: string, subject: string, edit: (work: Work) => Work, guard = () => true) {
		return withFileMutationQueue(store.workFileOf(cwd, subject), async () => {
			if (!guard() || !store.entryOf(cwd, subject)) return;
			const work = this.work(cwd, subject), next = edit(work);
			if (next !== work) this.saveWork(cwd, next, subject);
		});
	}
	async remember(cwd: string, run: Run, entry: Pick<HistoryEntry, "id" | "kind" | "who" | "text"> & { note?: string; time?: number; action?: true; probe?: true; report?: HistoryEntry["report"] }) {
		const subject = run.scope.subject, channel = run.home.key;
		if (!subject || channel !== "work" && channel !== "learn") return;
		await this.changeWork(cwd, subject, (work) => appendHistory(work, { ...entry, time: entry.time ?? Date.now(), channel,
			...(run.scope.task ? { task: run.scope.task } : {}), ...(run.scope.note ? { note: run.scope.note } : {}), ...(run.lesson?.step ? { step: run.lesson.step } : {}) }),
			() => this.active && run.generation === this.generation);
	}
	async captureMessage(cwd: string, message: Message) {
		const run = this.runs.serving;
		if (!run) return;
		let text = "", who: HistoryEntry["who"] = "Model", id: string | undefined;
		if (message.role === "user") { who = "You"; text = contentText(message.content); id = `${run.historyId}:request`; }
		else if (message.role === "custom" && message.customType === ENTRY) {
			who = "You"; text = (message.details as { label?: string } | undefined)?.label ?? run.text; id = `${run.historyId}:request`;
		} else if (message.role === "assistant") text = message.content.flatMap((part) => part.type === "text" ? [part.text] : []).join("\n");
		// Semantic tool outcomes are saved by their guarded operation, not attributed to the current run by later result delivery.
		if (text.trim()) await this.remember(cwd, run, { id: id ?? `${run.historyId}:message:${sha256(Buffer.from(JSON.stringify(message)))}`, kind: "message", who, text, time: message.timestamp, ...(message.role === "custom" ? { action: true as const } : {}) });
	}
	/** Durable dialogue plus scoped transcript file changes and current streaming. No execution-log replay or cross-task bleed. */
	page(cwd: string, key: string): Said[] {
		if (!this.subject || key !== "work" && key !== "learn") return this.conversation.page(key);
		const work = this.work(cwd), task = this.entry(cwd)?.onPlan ? this.selection : undefined;
		const home: Home = { key, place: key, label: key === "work" ? "Work" : "Lesson" };
		const saved: Said[] = historyFor(work, key, task).map((item) => ({ id: item.id, who: item.who, text: item.text, time: item.time, home,
			kind: "said", ...(item.report ? { report: item.report } : {}), ...(item.kind === "note" ? { note: item.note } : {}) }));
		const live = this.conversation.page(key).filter((item) => item.scope?.subject === this.subject && item.scope?.task === task
			&& (!item.scope?.note || !!work.notes[item.scope.note]) && !item.note && (item.kind === "tool" || item.kind === "thinking" || item.id.startsWith("stream:")));
		// Interleave session file changes with durable messages instead of collecting tools at the bottom.
		const merged: Said[] = []; let at = 0;
		for (const item of saved) {
			while (at < live.length && live[at].time <= item.time) merged.push(live[at++]);
			merged.push(item);
		}
		return [...merged, ...live.slice(at)];
	}
	settings = (cwd: string) => this.subject ? this.work(cwd).settings : store.defaults(cwd);
	taskKey = (task?: string, subject = this.subject) => `${subject ?? ""}:${task ?? ""}`;
	selectedTask(cwd: string) {
		if (!this.entry(cwd)?.onPlan) return undefined;
		const plan = this.load(cwd);
		return findTask(plan, this.selection ?? "") ?? nextTask(plan) ?? plan.tasks.at(-1);
	}
	async changePlan(ctx: ExtensionContext, edit: (plan: Plan) => Plan, subject = this.subject!) {
		await this.requireSavedPlan(subject);
		const plan = this.load(ctx.cwd, subject);
		const saved = store.savePlan(ctx.cwd, subject, edit(plan), plan.revision);
		if (saved.warning) this.problem(saved.warning);
		this.changed();
	}
	persist() { this.pi.appendEntry(ENTRY, { on: this.on, subject: this.subject, selection: this.selection, named: this.named, tools: this.tools } satisfies Saved); }
	restore(ctx: ExtensionContext) {
		this.runs.clear(); this.queue.clear(); this.replies.clear(); this.ledger.clear(); this.returned = undefined; this.nextInput = undefined; this.checking = false; this.generation++;
		const branch = ctx.sessionManager.getBranch();
		const data = (branch.findLast((entry) => entry.type === "custom" && entry.customType === ENTRY) as { data?: Saved } | undefined)?.data;
		this.active = this.on = false;
		this.subject = data?.subject && store.entryOf(ctx.cwd, data.subject) ? data.subject : undefined;
		this.selection = typeof data?.selection === "string" ? data.selection : this.subject ? this.work(ctx.cwd).selection : undefined;
		this.named = typeof data?.named === "string" ? data.named : undefined;
		this.tools = Array.isArray(data?.tools) && data.tools.every((name) => typeof name === "string") ? data.tools : undefined;
		this.conversation.restore(branch);
		const file = ctx.sessionManager.getSessionFile();
		if (this.subject && file) store.addSession(ctx.cwd, this.subject, file);
	}
	/** A session has one subject; selecting another belongs in another session, not a hidden plan switch. */
	select(ctx: ExtensionContext, id: string) {
		if (this.subject && this.subject !== id) throw new Error("This session already has a subject. Open the other one in its own session.");
		if (!store.entryOf(ctx.cwd, id)) throw new Error(`Pair has no ${id}.`);
		const same = this.subject === id;
		this.subject = id;
		const work = this.work(ctx.cwd);
		if (!same || !this.selection) this.selection = work.selection;
		if (!this.selection && this.entry(ctx.cwd)?.onPlan) this.selection = nextTask(this.load(ctx.cwd))?.id;
		this.persist();
		const file = ctx.sessionManager.getSessionFile();
		if (file) store.addSession(ctx.cwd, id, file);
		void this.returnCheck(ctx);
		this.changed();
	}
	selectTask(ctx: ExtensionContext, id: string) {
		this.selection = id; this.persist();
		const work = this.work(ctx.cwd);
		this.saveWork(ctx.cwd, { ...work, selection: id });
	}

	/** Saved paths are mutable only for the current open human-driven lesson/task. */
	lessonOpen(cwd: string, subject = this.subject, task?: string): boolean {
		if (!this.active || !subject || subject !== this.subject) return false;
		const entry = store.entryOf(cwd, subject);
		if (entry?.kind !== "lesson" || !entry.open || !this.work(cwd, subject).lesson || !lessonDepth(this.settings(cwd))) return false;
		if (!entry.onPlan) return task === undefined;
		const selected = this.selectedTask(cwd);
		return !!selected && selected.id === task && !selected.done && workable(this.load(cwd, subject));
	}
	/** Recalled data cannot keep authorizing lesson tools after Forget, correction or consent/location changes. */
	memoryCurrent(run: Run): boolean { return !run.memoryRecall || !!run.memoryRecallSnapshot && new LearningMemory().available(run.memoryRecallSnapshot); }
	canTeach(cwd: string, run?: Run): boolean {
		return !!run && run.open && run.generation === this.generation && (run.purpose === "guide" && !run.scope.note || run.purpose === "feedback" && !!run.codeCheck && run.scope.note === run.codeCheck.note.id && run.codeCheck.connection === this.editor.connection) && run.home.key === "learn" && run.home.place === "learn"
			&& !!run.scope.subject && !!lessonDepth(run.settings) && lessonDepth(run.settings) === lessonDepth(this.settings(cwd)) && this.lessonOpen(cwd, run.scope.subject, run.scope.task)
			&& (!store.entryOf(cwd, run.scope.subject!)?.onPlan || this.load(cwd, run.scope.subject).revision === run.revision)
			&& this.memoryCurrent(run);
	}
	/** A local UI reading action. It cannot pass code/answers or advance while the model/queue owns a turn. */
	private reading?: Promise<void>;
	nextReading(ctx: ExtensionContext, revision: number, step: string): Promise<void> {
		if (this.reading) return this.reading;
		const subject = this.subject, task = this.selectedTask(ctx.cwd)?.id, generation = this.generation;
		const planRevision = subject && this.entry(ctx.cwd)?.onPlan ? this.load(ctx.cwd).revision : undefined;
		const valid = () => generation === this.generation && this.lessonOpen(ctx.cwd, subject, task) && ctx.isIdle() && !this.runs.serving?.open && !this.queue.length && !this.runs.pending.length
			&& (planRevision === undefined || this.load(ctx.cwd, subject).revision === planRevision);
		const advance = async () => {
			if (!subject || !valid()) throw new Error("Finish or stop the current request before reading the next lesson step.");
			let advanced = false;
			await this.changeWork(ctx.cwd, subject, (work) => {
				if (currentStep(journeyFor(work, task))?.id !== step) throw new Error("The lesson step changed; nothing was advanced.");
				const next = readNext(work, task, revision); advanced = true; return next;
			}, valid);
			if (!advanced || !valid()) return;
			if (currentStep(journeyFor(this.work(ctx.cwd, subject), task))) this.dispatch(ctx, "Teach the current saved lesson step. Do not skip ahead.", { key: "learn", label: "Lesson", place: "learn" }, "guide", { subject, task }, "Next reading step");
		};
		const pending = advance().finally(() => { if (this.reading === pending) this.reading = undefined; });
		this.reading = pending; return pending;
	}
	/** Capture when the question is opened, not later when a stale modal submits. */
	lessonTarget(cwd: string, revision: number, step: string, question: string): LessonTarget {
		return { subject: this.subject!, task: this.selectedTask(cwd)?.id, generation: this.generation, depth: lessonDepth(this.settings(cwd)),
			planRevision: this.entry(cwd)?.onPlan ? this.load(cwd).revision : undefined, revision, step, question,
			...(this.work(cwd).notes[question] ? { guidance: guidanceVersion(this.work(cwd).notes[question]) } : {}) };
	}
	private assessment?: Promise<void>;
	submitLessonAnswer(ctx: ExtensionContext, target: LessonTarget, choice: string) { return this.assessLesson(ctx, target, choice); }
	continueLessonAnswer(ctx: ExtensionContext, target: LessonTarget) { return this.assessLesson(ctx, target); }
	private assessLesson(ctx: ExtensionContext, target: LessonTarget, choice?: string): Promise<void> {
		if (this.assessment) return this.assessment;
		const valid = () => this.generation === target.generation && !!target.depth && lessonDepth(this.settings(ctx.cwd)) === target.depth && this.lessonOpen(ctx.cwd, target.subject, target.task)
			&& ctx.isIdle() && !this.runs.serving?.open && !this.runs.pending.length && !this.queue.length
			&& (target.planRevision === undefined || this.load(ctx.cwd, target.subject).revision === target.planRevision);
		const act = async () => {
			if (!valid()) throw new Error("The lesson changed or a request is busy; no question result was applied.");
			let saved = false, incorrect = false;
			await this.changeWork(ctx.cwd, target.subject, (work) => {
				incorrect = currentStep(journeyFor(work, target.task))?.check?.attempt?.correct === false;
				const next = choice === undefined ? continueAnswer(work, target.task, target.revision, target.step, target.question)
					: submitAnswer(work, target.task, target.revision, target.step, target.question, choice);
				saved = true; return next;
			}, valid);
			if (!saved || choice !== undefined || !valid()) return;
			const next = currentStep(journeyFor(this.work(ctx.cwd, target.subject), target.task));
			if (next || incorrect) this.dispatch(ctx, incorrect ? "The user continued after an incorrect answer. Use the saved reasoning and feedback to diagnose and repair the misconception before introducing another concept. This result is not mastery. Adapt only future material; do not retry the same question."
				: "The user continued after question feedback. Teach only the current saved step; a correct answer is evidence, not mastery.",
				{ key: "learn", place: "learn", label: "Lesson" }, "guide", { subject: target.subject, task: target.task }, "Continue after question feedback");
		};
		const pending = act().finally(() => { if (this.assessment === pending) this.assessment = undefined; });
		this.assessment = pending; return pending;
	}
	private codeAction?: Promise<void>;
	/** Both UI actions capture ownership before waiting for editor/file queues. Only Next advances. */
	lessonCode(ctx: ExtensionContext, target: LessonTarget, advance = false, signal?: AbortSignal): Promise<void> {
		if (this.codeAction) return this.codeAction;
		const connection = this.editor.connection;
		const valid = () => !signal?.aborted && target.generation === this.generation && target.depth === lessonDepth(this.settings(ctx.cwd)) && this.lessonOpen(ctx.cwd, target.subject, target.task)
			&& connection === this.editor.connection && ctx.isIdle() && !this.runs.serving?.open && !this.runs.pending.length && !this.queue.length
			&& (target.planRevision === undefined || this.load(ctx.cwd, target.subject).revision === target.planRevision);
		const act = async () => {
			let request: Run | undefined, advanced = false;
			await withFileMutationQueue(store.workFileOf(ctx.cwd, target.subject), async () => {
				if (!valid() || !store.entryOf(ctx.cwd, target.subject)) throw new Error("The lesson changed or a request is busy; no code action was applied.");
				const work = this.work(ctx.cwd, target.subject), journey = journeyFor(work, target.task), step = currentStep(journey);
				if (journey?.revision !== target.revision || step?.id !== target.step || step.code?.note !== target.question) throw new Error("The current code step changed.");
				const note = codeGuidance(work, target.task, target.question), previous = step.code.attempts.at(-1);
				const fresh = () => {
					const latest = this.work(ctx.cwd, target.subject);
					if (guidanceVersion(codeGuidance(latest, target.task, target.question)) !== target.guidance) throw new Error("The guidance changed; start the code action again.");
					return latest;
				};
				fresh();
				if (target.planRevision !== undefined) await this.requireSavedPlan(target.subject);
				const io = projectFiles(ctx.cwd);
				if (advance) {
					if (!previous || previous.state !== "passed") throw new Error("A completed passing check is required for Next.");
					await this.verifyLessonSource(ctx.cwd, previous.snapshot, connection);
					if (!valid()) throw new Error("The lesson changed while verifying its source.");
					this.saveWork(ctx.cwd, nextCode(fresh(), target.task, target.revision, target.step, previous.id), target.subject); advanced = true;
				} else {
					const baselines = previous && ["failed", "passed"].includes(previous.state) && previous.guidance === guidanceVersion(note) ? Object.fromEntries(Object.entries(previous.snapshot).map(([path, source]) => [path, source.digest])) : note.baselines!;
					const verdict = await checkFeedback(relevantFiles(note), baselines, { read: io.read, modified: (paths) => this.editor.modified(paths) });
					if (!verdict.ok) throw new Error(warning(verdict));
					await this.verifyLessonSource(ctx.cwd, verdict.snapshot, connection);
					if (!valid()) throw new Error("The lesson changed while checking saved source.");
					const next = beginCode(fresh(), target.task, target.revision, target.step, verdict.snapshot), saved = journeyFor(next, target.task)!;
					this.saveWork(ctx.cwd, next, target.subject);
					request = this.newRun(ctx.cwd, "Assess the captured saved code against this step's guidance. Use pair_lesson action assess with passed and feedback. Do not change code or advance; a result is provisional until this request finishes.", { key: "learn", place: "learn", label: "Lesson" }, "feedback", { subject: target.subject, task: target.task, note: note.id });
					request.codeCheck = { attempt: currentStep(saved)!.code!.attempts.at(-1)!.id, note, snapshot: verdict.snapshot, connection };
					request.lesson = { revision: saved.revision, step: target.step }; request.custom = true;
				}
			});
			if (request) {
				this.route(request.home, request.scope);
				this.pi.sendMessage({ customType: ENTRY, content: request.text, display: true, details: { run: request.id, home: request.home, label: "Check my changes" } }, { triggerTurn: true }); this.changed();
			} else if (advanced && valid() && currentStep(journeyFor(this.work(ctx.cwd, target.subject), target.task))) this.dispatch(ctx, "Teach only the current saved lesson step after the user chose Next. The code assessment is evidence, not mastery.", { key: "learn", place: "learn", label: "Lesson" }, "guide", { subject: target.subject, task: target.task }, "Next after code check");
		};
		const pending = act().finally(() => { if (this.codeAction === pending) this.codeAction = undefined; });
		this.codeAction = pending; return pending;
	}
	async verifyLessonSource(cwd: string, snapshot: Snapshot, connection = this.editor.connection) {
		const verdict = await checkFeedback(Object.keys(snapshot), {}, { read: projectFiles(cwd).read, modified: (paths) => this.editor.modified(paths) });
		if (!verdict.ok) throw new Error(warning(verdict));
		if (connection !== this.editor.connection || (await connection)?.signal.aborted || Object.keys(snapshot).some((path) => verdict.snapshot[path]?.digest !== snapshot[path].digest)) throw new Error("The saved source or editor connection changed; check the code again.");
	}
	/** Finalize under the same queue before settling runtime ownership. Aborted/draft-only checks never pass. */
	async finishLessonCode(ctx: ExtensionContext, run: Run, aborted: boolean) {
		if (!run.codeCheck || !run.scope.subject || !run.lesson?.step) return;
		const subject = run.scope.subject, check = run.codeCheck, stepId = run.lesson.step;
		await withFileMutationQueue(store.workFileOf(ctx.cwd, subject), async () => {
			if (!store.entryOf(ctx.cwd, subject)) return;
			const work = this.work(ctx.cwd, subject), journey = journeyFor(work, run.scope.task), step = currentStep(journey), attempt = step?.code?.attempts.at(-1);
			if (!journey || step?.id !== stepId || attempt?.id !== check.attempt || attempt.state !== "checking") return;
			let valid = !aborted && !run.controller.signal.aborted && this.canTeach(ctx.cwd, run) && journey.revision === run.lesson!.revision
				&& !!work.notes[check.note.id] && guidanceVersion(work.notes[check.note.id]) === attempt.guidance;
			if (valid) try { await this.verifyLessonSource(ctx.cwd, check.snapshot, check.connection); } catch { valid = false; }
			if (!store.entryOf(ctx.cwd, subject)) return;
			const latest = this.work(ctx.cwd, subject), latestJourney = journeyFor(latest, run.scope.task), latestStep = currentStep(latestJourney);
			if (!latestJourney || latestStep?.id !== stepId || latestStep.code?.attempts.at(-1)?.id !== check.attempt || latestStep.code.attempts.at(-1)!.state !== "checking") return;
			valid &&= !run.controller.signal.aborted && this.canTeach(ctx.cwd, run) && latestJourney.revision === run.lesson!.revision
				&& !!latest.notes[check.note.id] && guidanceVersion(latest.notes[check.note.id]) === attempt.guidance;
			this.saveWork(ctx.cwd, finishCode(latest, run.scope.task, latestJourney.revision, stepId, check.attempt, valid), subject);
		});
	}
	purposeFor(cwd: string, home: Home): Purpose {
		if (!this.entry(cwd)?.open) return "ordinary";
		if (home.place === "task" || home.place === "plan") return this.entry(cwd)?.kind === "plan" ? "plan" : "ordinary";
		if (home.place !== "work" && home.place !== "notes" && home.place !== "learn") return "ordinary";
		if (home.place === "learn" && this.entry(cwd)?.kind === "lesson" && this.work(cwd).lesson && this.settings(cwd).driver === "model") return "ordinary";
		const task = this.selectedTask(cwd);
		if (this.entry(cwd)?.onPlan && (!task || !workable(this.load(cwd)) || task.done)) return "ordinary";
		return this.settings(cwd).driver === "model" ? "work" : "guide";
	}
	scopeFor(cwd: string, home: Home, purpose: Purpose): Scope {
		const task = home.key.startsWith("task:") ? home.key.slice(5) : ["work", "learn"].includes(home.place) ? this.selectedTask(cwd)?.id : undefined;
		return { ...(this.subject && home.key !== "talk" ? { subject: this.subject } : {}), ...(task ? { task } : {}), ...(purpose === "plan" ? { step: "discuss" } : {}) };
	}
	newRun(cwd: string, text: string, home: Home, purpose = this.purposeFor(cwd, home), scope = this.scopeFor(cwd, home, purpose)): Run {
		if (scope.note && purpose === "work" && scope.task && this.entry(cwd)?.onPlan) {
			const task = findTask(this.load(cwd), scope.task);
			if (!task || !approved(task) || task.done) purpose = "guide";
		}
		const plan = scope.subject && store.entryOf(cwd, scope.subject)?.onPlan ? this.load(cwd, scope.subject) : undefined;
		if (purpose === "plan" && plan && !scope.task && scope.step !== "approve" && scope.step !== "append" && !plan.tasks.length) scope = { ...scope, step: "outline" };
		const run = this.runs.create(purpose, text, scope, this.settings(cwd), plan ? scope.approvalRevision ?? plan.revision : undefined);
		run.home = home; run.generation = this.generation;
		if (this.canTeach(cwd, run)) {
			const work = this.work(cwd, scope.subject), journey = journeyFor(work, scope.task), step = currentStep(journey);
			run.lesson = { revision: journey?.revision ?? 0, step: step?.id };
			try {
				const memory = new LearningMemory().snapshot();
				if (memory.enabled) {
					run.memory = memory;
					run.memoryTopic = [work.lesson?.goal, text, step?.title, step?.content, plan && scope.task ? taskText(findTask(plan, scope.task)!) : "", ...reasoningFor(work, scope.task).slice(-10).map((entry) => entry.text)].filter(Boolean).join("\n");
				}
			}
			catch { /* Unavailable memory cannot prevent ordinary teaching; Options reports data errors. */ }
		}
		return run;
	}
	/** Record display provenance before delivery. It is not a persisted request or execution authority. */
	route(home: Home, scope?: Scope) {
		const display = home.key !== "talk" && scope?.subject ? { subject: scope.subject, ...(scope.task ? { task: scope.task } : {}), ...(scope.note ? { note: scope.note } : {}) } : null;
		this.pi.appendEntry(ROUTE, { ...home, scope: display }); this.conversation.route(home);
	}
	/** Buttons and text they asked for use the same queue. Their captured home/scope cannot change when the user browses. */
	dispatch(ctx: ExtensionContext, text: string, home: Home, purpose?: Purpose, scope?: Scope, label = text): void {
		const kind = purpose ?? this.purposeFor(ctx.cwd, home), target = scope ?? this.scopeFor(ctx.cwd, home, kind), generation = this.generation;
		const send = () => {
			if (generation !== this.generation) return;
			const run = this.newRun(ctx.cwd, text, home, kind, target);
			run.custom = true;
			this.route(home, run.scope);
			this.pi.sendMessage({ customType: ENTRY, content: text, display: true, details: { run: run.id, home, label } }, { triggerTurn: true });
			this.changed();
		};
		if (!ctx.isIdle() || this.runs.pending.length || this.queue.length) this.queue.push({ label, home, task: target.task, approval: target.step === "approve", run: send });
		else send();
		this.changed();
	}
	/** Typed messages waiting on a busy model retain images, expansion and their home; Pi receives them one at a time. */
	queueInput(text: string, target: Pick<Run, "home" | "purpose" | "scope">, images?: import("@earendil-works/pi-ai").ImageContent[]) {
		const generation = this.generation;
		this.queue.push({ label: text, home: target.home, task: target.scope.task, run: () => {
			if (generation !== this.generation) return;
			this.nextInput = target;
			this.pi.sendUserMessage(images?.length ? [{ type: "text", text }, ...images] : text, { expandPromptTemplates: true });
		} });
		this.changed();
	}
	nextInput?: Pick<Run, "home" | "purpose" | "scope">;
	delivered(ctx: ExtensionContext, run: Run) {
		if (run.purpose === "work" || run.purpose === "guide") {
			this.progress(ctx.cwd, run.scope.subject, run.scope.task, () => start());
			if (run.scope.subject) this.nameSession(ctx, run.scope.subject);
		}
		if (this.returned && this.returned.subject === run.scope.subject) {
			const returned = this.returned; run.facts = returned.facts; this.returned = undefined;
			const work = this.work(ctx.cwd, returned.subject), tracked = { ...work.tracked, ...returned.seen };
			for (const path of returned.missing) delete tracked[path];
			this.saveWork(ctx.cwd, { ...work, tracked }, returned.subject);
		}
		this.changed();
	}
	contextFor(cwd: string, run: Run): Context {
		const subject = run.scope.subject, entry = subject ? store.entryOf(cwd, subject) : undefined;
		const note = run.scope.note && subject ? this.work(cwd, subject).notes[run.scope.note] : undefined;
		const channel = run.home.key;
		const history = subject && (channel === "work" || channel === "learn") ? continuation(this.work(cwd, subject), channel, run.scope.task) : undefined;
		const context: Context = { facts: run.facts, history, ...(run.codeCheck ? { note: { id: run.codeCheck.note.id, text: run.codeCheck.note.text, code: JSON.stringify(run.codeCheck.snapshot) } } : run.feedback ? { note: { id: run.feedback.notes.map((note) => note.id).join(", "), text: run.feedback.notes.map((note) => note.text).join("\n"), code: JSON.stringify(run.feedback.snapshot) } }
			: note ? { note: { id: note.id, text: note.text, code: "The reply carries the current source; the note's old location is context only." } } : {}) };
		const lesson = entry?.kind === "lesson" && channel === "learn" && subject ? this.work(cwd, subject).lesson : undefined;
		if (lesson) {
			context.goal = lesson.goal;
			const depth = lessonDepth(run.settings);
			if (entry?.open && depth && this.canTeach(cwd, run)) {
				const work = this.work(cwd, subject!);
				context.lesson = { depth, journey: viewJourney(journeyFor(work, run.scope.task)),
					evidence: reasoningFor(work, run.scope.task).slice(-10).map(({ id, text }) => ({ id, text })),
					...(run.memory ? { memoryEvidence: memoryEvidence(work, run.scope.task).slice(-10).map(({ id, kind, outcome, observedAt }) => ({ id, kind, outcome, observedAt })) } : {}),
					...(run.memoryRecall ? { memoryRecall: structuredClone(run.memoryRecall) } : {}) };
			}
		}
		if (!entry?.onPlan || !subject) return context;
		const plan = this.load(cwd, subject), task = run.scope.task ? findTask(plan, run.scope.task) : undefined;
		return { ...context, goal: context.goal ?? plan.goal, ...(task ? { task: { id: task.id, name: task.name, text: taskText(task) } } : {}),
			others: plan.tasks.filter((t) => t !== task).map((t) => `${t.id}: ${t.name} (${stateOf(t)})`) };
	}
	progress(cwd: string, subject: string | undefined, task: string | undefined, change: (current: Work["progress"][string]) => Work["progress"][string]) {
		if (!subject) return;
		const work = this.work(cwd, subject), key = task ?? store.WORK_TASK;
		this.saveWork(cwd, { ...work, progress: { ...work.progress, [key]: change(work.progress[key] ?? {}) } }, subject);
	}
	label(cwd: string, task = this.selectedTask(cwd)) {
		if (!this.subject) return undefined;
		const running = this.runs.serving;
		return labelOf({ progress: this.work(cwd).progress[task?.id ?? store.WORK_TASK] ?? {}, completed: task?.done ?? !this.entry(cwd)?.open,
			running: !!running?.open && running.scope.subject === this.subject && running.scope.task === task?.id });
	}
	private nameSession(ctx: ExtensionContext, subject: string) {
		const entry = store.entryOf(ctx.cwd, subject), title = entry ? store.displayTitle(entry) : undefined, current = this.pi.getSessionName();
		if (!title || current === title || current !== undefined && current !== this.named) return;
		this.pi.setSessionName(title); this.named = title; this.persist();
	}
	settled(ctx: ExtensionContext, aborted: boolean): { run: Run; end: End } | undefined {
		const file = ctx.sessionManager.getSessionFile();
		if (this.subject && file) store.addSession(ctx.cwd, this.subject, file);
		const run = this.runs.settle(false);
		if (run) {
			const subject = run.scope.subject;
			if (run.feedback && subject) {
				let work = this.work(ctx.cwd, subject);
				for (const note of run.feedback.notes) {
					if (work.notes[note.id] && shouldAdvance({ aborted, noteUpdated: run.notesUpdated.has(note.id) })) work = { ...work, notes: advanceBaselines(work.notes, note.id, Object.fromEntries(relevantFiles(note).map((path) => [path, run.feedback!.snapshot[path]]))) };
					else void this.editor.connection.then((connected) => connected?.capabilities.has("note_status") ? noteStatus(connected.send, { plan: subject, id: note.id, warning: "The check did not finish recording an assessment; the previous comparison baseline was kept." }, connected.signal) : undefined).catch(() => {});
				}
				this.saveWork(ctx.cwd, work, subject);
			}
			const changes = !!run.slice?.after.size, end = classifyEnd({ aborted, report: run.report?.status, changes });
			if (changes) {
				const key = this.taskKey(run.scope.task, subject), kept = this.ledger.get(key) ?? { slices: [], why: new Map<string, string>() };
				kept.slices.push({ request: run.id, slice: run.slice!, partial: end !== "ready" });
				for (const { path, why } of run.report?.changes ?? []) kept.why.set(path, why);
				this.ledger.set(key, kept);
			}
			if (run.purpose === "work" || run.purpose === "guide") this.progress(ctx.cwd, subject, run.scope.task, (current) => settle(current, end));
			if (subject && ["work", "guide", "feedback"].includes(run.purpose)) {
				const cwd = ctx.cwd, generation = this.generation, work = this.work(cwd, subject), root = realpathSync.native(cwd);
				const changed = [...run.slice?.after.keys() ?? []].filter((path) => within(root, path)).map((path) => relative(root, path).split("\\").join("/"));
				const paths = [...new Set([...changed, ...[...run.notesUpdated].flatMap((id) => work.notes[id] ? relevantFiles(work.notes[id]) : [])])];
				void record(paths, projectFiles(cwd)).then((seen) => {
					if (generation !== this.generation || !store.entryOf(cwd, subject)) return;
					const latest = this.work(cwd, subject); this.saveWork(cwd, { ...latest, tracked: { ...latest.tracked, ...seen } }, subject);
				}).catch((error) => { if (generation === this.generation) this.problem(`Could not record worked-on files: ${(error as Error).message}`); });
			}
			this.changed();
			return { run, end };
		}
		this.changed();
		return undefined;
	}
	next(ctx: ExtensionContext) {
		const generation = this.generation;
		setTimeout(() => { try { if (generation === this.generation && ctx.isIdle()) this.queue.next()?.run(); } catch (error) { this.problem(error); } }, 0);
	}
	async returnCheck(ctx: ExtensionContext) {
		const subject = this.subject, generation = this.generation;
		if (!subject) return;
		try {
			const tracked = this.work(ctx.cwd).tracked;
			if (!Object.keys(tracked).length) return;
			const files = projectFiles(ctx.cwd), report = await compareTracked(tracked, { stat: files.stat, modified: (paths) => this.editor.modified(paths) });
			const facts = factsOf(report), seen = await record(report.changed, files);
			if (!facts.length || generation !== this.generation) return;
			this.returned = { subject, facts, seen, missing: report.missing };
			tell(ctx, `Since Pair last worked here: ${facts.join("; ")}. The next request carries this.`, "info");
		} catch (error) { if (generation === this.generation) this.problem(`Pair could not check its worked-on files: ${(error as Error).message}`); }
	}
	async ask(ctx: ExtensionContext, questions: Question[], signal: AbortSignal, title: string): Promise<Answers> {
		if (this.askInView && this.on && ctx.mode === "tui") return this.askInView(questions, signal, title, this.runs.serving?.home ?? TALK);
		return ctx.mode === "tui" ? askTabs(ctx.ui, questions, signal, title) : askEach(ctx.ui, questions, signal, title);
	}
	requireSavedPlan(subject = this.subject!) {
		const base = join(".pi", "pi-pair", "plans", subject.slice(5)).split("\\").join("/");
		return this.editor.requireSaved([`${base}/plan.json`, `${base}/plan.md`], "The plan");
	}
	async showNote(ctx: ExtensionContext, id: string) {
		const note = this.work(ctx.cwd).notes[id], connected = await this.editor.connection;
		if (!note) throw new Error("This note is no longer here.");
		if (!connected?.capabilities.has("show")) throw new Error(`No editor is connected to highlight ${note.path}:${note.start_line}.`);
		const { show } = await import("./adapter.ts");
		await show(connected.send, [{ path: note.path, start_line: note.start_line, end_line: note.end_line }], connected.signal);
	}
	async clearHighlight() {
		const connected = await this.editor.connection;
		if (connected?.capabilities.has("clear")) await clear(connected.send, { all: true }, connected.signal);
	}
	async markDone(ctx: ExtensionContext, id: string, done: boolean, signal: AbortSignal) {
		signal.throwIfAborted();
		const generation = this.generation;
		await this.changeWork(ctx.cwd, this.subject!, (work) => ({ ...work, notes: setDone(work.notes, id, done) }), () => !signal.aborted && generation === this.generation);
	}
	async dismissNote(ctx: ExtensionContext, id: string, signal: AbortSignal) {
		signal.throwIfAborted();
		const subject = this.subject!, generation = this.generation;
		await this.changeWork(ctx.cwd, subject, (work) => dismissThread(work, id), () => !signal.aborted && generation === this.generation);
		const connected = await this.editor.connection;
		if (connected?.capabilities.has("note_remove")) await removeNotes(connected.send, { plan: subject, ids: [id] }, connected.signal);
	}
	/** Saved and changed checks are local trusted reads, not a permission workflow. Baselines advance only after a recorded assessment. */
	async checkNotes(ctx: ExtensionContext, ids?: string[], signal = new AbortController().signal) {
		if (this.checking || !ctx.isIdle()) throw new Error("Pi is busy. Retry the check when it is idle.");
		if (!this.subject) throw new Error("Open a work before checking changes.");
		const subject = this.subject, generation = this.generation, work = this.work(ctx.cwd);
		const notes = (ids ?? openGuidance(Object.values(work.notes)).map((note) => note.id)).map((id) => {
			const note = work.notes[id]; if (!note || note.kind !== "guidance") throw new Error("There is no guidance note to check."); return note;
		});
		if (!notes.length) throw new Error("There is no open guidance to check.");
		const task = this.selectedTask(ctx.cwd)?.id, journey = journeyFor(work, task), step = currentStep(journey);
		if (notes.length === 1 && step?.code?.note === notes[0].id && this.lessonOpen(ctx.cwd, subject, task)) {
			await this.lessonCode(ctx, this.lessonTarget(ctx.cwd, journey!.revision, step.id, notes[0].id), false, signal); return;
		}
		this.checking = true;
		try {
			await this.editor.require("buffer_state");
			const paths = [...new Set(notes.flatMap(relevantFiles))], verdict = await checkFeedback(paths, {}, { modified: (paths) => this.editor.modified(paths), read: projectFiles(ctx.cwd).read });
			if (!verdict.ok) throw new Error(warning(verdict));
			signal.throwIfAborted();
			if (generation !== this.generation || !ctx.isIdle() || notes.some((note) => JSON.stringify(this.work(ctx.cwd).notes[note.id]) !== JSON.stringify(note))) throw new Error("The note or session changed during the check. Retry; nothing was sent.");
			const changed = notes.filter((note) => relevantFiles(note).some((path) => !Object.hasOwn(note.baselines ?? {}, path) || note.baselines![path] !== verdict.snapshot[path].digest));
			if (!changed.length) throw new Error(`No changes found in ${paths.join(", ")}.`);
			const channel = this.entry(ctx.cwd)?.kind === "lesson" ? "learn" : "work";
			const home: Home = { key: channel, label: `${channel === "work" ? "Work" : "Lesson"} · ${this.entry(ctx.cwd)!.title}`, place: channel };
			const run = this.newRun(ctx.cwd, "Check my changes against the guidance notes using only the identified saved snapshots.", home, "feedback", { subject, task: changed[0].task, ...(changed.length === 1 ? { note: changed[0].id } : {}) });
			run.custom = true;
			run.feedback = { notes: changed, snapshot: verdict.snapshot };
			this.route(home, run.scope);
			this.pi.sendMessage({ customType: ENTRY, content: run.text, display: true, details: { run: run.id, home, label: "Check my changes" } }, { triggerTurn: true });
		} finally { this.checking = false; }
	}
}
