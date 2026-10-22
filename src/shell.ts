/** What Pair is doing in this Pi session, and the only place that reads and writes a spec's files. Event wiring is index.ts. */
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { newPlan, startable, viewOf } from "./core/plan.ts";
import { planFile, readPlan, workFile, writePlan } from "./core/plan-store.ts";
import { classifyEnd, labelOf, settle, start, type End } from "./core/status.ts";
import { checkWork, emptyWork, readWork, writeWork, type Work } from "./core/work.ts";
import type { Settings } from "./core/settings.ts";
import type { ReviewSlice } from "./effects.ts";
import { Editor } from "./editor.ts";
import { Runs, type Purpose, type Run, type Scope } from "./run.ts";
import { findTask, parseSpec, slug } from "./tasks.ts";
import type { Context } from "./prompt.ts";

export const ENTRY = "pi-pair";
export const CONTRACT = "pi-pair-contract";
export type View = "planning" | "progress";
/** What a session remembers about Pair. Per-spec facts live in the spec's files, not here. */
type Saved = { on?: boolean; spec?: string; selection?: string; view?: View; noSpec?: unknown };

export class Shell {
	on = false;
	spec?: string;
	selection?: string;
	view: View = "progress";
	/** Without a spec, settings and notes belong to the session. */
	noSpec: Work = emptyWork();
	readonly runs = new Runs();
	readonly editor = new Editor();
	/** Model changes by task for this session only, so they can be viewed. */
	readonly ledger = new Map<string, { slices: ReviewSlice[]; why: Map<string, string> }>();
	private readonly pi: ExtensionAPI;
	constructor(pi: ExtensionAPI) { this.pi = pi; }

	// --- the spec's files ---
	dir = (cwd: string) => join(cwd, ".pi", "pi-pair", "specs");
	file = (cwd: string, name = this.spec) => planFile(this.dir(cwd), name!);
	/** The spec's plan, or throws with the file named. */
	load(cwd: string) {
		const { plan } = readPlan(this.file(cwd));
		return { plan, view: viewOf(plan) };
	}
	work(cwd: string): Work {
		if (!this.spec) return this.noSpec;
		const file = this.file(cwd), work = workFile(file);
		return existsSync(work) ? readWork(work) : readWork(work, readPlan(file).settings);
	}
	saveWork(cwd: string, work: Work) {
		if (!this.spec) { this.noSpec = checkWork(structuredClone(work)); this.persist(); }
		else writeWork(workFile(this.file(cwd)), work);
	}
	settings = (cwd: string): Settings => this.work(cwd).settings;
	taskKey = (task?: string) => `${this.spec ?? ""}:${task ?? ""}`;

	// --- session memory ---
	persist() {
		const saved: Saved = { on: this.on, spec: this.spec, selection: this.selection, view: this.view, noSpec: this.noSpec };
		this.pi.appendEntry(ENTRY, saved);
	}
	restore(ctx: ExtensionContext) {
		this.runs.clear();
		const entry = ctx.sessionManager.getBranch().findLast((item) => item.type === "custom" && item.customType === ENTRY) as { data?: Saved } | undefined;
		const data = entry?.data ?? {};
		this.on = data.on === true;
		this.spec = typeof data.spec === "string" && data.spec && slug(data.spec) === data.spec ? data.spec : undefined;
		this.selection = typeof data.selection === "string" ? data.selection : undefined;
		this.view = data.view === "planning" ? "planning" : "progress";
		try { this.noSpec = checkWork(data.noSpec); } catch { this.noSpec = emptyWork(); }
		if (this.spec && !existsSync(this.file(ctx.cwd))) this.spec = this.selection = undefined;
	}

	// --- requests ---
	/** Who a typed message is for is decided by the view: Spec planning shapes the plan; Task progress is work or guidance by who writes. */
	purposeFor(cwd: string): Purpose {
		if (this.spec && this.view === "planning") return "plan";
		if (this.spec && !this.selectedTask(cwd, true)) return "ordinary"; // Nothing approved is selected: reading only.
		return this.settings(cwd).driver === "model" ? "work" : "guide";
	}
	/** The selected task, if it exists (and, with STARTABLE, is approved and not complete). */
	selectedTask(cwd: string, onlyStartable = false) {
		if (!this.spec || !this.selection) return undefined;
		try {
			const task = this.load(cwd).view.tasks.find((item) => item.id === this.selection);
			return task && (!onlyStartable || startable(task)) ? task : undefined;
		} catch { return undefined; }
	}
	/** Record a request as it is typed or dispatched; Pi delivers it later. */
	newRun(cwd: string, text: string, purpose = this.purposeFor(cwd), scope?: Scope): Run {
		const settings = this.settings(cwd);
		const task = purpose === "ordinary" || purpose === "plan" ? this.selection : this.selectedTask(cwd, true)?.id;
		scope ??= { ...(this.spec ? { spec: this.spec } : {}), ...(task ? { task } : {}), ...(purpose === "plan" ? { plan: "discuss" as const } : {}) };
		return this.runs.create(purpose, text, scope, settings, this.spec && purpose === "plan" ? this.load(cwd).plan.revision : undefined);
	}
	/** A message Pair did not start, such as one queued before Pair turned on: it may only be answered from reading. */
	unmatched(cwd: string, text: string): Run {
		const run = this.runs.create("ordinary", text, this.spec ? { spec: this.spec } : {}, this.settings(cwd));
		return this.runs.deliver({ id: run.id, text })!;
	}
	/** What the model needs to know about the plan for RUN: the goal, the task in hand with its brief and decisions, and a line for each other task. */
	contextFor(cwd: string, run: Run): Context {
		if (!this.spec) return {};
		try {
			const { plan, view } = this.load(cwd);
			const task = run.scope.task ? findTask(parseSpec(plan.content), run.scope.task) : undefined;
			const text = task ? plan.content.split("\n").slice(task.start, task.end).join("\n").trim() : undefined;
			return { goal: view.goal, ...(task && text ? { task: { id: task.id, name: task.name, text } } : {}),
				others: view.tasks.filter((item) => item.id !== task?.id).map((item) => `${item.id}: ${item.name} (${item.stage}${item.changedSinceApproval ? ", changed since approval" : ""})`) };
		} catch (error) { return { facts: [`The spec could not be read: ${(error as Error).message.split("\n")[0]}`] }; }
	}
	/** A request Pair starts itself: one message, delivered by id, never typed text. */
	dispatch(ctx: ExtensionContext, text: string, purpose?: Purpose, scope?: Scope): Run {
		if (!ctx.isIdle()) throw new Error("Pi is still working. Wait for it to finish, or stop it first.");
		const run = this.newRun(ctx.cwd, text, purpose, scope);
		this.pi.sendMessage({ customType: ENTRY, content: text, display: true, details: { run: run.id } }, { triggerTurn: true });
		return run;
	}

	// --- progress, recorded from events code observes ---
	progress(cwd: string, task: string | undefined, change: (current: Work["progress"][string]) => Work["progress"][string]) {
		if (!this.spec || !task) return;
		const work = this.work(cwd);
		this.saveWork(cwd, { ...work, progress: { ...work.progress, [task]: change(work.progress[task] ?? {}) } });
	}
	/** A message was delivered: the user is working with the task now (guidance counts; reading and plan changes do not). */
	delivered(ctx: ExtensionContext, run: Run) {
		if (run.purpose === "work" || run.purpose === "guide") this.progress(ctx.cwd, run.scope.task, () => start());
		this.show(ctx);
	}
	/** Pi has settled. Returns how the run ended. */
	settled(ctx: ExtensionContext, aborted: boolean): { run: Run; end: End } | undefined {
		const run = this.runs.settle(ctx.hasPendingMessages());
		if (!run) { this.show(ctx); return undefined; }
		const changes = !!run.slice?.after.size;
		const end = classifyEnd({ aborted, report: run.report?.status, changes });
		if (changes) {
			const key = this.taskKey(run.scope.task), kept = this.ledger.get(key) ?? { slices: [] as ReviewSlice[], why: new Map<string, string>() };
			kept.slices.push({ request: run.id, slice: run.slice!, partial: end !== "ready" });
			for (const { path, why } of run.report?.changes ?? []) kept.why.set(path, why);
			this.ledger.set(key, kept);
		}
		if (run.purpose === "work" || run.purpose === "guide") this.progress(ctx.cwd, run.scope.task, (current) => settle(current, end));
		this.show(ctx);
		return { run, end };
	}

	/** The developer's own edits win: nothing is written while the spec's files are modified in the editor. */
	requireSavedSpec() {
		const base = join(".pi", "pi-pair", "specs", this.spec!).split("\\").join("/");
		return this.editor.requireSaved([`${base}.md`, `${base}.state.json`], "The spec");
	}

	// --- opening a spec ---
	/** Open SPEC, creating it when it does not exist yet. Pair turns on; nothing starts. */
	open(ctx: ExtensionContext, name: string) {
		const id = slug(name);
		if (!id) throw new Error(`"${name}" has no letters or digits to name a spec file.`);
		const file = this.file(ctx.cwd, id);
		if (!existsSync(file)) writePlan(file, newPlan(name.replace(/\s+/g, " ").trim()), "new");
		this.spec = id;
		this.on = true;
		const { view } = this.load(ctx.cwd);
		const next = view.tasks.find(startable);
		this.selection = next?.id;
		this.view = next ? "progress" : "planning";
		this.persist();
		this.show(ctx);
	}

	// --- what the user sees ---
	label(cwd: string) {
		const task = this.selectedTask(cwd);
		if (!task) return undefined;
		return labelOf({ progress: this.work(cwd).progress[task.id] ?? {}, completed: task.completed, running: this.runs.serving?.scope.task === task.id && this.runs.serving.open });
	}
	status(cwd: string): string | undefined {
		if (!this.on) return undefined;
		const parts = ["Pair"];
		try {
			if (this.spec) {
				parts.push(this.spec, this.view === "planning" ? "Spec planning" : "Task progress");
				const task = this.selectedTask(cwd);
				if (task) parts.push(`Task ${task.id}: ${task.name}${this.label(cwd) ? ` · ${this.label(cwd)}` : ""}`);
			}
			parts.push(this.settings(cwd).driver === "model" ? "model writes" : "user writes");
		} catch (error) { parts.push(`needs attention: ${(error as Error).message.split("\n")[0]}`); }
		return parts.join(" · ");
	}
	show(ctx: ExtensionContext) { ctx.ui.setStatus("pair", this.status(ctx.cwd)); }
}
