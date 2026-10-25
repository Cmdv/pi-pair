import { checkRange } from "./presentation.ts";
import { notePlan } from "./notes.ts";

/** check_prompt: the open guidance of the note's request. done/undone: the user has (not) dealt with the note. */
export type NoteReply = { plan: string | null; note: string } & ({ phase: "prepare" }
	| { phase: "check" } | { phase: "check_prompt" } | { phase: "done" } | { phase: "undone" } | { phase: "dismiss" }
	| { phase: "submit"; token: string; text: string; context: { path: string; start_line: number; end_line: number; text: string; unsaved: boolean } });
export type ReplyResult = { ok: true; token?: string } | { ok: false; error: string };
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const fields = (value: Record<string, unknown>, names: string[]) => Object.keys(value).length === names.length && names.every((name) => Object.hasOwn(value, name));
const bounded = (value: unknown, limit: number): value is string => typeof value === "string" && Buffer.byteLength(value) <= limit && !value.includes("\0");

export function checkNoteReply(value: unknown): NoteReply {
	if (!object(value) || !bounded(value.note, 256) || !value.note || !notePlan(value.plan)) throw new Error("Invalid note action identity.");
	if (["prepare", "check", "check_prompt", "done", "undone", "dismiss"].includes(String(value.phase)) && fields(value, ["phase", "plan", "note"])) return value as NoteReply;
	if (value.phase !== "submit" || !fields(value, ["phase", "plan", "note", "token", "text", "context"]) || !bounded(value.token, 256) || !value.token
		|| !bounded(value.text, 16 * 1024) || !value.text.trim() || !object(value.context)
		|| !fields(value.context, ["path", "start_line", "end_line", "text", "unsaved"]) || !bounded(value.context.text, 64 * 1024) || typeof value.context.unsaved !== "boolean") throw new Error("Invalid note reply or context (16 KiB reply / 64 KiB range limit).");
	checkRange({ path: value.context.path, start_line: value.context.start_line, end_line: value.context.end_line });
	return value as NoteReply;
}
export function checkReplyResult(value: unknown): ReplyResult {
	if (object(value) && ((value.ok === true && (fields(value, ["ok"]) || (fields(value, ["ok", "token"]) && bounded(value.token, 256) && !!value.token)))
		|| (value.ok === false && fields(value, ["ok", "error"]) && bounded(value.error, 4096) && !!value.error))) return value as ReplyResult;
	throw new Error("Invalid note reply acknowledgement; delivery is not confirmed.");
}
