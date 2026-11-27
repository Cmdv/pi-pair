/** A plan's or a work's work.json: settings, the task left off, progress, cards, baselines and tracked-file facts.
 * Deliberately separate from plan.json: saving it never changes a plan revision, so a request's plan writes stay valid. */
import { Type, type Static } from "typebox";
import { Value } from "typebox/value";
import { historyEntrySchema, validHistoryChange } from "./history.ts";
import { cardIds, checkJourney, feedbackFor, journeySchema, lessonsOf, reasoningFor } from "../learning/lesson.ts";
import { checkCodeEvidence } from "../learning/code.ts";
import { checkCard, cardSchema } from "./cards.ts";
import { defaultSettings, settingsSchema, type Settings } from "./profile.ts";

const progress = Type.Object({
	started: Type.Optional(Type.Literal(true)),
	outcome: Type.Optional(Type.Union([Type.Literal("ready"), Type.Literal("interrupted")])), // How the last run ended; never "working".
}, { additionalProperties: false });
export const workSchema = Type.Object({
	version: Type.Literal(1),
	settings: settingsSchema,
	/** The user confirmed or changed the pairing style, so the first work request does not ask for it. */
	styleChosen: Type.Optional(Type.Literal(true)),
	/** Saved lesson setup; path/assessment state is separate from plan approval and work progress. */
	lesson: Type.Optional(Type.Object({ goal: Type.String({ minLength: 1 }), depth: Type.Union([Type.Literal("lesson"), Type.Literal("deep")]),
		paths: Type.Optional(Type.Record(Type.String({ pattern: "^[0-9]+$" }), journeySchema)),
	}, { additionalProperties: false })),
	selection: Type.Optional(Type.String({ pattern: "^[0-9]+$" })),
	progress: Type.Record(Type.String({ pattern: "^[0-9]+$" }), progress),
	/** User-completed tasks in this Work; never a model outcome or shared Plan field. */
	completedTasks: Type.Optional(Type.Array(Type.String({ pattern: "^[1-9][0-9]*$" }), { uniqueItems: true })),
	cards: Type.Record(Type.String(), cardSchema),
	/** Semantic Work/Learn dialogue; never an operational transcript. */
	history: Type.Optional(Type.Array(historyEntrySchema)),
	tracked: Type.Record(Type.String(), Type.Object({ mtimeMs: Type.Number(), size: Type.Integer({ minimum: 0 }) }, { additionalProperties: false })),
}, { additionalProperties: false });
export type Work = Static<typeof workSchema>;

export const emptyWork = (settings: Settings = defaultSettings()): Work => ({ version: 1, settings, progress: {}, cards: {}, tracked: {} });

/** Asked once before the first work request: a plan that already has started work was worked on in a style it kept. */
export const styleChosen = (work: Work) => work.styleChosen === true || Object.values(work.progress).some((task) => task.started);

export function checkWork(value: unknown): Work {
	if (!Value.Check(workSchema, value)) {
		const [first] = Value.Errors(workSchema, value);
		throw new Error(`Work state ${first?.instancePath || "/"} ${first?.message ?? "is invalid"}.`);
	}
	for (const [task, journey] of Object.entries(value.lesson?.paths ?? {})) {
		checkJourney(journey);
		const evidence = reasoningFor(value, task === "0" ? undefined : task);
		if (journey.evidence.some((id) => !evidence.some((entry) => entry.id === id))) throw new Error("Lesson path evidence must belong to this task's saved user reasoning.");
		for (const step of journey.steps) {
			const check = step.check; if (!check) continue;
			const history = (value.history ?? []).filter((entry) => entry.check === check.id && entry.task === (task === "0" ? undefined : task) && entry.step === step.id);
			const question = history.filter((entry) => entry.kind === "question" && entry.who === "Model"), answer = history.find((entry) => entry.id === `${check.id}:answer`), feedback = history.find((entry) => entry.id === `${check.id}:feedback`), continued = history.find((entry) => entry.id === `${check.id}:continue`);
			const selected = check.options.find((option) => option.id === check.attempt?.choice);
			const badQuestion = question.length !== 1 || question[0].text !== `${check.text}\n${check.options.map((option) => `- ${option.text}`).join("\n")}`;
			const badResult = check.attempt ? !selected || answer?.who !== "You" || answer.kind !== "answer" || answer.text !== `${check.text}\n→ ${selected.text}` || feedback?.who !== "Model" || feedback.kind !== "message" || feedback.text !== feedbackFor(check)
				|| (check.continued ? continued?.who !== "You" || !continued.action : !!continued) : !!answer || !!feedback || !!continued;
			if (badQuestion || badResult || history.length !== 1 + (check.attempt ? 2 : 0) + (check.continued ? 1 : 0)) throw new Error("Lesson question evidence is missing or inconsistent.");
		}
	}
	checkCodeEvidence(value);
	for (const [key, card] of Object.entries(value.cards)) checkCard(card, key);
	const ids = new Set<string>();
	for (const entry of value.history ?? []) {
		if (!validHistoryChange(entry)) throw new Error("Invalid saved chat file change.");
		if (ids.has(entry.id)) throw new Error("Duplicate Pair history id.");
		ids.add(entry.id);
		if (entry.kind === "card" && !entry.workCard || entry.workCard && (!value.cards[entry.workCard] || value.cards[entry.workCard].task !== entry.task)) throw new Error("Orphaned or incorrectly scoped Pair history card.");
		const step = entry.step ? value.lesson?.paths?.[entry.task ?? "0"]?.steps.find((step) => step.id === entry.step) : undefined;
		if (entry.card && (!step || !cardIds(step).includes(entry.card))) throw new Error("Orphaned lesson card history.");
		if (entry.lesson && (entry.card || !lessonsOf(step).some((lesson) => lesson.id === entry.lesson))) throw new Error("Orphaned lesson history.");
		if (entry.step && (entry.channel !== "learn" || !step) || entry.check && (!step || step.check?.id !== entry.check && !step.code?.attempts.some((attempt) => attempt.id === entry.check))) throw new Error("Orphaned or incorrectly scoped lesson history step/check.");
	}
	return value;
}
