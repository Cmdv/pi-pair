/** The Pair profile: who drives, how much assistance, and when to check in. Saved with the spec, or kept in memory without one.
 * The model-driving profile enables edit/write for active requests, subject to the permission policy. */
import { Type } from "typebox";
import type { Answers, Question } from "./ask.ts";
import { profileSchema, type Profile } from "./state.ts";
export type { Profile };

export const DRIVERS: Record<Profile["driver"], string> = { human: "User", model: "Model" };
export const HELP: Record<Profile["assistance"], string> = { hints: "Hints", examples: "Examples", solution: "Solution" };
export const CHECKPOINTS: Record<Profile["checkpoint"], string> = { each_step: "After each small change", after_slice: "After finishing the requested work" };
export const LEARNING: Record<NonNullable<Profile["learning"]>, string> = { off: "Off", on: "On" };
export const TESTING: Record<Profile["testing"], string> = {
	on_request: "Only when the user asks", run_existing: "Run existing tests", alongside: "Add tests with changes", test_first: "Test first (TDD)",
};
/** Learning is chosen apart from assistance; absent (older profiles) means off, never opting a developer in. */
export const learns = (profile: Profile) => profile.learning === "on";
/** Used until the developer chooses, and never saved. */
export const STARTING: Profile = { driver: "human", assistance: "hints", checkpoint: "each_step", learning: "off", testing: "run_existing" };

export const describe = (profile: Profile) =>
	`${profile.driver === "human" ? "user drives" : "model drives"} · ${profile.assistance} · ${CHECKPOINTS[profile.checkpoint]}`
	+ (learns(profile) ? " · learning" : "") + ` · tests: ${TESTING[profile.testing]}`;

const TABS: { key: keyof Profile; label: string; question: string; values: Record<string, string> }[] = [
	{ key: "driver", label: "Who's driving", question: "Who writes the code?\nSubmit saves all choices for the next user message or task start. Switching to User stops model edits immediately.", values: DRIVERS },
	{ key: "assistance", label: "Assistance", question: "How much help should the model give while the user writes code?", values: HELP },
	{ key: "checkpoint", label: "Model pauses", question: "When should the model pause?\nRequested work means the latest user message or selected task. Neither option starts another task. Pausing does not mark a task complete; the user reviews changes and marks completion.", values: CHECKPOINTS },
	{ key: "learning", label: "Learning", question: "Learning support?\nOn adds concept explanations, not quizzes. The user writes code with User driving; the model explains its changes with Model driving. Learning does not change assistance, pauses or tests.", values: LEARNING },
	{ key: "testing", label: "Testing", question: "How should the model handle tests?\nOnly when the user asks: no tests written or run without an explicit user request. Run existing tests: run relevant existing tests, add none. Add tests with changes: add and run relevant tests. Test first: establish a failing test, then implement the change.\nWith User driving, the model guides test-writing; the user writes the files. The pause choice controls how often checks run.", values: TESTING },
];
const MARK = / \((current|proposed)\)$/;

/** Five choice-only tabs, opening on the proposed value, else the saved value; a proposal's reason heads the first. */
export const profileQuestions = (current: Profile, proposed: Partial<Profile> = {}, reason?: string): Question[] =>
	TABS.map(({ key, label, question, values }, i) => {
		const saved = current[key] ?? Object.keys(values)[0];
		const first = proposed[key] ?? saved;
		const order = [first, ...Object.keys(values).filter((value) => value !== first)];
		return { label, closed: true, question: i === 0 && reason ? `The model proposes a change: ${reason}\n\n${question}` : question, options: order.map((value) =>
			values[value] + (value === saved ? " (current)" : value === proposed[key] ? " (proposed)" : "")) };
	});

/** Submit applies valid choices together; skipped, typed or unknown answers keep the saved value. Nothing picked cancels. */
export function profileFrom(current: Profile, answers: Answers): Profile | undefined {
	const picked = TABS.map(({ values }, i) => {
		const answer = answers[i];
		const text = answer && !answer.typed ? answer.answer.replace(MARK, "") : undefined;
		return Object.keys(values).find((value) => values[value] === text);
	});
	if (!picked.some(Boolean)) return undefined;
	return Object.fromEntries(TABS.map(({ key }, i) => [key, picked[i] ?? current[key]])) as Profile;
}

/** pair_profile: the model proposes changed fields with a reason; only the developer's Submit changes anything. */
export const profileParameters = Type.Object({
	...Type.Partial(profileSchema).properties,
	reason: Type.String({ minLength: 1, maxLength: 200, description: "One line on why this change would help now" }),
}, { additionalProperties: false });
