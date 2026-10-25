/** Protocol v2 notes: durable identity and plan ownership, never file contents or comparison baselines. */
import type { Note } from "../src/core/notes.ts";
import { checkRange } from "./presentation.ts";

/** GROUP orders the requests that left notes (0: notes saved before groups); PROMPT is what that request was called. */
export type NoteUpsert = { plan: string | null; note: Omit<Note, "baselines" | "files" | "group" | "prompt" | "done"> & { group: number; prompt: string; done: boolean } };
export type NoteStatus = { plan: string | null; id: string; warning: string };
export type NoteRemove = { plan: string | null; ids: string[] };
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
export const notePlan = (value: unknown): value is string | null => value === null || typeof value === "string" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
const fields = (value: Record<string, unknown>, required: string[], optional: string[] = []) => required.every((key) => Object.hasOwn(value, key)) && Object.keys(value).every((key) => [...required, ...optional].includes(key));

export function checkUpsert(value: unknown): NoteUpsert {
	if (!object(value) || !fields(value, ["plan", "note"]) || !notePlan(value.plan) || !object(value.note)) throw new Error("Invalid note upsert.");
	const note = value.note;
	if (!fields(note, ["id", "kind", "path", "start_line", "end_line", "text", "group", "prompt", "done"], ["task"]) || !["guidance", "explain", "change"].includes(String(note.kind))
		|| typeof note.id !== "string" || !note.id || note.id.length > 256 || typeof note.text !== "string" || !note.text.trim()
		|| !Number.isSafeInteger(note.group) || Number(note.group) < 0 || typeof note.prompt !== "string" || !note.prompt.trim() || note.prompt.length > 256 || typeof note.done !== "boolean"
		|| note.task !== undefined && (typeof note.task !== "string" || !/^[0-9]+$/.test(note.task))) throw new Error("Invalid note.");
	checkRange({ path: note.path, start_line: note.start_line, end_line: note.end_line });
	return value as NoteUpsert;
}
export function checkStatus(value: unknown): NoteStatus {
	if (!object(value) || !fields(value, ["plan", "id", "warning"]) || !notePlan(value.plan) || typeof value.id !== "string" || !value.id || value.id.length > 256
		|| typeof value.warning !== "string" || value.warning.length > 4096) throw new Error("Invalid note status.");
	return value as NoteStatus;
}
export function checkRemove(value: unknown): NoteRemove {
	if (!object(value) || !fields(value, ["plan", "ids"]) || !notePlan(value.plan) || !Array.isArray(value.ids) || !value.ids.length
		|| !value.ids.every((id) => typeof id === "string" && !!id && id.length <= 256) || new Set(value.ids).size !== value.ids.length) throw new Error("Invalid note removal.");
	return value as NoteRemove;
}
export const publicNote = (plan: string | undefined, { baselines: _baselines, files: _files, group, prompt, done, ...note }: Note): NoteUpsert =>
	({ plan: plan ?? null, note: { ...note, group: group ?? 0, prompt: prompt ?? "Earlier notes", done: done === true } });
