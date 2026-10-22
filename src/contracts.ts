/** Conversation guidance mirrors the stages enforced by proposals.ts and the user-owned controls. */
import { QUESTION_GUIDANCE } from "./ask.ts";
import { stageLabel } from "./state.ts";
import { AUTHORING, findTask, OUTLINE, summaryOf } from "./tasks.ts";
import type { Snapshot } from "./proposals.ts";

export const CONTRACT = "pi-pair-contract";
export const READ_TOOLS = ["read", "grep", "find", "ls"];
export const WEB_TOOLS = ["web_enable", "web_search", "source_check", "fetch_content", "get_search_content"];
export const WRITE = "pair_write";
export const READ_SPEC = "pair_read";
export type Scope = "tasks" | "task" | "any" | "order";
export type Phase = "outline" | "discuss" | "finalise" | "spec" | "order";
export type Intent = { scope?: Scope; finalise?: string; order?: boolean };
const QUESTIONS = "Summary is two or three lines describing the intended outcome. Only ask what the user must decide, not what code can answer. Keep unresolved questions in Questions as `- [ ] Q1: ...`, with optional `  - Options: a | b | c`. Record decisions from the conversation with an Answer; answering questions never approves a task.";
const INSTRUCTION: Record<Phase, string> = {
	outline: "Propose the smallest useful task breakdown. Save the goal and task titles, then only Summary and Questions for each task. Do not choose an order or write implementation detail. Read only enough code to ground the outline. " + QUESTIONS,
	discuss: "Iterate on the selected task, not the whole plan. Save only what changed in Summary, Questions or an existing Task brief. Investigate only facts needed for the current decision; reuse prior findings. " + QUESTIONS + " Other task summaries are an impact map: flag direct knock-on effects, but do not re-evaluate unrelated tasks. Fetch another task with pair_read only when its detail is needed; explain any proposed related-task update before writing it. Code asks permission outside the focused task.",
	finalise: "Compile the settled discussion into one concise Task brief: outcome, settled decisions/constraints, observable verification and useful file pointers. Include exceptional cases only when material. Do not repeat the questionnaire, add a research diary or design every implementation step. Use captured findings; this step has no source or web research tools. Other task summaries expose direct impacts; use pair_read only if a saved constraint needs checking. If a decision is missing, save Questions only, without a speculative brief. If a brief already exists, patch only what the decisions changed. Save once; code returns the brief as ready for review. Only Approve task records the user's approval. Verification describes outcomes, not authorization to create or run tests.",
	order: "Suggest an implementation order for these approved tasks from their dependencies. Use pair_read only if a saved brief is needed. Save once with pair_write kind order, ids: every task ID exactly once. Do not research source/web, change tasks, approve the spec or start work. Code shows the order during profile selection; the user can override it with Change task order.",
	spec: "Discuss the task list. Save requested outline/goal changes or patch an existing brief; use pair_read if another task's detail is needed. Prepare task brief and Approve task are separate: preparation writes content, approval is the user's decision. Explain direct cross-task impacts, not a fresh review of the whole plan.",
};

/** Related-task summaries reveal impact without repeatedly attaching every implementation plan. */
export function specContext(snapshot: Snapshot, selection?: string) {
	const task = selection ? findTask(snapshot.parsed, selection) : undefined;
	return `Goal: ${snapshot.parsed.goal || "(none yet)"}\nOrder: ${snapshot.parsed.order || "(not chosen)"}\nTask summaries:\n`
		+ (snapshot.parsed.tasks.map((item) => `${item.id}: ${item.name} · ${stageLabel(snapshot.state.tasks[item.id] ?? "draft")}`
			+ (item.id !== task?.id ? `\n${summaryOf(item) || "(no summary yet)"}` : "")).join("\n\n") || "(none yet)")
		+ (task ? `\n\nSelected task:\n${snapshot.text.split("\n").slice(task.start, task.end).join("\n").trim()}` : "");
}

export function contractFor(snapshot: Snapshot, selection?: string, intent?: Intent) {
	const task = selection ? findTask(snapshot.parsed, selection) : undefined;
	const phase: Phase = intent?.order ? "order" : task ? intent?.finalise === task.id ? "finalise" : "discuss"
		: !snapshot.view.tasks.length || snapshot.view.tasks.some((item) => !item.outlined) ? "outline" : "spec";
	const hasBrief = task ? !!task.sections.Task?.text : snapshot.parsed.tasks.some((item) => item.sections.Task?.text);
	const view = snapshot.view.tasks.find((item) => item.id === task?.id);
	const compiled = phase === "order" ? snapshot.state.orderChosen : phase === "finalise" && (view?.finalised || !!view?.openQuestions);
	const savedDataOnly = phase === "finalise" || phase === "order";
	return {
		phase, task: task?.id ?? null, write: intent?.scope ?? (task ? "task" : "any") as Scope,
		sections: phase === "order" ? [] : phase === "finalise" || hasBrief ? AUTHORING : OUTLINE,
		tools: savedDataOnly ? compiled ? [] : [READ_SPEC, WRITE] : [...READ_TOOLS, READ_SPEC, "pair_ask", "pair_show_code", WRITE],
		instruction: compiled ? "The result was saved. Wait for user review or answers; do not re-evaluate or rewrite it." : INSTRUCTION[phase],
		context: specContext(snapshot, task?.id),
	};
}
export type Contract = ReturnType<typeof contractFor>;

export function allowsWrite(contract: Contract, input?: Record<string, unknown>) {
	if (contract.phase === "order") return input?.kind === "order";
	if (contract.write === "tasks") return input?.kind === "tasks";
	if (contract.write === "task") return input?.kind === "task" && input.id === contract.task;
	return input?.kind === "tasks" || input?.kind === "task" || input?.kind === "order";
}

export function guidance(contract: Contract) {
	return `Pair Spec turn contract\n${JSON.stringify(contract, null, 2)}\n` +
		"Use pair_write for the selected task's listed sections. Existing briefs can be patched; creating a first brief requires Prepare task brief. Writes outside the focused task require user permission; explain their impact first. Use pair_read for omitted task details, never read files under .pi/pi-pair. " +
		"Never implement, run shell commands, delegate or edit files. " + (contract.phase === "order" ? "Only task order can change in this step. " : contract.phase === "finalise" ? "Save missing decisions as Questions only. " : QUESTION_GUIDANCE + " ") +
		"Keep written task questions in Questions for code to ask; do not duplicate that questionnaire with pair_ask. " +
		"Prepare task brief only writes content. Approve task approves that task; Approve spec & start pairing requires profile submission before work starts. Chat answers and model writes never grant approval. " +
		"Use user/model to identify actors instead of ambiguous you/I/we. Preserve user-authored text and quotations.";
}
