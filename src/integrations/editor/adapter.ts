import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Static, TSchema } from "typebox";
import { Value } from "typebox/value";
import {
	bufferStateReplySchema, bufferStateSchema, clearSchema, handshakeReplySchema, handshakeRequestSchema,
	diffSchema, diffCloseSchema, openSchema, openLocationSchema, pairFocusSchema, projectPrepareSchema, projectCancelSchema, replySchema, showSchema, type BufferState, type Clear, type Range,
} from "./protocol.ts";
import { connectBridge } from "../../../protocol/bridge.ts";
import { isBufferPath } from "../../../protocol/paths.ts";
import { checkDiff, type Diff } from "../../../protocol/diff.ts";

/** TIMEOUT, in milliseconds, defaults to five seconds; 0 waits for as long as the editor takes. */
export type Send = (method: string, args: unknown, signal?: AbortSignal, timeout?: number) => Promise<unknown>;

export function bridgeConfigured(): boolean {
	return process.env.PI_PAIR_BRIDGE_ENDPOINT !== undefined || process.env.PI_PAIR_BRIDGE_TOKEN !== undefined;
}

export function expectedEditor(): boolean {
	return bridgeConfigured();
}

/** Launch environment only; a partial/invalid configuration still means an expected editor. */
export function bridgeTransport(ctx: ExtensionContext, signal: AbortSignal, onDisconnect: () => void): Send {
	const connection = connectBridge({
		endpoint: process.env.PI_PAIR_BRIDGE_ENDPOINT ?? "", token: process.env.PI_PAIR_BRIDGE_TOKEN ?? "",
		root: ctx.cwd, signal, onDisconnect,
	});
	return async (method, args, requestSignal, timeout) => (await connection).send(method, args, requestSignal, timeout);
}

function checked<S extends TSchema>(schema: S, value: unknown, message: string): Static<S> {
	if (!Value.Check(schema, value)) throw new Error(message);
	return value;
}

async function call(send: Send, method: string, args: unknown, signal?: AbortSignal, timeout?: number) {
	signal?.throwIfAborted();
	const reply = await send(method, args, signal, timeout);
	signal?.throwIfAborted(); // Do not record a late acknowledgement in a replacement session.
	if (Value.Check(replySchema, reply) && !reply.ok) throw new Error(`Editor ${method}: ${reply.error}`);
	return reply;
}

export async function handshake(send: Send, coreVersion: string, signal?: AbortSignal): Promise<{ capabilities: Set<string> }> {
	const args = checked(handshakeRequestSchema, { version: 1, coreVersion }, "Invalid editor handshake request.");
	const reply = checked(handshakeReplySchema, await call(send, "handshake", args, signal),
		"Invalid or incompatible editor handshake reply. Update the editor integration and restart Pi.");
	return { capabilities: new Set(reply.capabilities) };
}

export async function show(send: Send, ranges: Range[], signal?: AbortSignal): Promise<void> {
	checked(showSchema, { ranges }, "Invalid ranges: use at least one project-relative path and positive line numbers.");
	for (const range of ranges) {
		if (range.end_line < range.start_line) throw new Error("Range end_line must be >= start_line.");
	}
	checked(replySchema, await call(send, "show", { ranges }, signal), "Invalid editor show reply.");
}

/** Open the actual file without taking chat focus or discarding editor changes. */
export async function open(send: Send, path: string, signal?: AbortSignal): Promise<void> {
	checked(openSchema, { path }, "Invalid open path: use a project-relative file.");
	checked(replySchema, await call(send, "open", { path }, signal), "Invalid editor open reply.");
}

/** Explicit navigation from a card: focus the real editor at its current source range. */
export async function openLocation(send: Send, range: Range, signal?: AbortSignal): Promise<void> {
	checked(openLocationSchema, range, "Invalid source location: use a project-relative path and positive lines.");
	if (range.end_line < range.start_line) throw new Error("Range end_line must be >= start_line.");
	checked(replySchema, await call(send, "open_location", range, signal), "Invalid editor open_location reply.");
}

/** Enable the host's leader only while Pair navigation owns the keys; never move editor focus. */
export async function pairFocus(send: Send, navigation: boolean, signal?: AbortSignal): Promise<void> {
	const args = checked(pairFocusSchema, { navigation }, "Invalid Pair focus state.");
	checked(replySchema, await call(send, "pair_focus", args, signal), "Invalid editor Pair focus acknowledgement.");
}

/** Prepare a one-shot handoff in the connected editor; launch remains tied to the owning terminal's exit. */
export async function prepareProject(send: Send, id: string, directory: string, signal?: AbortSignal): Promise<void> {
	const args = checked(projectPrepareSchema, { id, directory }, "Invalid project handoff.");
	checked(replySchema, await call(send, "project_prepare", args, signal), "Invalid editor project handoff reply.");
}

/** Cancel only this handoff, leaving the current editor session running. */
export async function cancelProject(send: Send, id: string, signal?: AbortSignal): Promise<void> {
	const args = checked(projectCancelSchema, { id }, "Invalid project handoff cancellation.");
	checked(replySchema, await call(send, "project_cancel", args, signal), "Invalid editor project cancellation reply.");
}

/** Read-only snapshots; neither method approves, applies or rolls back a source change. */
export async function diff(send: Send, value: Diff, signal?: AbortSignal): Promise<void> {
	checked(diffSchema, checkDiff(value), "Invalid editor diff request.");
	checked(replySchema, await call(send, "diff", value, signal), "Invalid editor diff reply.");
}

export async function closeDiff(send: Send, id: string, signal?: AbortSignal): Promise<void> {
	const args = checked(diffCloseSchema, { id }, "Invalid editor diff_close id.");
	checked(replySchema, await call(send, "diff_close", args, signal), "Invalid editor diff_close reply.");
}

/** Whether each path is open and modified in the editor, in request order. */
export async function bufferState(send: Send, paths: string[], signal?: AbortSignal): Promise<BufferState[]> {
	checked(bufferStateSchema, { paths }, "Invalid buffer_state paths: use unique non-empty paths.");
	if (!paths.every((path) => isBufferPath(path))) throw new Error("Invalid buffer_state paths for this host.");
	const { buffers } = checked(bufferStateReplySchema, await call(send, "buffer_state", { paths }, signal),
		"The editor returned invalid buffer_state data; unsaved file changes could not be checked.");
	if (buffers.length !== paths.length || buffers.some((buffer, i) => buffer.path !== paths[i])) {
		throw new Error("The editor's buffer_state reply does not match the requested files; unsaved changes could not be checked.");
	}
	return buffers;
}

export async function clear(send: Send, selection: Clear, signal?: AbortSignal): Promise<void> {
	checked(clearSchema, selection, "Clear requires all: true.");
	checked(replySchema, await call(send, "clear", selection, signal), "Invalid editor clear reply.");
}
