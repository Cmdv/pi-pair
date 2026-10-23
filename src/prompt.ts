/** The contract the model receives with every call of a request: its job, the plan context it needs, and the judgment guidance that code cannot
 * supply. Navigation, approvals, completion and recovery are code's, so they are not described here. */
import { effectiveRun, type Settings } from "./core/settings.ts";
import { QUESTION_GUIDANCE } from "./ask.ts";
import type { Purpose, Run } from "./run.ts";

export type Context = {
	goal?: string;
	/** The selected task with its brief and recorded decisions. */
	task?: { id: string; name: string; text: string };
	/** Other tasks, one line each: only what is relevant to the job. */
	others?: string[];
	/** For feedback: the note being assessed and the saved code supplied with it. */
	note?: { id: string; text: string; code: string };
	/** Plain facts code observed that the model should know, such as files that changed since Pair last looked. */
	facts?: string[];
	/** The plan has no tasks yet, or a task without an outline: a plan-wide request drafts the outline. */
	outline?: boolean;
};

// The planning sequence: an outline of tasks, then each task discussed, its questions answered by the user, its brief prepared and approved.
// Code owns recorded answers, approval, completion, saving once and what each step may read; only the judgment is written here.
const QUESTIONS = "Summary is two or three lines describing the intended outcome. Only ask what the user must decide, not what code can answer. "
	+ "Keep unresolved questions in Questions as `- [ ] Q1: ...`, with optional `  - Options: a | b | c`: the user answers them task by task, so do not also ask them with pair_ask. "
	+ "Record decisions the user gave in the conversation with an Answer.";
const PLAN_JOB = {
	outline: "Propose the smallest useful task breakdown, in the order the tasks should be done. Save the goal and task names, then only Summary and Questions for each task. "
		+ "Do not write implementation detail. Read only enough code to ground the outline. " + QUESTIONS,
	plan: "Discuss the task list. Save requested goal or outline changes, or patch an existing brief; use pair_read_task if another task's detail is needed. "
		+ "Explain direct cross-task impacts, not a fresh review of the whole plan. " + QUESTIONS,
	discuss: "Iterate on the selected task, not the whole plan. Save only what changed in its Summary, Questions or existing Task brief. Investigate only facts needed for the current decision; reuse prior findings. "
		+ QUESTIONS + " Other tasks are an impact map: flag direct knock-on effects, but do not re-evaluate unrelated tasks.",
	prepare: "Compile the settled discussion into one concise Task brief: outcome, settled decisions and constraints, observable verification and useful file pointers. "
		+ "Include exceptional cases only when material. Do not repeat the questionnaire, add a research diary or design every implementation step. Work from the saved task: source reading is not available in this step. "
		+ "If a decision is missing, save Questions only, without a speculative brief. If a brief exists, patch only what the decisions changed. "
		+ "Name tests only where the user asked for them: an approved brief that names tests counts as asking for them.",
};
const JOB: Record<Exclude<Purpose, "plan">, string> = {
	work: "The model writes the code for the selected task. When the task's work is finished, report it with pair_report.",
	guide: "The user writes the code. Guide within the help level, as notes on the code with pair_note.",
	feedback: "Assess the user's saved changes against the note, using only the saved versions supplied below. Update that note with pair_note to say what is right, what is not and what to try next.",
	progress: "Inspect the current code against the task and report what is done, what remains and what is uncertain.",
	ordinary: "Answer without changing files: this message is not work on a task.",
};
const HELP = {
	hints: "Hints: point to where to look and ask for the user's hypothesis, without code that completes the step.",
	hintsLearning: "Hints: point to where to look, without code that completes the step.",
	examples: "Examples: show one small next step, or how to find the problem; ask before an example that would be the whole solution.",
	solution: "Solution: show the code for the user to type, or give the diagnosis, and explain it.",
};
/** Create tests, by who writes: the model writes tests within the choice; with the user writing, it guides them within it. */
const CREATE = {
	model: {
		asked: "Tests: write no new tests unless the user asks; an approved brief that names tests counts as asking.",
		with: "Tests: add or update tests for the requested change, nothing broader.",
		tdd: "Test first: write one failing test for the next behaviour and run it, then make the smallest change that passes and run it again. Pause after the failing test and after each change.",
	},
	user: {
		asked: "Tests: suggest tests only when the user asks; an approved brief that names tests counts as asking. The user writes the test files.",
		with: "Tests: with each change, say which test would cover it and where it goes; the user writes the test files.",
		tdd: "Test first: guide the user to write one failing test for the next behaviour and run it, then the smallest change that passes.",
	},
};
const RUN = { asked: "only when the user asks", handback: "once, before handing the task back", each: "after each change" };
const PAUSE = {
	small: "Stop after one coherent, reviewable piece of work (a helper and its callers can be one; a tool call or a file is not the unit), with a brief summary. Do not start another task.",
	task: "Finish the task's work before stopping. Do not start another task.",
};

/** The text sent with each model call: the job, the plan context this purpose needs, the style that applies, and the judgment guidance. */
export function contract(run: Run, settings: Settings, context: Context = {}): string {
	const { purpose } = run;
	const user = purpose === "guide" || purpose === "feedback";
	const reply = run.scope.note && !run.feedback;
	const step = run.scope.step === "prepare" ? "prepare" : run.scope.task ? "discuss" : context.outline ? "outline" : "plan";
	const job = reply ? `Answer the user's reply about note ${run.scope.note}, using the current code attached to it; if its explanation changes, revise that note with pair_note.`
		: purpose === "plan" ? PLAN_JOB[step] : purpose === "work" && !context.task ? "The model writes the code for what the user asked. When that work is finished, report it with pair_report." : JOB[purpose];
	const lines = [`Pair request ${run.id}: ${job}`];
	if (context.goal) lines.push(`Goal: ${context.goal}`);
	if (context.task) lines.push(`Selected task ${context.task.id}: ${context.task.name}\n${context.task.text}`);
	// Other tasks mark the boundary of planning and of the task in hand; a note, a check or a plain answer does not need them.
	if (context.others?.length && !reply && (purpose === "plan" || purpose === "work" || purpose === "guide")) lines.push(`Other tasks:\n${context.others.join("\n")}`);
	if (context.note) lines.push(`Note ${context.note.id}:\n${context.note.text}\nSource context (as identified below):\n${context.note.code}`);
	if (context.facts?.length) lines.push(`Known since Pair last looked (authorship unknown):\n${context.facts.join("\n")}`);
	if (purpose !== "ordinary" && purpose !== "plan" && purpose !== "progress") {
		if (user) lines.push(settings.help === "hints" && settings.learning === "on" ? HELP.hintsLearning : HELP[settings.help]);
		else lines.push(PAUSE[settings.pauses]);
		lines.push(CREATE[user ? "user" : "model"][settings.create]);
		lines.push(`Running tests: only when a check is due (${RUN[effectiveRun(settings)]}), run the project's documented command with bash. Report what ran and its results, and what did not run and why; say which results the user reported; never imply an unrun check passed.`);
		if (settings.learning === "on") lines.push(user ? "Learning is on: explain the concept behind each step, tied to a concrete path:line. Do not quiz the user."
			: "Learning is on: when handing work back, explain the concepts behind the changes. Do not quiz the user.");
	}
	// Pair guards edit and write; it cannot see what a shell command changes, so this is guidance, not a guarantee.
	lines.push(purpose === "work" && !reply ? "Shell commands are for reading, checks and what the task needs to run; change source files with edit and write, so the user's unsaved and newer edits stay protected."
		: "Shell commands are for reading and running checks; do not change files with them.");
	lines.push("Do only what the user asked; mention anything else worth doing in one line. Name actors as user and model.");
	if (purpose !== "ordinary" && purpose !== "progress") lines.push(QUESTION_GUIDANCE); // Only where pair_ask is available.
	return lines.join("\n\n");
}
