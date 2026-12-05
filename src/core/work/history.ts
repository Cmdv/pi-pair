/** Pair's semantic history, not a Pi transcript or resumable execution state. Stored with its subject's work. */
import { Type, type Static } from "typebox";
import type { Work } from "./work.ts";
import { diffText, MAX_SIDE_BYTES } from "../../../protocol/diff.ts";
import { isProjectPath } from "../../../protocol/paths.ts";

/** Optional, contextual guidance only; never actions, authority or a reason for another model turn. */
export const nextStepsSchema = Type.Array(Type.String({ minLength: 1, maxLength: 300, pattern: "\\S" }), { minItems: 1, maxItems: 3,
	description: "Optional specific things the user can try next. Omit when app-written guidance is enough. Plain guidance, not status, buttons or commands to execute; use if/or for alternatives." });

/** A successful project-local file note. Earlier records may carry a bounded inline patch. */
const changeSchema = Type.Object({ tool: Type.Union([Type.Literal("edit"), Type.Literal("write")]),
	path: Type.String({ minLength: 1, maxLength: 4096 }), patch: Type.Optional(Type.String({ maxLength: MAX_SIDE_BYTES })),
}, { additionalProperties: false });
export type ChatChange = Static<typeof changeSchema>;
export const changeLabel = ({ tool, path }: ChatChange) => `${tool === "edit" ? "Edit" : "Write"} ${path}`;

export const reportStatusSchema = Type.Union([Type.Literal("implemented"), Type.Literal("reviewed"), Type.Literal("blocked")]);
export type ReportStatus = Static<typeof reportStatusSchema>;

export const historyEntrySchema = Type.Object({
	id: Type.String({ minLength: 1 }),
	time: Type.Number({ minimum: 0 }),
	channel: Type.Union([Type.Literal("work"), Type.Literal("learn"), Type.Literal("route")]),
	task: Type.Optional(Type.String({ pattern: "^[0-9]+$" })),
	/** The Work card (in the Work's cards) this entry left or is about. */
	workCard: Type.Optional(Type.String({ minLength: 1 })),
	/** Saved learning discussion/check association, never request authority. */
	step: Type.Optional(Type.String({ minLength: 1 })),
	check: Type.Optional(Type.String({ minLength: 1 })),
	/** Native Question submission or saved-source assessment, distinct from the check's identity. */
	attempt: Type.Optional(Type.String({ minLength: 1 })),
	/** The lesson card (Read card, question or code guidance) whose conversation this belongs to. */
	card: Type.Optional(Type.String({ minLength: 1 })),
	/** The lesson whose own conversation this belongs to (not one of its cards'): its stable id in the step. */
	lesson: Type.Optional(Type.String({ minLength: 1 })),
	kind: Type.Union([Type.Literal("message"), Type.Literal("card"), Type.Literal("question"), Type.Literal("answer"), Type.Literal("file-change")]),
	change: Type.Optional(changeSchema),
	who: Type.Union([Type.Literal("You"), Type.Literal("Model")]),
	text: Type.String(),
	/** A local UI action label, not a user demonstration or answer. */
	action: Type.Optional(Type.Literal(true)),
	/** Ungraded diagnostic question/answer, never an assessment result. */
	probe: Type.Optional(Type.Literal(true)),
	report: Type.Optional(Type.Object({
		status: reportStatusSchema,
		summary: Type.String(),
		checks: Type.Optional(Type.String()),
		/** Read-only, blocked and older completed reports omit this. */
		commitMessage: Type.Optional(Type.String({ minLength: 1, maxLength: 4000 })),
		changes: Type.Array(Type.Object({ path: Type.String(), why: Type.String() }, { additionalProperties: false })),
		nextSteps: Type.Optional(nextStepsSchema),
	}, { additionalProperties: false })),
}, { additionalProperties: false });
export type HistoryEntry = Static<typeof historyEntrySchema>;

/** File changes are display rows, never dialogue, handbacks, permission, or learner evidence. */
export function validHistoryChange(entry: HistoryEntry & { pathId?: string; evidenceIds?: string[] }): boolean {
	if (entry.kind !== "file-change") return entry.change === undefined;
	const change = entry.change;
	return !!change && entry.channel === "work" && entry.who === "Model" && entry.text === changeLabel(change)
		&& isProjectPath(change.path) && (change.patch === undefined || diffText(change.patch))
		&& !entry.action && !entry.probe && !entry.report && !entry.step && !entry.card && !entry.lesson && !entry.check && !entry.attempt && !entry.pathId && !entry.evidenceIds;
}

/** Delivery order is authoritative; timestamps are display data, not a sorting key. */
export function appendHistory(work: Work, entry: HistoryEntry): Work {
	if (work.history?.some((item) => item.id === entry.id || entry.kind === "card" && item.kind === "card" && item.workCard === entry.workCard) || entry.workCard && !work.cards[entry.workCard]) return work;
	return { ...work, history: [...work.history ?? [], entry] };
}
export const historyFor = (work: Work, channel: HistoryEntry["channel"], task?: string, card?: string) =>
	(work.history ?? []).filter((entry) => entry.channel === channel && entry.task === task && (!card || entry.workCard === card));

/** A new prompt/action supersedes suggestions immediately, even if its reply has no new suggestions.
 * Work projections already limit history to the owning context; task filtering also supports pure-engine callers. */
export function currentOutcome(work: Work, task: string | undefined, id: string): boolean {
	const history = (work.history ?? []).filter((entry) => entry.task === task), at = history.findIndex((entry) => entry.id === id);
	return at >= 0 && !history.slice(at + 1).some((entry) => entry.who === "You");
}
export function nextStepsAfter(work: Work, task: string | undefined, id: string, steps?: readonly string[]): readonly string[] | undefined {
	return steps?.length && currentOutcome(work, task, id) ? steps : undefined;
}

/** A blocked report warns until the next prompt, not until a separate acknowledgement.
 * Keep the report as history; following up neither resolves the obstacle nor grants authority. */
export function activeBlock(work: Work, task?: string): HistoryEntry | undefined {
	const history = historyFor(work, "work", task), at = history.findLastIndex((entry) => entry.kind === "message" && entry.who === "Model" && !entry.workCard && entry.report);
	const report = history[at];
	if (report?.report?.status !== "blocked") return;
	if (history.slice(at + 1).some((entry) => entry.who === "You" && !entry.action && !entry.workCard && !entry.probe)) return;
	return report;
}

/** Removing a thread does not remove the surrounding, unrelated discussion. */
export function dismissThread(work: Work, id: string): Work {
	const { [id]: _card, ...cards } = work.cards;
	return { ...work, cards, ...(work.history ? { history: work.history.filter((entry) => entry.workCard !== id) } : {}) };
}

