/** Spec conversation is bounded by the current step and the selected task, not by inferred permission. */
import { QUESTION_GUIDANCE } from "./ask.ts";
import { findTask } from "./tasks.ts";
import type { Snapshot } from "./proposals.ts";

export const CONTRACT = "pi-pair-contract";
export const READ_TOOLS = ["read", "grep", "find", "ls"];
// pi-web-access's default tool names, including its optional lazy loader.
export const WEB_TOOLS = ["web_enable", "web_search", "source_check", "fetch_content", "get_search_content"];
export const WRITE = "pair_write";

/** What the model may write this turn: only new tasks and the goal, only the selected task, or any task. */
export type Scope = "tasks" | "task" | "any";
export type Phase = "describe" | "populate" | "review" | "spec";
/** Where the developer typed a change: the task list, or one task. */
export type Intent = { scope?: Scope };

/** The Summary is what the developer reads in the task's dialog; the questions are what code puts to them there. */
const QUESTIONS = "Summary is two or three lines the user reads first, enough to decide on the task without reading the rest. Only write a question when the user must decide something reading the code cannot settle, one per line as `- [ ] Q1: ...` with up to five short likely answers on the next line as `  - Options: a | b | c`, the model's recommendation first; leave Questions empty otherwise. The task opens on its Summary; code asks these questions with their options only when the user chooses Answer open questions, and records the user's answer.";
// Specs say what to verify, never how tests are made: that is the developer's Testing choice once work starts.
const OUTCOMES = " Write Done when and each Check as an observable outcome, naming the command that checks it where useful; don't order a test to be written, because the user's Testing choice decides when tests are created and run once work starts.";
const INSTRUCTION: Record<Phase, string> = {
	describe: "Write the whole spec in this response. First, if the goal and task list are not there yet, one pair_write (kind tasks) with the goal, the task names in the order the work should be done (their numbers are that order), and order: a few lines on why that sequence. Then every task that is still empty, one pair_write (kind task) each, with all seven sections: Summary, Task, Research, Proposed solution, Questions, Edge cases, Done when. Read the code once, up front, and reuse it across the tasks rather than reading it again for each. A task being filled in for the first time is empty, so it needs no baseHash; rewriting a task already written in this response needs the baseHash listed for it below. " + QUESTIONS + OUTCOMES + " When every task is written, end with a short summary for the user: the tasks in the order to do them, and why that order.",
	populate: "Fill every section of this task with pair_write (kind task): Summary, Task, Research, Proposed solution, Questions, Edge cases, Done when. Read the relevant code first. " + QUESTIONS + OUTCOMES,
	review: "This task is written and the user is reviewing it. Discuss it, answer questions and save requested changes with pair_write. Only the user's explicit approval agrees it.",
	spec: "The user is reviewing the task list. Discuss it, and add or change tasks, the goal or the order with pair_write when the user asks.",
};

export function contractFor(snapshot: Snapshot, selection?: string, intent?: Intent) {
	const task = selection ? findTask(snapshot.parsed, selection) : undefined;
	// Drafting lasts until every task is written, so one turn's contract survives its own writes.
	const phase: Phase = task ? snapshot.view.tasks.find((item) => item.id === task.id)?.populated ? "review" : "populate"
		: !snapshot.view.tasks.length || snapshot.view.tasks.some((item) => !item.populated) ? "describe" : "spec";
	// The linear steps fix their own scope; only a reviewing developer can widen it by asking for something else.
	const write: Scope = phase === "describe" ? "any" : phase === "populate" ? "task" : intent?.scope ?? (task ? "task" : "any");
	return {
		phase, task: task?.id ?? null, write,
		tools: [...READ_TOOLS, "pair_ask", "pair_show_code", WRITE],
		instruction: INSTRUCTION[phase],
		// The spec's content is here, not in a file the model reads: the file is the developer's view.
		context: `Goal: ${snapshot.parsed.goal || "(none yet)"}\nOrder: ${snapshot.parsed.order || "(none yet)"}\n` + (task && write !== "any"
			? `Current baseHash: ${task.hash}\n${snapshot.text.split("\n").slice(task.start, task.end).join("\n")}`
			// Every task's hash is listed, so rewriting one never needs a guess or another read.
			: "Tasks:\n" + (snapshot.parsed.tasks.map((item) => {
				const view = snapshot.view.tasks.find((task) => task.id === item.id);
				return `${item.id}: ${item.name} · ${view?.agreed ? "agreed" : view?.populated ? "written" : "empty"} · baseHash ${item.hash}`;
			}).join("\n") || "(none yet)") + `\n\n${snapshot.text}`),
	};
}
export type Contract = ReturnType<typeof contractFor>;

/** Whether a pair_write payload is inside the contract's scope. */
export function allowsWrite(contract: Contract, input?: Record<string, unknown>) {
	if (contract.write === "tasks") return input?.kind === "tasks";
	if (contract.write === "task") return input?.kind === "task" && input.id === contract.task;
	return input?.kind === "tasks" || input?.kind === "task";
}

export function guidance(contract: Contract) {
	return `Pair Spec turn contract\n${JSON.stringify(contract, null, 2)}\n` +
		"Use pair_write only for the listed tasks and sections. Writing outside that scope asks the user first, so attempt it only when the user requested it. The spec's content is in this contract: never read the files under .pi/pi-pair. " +
		"Never implement, run shell commands, delegate or edit files. " + QUESTION_GUIDANCE + " " +
		"Keep written task questions in the Questions section for code to ask; do not duplicate that questionnaire with pair_ask. " +
		"Saving the plan does not approve it: only the user can agree a task or approve the spec. " +
		"Use user/model to identify actors instead of ambiguous you/I/we. Describe concrete actions and next steps, not internal bookkeeping. Preserve user-authored text and quotations.";
}
