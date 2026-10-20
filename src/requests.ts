/** Ordinary Pair: each request retains its captured profile. Permission reductions revoke it immediately;
 * other settings apply to the next request. Only tools and files are enforced; the rest is behavioural guidance. */
import { QUESTION_GUIDANCE } from "./ask.ts";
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
const ALWAYS = "Do only what the user asked: no other changes or actions, even small or helpful-looking ones; mention anything "
	+ "else worth doing in one line and ask. The user's instructions for the current work take precedence over the profile, within what the tools allow: "
	+ "if the user says not to edit yet, don't. Propose a profile change with pair_profile when one would help; never assume it. Shell is for "
	+ "non-destructive inspection and checks only; obey the user's permission policy. Never use it to edit files or bypass a refusal. "
	+ "For changes or correctness claims, report actual checks and material verification gaps; never imply unrun checks passed. "
	+ "Omit routine no-edits/no-checks footers for ordinary explanations. Summarise the work once; don't repeat Pair bookkeeping or invent a model-self-review activity. "
	+ "User-review notices ask the user to inspect changes, not certify correctness. If blocked, state the cause and next safe user action. Use user/model to identify actors instead of ambiguous you/I/we. "
	+ "Describe concrete actions and next steps, not internal request numbers, slices, settlement or grants. Preserve user-authored text and quotations. The user marks tasks done. " + QUESTION_GUIDANCE;
// Q1: assistance applies while the developer drives; it covers code, investigation and debugging alike.
const ASSISTANCE = {
	hints: "Hints: point to where to look and ask for the user's hypothesis, without code that completes the step.",
	// With learning on, hints don't demand a hypothesis: assessment stays opt-in.
	hintsLearning: "Hints: point to where to look, without code that completes the step.",
	examples: "Examples: show one small next step, or how to find the problem (what to inspect or run); ask before an example that "
		+ "would be the whole solution.",
	solution: "Solution: show the code for the user to type, or give the diagnosis, and explain it.",
};
// Learning (Q1) spans human guidance and model hand-back; it never quizzes unbidden or expands the request.
const LEARN_HUMAN = "Learning is on: explain the concept this step needs, tied to a concrete path:line or observed behaviour, and leave "
	+ "the reasoning and code to the user. Don't quiz the user or re-ask a skipped question; knowledge questions require an explicit user request. ";
const LEARN_MODEL = "Learning is on: when returning work to the user, explain the concepts behind the model's changes rather than making further edits. "
	+ "Don't quiz the user unless the user asks. ";
const CHECKPOINT = {
	human: {
		each_step: "After each small change: help with one step of this request, then pause.",
		after_slice: "After finishing the requested work: cover the current user request within the assistance level, then pause; never start another task.",
	},
	model: {
		each_step: "After each small change: make one small change for this request, then pause, even if the task has more work.",
		after_slice: "After finishing the requested work: finish only the current user request, then pause; never start another task.",
	},
};

// The Testing choice: when tests are created and run. How often follows from Checkpoint, since tests run once at each pause.
const TESTING = {
	human: {
		on_request: "Testing, only when the user asks: don't suggest, write or run tests unless this user message asks for them. ",
		run_existing: "Testing, run existing tests: once at each pause the model may run the project's own tests that cover the user's saved edit and report "
			+ "the result; suggest no new tests unless asked. ",
		alongside: "Testing, add tests with changes: for each change say which test would cover it and where it goes, within the assistance level, "
			+ "and the model may run the existing tests that cover the user's saved edit once at each pause; the user writes the test files. ",
		test_first: "Testing, test first: guide a failing test before the change, saying what it should assert and where it goes within the assistance "
			+ "level; wait for the user to write and run it, or to ask the model to run it, and say a failing run is expected; then guide the smallest "
			+ "change that passes. The user writes the test files. If Done when and the Checks don't say what the test should assert, ask rather than invent it. ",
	},
	model: {
		on_request: "Testing, only when the user asks: write and run no tests unless this user message asks for them; state what was not run when returning changes for user review. ",
		run_existing: "Testing, run existing tests: run the project's own tests that cover the model's change once at each pause, not after every edit; "
			+ "add, edit or delete no tests unless this message asks. ",
		alongside: "Testing, add tests with changes: add or update tests for the model's requested change, nothing broader, and run them "
			+ "with the existing tests that cover the change once at each pause. ",
		test_first: "Testing, test first: before changing code write one failing test for the next behaviour, run it, confirm it fails for the right "
			+ "reason and say a failing run is expected; then make the smallest change that passes and run again; refactor only if asked. Under After "
			+ "each small change, pause after the failing test and again after the change. If Done when and the Checks don't say what the test should "
			+ "assert, ask rather than invent it. ",
	},
};
const RUN_TESTS = "When running tests, use the project's own documented command (package scripts, Makefile, README), only what covers the change; never "
	+ "install a test framework or invent a command, and if there is none say so and report it as a verification gap. Don't propose a "
	+ "testing change with pair_profile to justify writing tests. ";

// These methods create no tests on their own, so an agreed Done when or Check that needs a new one is a conflict to raise, not settle.
const NEEDS_TEST = "If an agreed Done when or Check needs a new test, explain that need in one line and use pair_ask for explicit user authorization; don't write it "
	+ "and don't skip it silently. Ask only for the needed tests and wait for the answer; it does not change the Testing profile. A Check that only names a command to run needs no new test. ";

const guided = (guide: Guide) => ({
	continue: "Continue from the latest explanation with the next bounded guidance step within the current task/request. "
		+ "No edit is being submitted for review: don't require a saved change or claim an edit was checked. "
		+ "If the next step needs an edit, explain it and pause for the user.",
	review: "Inspect the relevant saved user changes before judging the edit. If correct, give the next bounded guidance step within the "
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
		? 'If asked to create or edit a file, say "The model cannot edit files while User is driving," then offer guidance within the assistance level; never change driver without the user submitting a profile change. '
		: "";
	const assist = profile.assistance === "hints" && learns(profile) ? ASSISTANCE.hintsLearning : ASSISTANCE[profile.assistance];
	// Guidance-only responses never edit, so they follow the user-driving wording whatever the profile says. Stale and paused requests run nothing.
	const testing = (request.guide || profile.driver === "human" ? TESTING.human : TESTING.model)[profile.testing] + RUN_TESTS
		+ (profile.testing === "on_request" || profile.testing === "run_existing" ? NEEDS_TEST : "");
	const body = stale
		? "This request was made before Pair changed (stopped, task or session). The model cannot act on it. Do not edit files or run "
			+ "commands or use web tools; explain the interruption and ask the user to send a fresh request."
		: request.paused ? `Changes are paused: ${request.paused} Do not edit files or run commands or use web tools; answer from reading, or ask the user how to continue. ${ALWAYS}`
		: request.guide
			? `This is a guidance-only response, whatever the profile says: don't edit or write files. ${restriction}${point} `
				+ `${guided(request.guide)} ${assist} ${request.response?.review ?? ""} ${testing}${learns(profile) ? LEARN_HUMAN : ""}Then stop and return control to the user; `
				+ `don't start or continue implementation. ${ALWAYS}`
		: profile.driver === "human"
			? `The user drives: don't edit files. ${restriction}${point} Assistance covers code, investigation and `
				+ `debugging. ${assist} `
				+ `${testing}${learns(profile) ? LEARN_HUMAN : ""}Then stop and let the user try. Read the user's saved changes before commenting; if `
				+ `unsaved changes may exist, ask the user to save or share the part that matters. Never switch to model editing without the user's choice. `
				+ `${CHECKPOINT.human[profile.checkpoint]} ${ALWAYS}`
		: "The model drives: use edit/write for the requested changes; file approvals belong to the user's permission policy. "
			+ "Both edit and write may change existing files after Pair's safety checks; no permission package is required. "
			+ "An ordinary tool-input error, such as unmatched edit text, may be corrected within the same active request after reading the current file. "
			+ "A permission denial, user stop, file-version conflict or failed/unsaved editor check requires the model to stop editing and explain why; "
			+ "never bypass it through another tool, a shell command or an automatic retry. Rereading a file does not reset a tracked version conflict; "
			+ "the user must check the file and send a fresh request to continue. Pair's safety checks apply in every permission mode, including YOLO. "
			+ "After the model finishes responding to this user request, it cannot make more edits without a new user request. "
			+ "Keep interim summaries brief; present a combined explanation for user review when returning finished or blocked task work, or when the user explicitly requests it. "
			+ "For trivial prose/documentation changes, give a concise summary without unsolicited annotations or a user-review banner; "
			+ "report review=false only if all returned work is trivial and the user did not request a full presentation of changes. No effective changes means no user-review banner. "
			+ (present ? "When presenting changes for user review, annotate consequential changes with pair_show_code in annotate mode, only on lines the model changed: "
				: "When presenting changes for user review, cite consequential changes as path:line: ")
			+ "what changed, why, and how it connects. Immediately report failures, interruptions, later external changes and material verification gaps even before the combined user-review summary. "
			+ (learns(profile) ? LEARN_MODEL : "")
			+ (request.task ? "Call pair_report when returning task work as implemented with the checks the testing method calls for, or blocked; not for every interim pause. "
				: "Without a spec, present the current user request's changes for user review; pair_report can report them without a task id. ")
			+ "Answering questions or presenting/annotating existing code changes nothing, so it is not reportable work; never call pair_report for it. "
			+ "Pausing, presenting changes for user review and the user marking a task complete are separate events. " + testing
			+ `${CHECKPOINT.model[profile.checkpoint]} ${ALWAYS}`;
	return [`Request ${request.id}; this contract is for this request only.`, `Profile: ${describe(profile)}.`,
		...(request.task ? [`Task: ${request.task}.`] : []),
		...(request.response ? [`Respond to the latest step, annotation or finding from request ${request.response.request}. Original scope: ${request.response.text}`,
			"Stay within this task/request. Never approve, complete or start another task. If there is no further step, say so; completion belongs to the user. Code owns the Learn response chooser; do not recreate it with pair_ask or a list of choices to return control. Use pair_ask for legitimate unrelated user decisions, within this response's existing scope."] : []),
		body].join("\n");
}

export const pairGuidance = (contract: string) => `Pair request contract\n${contract}`;
