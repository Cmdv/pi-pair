/** The Pair profile: a mode (who writes the code), how much help, when to pause, and a testing style.
 * Saved with the spec, or kept with the session without one. The Delegate mode enables edit/write for active requests,
 * subject to the permission policy. */
import { Type } from "typebox";
import type { Answers, Question } from "./ask.ts";
import type { Profile, Testing } from "./state.ts";
export type { Profile, Testing };

export type Mode = "learn" | "coach" | "delegate";
export const MODES: Record<Mode, string> = {
	learn: "Learn · the user writes, the model explains concepts",
	coach: "Coach · the user writes, the model guides",
	delegate: "Delegate · the model writes, the user reviews",
};
/** A mode is a preset of the two stored fields it covers; the rest of the profile is untouched. */
const MODE_SETTINGS: Record<Mode, Pick<Profile, "driver" | "learning">> = {
	learn: { driver: "human", learning: "on" },
	coach: { driver: "human", learning: "off" },
	delegate: { driver: "model", learning: "off" },
};
/** Learning is stored apart from the driver; absent (older profiles) means off, never opting a developer in. */
export const learns = (profile: Profile) => profile.learning === "on";
export const modeOf = (profile: Profile): Mode => profile.driver === "model" ? "delegate" : learns(profile) ? "learn" : "coach";
export const modeName = (profile: Profile) => MODES[modeOf(profile)].split(" ")[0];

export const HELP: Record<Profile["assistance"], string> = { hints: "Hints", examples: "Examples", solution: "Solution" };
export const CHECKPOINTS: Record<Profile["checkpoint"], string> = { each_step: "After each small change", after_slice: "After finishing the requested work" };

/** Testing is two choices, and a style is a named pair of them. The Testing style page shows them as ticks: a style sets the ticks, and any tick can still be changed. */
export const TICKS = {
	write: "Write new tests with each change",
	first: "Write the test before the change",
	run: "Run existing tests",
	each: "Run after every change (unticked: once, when work is handed back)",
};
export type Tick = keyof typeof TICKS;
export const ticksOf = (testing: Testing): Record<Tick, boolean> =>
	({ write: testing.tests !== "asked", first: testing.tests === "first", run: testing.running !== "never", each: testing.running === "each" });
/** Flip one tick, keeping the ones it depends on: test first needs new tests and running them, every-change needs running.
 * The stored two choices are the canonical form, so an impossible combination can never be saved. */
export function toggle(testing: Testing, key: Tick): Testing {
	const ticks = ticksOf(testing), on = !ticks[key];
	ticks[key] = on;
	if (on && key === "first") ticks.write = ticks.run = true;
	if (on && key === "each") ticks.run = true;
	if (!on && key === "write") ticks.first = false;
	if (!on && key === "run") ticks.first = ticks.each = false;
	return { tests: ticks.first ? "first" : ticks.write ? "with" : "asked", running: ticks.each ? "each" : ticks.run ? "handback" : "never" };
}
export const PRESETS: Record<string, { label: string; about: string; testing: Testing }> = {
	light: { label: "Light", about: "run existing tests once, when work is handed back", testing: { tests: "asked", running: "handback" } },
	hands_off: { label: "Hands-off", about: "no tests unless asked", testing: { tests: "asked", running: "never" } },
	with_changes: { label: "With changes", about: "add tests with each change, run them when work is handed back", testing: { tests: "with", running: "handback" } },
	tdd: { label: "TDD", about: "test first, run after every change", testing: { tests: "first", running: "each" } },
};
export const presetOf = (testing: Testing) =>
	Object.values(PRESETS).find((preset) => preset.testing.tests === testing.tests && preset.testing.running === testing.running)?.label;

/** Used until the developer chooses, and never saved. */
export const STARTING: Profile = { driver: "human", assistance: "hints", checkpoint: "each_step", learning: "off", testing: { ...PRESETS.light.testing } };

export const describe = (profile: Profile) =>
	`${profile.driver === "human" ? "user drives" : "model drives"} · ${profile.assistance} · ${CHECKPOINTS[profile.checkpoint]}`
	+ (learns(profile) ? " · learning" : "") + ` · tests: ${presetOf(profile.testing) ?? "custom"}`;

const MARK = / \((current|proposed)\)$/;
/** One choice-only tab: the proposed value first, else the saved one, each marked so the developer sees what changes. */
const closedTab = (label: string, question: string, values: Record<string, string>, saved: string, proposed?: string): Question => {
	const first = proposed ?? saved;
	const order = [first, ...Object.keys(values).filter((value) => value !== first)];
	return { label, closed: true, question, options: order.map((value) => values[value] + (value === saved ? " (current)" : value === proposed ? " (proposed)" : "")) };
};
/** The value behind a tab's answer; skipped, typed or unknown answers are none. */
const pickedFrom = (values: Record<string, string>, answer: Answers[number] | undefined) => {
	const text = answer && !answer.typed ? answer.answer.replace(MARK, "") : undefined;
	return Object.keys(values).find((value) => values[value] === text);
};

type Choices = { mode: Mode; assistance: Profile["assistance"]; checkpoint: Profile["checkpoint"] };
const TABS: { key: keyof Choices; label: string; question: string; values: Record<string, string> }[] = [
	{ key: "mode", label: "Mode", question: "Who writes the code?\nSubmit saves all choices for the next user message or task start. Switching to Learn or Coach stops model edits immediately.", values: MODES },
	{ key: "assistance", label: "Help level", question: "How much help should the model give while the user writes code?\nApplies to Learn and Coach; Delegate ignores it.", values: HELP },
	{ key: "checkpoint", label: "Model pauses", question: "When should the model pause?\nRequested work means the latest user message or selected task. Neither option starts another task. Pausing does not mark a task complete; the user reviews changes and marks completion.", values: CHECKPOINTS },
];

/** Three choice-only tabs, opening on the proposed value, else the saved value; a proposal's reason heads the first. */
export const profileQuestions = (current: Profile, proposed: Partial<Choices> = {}, reason?: string): Question[] =>
	TABS.map(({ key, label, question, values }, i) => closedTab(label, i === 0 && reason ? `The model proposes a change: ${reason}\n\n${question}` : question,
		values, key === "mode" ? modeOf(current) : current[key], proposed[key]));

/** Submit applies valid choices together; skipped, typed or unknown answers keep the saved value. Nothing picked cancels. */
export function profileFrom(current: Profile, answers: Answers): Profile | undefined {
	const [mode, assistance, checkpoint] = TABS.map(({ values }, i) => pickedFrom(values, answers[i]));
	if (!mode && !assistance && !checkpoint) return undefined;
	return { ...current, ...(mode && MODE_SETTINGS[mode as Mode]), ...(assistance && { assistance }), ...(checkpoint && { checkpoint }) } as Profile;
}

/** pair_profile: the model proposes changed fields with a reason; only the developer's Submit changes anything. The testing style is the developer's alone. */
export const profileParameters = Type.Object({
	mode: Type.Optional(Type.Union(Object.keys(MODES).map((mode) => Type.Literal(mode)))),
	assistance: Type.Optional(Type.Union(Object.keys(HELP).map((help) => Type.Literal(help)))),
	checkpoint: Type.Optional(Type.Union(Object.keys(CHECKPOINTS).map((when) => Type.Literal(when)))),
	reason: Type.String({ minLength: 1, maxLength: 200, description: "One line on why this change would help now" }),
}, { additionalProperties: false });
