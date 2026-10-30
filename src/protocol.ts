import { Type } from "typebox";
import wire from "../protocol/v2.schema.json" with { type: "json" };
import type { Answers, Question } from "./ask.ts";
import type { Diff } from "../protocol/diff.ts";

import type { Annotation, Clear } from "../protocol/presentation.ts";
export type { Annotation, Clear, Range } from "../protocol/presentation.ts";
export type RangeInput = {
	path: string;
	start_line: number;
	end_line?: number;
	note?: string;
};
export type BufferState = { path: string; open: boolean; modified: boolean };

// JSON is the shared contract; these wrappers supply TypeScript types without
// copying validation rules into a second implementation.
export const handshakeRequestSchema = Type.Unsafe<{ version: 2; coreVersion: string }>(wire.$defs.handshakeRequest);
export const handshakeReplySchema = Type.Unsafe<{ version: 2; editor: string; capabilities: string[]; showWhenOff?: boolean }>(wire.$defs.handshakeReply);
export const annotationSchema = Type.Unsafe<Annotation>(wire.$defs.annotateRequest);
export const presentSchema = Type.Object({ annotations: Type.Array(annotationSchema, { minItems: 1 }) }, { additionalProperties: false });
export const clearSchema = Type.Unsafe<Clear>(wire.$defs.clearRequest);
export const replySchema = Type.Unsafe<{ ok: true } | { ok: false; error: string }>(wire.$defs.reply);
export const askRequestSchema = Type.Unsafe<{ questions: Question[]; title?: string }>(wire.$defs.askRequest);
export const askReplySchema = Type.Unsafe<{ ok: true; answers: Answers }>(wire.$defs.askReply);

const fields = wire.$defs.annotateRequest.properties;
// The JSON's $refs don't resolve once a $defs entry is lifted out, so restate them.
export const showSchema = Type.Object({
	ranges: Type.Array(Type.Object({
		path: Type.Unsafe<string>(fields.path),
		start_line: Type.Unsafe<number>(fields.start_line),
		end_line: Type.Unsafe<number>(fields.end_line),
	}, { additionalProperties: false }), { minItems: 1 }),
}, { additionalProperties: false });

export const openSchema = Type.Object({ path: Type.Unsafe<string>(fields.path) }, { additionalProperties: false });
export const openLocationSchema = showSchema.properties.ranges.items;
export const pairFocusSchema = Type.Unsafe<{ navigation: boolean }>(wire.$defs.pairFocusRequest);
// buffer_state only reports open/modified, so a path is project-relative (inside the project) or absolute
// (a target outside the project, which has no project-relative form). A relative escape is still refused.
export const bufferStateSchema = Type.Object({
	paths: Type.Array(Type.Union([Type.Unsafe<string>(fields.path), Type.Unsafe<string>(wire.$defs.bufferStateRequest.properties.paths.items.anyOf[1])]),
		{ minItems: 1, uniqueItems: true }),
}, { additionalProperties: false });
export const bufferStateReplySchema = Type.Unsafe<{ ok: true; buffers: BufferState[] }>(wire.$defs.bufferStateReply);
export const diffSchema = Type.Unsafe<Diff>({
	...wire.$defs.diffRequest,
	properties: { ...wire.$defs.diffRequest.properties, files: { ...wire.$defs.diffRequest.properties.files, items: wire.$defs.diffFile } },
});
export const diffCloseSchema = Type.Unsafe<{ id: string }>(wire.$defs.diffCloseRequest);

export const showCodeParameters = Type.Object({
	mode: Type.Union([Type.Literal("show"), Type.Literal("annotate")], {
		description: "show: highlight ranges only, no notes; they clear on Escape or the next show.  " +
			"annotate: every range has a note, kept until the user dismisses it.",
	}),
	ranges: Type.Array(Type.Object({
		path: Type.Unsafe<string>({ ...fields.path, description: "Project-relative path with / separators; no . or .. components." }),
		start_line: Type.Unsafe<number>(fields.start_line),
		end_line: Type.Optional(Type.Unsafe<number>({ ...fields.end_line, description: "Inclusive; defaults to start_line." })),
		note: Type.Optional(Type.Unsafe<string>({ ...fields.note, description: "Plain-text note.  Required in annotate mode; not allowed in show mode." })),
	}, { additionalProperties: false }), { minItems: 1, description: "The editor opens the first range; annotate's n/p navigation cycles through all." }),
}, { additionalProperties: false });
