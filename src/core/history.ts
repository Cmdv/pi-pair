/** Pair's semantic history, not a Pi transcript or resumable execution state. Stored with its subject's work. */
import { Type, type Static } from "typebox";
import type { Work } from "./work.ts";

export const historyEntrySchema = Type.Object({
	id: Type.String({ minLength: 1 }),
	time: Type.Number({ minimum: 0 }),
	channel: Type.Union([Type.Literal("work"), Type.Literal("learn")]),
	task: Type.Optional(Type.String({ pattern: "^[0-9]+$" })),
	note: Type.Optional(Type.String({ minLength: 1 })),
	/** Saved learning discussion/check association, never request authority. */
	step: Type.Optional(Type.String({ minLength: 1 })),
	check: Type.Optional(Type.String({ minLength: 1 })),
	/** The lesson card (note, question or code guidance) whose conversation this belongs to. */
	card: Type.Optional(Type.String({ minLength: 1 })),
	kind: Type.Union([Type.Literal("message"), Type.Literal("note"), Type.Literal("question"), Type.Literal("answer")]),
	who: Type.Union([Type.Literal("You"), Type.Literal("Model")]),
	text: Type.String(),
	/** A local UI action label, not a user demonstration or answer. */
	action: Type.Optional(Type.Literal(true)),
	/** Ungraded diagnostic question/answer, never an assessment result. */
	probe: Type.Optional(Type.Literal(true)),
	report: Type.Optional(Type.Object({
		status: Type.Union([Type.Literal("implemented"), Type.Literal("blocked")]),
		summary: Type.String(),
		checks: Type.Optional(Type.String()),
		/** Blocked reports and older completed reports omit this. */
		commitMessage: Type.Optional(Type.String({ minLength: 1, maxLength: 4000 })),
		changes: Type.Array(Type.Object({ path: Type.String(), why: Type.String() }, { additionalProperties: false })),
	}, { additionalProperties: false })),
}, { additionalProperties: false });
export type HistoryEntry = Static<typeof historyEntrySchema>;

/** Delivery order is authoritative; timestamps are display data, not a sorting key. */
export function appendHistory(work: Work, entry: HistoryEntry): Work {
	if (work.history?.some((item) => item.id === entry.id || entry.kind === "note" && item.kind === "note" && item.note === entry.note) || entry.note && !work.notes[entry.note]) return work;
	return { ...work, history: [...work.history ?? [], entry] };
}
export const historyFor = (work: Work, channel: HistoryEntry["channel"], task?: string, note?: string) =>
	(work.history ?? []).filter((entry) => entry.channel === channel && entry.task === task && (!note || entry.note === note));

/** Removing a thread does not remove the surrounding, unrelated discussion. */
export function dismissThread(work: Work, id: string): Work {
	const { [id]: _note, ...notes } = work.notes;
	return { ...work, notes, ...(work.history ? { history: work.history.filter((entry) => entry.note !== id) } : {}) };
}

/** Plain data only. These historical statements grant no tool, file or approval authority. */
export function continuation(work: Work, channel: HistoryEntry["channel"], task?: string): string {
	const entries = historyFor(work, channel, task);
	const notes = Object.values(work.notes).filter((note) => note.task === task);
	if (!entries.length && !notes.length) return "";
	return JSON.stringify({ dialogue: entries, notes: notes.map(({ id, kind, text, done, code, revisions }) => ({ id, kind, text, done: !!done, originalCode: code, revisions })) });
}
