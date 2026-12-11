/** Saved-source check data shared by lesson Tries and code guidance. No record grants check or editor authority. */
import { Type, type Static } from "typebox";
import { Value } from "typebox/value";
import { isProjectPath } from "../../../protocol/paths.ts";
import { sha256 } from "../files/hash.ts";
import { nextStepsSchema } from "../work/history.ts";
import type { Snapshot } from "./precheck.ts";

const strict = { additionalProperties: false } as const;
const id = Type.String({ minLength: 1, pattern: "\\S" });
const digest = Type.String({ pattern: "^[a-f0-9]{64}$" });
export const startTreeSchema = Type.Optional(Type.String({ pattern: "^(?:[a-f0-9]{40}|[a-f0-9]{64})$" }));
export const sourceSnapshotSchema = Type.Record(Type.String(), Type.Object({
	digest: Type.Union([digest, Type.Null()]), text: Type.Union([Type.String(), Type.Null()]),
}, strict));
export const sourceCheckSchema = Type.Object({
	id, card: id,
	/** Private answer key; never part of the reader projection. */
	expect: Type.Array(Type.String({ minLength: 1, maxLength: 300 }), { minItems: 1, maxItems: 12 }),
	start: Type.Optional(Type.Record(Type.String(), Type.Union([digest, Type.Null()]))), startTree: startTreeSchema,
	attempts: Type.Array(Type.Object({
		id, guidance: digest, snapshot: sourceSnapshotSchema,
		/** Explicitly attached by the learner; not command execution or tool-verified output. */
		reported: Type.Optional(Type.String({ minLength: 1, maxLength: 16000 })),
		state: Type.Union([Type.Literal("checking"), Type.Literal("failed"), Type.Literal("passed"), Type.Literal("cancelled")]),
		result: Type.Optional(Type.Object({ passed: Type.Boolean(), feedback: Type.String({ minLength: 1, maxLength: 16000 }), nextSteps: Type.Optional(nextStepsSchema) }, strict)),
		/** Only settled outcomes have canonical evidence. */
		evidence: Type.Array(id, { uniqueItems: true }),
	}, strict)),
}, strict);
export type SourceCheck = Static<typeof sourceCheckSchema>;

/** Verify exactly the saved bytes, including creations/deletions, without reading current files. */
export function validSourceSnapshot(snapshot: Snapshot): boolean {
	return Object.keys(snapshot).length > 0 && Object.entries(snapshot).every(([path, source]) => isProjectPath(path)
		&& (source.text === null ? source.digest === null : sha256(source.text) === source.digest));
}
export function checkSourceCheck(check: SourceCheck): void {
	if (!Value.Check(sourceCheckSchema, check)) throw new Error("Invalid source check data.");
	if (check.expect.some((line) => !line.trim()) || Object.keys(check.start ?? {}).some((path) => !isProjectPath(path))) throw new Error("Invalid source check key or baseline.");
	const ids = new Set<string>();
	for (const [index, attempt] of check.attempts.entries()) {
		const settled = attempt.state === "passed" || attempt.state === "failed";
		if (ids.has(attempt.id) || !validSourceSnapshot(attempt.snapshot) || attempt.reported !== undefined && !attempt.reported.trim()
			|| attempt.state === "checking" && index !== check.attempts.length - 1
			|| settled && (!attempt.result || attempt.result.passed !== (attempt.state === "passed"))
			|| settled !== (attempt.evidence.length > 0)
			|| attempt.result && (!attempt.result.feedback.trim() || attempt.result.passed && attempt.result.nextSteps)) throw new Error("Invalid source check attempt.");
		ids.add(attempt.id);
	}
}
