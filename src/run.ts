/** A Run is one model request with a purpose. Every tool call belongs to exactly one Run, bound when the call is issued.
 * A Run is never "blocked": it is open until the next message is delivered, Pi settles, or its work is handed back, and a refused
 * call affects only that call. Nothing here persists. */
import type { Settings } from "./core/settings.ts";
import type { Slice } from "./effects.ts";
import type { Note } from "./core/notes.ts";
import type { Snapshot } from "./core/precheck.ts";

/** plan: shape the plan, no source edits. work: the model writes. guide: the user writes and the model guides. feedback: assess saved changes.
 * progress: inspect only. ordinary: a message Pair did not start; reading only. */
export type Purpose = "plan" | "work" | "guide" | "feedback" | "progress" | "ordinary";
export type Scope = { planName?: string; task?: string; step?: "discuss" | "prepare"; note?: string };
/** A menu page: a plan in one of its views, and optionally one of its tasks. */
export type Place = { view: "plan" | "work"; planName: string; task?: string };
export type Report = { status: "implemented" | "blocked"; summary: string; checks?: string; changes: { path: string; why: string }[] };

export class Run {
	readonly controller = new AbortController();
	open = true;
	report?: Report;
	/** Where the user goes back to when this request ends normally: the page it was started from, or the plan it changed. */
	returnTo?: Place;
	/** Feedback retains only the exact snapshot dispatched, never a newer saved version. */
	feedback?: { notes: Note[]; snapshot: Snapshot };
	readonly notesUpdated = new Set<string>();
	/** This request left or revised a note. */
	noted?: true;
	/** The group of the notes this request left, once it left one. */
	group?: number;
	/** A planning request saved to the plan. */
	saved?: true;
	/** What moved on since Pair last looked at the plan's files, told to the model with this request. */
	facts?: string[];
	slice?: Slice;
	/** Real path to the digest of what the model last read or wrote there: the only version it may replace. */
	readonly reads = new Map<string, string>();
	readonly id: number;
	readonly purpose: Purpose;
	readonly text: string;
	readonly scope: Scope;
	/** The settings the request began with; only the driver is also checked live. */
	readonly settings: Settings;
	/** Plan revision when a plan request began; a later change to the plan makes its writes stale. */
	revision?: number;
	constructor(id: number, purpose: Purpose, text: string, scope: Scope, settings: Settings, revision?: number) {
		this.id = id; this.purpose = purpose; this.text = text; this.scope = scope; this.settings = settings; this.revision = revision;
	}
	/** Nothing more may change, and anything waiting (a question, a write awaiting the editor) is cancelled. */
	close() { if (this.open) { this.open = false; this.controller.abort(); } }
}

export const READ_TOOLS = ["read", "grep", "find", "ls"];
const EDIT_TOOLS = ["edit", "write"];
const BY_PURPOSE: Record<Purpose, string[]> = {
	plan: ["pair_plan_write", "pair_read_task", "pair_ask"],
	work: [...EDIT_TOOLS, "pair_report", "pair_read_task", "pair_ask", "pair_note"],
	guide: ["pair_note", "pair_read_task", "pair_ask"],
	feedback: ["pair_note", "pair_read_task", "pair_ask"],
	progress: ["pair_read_task"],
	ordinary: [],
};

/** Why TOOL may not run for RUN now, or undefined. DRIVER is who writes now, so switching to User stops model edits at once,
 * while switching to Model never revives a run that began with the user writing. OUTSIDE: shell or web research, which every Pair request
 * may use under the user's own permissions; what a shell command changes is the prompt's to steer, not Pair's to see. */
export function refusal(run: Run | undefined, tool: string, driver: Settings["driver"], outside = false): string | undefined {
	if (outside && !run) return "This tool call does not belong to a Pair request, so only reading is available.";
	if (READ_TOOLS.includes(tool) || outside) {
		return run?.purpose === "plan" && run.scope.step && run.scope.step !== "discuss"
			? "This step uses saved task data only; use Discuss task for source research." : undefined;
	}
	if (!run) return "This tool call does not belong to a Pair request, so only reading is available.";
	if (!BY_PURPOSE[run.purpose].includes(tool) && !(tool === "pair_note" && run.scope.note)) {
		return EDIT_TOOLS.includes(tool) ? "The model cannot edit files for this request; explain or suggest the change instead." : `${tool} is not available for this kind of request.`;
	}
	if (tool === "pair_read_task") return undefined;
	if (!run.open) return "This request has ended or its work was handed back; the user must send another before anything more can change.";
	if (EDIT_TOOLS.includes(tool) && (run.settings.driver !== "model" || driver !== "model")) return "The user is writing the code; suggest the change instead of making it.";
	return undefined;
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
		const i = this.pending.findIndex((run) => id === undefined ? run.text === text : run.id === id);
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
		if (!stillQueued) for (const queued of this.pending.splice(0)) queued.close();
		return run;
	}
	/** Pair turned off or the session changed. */
	clear() { this.serving?.close(); this.serving = undefined; for (const run of this.pending.splice(0)) run.close(); this.calls.clear(); }
}
