/** A plan's or a work's work.json: settings, the task left off, progress, notes, baselines and tracked-file facts.
 * Deliberately separate from plan.json: saving it never changes a plan revision, so a request's plan writes stay valid. */
import { Type, type Static } from "typebox";
import { Value } from "typebox/value";
import { historyEntrySchema } from "./history.ts";
import { checkNote, noteSchema } from "./notes.ts";
import { defaultSettings, settingsSchema, type Settings } from "./settings.ts";

const progress = Type.Object({
	started: Type.Optional(Type.Literal(true)),
	outcome: Type.Optional(Type.Union([Type.Literal("paused"), Type.Literal("ready")])), // How the last run ended; never "working".
}, { additionalProperties: false });
export const workSchema = Type.Object({
	version: Type.Literal(1),
	settings: settingsSchema,
	/** The user confirmed or changed the pairing style, so the first work request does not ask for it. */
	styleChosen: Type.Optional(Type.Literal(true)),
	selection: Type.Optional(Type.String({ pattern: "^[0-9]+$" })),
	progress: Type.Record(Type.String({ pattern: "^[0-9]+$" }), progress),
	notes: Type.Record(Type.String(), noteSchema),
	/** Semantic Work/Learn dialogue; never an operational transcript. */
	history: Type.Optional(Type.Array(historyEntrySchema)),
	tracked: Type.Record(Type.String(), Type.Object({ mtimeMs: Type.Number(), size: Type.Integer({ minimum: 0 }) }, { additionalProperties: false })),
}, { additionalProperties: false });
export type Work = Static<typeof workSchema>;

export const emptyWork = (settings: Settings = defaultSettings()): Work => ({ version: 1, settings, progress: {}, notes: {}, tracked: {} });

/** Asked once before the first work request: a plan that already has started work was worked on in a style it kept. */
export const styleChosen = (work: Work) => work.styleChosen === true || Object.values(work.progress).some((task) => task.started);

export function checkWork(value: unknown): Work {
	if (!Value.Check(workSchema, value)) {
		const [first] = Value.Errors(workSchema, value);
		throw new Error(`Work state ${first?.instancePath || "/"} ${first?.message ?? "is invalid"}.`);
	}
	for (const [key, note] of Object.entries(value.notes)) checkNote(note, key);
	const ids = new Set<string>();
	for (const entry of value.history ?? []) {
		if (ids.has(entry.id)) throw new Error("Duplicate Pair history id.");
		ids.add(entry.id);
		if (entry.kind === "note" && !entry.note || entry.note && (!value.notes[entry.note] || value.notes[entry.note].task !== entry.task)) throw new Error("Orphaned or incorrectly scoped Pair history note.");
	}
	return value;
}
