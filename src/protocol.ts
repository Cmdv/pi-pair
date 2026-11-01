import { Type } from "typebox";
import wire from "../protocol/v2.schema.json" with { type: "json" };
import type { Diff } from "../protocol/diff.ts";
import type { Clear } from "../protocol/presentation.ts";
export type { Clear, Range } from "../protocol/presentation.ts";
export type BufferState = { path: string; open: boolean; modified: boolean };

// JSON is the shared contract; wrappers add types without duplicating its rules.
export const handshakeRequestSchema = Type.Unsafe<{ version: 2; coreVersion: string }>(wire.$defs.handshakeRequest);
export const handshakeReplySchema = Type.Unsafe<{ version: 2; editor: string; capabilities: string[] }>(wire.$defs.handshakeReply);
export const clearSchema = Type.Unsafe<Clear>(wire.$defs.clearRequest);
export const replySchema = Type.Unsafe<{ ok: true } | { ok: false; error: string }>(wire.$defs.reply);
const fields = wire.$defs.range.properties;
// Lifted $defs cannot resolve the document's $refs; use the canonical fields.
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
// Absolute paths report external targets; relative escapes remain forbidden.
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
