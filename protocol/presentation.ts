import { isProjectPath } from "./paths.ts";

export type Range = { path: string; start_line: number; end_line: number };
export type Clear = { all: true };

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const fields = (value: Record<string, unknown>, names: string[]) => Object.keys(value).length === names.length && names.every((name) => Object.hasOwn(value, name));

/** Dependency-free source validation; current document bounds are checked separately. */
export function checkRange(value: unknown): Range {
	if (!object(value) || !fields(value, ["path", "start_line", "end_line"])
		|| !isProjectPath(value.path) || !Number.isSafeInteger(value.start_line) || !Number.isSafeInteger(value.end_line)
		|| Number(value.start_line) < 1 || Number(value.end_line) < Number(value.start_line)) {
		throw new Error("Invalid presentation: use safe project paths and positive inclusive lines.");
	}
	return value as Range;
}

export function checkBatch(value: unknown): Range[] {
	if (!object(value) || !fields(value, ["ranges"]) || !Array.isArray(value.ranges) || !value.ranges.length) throw new Error("A presentation needs a nonempty batch.");
	return value.ranges.map(checkRange);
}

export function checkClear(value: unknown): Clear {
	if (object(value) && fields(value, ["all"]) && value.all === true) return value as Clear;
	throw new Error("Clear requires all: true.");
}
