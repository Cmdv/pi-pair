/** A Run is one model request with a purpose. Every tool call belongs to exactly one Run, bound when the call is issued.
 * A Run is never "blocked": it is open until the next message is delivered, Pi settles, or its work is handed back, and a refused
 * call normally affects only that call. A draft-addition attempt is single-use and ends its request. Nothing here persists. */
import { randomUUID } from "node:crypto";
import type { Settings } from "../../core/work/profile.ts";
import type { Slice } from "../source-effects.ts";
import type { HistoryEntry } from "../../core/work/history.ts";
import type { Card } from "../../core/work/cards.ts";
import type { Snapshot } from "../../core/learning/precheck.ts";
import { TALK, type Home } from "./routing.ts";

/** plan: shape the plan, no source edits. work: the model writes. guide: guidance/teaching, never implementation. feedback: assess saved changes.
 * progress: inspect only. ordinary: a message outside task work; Talk retains ordinary Pi's tools. */
export type Purpose = "plan" | "work" | "guide" | "feedback" | "progress" | "ordinary";
/** The planning step is fixed when the request starts, not inferred from its later writes. */
export type Scope = { /** Correlates saved and live chat rows; never execution authority. */ historyId?: string; subject?: string; workId?: string; planId?: string; contextId?: string; task?: string; step?: "outline" | "discuss" | "append" | "reorder"; /** Exact answers captured by Submit; acknowledged only when delivered, never authority. */ submittedAnswers?: Record<string, string>; /** A Work card whose conversation this is. */ workCard?: string; appendRevision?: number; appendBefore?: string; /** A lesson card whose conversation this is. */ card?: string;
	/** Stable learning path identity; display metadata is validated against the bound owner. */ pathId?: string;
	/** The learning step this conversation is about, by stable id (fixed when sent, never what is on screen at delivery). */ stepId?: string;
	/** The lesson this conversation is about: its own unless a card is named, and the only lesson a card added in reply may join. */ lesson?: string;
	/** Writes or finishes a lesson step: Pair hands over the files it builds on. */ write?: true };
export type Report = NonNullable<HistoryEntry["report"]>;
export const NEXT_GUIDANCE = "Prefer Pair's page-bar actions and short chat guidance. Only if this outcome needs specific user follow-up beyond the available controls, include up to three short nextSteps in this same tool call; otherwise omit them. Describe things to review, try or fix, not the status or what already happened. Use if/or for alternatives and numbers within the text only for ordered instructions. Suggestions are plain chat guidance, never buttons, automatic execution or permission. They disappear on the next prompt; never make an extra model request just to add guidance.";
/** Model guidance for a terminal handback, shared by the request brief and the report tool. */
export const REPORT_GUIDANCE = "For completed read-only work use reviewed: give the user the actual answer in findings, with evidence or an explicit no-issues result and what you reviewed. Pair delivers the findings as the reply, without a separate handback. Include the complete research or review result; do not replace it with a completion notice, repeat it in chat or supply implementation fields. Use implemented only for completed file changes, with checks and a ready-to-use commitMessage. Handback never accepts for the user. Use blocked only for a concrete obstacle that prevents further safe progress and cannot be resolved within the request's authority. Explain the obstacle and what is needed next. Difficulty, unfinished work or technical uncertainty alone is not a blocker: investigate and continue. If a user decision is needed, ask and wait instead of reporting blocked; if the question was skipped or cancelled, do not re-ask and wait for fresh instructions. An interim pause is not a handback. " + NEXT_GUIDANCE;
/** Successful handbacks need no stock lead-in; blocked outcomes still explain their state. */
export const reportLead = (status: Report["status"]) => status === "blocked" ? "Work is blocked." : undefined;

export class Run {
	readonly controller = new AbortController();
	/** Stable delivery keys, not restored requests or execution authority. */
	readonly historyId = randomUUID();
	generation?: number;
	binding?: import("../../core/work/lifecycle.ts").RequestBinding;
	unregister?: () => void;
	/** One explicit append operation. Never persisted, renewed, or borrowed by another request. */
	append?: { originSubject?: string; origin?: import("../../core/work/lifecycle.ts").RequestBinding; phase: "ready" | "using" | "ended" };
	/** Already captured by Pair's own queue, not an unbound future request. */
	queued = false;
	private decisions = 0;
	get waitingForAnswer() { return this.decisions > 0; }
	/** Display only: parallel questions and permission prompts finish independently. */
	async waitForInput<T>(decide: () => Promise<T>, changed: () => void): Promise<T> {
		this.decisions++;
		try { changed(); return await decide(); }
		finally { this.decisions--; changed(); }
	}
	/** Captured lesson position; updated only by this request's successful guarded saves. */
	lesson?: { revision: number; step?: string; native?: true; pathId?: string; lesson?: string; planning?: true };
	/** One explicit source handoff. Never restored, inferred from chat, or shared with another Run. */
	implementation?: { kind: "exercises"; targets: import("../../core/learning/lesson-try.ts").TryTarget[] } | { kind: "task"; target: import("../../core/learning/handoff.ts").TaskHandoff };
	get implementsStep() {
		const targets = this.implementation?.kind === "exercises" ? this.implementation.targets : [], binding = this.binding;
		return targets.length > 0 && new Set(targets.map(target => target.step)).size === targets.length && this.purpose === "work" && binding?.operation === "implement-step" && binding.owner.kind === "work"
			&& targets.every(target => binding.owner.kind === "work" && binding.owner.workId === target.workId && binding.contextId === target.contextId
				&& this.scope.workId === target.workId && this.scope.contextId === target.contextId
				&& this.scope.pathId === target.pathId && this.scope.lesson === target.lesson
				&& (this.scope.stepId === undefined || targets.length === 1 && this.scope.stepId === target.step));
	}
	get implementsTask() {
		const target = this.implementation?.kind === "task" ? this.implementation.target : undefined, binding = this.binding;
		return !!target && this.purpose === "work" && binding?.operation === "implement-task" && binding.owner.kind === "work"
			&& binding.owner.workId === target.workId && binding.contextId === target.contextId
			&& this.scope.workId === target.workId && this.scope.contextId === target.contextId && this.scope.task === target.task
			&& (binding.planSnapshot?.taskId === target.task && binding.planSnapshot.taskHash === target.definition && binding.planSnapshot.revision === target.planRevision
				|| !binding.planSnapshot && binding.taskSnapshot?.taskId === target.task && binding.taskSnapshot.taskHash === target.definition);
	}
	get implementsHandoff() { return this.implementsStep || this.implementsTask; }
	/** Missing Try examples requested by a user handoff, never restored from history. */
	examples?: string[];
	/** Captured memory revisions, never restored or exposed as teaching context. */
	memory?: import("../../core/memory/memory.ts").MemorySnapshot;
	memoryProject?: import("../../core/memory/memory.ts").MemoryProject;
	/** Local topic captured at delivery; never send this detailed text to the global store. */
	memoryTopic?: string;
	/** Only explicitly queried, bounded historical observations, with no restored authority. */
	memoryRecall?: import("../../core/memory/recall.ts").MemoryRecall;
	/** The exact record consumed by recall. A later reviewed save must not refresh this token. */
	memoryRecallSnapshot?: import("../../core/memory/memory.ts").MemorySnapshot;
	readonly memoryReviewed = new Set<string>();
	open = true;
	report?: Report;
	/** A nonblank assistant message arrived; tool-only output is not an unread conversation reply. */
	hasReply = false;
	/** Fixed when sent: browsing elsewhere never redirects this run's reply. */
	home: Home = TALK;
	custom = false;
	/** Feedback retains only the exact snapshot dispatched, never a newer saved version. */
	feedback?: { cards: Card[]; snapshot: Snapshot; source: import("../learning/source.ts").SourceCheck };
	/** Runtime ownership of a UI-requested saved-source lesson check; never restored. */
	codeCheck?: { native?: { pathId: string; lesson: string; step: string; check: string }; attempt: string; card: Card; snapshot: Snapshot; connection: import("../../integrations/editor/connection.ts").Editor["connection"]; source?: import("../learning/source.ts").SourceCheck };
	/** The user's saved code, captured with their message on a code card. The model may judge it with assess, which then becomes a code check;
	 * `why` says why nothing was captured (unchanged or unsaved files). */
	capture?: { card: Card; snapshot: Snapshot; connection: import("../../integrations/editor/connection.ts").Editor["connection"] } | { why: string };
	/** Files Pair read for a step request and put in its brief (null: not created yet); they count as read in this request. */
	files?: { path: string; text: string | null }[];
	readonly cardsUpdated = new Set<string>();
	/** Successfully saved tasks can stop their drafting loader before the rest of the model turn finishes. */
	readonly planWritten = new Set<string>();
	/** Last unresolved Plan write error, never restored as request authority. */
	planningToolError?: string;
	/** Each task's text as it was before this request first rewrote it: what the user had read, so only text new since then is marked. */
	readonly planRead = new Map<string, string>();
	/** The group of the cards this request left, once it left one. */
	group?: number;
	/** What moved on since Pair last looked at the plan's files, told to the model with this request. */
	facts?: string[];
	/** This request's brief, written once when it starts; `stamp` finds it again in the session. */
	brief?: { text: string; stamp: number };
	/** When the message that started this request arrived, so a brief Pi compacted away can go back right after it. */
	entry?: number;
	slice?: Slice;
	/** Version observed by a successful read/write: the only version it may replace. */
	readonly reads = new Map<string, string>();
	/** Only delivered source lines (or literal whole-file writes), never failed/truncated-away reads. */
	readonly source = new Map<string, { digest: string; lines: Set<number> }>();
	saw(path: string, digest: string, start: number, count: number) {
		if (count <= 0) return;
		let seen = this.source.get(path);
		if (seen?.digest !== digest) { seen = { digest, lines: new Set() }; this.source.set(path, seen); }
		for (let i = start; i < start + count; i++) seen.lines.add(i);
	}
	knownSource(path: string, start: number, end: number): string | undefined {
		const seen = this.source.get(path);
		if (!seen || seen.lines.size < end - start + 1) return;
		for (let i = start; i <= end; i++) if (!seen.lines.has(i)) return;
		return seen.digest;
	}
	readonly id: number;
	readonly purpose: Purpose;
	readonly text: string;
	readonly scope: Scope;
	/** The settings the request began with; only the driver is also checked live. */
	readonly settings: Settings;
	/** Plan revision when this request began; a later change makes plan writes/appends stale. */
	revision?: number;
	constructor(id: number, purpose: Purpose, text: string, scope: Scope, settings: Settings, revision?: number) {
		this.id = id; this.purpose = purpose; this.text = text; this.scope = Object.freeze({ ...structuredClone(scope), ...(purpose === "work" && scope.workId ? { historyId: this.historyId } : {}) }); this.settings = Object.freeze(structuredClone(settings)); this.revision = revision;
	}
	/** Nothing more may change, and anything waiting (a question, a write awaiting the editor) is cancelled. */
	close() { if (this.open) { this.open = false; this.controller.abort(); this.unregister?.(); } }
}

/** Requests Pair has started or seen arrive, matched to the messages Pi delivers. Pi queues steering and follow-up messages,
 * so the request served is the one delivered: matched by id for Pair's own, otherwise by text in arrival order. */
export class Runs {
	private counter = 0;
	pending: Run[] = [];
	serving?: Run;
	private readonly calls = new Map<string, Run>();

	create(purpose: Purpose, text: string, scope: Scope, settings: Settings, revision?: number): Run {
		const run = new Run(++this.counter, purpose, text, scope, settings, revision);
		this.pending.push(run);
		return run;
	}
	/** The request this message is: removed from the queue, or undefined when Pair never saw it. */
	deliver({ id, text }: { id?: number; text: string }): Run | undefined {
		const i = this.pending.findIndex((run) => id === undefined ? !run.custom && run.text === text : run.id === id);
		return i === -1 ? undefined : this.pending.splice(i, 1)[0];
	}
	/** A delivered message ends the one before it. Its calls stay bound to it, so they cannot adopt the new request. */
	serve(run: Run | undefined) {
		if (this.serving && this.serving !== run) this.serving.close();
		this.serving = run;
	}
	bind(toolCallId: string) { if (this.serving) this.calls.set(toolCallId, this.serving); }
	ownerOf(toolCallId: string) { return this.calls.get(toolCallId); }
	done(toolCallId: string) { this.calls.delete(toolCallId); }
	/** Pi has settled: the serving request is over. Queued requests Pi no longer holds are dropped. */
	settle(stillQueued: boolean): Run | undefined {
		const run = this.serving;
		run?.close();
		this.serving = undefined;
		this.calls.clear(); // Nothing can execute once Pi has settled.
		if (!stillQueued) { for (const queued of this.pending) if (!queued.queued) queued.close(); this.pending = this.pending.filter((queued) => queued.queued && queued.open); }
		return run;
	}
	/** Pair turned off or the session changed. */
	clear() { this.serving?.close(); this.serving = undefined; for (const run of this.pending.splice(0)) run.close(); this.calls.clear(); }
}
