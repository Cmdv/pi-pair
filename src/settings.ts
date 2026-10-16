/** The Pair profile: who drives, how much assistance, and when to check in. Saved with the spec, or kept in memory without one.
 * The model-driving profile enables edit/write for active requests, subject to the permission policy. */
import { Type } from "typebox";
import type { Answers, Question } from "./ask.ts";
import { profileSchema, type Profile } from "./state.ts";
export type { Profile };

export const DRIVERS: Record<Profile["driver"], string> = { human: "User", model: "The model" };
export const HELP: Record<Profile["assistance"], string> = { hints: "Hints", examples: "Examples", solution: "Solution" };
export const CHECKPOINTS: Record<Profile["checkpoint"], string> = { each_step: "After each small change", after_slice: "After completing this request" };
export const LEARNING: Record<NonNullable<Profile["learning"]>, string> = { off: "Off", on: "On" };
export const TESTING: Record<Profile["testing"], string> = {
	on_request: "Only when I ask", run_existing: "Run existing tests", alongside: "Add tests with changes", test_first: "Test first (TDD)",
};
/** Learning is chosen apart from assistance; absent (older profiles) means off, never opting a developer in. */
export const learns = (profile: Profile) => profile.learning === "on";
/** Used until the developer chooses, and never saved. */
export const STARTING: Profile = { driver: "human", assistance: "hints", checkpoint: "each_step", learning: "off", testing: "run_existing" };

export const describe = (profile: Profile) =>
	`${profile.driver === "human" ? "user drives" : "model drives"} · ${profile.assistance} · ${CHECKPOINTS[profile.checkpoint]}`
	+ (learns(profile) ? " · learning" : "") + ` · tests: ${TESTING[profile.testing]}`;

const TABS: { key: keyof Profile; label: string; question: string; values: Record<string, string> }[] = [
	{ key: "driver", label: "Who's driving", question: "Who writes the code?", values: DRIVERS },
	{ key: "assistance", label: "Assistance", question: "How much help while you drive?", values: HELP },
	{ key: "checkpoint", label: "Checkpoint", question: "When should the model pause?\nA request is one message: Implement task asks for that task; a typed message may ask for less. Neither starts another task. Pausing ends request edit access, not task approval. Full review normally waits for task hand-back; interim summaries stay brief. When tests run is the Testing choice.\nYour choices are saved only when you Submit. Your next message or task request will use them. Switching to User stops model edits immediately.", values: CHECKPOINTS },
	{ key: "learning", label: "Learning", question: "Learning support?\nOn explains the concept behind the next step and leaves reasoning and code to you; it does not quiz you. Off keeps the plain flow. Independent of assistance.", values: LEARNING },
	{ key: "testing", label: "Testing", question: "How should the model handle tests?\nIt decides when tests are created and run; Checkpoint decides how often the model stops. Only when I ask: none written or run unless you ask. Run existing tests: runs the project's tests, adds none. Add tests with changes: adds and runs tests for what changes. Test first: a failing test, then the change.", values: TESTING },
];
const MARK = / \((current|proposed)\)$/;

/** Four choice-only tabs, opening on the proposed value, else the saved value; a proposal's reason heads the first. */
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
