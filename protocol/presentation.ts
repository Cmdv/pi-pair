import { isProjectPath } from "./paths.ts";

export type Range = { path: string; start_line: number; end_line: number };
export type Annotation = Range & { id: string; note: string; kind: "note" };
export type Clear = { ids: string[] } | { all: true };

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const fields = (value: Record<string, unknown>, names: string[]) => Object.keys(value).length === names.length && names.every((name) => Object.hasOwn(value, name));
const text = (value: unknown): value is string => typeof value === "string" && value.length > 0;

/** Dependency-free editor validation of the existing v1 shapes; document bounds are checked separately. */
export function checkRange(value: unknown, note: true): Annotation;
export function checkRange(value: unknown, note?: false): Range;
export function checkRange(value: unknown, note = false): Range | Annotation {
	if (!object(value) || !fields(value, note ? ["id", "path", "start_line", "end_line", "note", "kind"] : ["path", "start_line", "end_line"])
		|| !isProjectPath(value.path) || !Number.isSafeInteger(value.start_line) || !Number.isSafeInteger(value.end_line)
		|| Number(value.start_line) < 1 || Number(value.end_line) < Number(value.start_line)
		|| (note && (!text(value.id) || typeof value.note !== "string" || !/\S/.test(value.note) || value.kind !== "note"))) {
		throw new Error("Invalid presentation: use safe project paths, positive inclusive lines and, for notes, an id and nonblank plain text.");
	}
	return value as Annotation | Range;
}

export function checkBatch(value: unknown, key: "annotations"): Annotation[];
export function checkBatch(value: unknown, key: "ranges"): Range[];
export function checkBatch(value: unknown, key: "annotations" | "ranges"): (Range | Annotation)[] {
	if (!object(value) || !fields(value, [key]) || !Array.isArray(value[key]) || !value[key].length) throw new Error("A presentation needs a nonempty batch.");
	return value[key].map((entry: unknown) => key === "annotations" ? checkRange(entry, true) : checkRange(entry));
}

export function checkClear(value: unknown): Clear {
	if (object(value) && ((fields(value, ["all"]) && value.all === true) || (fields(value, ["ids"]) && Array.isArray(value.ids)
		&& value.ids.length > 0 && value.ids.every(text) && new Set(value.ids).size === value.ids.length))) return value as Clear;
	throw new Error("Clear requires all: true or unique nonempty ids.");
}
