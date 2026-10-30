/** Notes on code: guidance (asks the user to change code; Check my changes compares against it), explanations, and the model's changes.
 * A note's id is its identity: updates keep it, other notes and the comparison baselines.
 * Notes locate context; their lines are not authoritative current positions. */
import { randomUUID } from "node:crypto";
import { isUtf8 } from "node:buffer";
import { Type, type Static } from "typebox";
import { sha256 } from "./hash.ts";
import { isProjectPath } from "../../protocol/paths.ts";
import type { Snapshot } from "./precheck.ts";

export const chunkSchema = Type.Object({
	path: Type.String(),
	start_line: Type.Integer({ minimum: 1 }),
	end_line: Type.Integer({ minimum: 1 }),
	text: Type.Optional(Type.String({ maxLength: 65536 })),
	unavailable: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
}, { additionalProperties: false });
export type Chunk = Static<typeof chunkSchema>;

const revisionSchema = Type.Object({
	text: Type.String(), path: Type.String(), start_line: Type.Integer({ minimum: 1 }), end_line: Type.Integer({ minimum: 1 }),
	time: Type.Number({ minimum: 0 }), code: chunkSchema,
}, { additionalProperties: false });
export const noteSchema = Type.Object({
	id: Type.String({ minLength: 1, maxLength: 256 }),
	kind: Type.Union([Type.Literal("guidance"), Type.Literal("explain"), Type.Literal("change")]),
	task: Type.Optional(Type.String({ pattern: "^[0-9]+$" })),
	/** The request that left the note: its place in the order of requests, and what the user asked. Absent on notes saved before groups. */
	group: Type.Optional(Type.Integer({ minimum: 1 })),
	prompt: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
	/** The user has dealt with it. Done notes stay listed and out of the default Check. */
	done: Type.Optional(Type.Literal(true)),
	path: Type.String(),
	start_line: Type.Integer({ minimum: 1 }),
	end_line: Type.Integer({ minimum: 1 }),
	text: Type.String(),
	/** The original saved code, never replaced by later replies or file changes. */
	code: chunkSchema,
	/** Explanations and evidence as they were saved; never overwrite the original code. */
	revisions: Type.Optional(Type.Array(revisionSchema, { minItems: 1 })),
	files: Type.Optional(Type.Array(Type.String(), { uniqueItems: true })),
	/** Guidance only: the digest of each relevant file as last given to the model (null: the file did not exist). */
	baselines: Type.Optional(Type.Record(Type.String(), Type.Union([Type.String(), Type.Null()]))),
}, { additionalProperties: false });
export type Note = Static<typeof noteSchema>;
export type Notes = Record<string, Note>;

export function checkNote(note: Note, key = note.id): Note {
	if (key !== note.id) throw new Error(`Note ${key} is stored under another id.`);
	if (!isProjectPath(note.path) || note.end_line < note.start_line) throw new Error("A note needs a project path and positive inclusive lines.");
	if (!note.text.trim()) throw new Error("A note needs text.");
	if (note.kind !== "guidance" && note.baselines) throw new Error("Only guidance notes carry comparison baselines.");
	if (note.files && !note.files.every(isProjectPath)) throw new Error("Guidance files must use project paths.");
	if (note.baselines && !Object.keys(note.baselines).every((path) => isProjectPath(path))) throw new Error("Baselines must use project paths.");
	checkChunk(note.code);
	for (const revision of note.revisions ?? []) {
		if (!isProjectPath(revision.path) || revision.end_line < revision.start_line || !revision.text.trim()) throw new Error("Invalid note revision.");
		checkChunk(revision.code);
	}
	return note;
}

export function addNote(notes: Notes, input: Omit<Note, "id"> & { id?: string }): { notes: Notes; note: Note } {
	const note = checkNote({ ...input, id: input.id ?? randomUUID() });
	if (notes[note.id]) throw new Error(`Note ${note.id} already exists; update it instead.`);
	return { notes: { ...notes, [note.id]: note }, note };
}
/** Revise what the model says and where; identity, kind, task and baselines stay. */
export function updateNote(notes: Notes, id: string, changes: Partial<Pick<Note, "text" | "path" | "start_line" | "end_line">>, evidence?: Chunk): Notes {
	const note = notes[id];
	if (!note) throw new Error(`There is no note ${id}.`);
	const next = checkNote({ ...note, ...changes });
	const revision = (value: Note, code: Chunk) => ({ text: value.text, path: value.path, start_line: value.start_line, end_line: value.end_line, code, time: Date.now() });
	const previous = note.revisions ?? [revision(note, note.code)], latest = previous.at(-1)!;
	const saved = revision(next, evidence ?? latest.code);
	const same = latest.text === saved.text && latest.path === saved.path && latest.start_line === saved.start_line && latest.end_line === saved.end_line && JSON.stringify(latest.code) === JSON.stringify(saved.code);
	return { ...notes, [id]: checkNote({ ...next, revisions: same ? previous : [...previous, saved] }) };
}
export function setDone(notes: Notes, id: string, done: boolean): Notes {
	const note = notes[id];
	if (!note) throw new Error(`There is no note ${id}.`);
	const { done: _done, ...rest } = note;
	return { ...notes, [id]: done ? { ...rest, done: true } : rest };
}
export function checkChunk(chunk: Chunk): Chunk {
	if (!isProjectPath(chunk.path) || chunk.start_line < 1 || chunk.end_line < chunk.start_line || (chunk.text === undefined) === (chunk.unavailable === undefined)) throw new Error("A code chunk needs a project path, inclusive lines and either saved text or an unavailable reason.");
	return chunk;
}
/** Capture only bytes the model already read or wrote, never newer or unapproved source. */
export function codeChunk({ path, start_line, end_line }: Pick<Note, "path" | "start_line" | "end_line">, bytes: Buffer | null, known?: string): Chunk {
	const at = { path, start_line, end_line };
	const unavailable = !known ? "This code was not read or written in this request." : !bytes ? "The file is unavailable." : sha256(bytes) !== known ? "The file changed since the model read or wrote it." : !isUtf8(bytes) || bytes.includes(0) ? "This is not a UTF-8 source text file." : undefined;
	if (unavailable) return { ...at, unavailable };
	const lines = bytes!.toString("utf8").split("\n");
	if (at.end_line > lines.length) return { ...at, unavailable: "The highlighted lines are outside the saved file." };
	const text = lines.slice(at.start_line - 1, at.end_line).join("\n");
	return Buffer.byteLength(text, "utf8") > 65536 ? { ...at, unavailable: "This code chunk exceeds 64 KiB." } : { ...at, text };
}
/** What a request is called in the notes list: the start of its first line. */
export function promptLabel(text: string, max = 80) {
	const line = text.trim().split("\n")[0].replace(/\s+/g, " ") || "Request";
	return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}
export const nextGroup = (notes: Notes) => Math.max(0, ...Object.values(notes).map((note) => note.group ?? 0)) + 1;
/** Guidance a Check covers: not done, in GROUP, or by default in the latest request that left any. */
export function openGuidance(notes: Note[], group?: number): Note[] {
	const open = notes.filter((note) => note.kind === "guidance" && !note.done);
	const chosen = group ?? Math.max(0, ...open.map((note) => note.group ?? 0));
	return open.filter((note) => (note.group ?? 0) === chosen);
}
export function removeNote(notes: Notes, id: string): Notes {
	const { [id]: _removed, ...rest } = notes;
	return rest;
}
/** Files whose saved state matters to a Check on this note: its own and any others recorded for the guidance. */
export const relevantFiles = (note: Note) => [...new Set([note.path, ...(note.files ?? []), ...Object.keys(note.baselines ?? {})])];
/** After a completed assessment: each assessed file's baseline becomes the version assessed, not anything newer. */
export function advanceBaselines(notes: Notes, id: string, snapshot: Snapshot): Notes {
	const note = notes[id];
	if (!note || note.kind !== "guidance") throw new Error(`There is no guidance note ${id}.`);
	const baselines = { ...note.baselines, ...Object.fromEntries(Object.entries(snapshot).map(([path, file]) => [path, file.digest])) };
	return { ...notes, [id]: { ...note, baselines } };
}
