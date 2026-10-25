/** What Pair is doing in this Pi session, and the only place that reads and writes a plan's files. Event wiring is index.ts. */
import { existsSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { ask as askEditor, upsertNote, removeNotes, showNotes, noteStatus } from "./adapter.ts";
import { publicNote } from "../protocol/notes.ts";
import { projectFiles } from "./core/fs.ts";
import { advanceBaselines, openGuidance, relevantFiles, setDone } from "./core/notes.ts";
import { checkFeedback, shouldAdvance, warning } from "./core/precheck.ts";
import { askEach, askTabs, type Answers, type Question } from "./ask.ts";
import { newPlan, startable, viewOf, type Plan } from "./core/plan.ts";
import { planFile, readPlan, workFile, writePlan } from "./core/plan-store.ts";
import { classifyEnd, labelOf, settle, start, type End } from "./core/status.ts";
import { checkWork, emptyWork, readWork, writeWork, type Work } from "./core/work.ts";
import { compareTracked, factsOf, record, type Seen } from "./core/tracked.ts";
import { within } from "./effects.ts";
import type { Settings } from "./core/settings.ts";
import type { ReviewSlice } from "./effects.ts";
import { Editor } from "./editor.ts";
import { MenuPages } from "./menu.ts";
import { Runs, type Purpose, type Run, type Scope } from "./run.ts";
import { findTask, parsePlan, slug } from "./tasks.ts";
import type { Context } from "./prompt.ts";

export const ENTRY = "pi-pair";
/** A notice from work that finishes later; the session may have been replaced meanwhile. */
const tell = (ctx: ExtensionContext, message: string, level: "info" | "warning") => { try { ctx.ui.notify(message, level); } catch { /* Gone with its session. */ } };
export const CONTRACT = "pi-pair-contract";
export type View = "plan" | "work";
/** What a session remembers about Pair. Per-plan facts live in the plan's files, not here.
 * NAMED: the session name Pair last gave this session, so a name the user chose is never replaced. */
type Saved = { on?: boolean; planName?: string; selection?: string; view?: View; withoutPlan?: unknown; named?: string };

export class Shell {
	on = false;
	planName?: string;
	selection?: string;
	view: View = "work";
	/** Without a plan, settings and notes belong to the session. */
	withoutPlan: Work = emptyWork();
	readonly runs = new Runs();
	readonly editor = new Editor();
	/** Model changes by task for this session only, so they can be viewed. */
	readonly ledger = new Map<string, { slices: ReviewSlice[]; why: Map<string, string> }>();
	/** Bumped when Pair turns off or the session changes: open menus belong to the old one and close. */
	generation = 0;
	readonly pages = new MenuPages();
	checking = false;
	named?: string;
	/** The open Pair page's breadcrumb, if any: the status strip leaves out what it already says. */
	breadcrumb?: string;
	/** Found on returning to the current plan: what moved on since Pair last looked, for the next request to carry. */
	returned?: { plan: string; facts: string[]; seen: Record<string, Seen>; missing: string[] };
	/** Note replies still enter through Pi's ordinary user-input route, with their own note/task context. */
	readonly replies = new Map<string, Scope>();
	receiveNote?: (value: unknown, signal: AbortSignal) => Promise<import("../protocol/replies.ts").ReplyResult>;
	private readonly pi: ExtensionAPI;
	constructor(pi: ExtensionAPI) { this.pi = pi; }

	// --- the plan's files ---
	// Keep the existing directory: renaming the UI and code must not move saved plans.
	dir = (cwd: string) => join(cwd, ".pi", "pi-pair", "specs");
	file = (cwd: string, name = this.planName) => planFile(this.dir(cwd), name!);
	/** The plan, or throws with the file named. */
	load(cwd: string) {
		const { plan } = readPlan(this.file(cwd));
		return { plan, view: viewOf(plan) };
	}
	/** NAME's work (the current plan's by default; the session's without a plan). */
	work(cwd: string, name = this.planName): Work {
		if (!name) return this.withoutPlan;
		const file = this.file(cwd, name), work = workFile(file);
		return existsSync(work) ? readWork(work) : readWork(work, readPlan(file).settings);
	}
	saveWork(cwd: string, work: Work, name = this.planName) {
		if (!name) { this.withoutPlan = checkWork(structuredClone(work)); this.persist(); }
		else writeWork(workFile(this.file(cwd, name)), work);
	}
	settings = (cwd: string): Settings => this.work(cwd).settings;
	taskKey = (task?: string) => `${this.planName ?? ""}:${task ?? ""}`;
	/** Plans, latest change first. Approved tasks admit Work; completed tasks keep review/reopen reachable. Unreadable plans stay listed. */
	plans(cwd: string): { name: string; changed: number; archived: boolean; workable: boolean; problem?: string }[] {
		if (!existsSync(this.dir(cwd))) return [];
		return readdirSync(this.dir(cwd)).filter((file) => file.endsWith(".state.json")).map((file) => file.slice(0, -".state.json".length))
			.filter((name) => slug(name) === name).map((name) => {
				const file = this.file(cwd, name);
				const changed = Math.max(...[file, workFile(file)].map((path) => statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? 0));
				try {
					const { plan } = readPlan(file);
					return { name, changed, archived: plan.archived === true, workable: viewOf(plan).tasks.some((task) => task.approved || task.completed) };
				} catch (error) { return { name, changed, archived: false, workable: false, problem: (error as Error).message.split("\n")[0] }; }
			}).sort((a, b) => b.changed - a.changed || a.name.localeCompare(b.name));
	}
	/** Change NAME's plan: the revision just read, the editor's unsaved plan files respected. */
	async changePlan(ctx: ExtensionContext, edit: (plan: Plan) => Plan, name = this.planName!) {
		await this.requireSavedPlan(name);
		const file = this.file(ctx.cwd, name), { plan } = readPlan(file);
		const saved = writePlan(file, edit(plan), plan.revision);
		if (saved.viewError) ctx.ui.notify(saved.viewError, "warning");
	}

	// --- session memory ---
	persist() {
		const saved: Saved = { on: this.on, planName: this.planName, selection: this.selection, view: this.view, withoutPlan: this.withoutPlan, named: this.named };
		this.pi.appendEntry(ENTRY, saved);
	}
	restore(ctx: ExtensionContext) {
		this.runs.clear();
		this.replies.clear();
		this.closeMenus();
		const entry = ctx.sessionManager.getBranch().findLast((item) => item.type === "custom" && item.customType === ENTRY) as { data?: Omit<Saved, "view"> & { view?: string; spec?: string; noSpec?: unknown } } | undefined;
		const data = entry?.data ?? {};
		this.on = data.on === true;
		// Older sessions called the plan "spec" and its views "planning" / "progress".
		const name = data.planName ?? data.spec;
		this.planName = typeof name === "string" && name && slug(name) === name ? name : undefined;
		this.selection = typeof data.selection === "string" ? data.selection : undefined;
		this.named = typeof data.named === "string" ? data.named : undefined;
		this.returned = undefined;
		this.view = data.view === "plan" || data.view === "planning" ? "plan" : "work";
		try { this.withoutPlan = checkWork(data.withoutPlan ?? data.noSpec); } catch { this.withoutPlan = emptyWork(); }
		if (this.planName && !existsSync(this.file(ctx.cwd))) this.planName = this.selection = undefined;
	}

	closeMenus() { this.generation++; this.pages.close(); }

	// --- requests ---
	/** Typed messages follow the view: Plan shapes the plan; Work writes or guides, by who writes. */
	purposeFor(cwd: string): Purpose {
		if (this.planName && this.view === "plan") return "plan";
		if (this.planName && !this.selectedTask(cwd, true)) return "ordinary"; // Nothing approved is selected: reading only.
		return this.settings(cwd).driver === "model" ? "work" : "guide";
	}
	/** The selected task, if it exists (and, with STARTABLE, is approved and not complete). */
	selectedTask(cwd: string, onlyStartable = false) {
		if (!this.planName || !this.selection) return undefined;
		try {
			const task = this.load(cwd).view.tasks.find((item) => item.id === this.selection);
			return task && (!onlyStartable || startable(task)) ? task : undefined;
		} catch { return undefined; }
	}
	/** Record a request as it is typed or dispatched; Pi delivers it later. */
	newRun(cwd: string, text: string, purpose = this.purposeFor(cwd), scope?: Scope): Run {
		const settings = this.settings(cwd);
		const task = purpose === "ordinary" || purpose === "plan" ? this.selection : this.selectedTask(cwd, true)?.id;
		scope ??= { ...(this.planName ? { planName: this.planName } : {}), ...(task ? { task } : {}), ...(purpose === "plan" ? { step: "discuss" as const } : {}) };
		if (scope.note && this.planName && purpose === "work") {
			try { if (!this.load(cwd).view.tasks.some((task) => task.id === scope?.task && startable(task))) purpose = "guide"; }
			catch { purpose = "guide"; }
		}
		return this.runs.create(purpose, text, scope, settings, this.planName && purpose === "plan" ? this.load(cwd).plan.revision : undefined);
	}
	/** A message Pair did not start, such as one queued before Pair turned on: it may only be answered from reading. */
	unmatched(cwd: string, text: string): Run {
		const run = this.runs.create("ordinary", text, this.planName ? { planName: this.planName } : {}, this.settings(cwd));
		return this.runs.deliver({ id: run.id, text })!;
	}
	/** What the model needs to know about the plan for RUN: the goal, the task in hand with its brief and decisions, and a line for each other task. */
	contextFor(cwd: string, run: Run): Context {
		const selected = run.scope.note && !run.feedback ? this.work(cwd).notes[run.scope.note] : undefined;
		const note = run.feedback ? { id: run.feedback.notes.map((note) => note.id).join(", "), text: run.feedback.notes.map((note) => `${note.id}: ${note.text} (location may have moved: ${note.path}:${note.start_line}–${note.end_line})`).join("\n"),
			code: JSON.stringify(run.feedback.snapshot) }
			: selected ? { id: selected.id, text: selected.text, code: "Current code is explicitly attached to the user's reply; the old note location is context only." } : undefined;
		const facts = run.facts;
		if (!this.planName) return { note, facts };
		try {
			const { plan, view } = this.load(cwd);
			const task = run.scope.task ? findTask(parsePlan(plan.content), run.scope.task) : undefined;
			const text = task ? plan.content.split("\n").slice(task.start, task.end).join("\n").trim() : undefined;
			return { note, facts, goal: view.goal, ...(task && text ? { task: { id: task.id, name: task.name, text } } : {}),
				...(!view.tasks.length || view.tasks.some((item) => !item.outlined) ? { outline: true } : {}),
				others: view.tasks.filter((item) => item.id !== task?.id).map((item) => `${item.id}: ${item.name} (${item.stage}${item.changedSinceApproval ? ", changed since settled" : ""})`) };
		} catch (error) { return { note, facts: [...facts ?? [], `The plan could not be read: ${(error as Error).message.split("\n")[0]}`] }; }
	}
	/** A request Pair starts itself: one message, delivered by id, never typed text. */
	dispatch(ctx: ExtensionContext, text: string, purpose?: Purpose, scope?: Scope): Run {
		if (!ctx.isIdle()) throw new Error("Pi is still working. Wait for it to finish, or stop it first.");
		const run = this.newRun(ctx.cwd, text, purpose, scope);
		this.pi.sendMessage({ customType: ENTRY, content: text, display: true, details: { run: run.id } }, { triggerTurn: true });
		return run;
	}

	// --- notes and saved-code feedback ---
	async showNotes(ctx: ExtensionContext) {
		const connected = await this.editor.require("note_upsert");
		const plan = this.planName, notes = Object.values(this.work(ctx.cwd).notes);
		if (!notes.length) throw new Error("No notes are recorded for this plan.");
		for (const note of notes) {
			if (plan !== this.planName) throw new Error("The current plan changed; reopen its notes.");
			await upsertNote(connected.send, publicNote(plan, note), connected.signal);
		}
		await showNotes(connected.send, connected.signal);
	}
	/** Clear only the previous plan's display; its stored notes stay available through Show notes. */
	private clearNotes(ctx: ExtensionContext) {
		const plan = this.planName, ids = Object.keys(this.work(ctx.cwd).notes);
		if (!ids.length) return;
		void this.editor.connection.then(async (connected) => {
			if (connected?.capabilities.has("note_remove")) await removeNotes(connected.send, { plan: plan ?? null, ids }, connected.signal);
		}).catch((error) => ctx.ui.notify(`Could not clear the previous plan's notes: ${(error as Error).message}`, "warning"));
	}
	async markDone(ctx: ExtensionContext, id: string, done: boolean, signal: AbortSignal) {
		signal.throwIfAborted();
		const work = this.work(ctx.cwd), notes = setDone(work.notes, id, done);
		this.saveWork(ctx.cwd, { ...work, notes });
		const connected = await this.editor.connection;
		if (connected?.capabilities.has("note_upsert")) await upsertNote(connected.send, publicNote(this.planName, notes[id]), connected.signal);
	}
	async dismissNote(ctx: ExtensionContext, id: string, signal: AbortSignal) {
		signal.throwIfAborted();
		const plan = this.planName, work = this.work(ctx.cwd);
		const { [id]: _note, ...notes } = work.notes;
		if (work.notes[id]) this.saveWork(ctx.cwd, { ...work, notes });
		const connected = await this.editor.connection;
		if (connected?.capabilities.has("note_remove")) await removeNotes(connected.send, { plan: plan ?? null, ids: [id] }, connected.signal);
	}
	/** Prechecks are local. Snapshots are trusted code-owned reads, never an extra permission/approval workflow. */
	async checkNotes(ctx: ExtensionContext, ids?: string[], signal = new AbortController().signal) {
		if (this.checking || !ctx.isIdle() || ctx.hasPendingMessages()) throw new Error("Pi is busy. Retry when it is idle; nothing was queued.");
		if (!this.on) throw new Error("Pair is off. Open the plan before checking its changes.");
		const plan = this.planName, generation = this.generation, session = ctx.sessionManager.getSessionId();
		const work = this.work(ctx.cwd), notes = (ids ?? openGuidance(Object.values(work.notes).filter((note) => !this.selection || note.task === this.selection)).map((note) => note.id))
			.map((id) => { const note = work.notes[id]; if (!note || note.kind !== "guidance") throw new Error("There is no guidance note to check."); return note; });
		if (!notes.length) throw new Error("There is no open guidance to check.");
		this.checking = true;
		try {
			await this.editor.require("buffer_state");
			const paths = [...new Set(notes.flatMap(relevantFiles))];
			const verdict = await checkFeedback(paths, {}, { modified: (paths) => this.editor.modified(paths), read: projectFiles(ctx.cwd).read });
			if (!verdict.ok) throw new Error(warning(verdict));
			signal.throwIfAborted();
			if (!this.on || plan !== this.planName || generation !== this.generation || session !== ctx.sessionManager.getSessionId() || !ctx.isIdle() || ctx.hasPendingMessages()
				|| notes.some((note) => JSON.stringify(this.work(ctx.cwd).notes[note.id]) !== JSON.stringify(note))) throw new Error("The note, plan or session changed during the check. Retry; nothing was sent.");
			const changed = notes.filter((note) => relevantFiles(note).some((path) => !Object.hasOwn(note.baselines ?? {}, path) || note.baselines![path] !== verdict.snapshot[path].digest));
			if (!changed.length) throw new Error(`No changes found in ${paths.join(", ")}.`);
			const run = this.dispatch(ctx, "Check my changes against the guidance notes below, using only the identified saved snapshots.", "feedback",
				{ ...(plan ? { planName: plan } : {}), ...(changed[0].task ? { task: changed[0].task } : {}), ...(changed.length === 1 ? { note: changed[0].id } : {}) });
			run.feedback = { notes: changed, snapshot: verdict.snapshot };
		} finally { this.checking = false; }
	}

	// --- progress, recorded from events code observes ---
	progress(cwd: string, task: string | undefined, change: (current: Work["progress"][string]) => Work["progress"][string]) {
		if (!this.planName || !task) return;
		const work = this.work(cwd);
		this.saveWork(cwd, { ...work, progress: { ...work.progress, [task]: change(work.progress[task] ?? {}) } });
	}
	/** A message was delivered: the user is working with the task now (guidance counts; reading and plan changes do not). */
	delivered(ctx: ExtensionContext, run: Run) {
		if (run.purpose === "work" || run.purpose === "guide") {
			this.progress(ctx.cwd, run.scope.task, () => start());
			if (run.scope.planName && run.scope.planName === this.planName) this.nameSession(ctx.cwd);
		}
		const returned = this.returned;
		if (returned && returned.plan === this.planName && run.scope.planName === returned.plan) {
			run.facts = returned.facts; // Told once: what Pair last saw is now what the model has been told about.
			this.returned = undefined;
			try {
				const work = this.work(ctx.cwd), tracked = { ...work.tracked, ...returned.seen };
				for (const path of returned.missing) delete tracked[path];
				this.saveWork(ctx.cwd, { ...work, tracked });
			} catch { /* An unreadable work file says so where it is used. */ }
		}
		this.show(ctx);
	}
	/** Work started on the current plan: name the session after it, unless the session has a name the user gave it. */
	private nameSession(cwd: string) {
		let title: string;
		try { title = this.load(cwd).view.title || this.planName!; } catch { return; }
		const current = this.pi.getSessionName();
		if (current === title || (current !== undefined && current !== this.named)) return;
		this.pi.setSessionName(title);
		this.named = title;
		this.persist();
	}

	// --- returning to a plan ---
	/** Record what PLAN's files look like now (metadata only): the files Pair last worked with there. */
	private async track(ctx: ExtensionContext, plan: string, paths: string[]) {
		const cwd = ctx.cwd; // The plan's files, even if the session is replaced meanwhile.
		try {
			const seen = await record(paths, projectFiles(cwd));
			const work = this.work(cwd, plan);
			this.saveWork(cwd, { ...work, tracked: { ...work.tracked, ...seen } }, plan);
		} catch (error) { tell(ctx, `Pair could not record the files it worked with: ${(error as Error).message.split("\n")[0]}`, "warning"); }
	}
	/** Back on the current plan (a resumed session, or opening it again): have the files Pair last worked with moved on? Advisory only:
	 * a notice now, and the facts go with the next request. Nothing is restored, reset or blocked. */
	async returnCheck(ctx: ExtensionContext) {
		const plan = this.planName, generation = this.generation;
		if (!this.on || !plan) return;
		try {
			const tracked = this.work(ctx.cwd).tracked;
			if (!Object.keys(tracked).length) return;
			const files = projectFiles(ctx.cwd);
			const report = await compareTracked(tracked, { stat: files.stat, modified: (paths) => this.editor.modified(paths) });
			const facts = factsOf(report), seen = await record(report.changed, files); // Written once the model has been told.
			if (!facts.length || plan !== this.planName || generation !== this.generation) return;
			this.returned = { plan, facts, seen, missing: report.missing };
			tell(ctx, `Since Pair last worked on ${plan}: ${facts.join("; ")}. The next request tells the model.`, "info");
		} catch (error) { tell(ctx, `Pair could not check the plan's files: ${(error as Error).message.split("\n")[0]}`, "warning"); }
	}
	/** Pi has settled. Returns how the run ended. */
	settled(ctx: ExtensionContext, aborted: boolean): { run: Run; end: End } | undefined {
		const run = this.runs.settle(ctx.hasPendingMessages());
		if (!run) { this.show(ctx); return undefined; }
		if (run.feedback && run.scope.planName === this.planName) {
			let work = this.work(ctx.cwd);
			for (const note of run.feedback.notes) {
				const warning = aborted ? "Check stopped; the previous comparison baseline was kept." : !run.notesUpdated.has(note.id) ? "The assessment did not record a note update; the previous comparison baseline was kept." : "";
				void this.editor.connection.then(async (connected) => {
					if (connected?.capabilities.has("note_status")) await noteStatus(connected.send, { plan: run.scope.planName ?? null, id: note.id, warning }, connected.signal);
				}).catch((error) => ctx.ui.notify((error as Error).message, "warning"));
				if (work.notes[note.id] && shouldAdvance({ aborted, noteUpdated: run.notesUpdated.has(note.id) })) {
					const snapshot = Object.fromEntries(relevantFiles(note).map((path) => [path, run.feedback!.snapshot[path]]));
					work = { ...work, notes: advanceBaselines(work.notes, note.id, snapshot) };
				}
			}
			this.saveWork(ctx.cwd, work);
		}
		const changes = !!run.slice?.after.size;
		const end = classifyEnd({ aborted, report: run.report?.status, changes });
		if (changes) {
			const key = this.taskKey(run.scope.task), kept = this.ledger.get(key) ?? { slices: [] as ReviewSlice[], why: new Map<string, string>() };
			kept.slices.push({ request: run.id, slice: run.slice!, partial: end !== "ready" });
			for (const { path, why } of run.report?.changes ?? []) kept.why.set(path, why);
			this.ledger.set(key, kept);
		}
		if (run.purpose === "work" || run.purpose === "guide") this.progress(ctx.cwd, run.scope.task, (current) => settle(current, end));
		// Guidance asked for in the chat is shown with its code; a reply or a check updates its note in place and moves nobody's focus.
		if (run.purpose === "guide" && !run.scope.note && run.noted && !aborted && run.scope.planName === this.planName) {
			// New notes open on their request's list; a note revised from the chat opens on itself.
			const revised = run.group ? undefined : [...run.notesUpdated][0];
			void this.editor.connection.then((connected) => connected?.capabilities.has("notes_show") ? showNotes(connected.send, connected.signal, revised) : undefined)
				.catch((error) => tell(ctx, `The editor could not show the new notes: ${(error as Error).message}`, "warning"));
		}
		if (run.scope.planName && ["work", "guide", "feedback"].includes(run.purpose)) {
			// What this run worked with: its changes, and the files its notes rely on. Not everything it read.
			try {
				const root = realpathSync.native(ctx.cwd), work = this.work(ctx.cwd, run.scope.planName);
				const changed = [...run.slice?.after.keys() ?? []].filter((path) => within(root, path)).map((path) => relative(root, path).split("\\").join("/"));
				const noted = [...run.notesUpdated, ...run.feedback?.notes.map((note) => note.id) ?? []].flatMap((id) => work.notes[id] ? relevantFiles(work.notes[id]) : []);
				const paths = [...new Set([...changed, ...noted])];
				if (paths.length) void this.track(ctx, run.scope.planName, paths);
			} catch { /* An unreadable work file says so where it is used; the run's ending is unaffected. */ }
		}
		this.show(ctx);
		return { run, end };
	}

	/** Questions in the editor's dialog, Pi's tabs, or one select at a time: whichever this frontend has. From a menu (INMENU), Pi's tabs
	 * take the menu's place in the composer area instead of floating above the conversation. */
	async ask(ctx: ExtensionContext, questions: Question[], signal: AbortSignal, title: string, inMenu?: () => boolean): Promise<Answers> {
		const editor = ctx.mode === "rpc" ? await this.editor.connection : undefined;
		if (signal.aborted) return questions.map(() => null);
		const answers = editor?.capabilities.has("ask") ? await askEditor(editor.send, questions, AbortSignal.any([signal, editor.signal]), title)
			: ctx.mode === "tui" && typeof ctx.ui.custom === "function" ? await askTabs(ctx.ui, questions, signal, title, inMenu && { ctx, pages: this.pages, live: inMenu })
			: await askEach(ctx.ui, questions, signal, title);
		return signal.aborted ? questions.map(() => null) : answers;
	}

	/** The developer's own edits win: nothing is written while the plan's files are modified in the editor. */
	requireSavedPlan(name = this.planName!) {
		const base = join(".pi", "pi-pair", "specs", name).split("\\").join("/");
		return this.editor.requireSaved([`${base}.md`, `${base}.state.json`], "The plan");
	}

	// --- opening a plan ---
	/** Make NAME current. The request being served belongs to the current plan, so it cannot change underneath it. */
	canSwitch(ctx: ExtensionContext, name: string | undefined) {
		if (name !== this.planName && !ctx.isIdle()) throw new Error("Pi is still working on the current plan. Wait for it to finish, or stop it, before switching.");
	}
	/** Open NAME, creating it if needed, in VIEW or Work when it has an approved task. Nothing starts. */
	open(ctx: ExtensionContext, name: string, view?: View) {
		const id = slug(name);
		if (!id) throw new Error(`"${name}" has no letters or digits to name a plan file.`);
		const file = this.file(ctx.cwd, id);
		this.canSwitch(ctx, id);
		if (!existsSync(file)) writePlan(file, newPlan(name.replace(/\s+/g, " ").trim()), "new");
		const tasks = viewOf(readPlan(file).plan).tasks, next = tasks.find(startable);
		const returning = id !== this.planName;
		if (returning) {
			this.remember(ctx.cwd);
			this.clearNotes(ctx);
			let last: string | undefined;
			try { last = this.work(ctx.cwd, id).selection; } catch { /* Its page says why the work file cannot be read. */ }
			this.selection = tasks.some((task) => task.id === last) ? last : next?.id; // The task last selected there, else the next to start.
			this.returned = undefined;
		}
		this.planName = id;
		this.on = true;
		this.view = view ?? (tasks.some((task) => task.approved || task.completed) ? "work" : "plan");
		this.persist();
		this.show(ctx);
		if (returning) void this.returnCheck(ctx);
	}
	/** Leaving the current plan: its selected task is where switching back to it starts. */
	private remember(cwd: string) {
		if (!this.planName || !this.selection) return;
		try {
			const work = this.work(cwd);
			if (work.selection !== this.selection) this.saveWork(cwd, { ...work, selection: this.selection });
		} catch { /* An unreadable work file keeps its problem; the next plan opens anyway. */ }
	}
	/** Work without a plan: settings and notes are the session's. */
	leave(ctx: ExtensionContext) {
		this.canSwitch(ctx, undefined);
		this.remember(ctx.cwd);
		this.returned = undefined;
		if (this.planName) this.clearNotes(ctx);
		this.planName = this.selection = undefined;
		this.on = true;
		this.view = "work";
		this.persist();
		this.show(ctx);
	}

	// --- what the user sees ---
	/** TASK's status label (Working / Paused / Ready for review / Complete), from events, never from the model's prose. */
	label(cwd: string, task = this.selectedTask(cwd)) {
		if (!task) return undefined;
		const serving = this.runs.serving;
		return labelOf({ progress: this.work(cwd).progress[task.id] ?? {}, completed: task.completed,
			running: !!serving?.open && serving.scope.planName === this.planName && serving.scope.task === task.id });
	}
	status(cwd: string): string | undefined {
		if (!this.on) return undefined;
		const parts = ["Pair"], shown = this.breadcrumb ?? "";
		try {
			// A page of this plan lists or is its tasks; a page named for the task shows it. Elsewhere the strip is the only place that says.
			const onPlan = !!this.planName && shown.includes(`— ${this.planName}`);
			if (this.planName && !onPlan) parts.push(this.planName, this.view === "plan" ? "Plan" : "Work");
			const task = this.selectedTask(cwd);
			if (task && !onPlan && !new RegExp(`\\bTask ${task.id}(?!\\d)`).test(shown)) parts.push(`Task ${task.id}${this.label(cwd) ? ` · ${this.label(cwd)}` : ""}`); // Its name is on the plan's pages.
			parts.push(this.settings(cwd).driver === "model" ? "model writes" : "user writes");
		} catch (error) { parts.push(`needs attention: ${(error as Error).message.split("\n")[0]}`); }
		return parts.join(" · ");
	}
	show(ctx: ExtensionContext) { ctx.ui.setStatus("pair", this.status(ctx.cwd)); }
}
