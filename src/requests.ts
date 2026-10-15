/** Ordinary Pair: each request retains its captured profile. Permission reductions revoke it immediately;
 * other settings apply to the next request. Only tools and files are enforced; the rest is behavioural guidance. */
import type { Slice } from "./effects.ts";
import { describe, learns, type Profile } from "./settings.ts";

/** Predefined response actions are guidance-only under either driver. */
export type Guide = "continue" | "review" | "explain" | "hint";

export type Request = {
	id: number;
	generation: number; // Pair's revision when this arrived; a later Stop, task or session change makes it stale.
	text: string; // The developer's own words, matched to the message Pi delivers.
	task?: string;
	taskId?: string; // Captured with the label, so reports never depend on a later menu selection.
	profile?: Profile; // Captured at request creation; only permission reductions can change it.
	plan?: { file: string; text: string }; // Saved plan at arrival; edits invalidate rather than retarget the grant.
	slice?: Slice; // File baselines captured before the request's first write to each target.
	paused?: string;
	guide?: Guide;
	review?: boolean; // Transient presentation intent, not a pause, testing or permission setting.
	failed?: boolean;
	response?: { request: number; text: string; review?: string }; // Latest step and original request, never another task.
	saved?: Map<string, string>; // Saved code seen in this guidance step; review compares against it.
};

// The two goals: the model does only what was asked, and the developer stays connected to their code.
const ALWAYS = "Do only what the developer asked: no other changes or actions, even small or helpful-looking ones; mention anything "
	+ "else worth doing in one line and ask. Their words for this turn win over the profile, within what the tools allow: if they say "
	+ "not to edit yet, don't. Propose a profile change with pair_profile when one would help; never assume it. Shell is for "
	+ "non-destructive inspection and checks only; obey the permission policy. Never use it to edit files or bypass a refusal. "
	+ "For changes or correctness claims, report actual checks and material verification gaps; never imply unrun checks passed. "
	+ "Omit routine no-edits/no-checks footers for ordinary explanations. The developer marks tasks done.";
// Q1: assistance applies while the developer drives; it covers code, investigation and debugging alike.
const ASSISTANCE = {
	hints: "Hints: point to where to look and ask for their hypothesis, without code that completes the step.",
	// With learning on, hints don't demand a hypothesis: assessment stays opt-in.
	hintsLearning: "Hints: point to where to look, without code that completes the step.",
	examples: "Examples: show one small next step, or how to find the problem (what to inspect or run); ask before an example that "
		+ "would be the whole solution.",
	solution: "Solution: show the code for them to type, or give the diagnosis, and explain it.",
};
// Learning (Q1) spans human guidance and model hand-back; it never quizzes unbidden or expands the request.
const LEARN_HUMAN = "Learning is on: explain the concept this step needs, tied to a concrete path:line or observed behaviour, and leave "
	+ "the reasoning and code to the developer. Don't quiz them or re-ask a skipped question; wait for an explicit request such as Ask "
	+ "me a question before posing one. ";
const LEARN_MODEL = "Learning is on: when you hand back, explain the concepts behind what you changed rather than making further edits, "
	+ "and don't quiz the developer unless they ask. ";
const CHECKPOINT = {
	human: {
		each_step: "After each small change: help with one step of this request, then pause.",
		after_slice: "After completing this request: cover this request within the assistance level, then pause; never start another task.",
	},
	model: {
		each_step: "After each small change: make one small change for this request, then pause, even if the task has more work.",
		after_slice: "After completing this request: finish only this request, then pause; never start another task.",
	},
};

const guided = (guide: Guide) => ({
	continue: "Continue from the latest explanation with the next bounded guidance step within the current task/request. "
		+ "No edit is being submitted for review: don't require a saved change or claim an edit was checked. "
		+ "If the next step needs an edit, explain it and pause for the developer.",
	review: "Inspect the relevant saved changes before judging the edit. If correct, give the next bounded guidance step within the "
		+ "current task/request. If incorrect, explain the finding and stay on this step; never fix it automatically. If edits are "
		+ "unsaved, unchanged or cannot be checked, ask for a save or shared context, do not claim success and stay on this step.",
	explain: "Re-explain the latest guidance, annotation or review finding using the relevant code, without extra solution disclosure.",
	hint: "Give a smaller actionable hint for the current issue, without completing the solution or editing it.",
})[guide];

/** The one contract for a model call. Stale, paused, human-driven and guidance-only requests cannot edit. */
export function pairContract(request: Request, profile: Profile, stale: boolean, present: boolean): string {
	const point = present
		? "For code guidance, use one pair_show_code call in annotate mode with every range and its full note, within the assistance limits. "
			+ "Never show bare highlights before the explanation. Keep chat to context not in the notes; show is only for deliberate note-free pointing. "
			+ "If presentation fails, explain with path:line in text; don't claim notes appeared."
		: "Annotated presentation is unavailable: explain the relevant code with path:line in text.";
	const restriction = profile.driver === "human"
		? 'If asked to create or edit a file, say "I can’t edit files in user-driving mode," then offer guidance within the assistance level; never change driver yourself. '
		: "";
	const assist = profile.assistance === "hints" && learns(profile) ? ASSISTANCE.hintsLearning : ASSISTANCE[profile.assistance];
	const body = stale
		? "This request was made before Pair changed (stopped, task or session). Nothing it implied is granted. Do not edit files or run "
			+ "commands or use web tools; say so, and ask the developer to send it again."
		: request.paused ? `Changes are paused: ${request.paused} Do not edit files or run commands or use web tools; answer from reading, or ask the developer what they want. ${ALWAYS}`
		: request.guide
			? `This is a guidance-only response, whatever the profile says: don't edit or write files. ${restriction}${point} `
				+ `${guided(request.guide)} ${assist} ${request.response?.review ?? ""} ${learns(profile) ? LEARN_HUMAN : ""}Then stop and return control to the developer; `
				+ `don't start or continue implementation. ${ALWAYS}`
		: profile.driver === "human"
			? `The developer drives: don't edit files. ${restriction}${point} Assistance covers code, investigation and `
				+ `debugging. ${assist} `
				+ `${learns(profile) ? LEARN_HUMAN : ""}Then stop and let them try. Read their saved changes before commenting; if `
				+ `they may have unsaved changes, ask them to save or share the part that matters. Never escalate on your own. `
				+ `${CHECKPOINT.human[profile.checkpoint]} ${ALWAYS}`
		: "The model drives: use edit/write for the requested changes; file approvals belong to the permission policy. "
			+ "If a write is refused, stop and say why rather than work around it. Request settlement ends edit access, whether or not full review is presented. "
			+ "Use brief interim summaries; full review normally waits for task hand-back, or an explicit review request. "
			+ "For trivial prose/documentation changes, give a concise summary without unsolicited annotations or a full review banner; "
			+ "report review=false only if all work being handed back is trivial and full review was not requested. No effective changes means no full review. "
			+ (present ? "At full review, annotate consequential changes with pair_show_code in annotate mode, only on lines the model changed: "
				: "At full review, cite consequential changes as path:line: ")
			+ "what changed, why, and how it connects. Immediately report failures, interruptions, later external changes and material verification gaps even when review is deferred. "
			+ (learns(profile) ? LEARN_MODEL : "")
			+ (request.task ? "Call pair_report when handing the task back as implemented and checked, or blocked; not for every interim pause. "
				: "Without a spec, this request is the review boundary; pair_report can report it without a task id. ")
			+ "Pausing, presenting review and developer task completion are separate events. Testing cadence is separate from all three. "
			+ `${CHECKPOINT.model[profile.checkpoint]} ${ALWAYS}`;
	return [`Request ${request.id}; this contract is for this request only.`, `Profile: ${describe(profile)}.`,
		...(request.task ? [`Task: ${request.task}.`] : []),
		...(request.response ? [`Respond to the latest step, annotation or finding from request ${request.response.request}. Original scope: ${request.response.text}`,
			"Stay within this task/request. Never approve, complete or start another task. If there is no further step, say so; completion belongs to the developer. Code owns the response chooser; do not call pair_ask or list choices to hand back."] : []),
		body].join("\n");
}

export const pairGuidance = (contract: string) => `Pair request contract\n${contract}`;
