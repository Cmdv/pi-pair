/** Pair's session, requests and durable work. Pi owns conversation history; core/store.ts owns the files. */
import { realpathSync } from "node:fs";
import { join, relative } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { askEach, askTabs, type Answers, type Question } from "./ask.ts";
import { clear, removeNotes, noteStatus } from "./adapter.ts";
import { Conversation, ROUTE } from "./core/conversation.ts";
import { projectFiles } from "./core/fs.ts";
import { advanceBaselines, openGuidance, relevantFiles, setDone } from "./core/notes.ts";
import { approved, findTask, nextTask, taskText, workable, type Plan } from "./core/plan.ts";
import { checkFeedback, shouldAdvance, warning } from "./core/precheck.ts";
import { classifyEnd, labelOf, settle, start, type End } from "./core/status.ts";
import * as store from "./core/store.ts";
import type { Work } from "./core/work.ts";
import { compareTracked, factsOf, record, type Seen } from "./core/tracked.ts";
import { within, type ReviewSlice } from "./effects.ts";
import { Editor } from "./editor.ts";
import { Runs, type Purpose, type Run, type Scope } from "./run.ts";
import type { Context } from "./prompt.ts";
import { Queue, TALK, type Home } from "./view/routing.ts";

export const ENTRY = "pi-pair";
export const CONTRACT = "pi-pair-contract";
type Saved = { on: boolean; subject?: string; selection?: string; named?: string; tools?: string[] };
const tell = (ctx: ExtensionContext, message: string, level: "info" | "warning" = "warning") => { try { ctx.ui.notify(message, level); } catch { /* Retired session. */ } };

export class Shell {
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
		this.on = false;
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

	purposeFor(cwd: string, home: Home): Purpose {
		if (!this.entry(cwd)?.open) return "ordinary";
		if (home.place === "task" || home.place === "plan") return "plan";
		if (home.place !== "work" && home.place !== "notes" && home.place !== "learn") return "ordinary";
		const task = this.selectedTask(cwd);
		if (this.entry(cwd)?.onPlan && (!task || !workable(this.load(cwd)) || task.done)) return "ordinary";
		return this.settings(cwd).driver === "model" ? "work" : "guide";
	}
	scopeFor(cwd: string, home: Home, purpose: Purpose): Scope {
		const task = home.key.startsWith("task:") ? home.key.slice(5) : home.place === "work" ? this.selectedTask(cwd)?.id : undefined;
		return { ...(this.subject && home.key !== "talk" ? { subject: this.subject } : {}), ...(task ? { task } : {}), ...(purpose === "plan" ? { step: "discuss" } : {}) };
	}
	newRun(cwd: string, text: string, home: Home, purpose = this.purposeFor(cwd, home), scope = this.scopeFor(cwd, home, purpose)): Run {
		if (scope.note && purpose === "work" && scope.task && this.entry(cwd)?.onPlan) {
			const task = findTask(this.load(cwd), scope.task);
			if (!task || !approved(task) || task.done) purpose = "guide";
		}
		const run = this.runs.create(purpose, text, scope, this.settings(cwd), purpose === "plan" && scope.subject ? scope.approvalRevision ?? this.load(cwd, scope.subject).revision : undefined);
		run.home = home;
		return run;
	}
	/** Home is recorded before delivery, not when the reply arrives. */
	route(home: Home) { this.pi.appendEntry(ROUTE, home); this.conversation.route(home); }
	/** Buttons and text they asked for use the same queue. Their captured home/scope cannot change when the user browses. */
	dispatch(ctx: ExtensionContext, text: string, home: Home, purpose?: Purpose, scope?: Scope, label = text): void {
		const kind = purpose ?? this.purposeFor(ctx.cwd, home), target = scope ?? this.scopeFor(ctx.cwd, home, kind), generation = this.generation;
		const send = () => {
			if (generation !== this.generation) return;
			const run = this.newRun(ctx.cwd, text, home, kind, target);
			run.custom = true;
			this.route(home);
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
		const context: Context = { facts: run.facts, ...(run.feedback ? { note: { id: run.feedback.notes.map((note) => note.id).join(", "), text: run.feedback.notes.map((note) => note.text).join("\n"), code: JSON.stringify(run.feedback.snapshot) } }
			: note ? { note: { id: note.id, text: note.text, code: "The reply carries the current source; the note's old location is context only." } } : {}) };
		if (!entry?.onPlan || !subject) return context;
		const plan = this.load(cwd, subject), task = run.scope.task ? findTask(plan, run.scope.task) : undefined;
		return { ...context, goal: plan.goal, ...(task ? { task: { id: task.id, name: task.name, text: taskText(task) } } : {}), outline: !plan.tasks.length,
			others: plan.tasks.filter((t) => t !== task).map((t) => `${t.id}: ${t.name} (${t.done ? "done" : approved(t) ? "approved" : "drafting"})`) };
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
		const entry = store.entryOf(ctx.cwd, subject), title = entry?.title, current = this.pi.getSessionName();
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
				const cwd = ctx.cwd, work = this.work(cwd, subject), root = realpathSync.native(cwd);
				const changed = [...run.slice?.after.keys() ?? []].filter((path) => within(root, path)).map((path) => relative(root, path).split("\\").join("/"));
				const paths = [...new Set([...changed, ...[...run.notesUpdated].flatMap((id) => work.notes[id] ? relevantFiles(work.notes[id]) : [])])];
				void record(paths, projectFiles(cwd)).then((seen) => { const latest = this.work(cwd, subject); this.saveWork(cwd, { ...latest, tracked: { ...latest.tracked, ...seen } }, subject); }).catch((error) => this.problem(`Could not record worked-on files: ${(error as Error).message}`));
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
		const work = this.work(ctx.cwd), notes = setDone(work.notes, id, done);
		this.saveWork(ctx.cwd, { ...work, notes });
	}
	async dismissNote(ctx: ExtensionContext, id: string, signal: AbortSignal) {
		signal.throwIfAborted();
		const subject = this.subject!, work = this.work(ctx.cwd), { [id]: _note, ...notes } = work.notes;
		this.saveWork(ctx.cwd, { ...work, notes });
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
		this.checking = true;
		try {
			await this.editor.require("buffer_state");
			const paths = [...new Set(notes.flatMap(relevantFiles))], verdict = await checkFeedback(paths, {}, { modified: (paths) => this.editor.modified(paths), read: projectFiles(ctx.cwd).read });
			if (!verdict.ok) throw new Error(warning(verdict));
			signal.throwIfAborted();
			if (generation !== this.generation || !ctx.isIdle() || notes.some((note) => JSON.stringify(this.work(ctx.cwd).notes[note.id]) !== JSON.stringify(note))) throw new Error("The note or session changed during the check. Retry; nothing was sent.");
			const changed = notes.filter((note) => relevantFiles(note).some((path) => !Object.hasOwn(note.baselines ?? {}, path) || note.baselines![path] !== verdict.snapshot[path].digest));
			if (!changed.length) throw new Error(`No changes found in ${paths.join(", ")}.`);
			const home: Home = { key: "work", label: `Work · ${this.entry(ctx.cwd)!.title}`, place: "work" };
			const run = this.newRun(ctx.cwd, "Check my changes against the guidance notes using only the identified saved snapshots.", home, "feedback", { subject, task: changed[0].task, ...(changed.length === 1 ? { note: changed[0].id } : {}) });
			run.custom = true;
			run.feedback = { notes: changed, snapshot: verdict.snapshot };
			this.route(home);
			this.pi.sendMessage({ customType: ENTRY, content: run.text, display: true, details: { run: run.id, home, label: "Check my changes" } }, { triggerTurn: true });
		} finally { this.checking = false; }
	}
}
