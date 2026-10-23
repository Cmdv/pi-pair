/** The per-plan work file `<name>.work.json`: settings, selection, progress, notes, baselines and tracked-file facts.
 * Deliberately separate from the plan: saving it never changes a plan revision, so open dialogs and drafts stay valid. */
import { existsSync, readFileSync } from "node:fs";
import { Type, type Static } from "typebox";
import { Value } from "typebox/value";
import { writeAtomic } from "./atomic.ts";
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
	return value;
}

/** The saved work, or a fresh one (seeded with SEED, such as settings imported from an earlier profile) when none exists. */
export function readWork(file: string, seed?: Settings): Work {
	if (!existsSync(file)) return emptyWork(seed);
	try { return checkWork(JSON.parse(readFileSync(file, "utf8"))); }
	catch (error) { throw new Error(`${file}: ${error instanceof SyntaxError ? `not valid JSON: ${error.message}` : (error as Error).message}`); }
}
/** shortcut: last write wins between processes; there is no revision here by design. */
export function writeWork(file: string, work: Work): void {
	writeAtomic(file, `${JSON.stringify(checkWork(structuredClone(work)), null, 2)}\n`);
}
