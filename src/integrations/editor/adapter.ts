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
import { editorProblem } from "./messages.ts";

/** TIMEOUT defaults to five seconds; 0 waits for as long as the editor takes. */
export type Send = ((method: string, args: unknown, signal?: AbortSignal, timeout?: number) => Promise<unknown>) & { editor?: string };
export function bridgeConfigured(): boolean { return process.env.PI_PAIR_BRIDGE_ENDPOINT !== undefined || process.env.PI_PAIR_BRIDGE_TOKEN !== undefined; }
export function expectedEditor(): boolean { return bridgeConfigured(); }

/** Launch environment only; a partial/invalid configuration still means an expected editor. */
export function bridgeTransport(ctx: ExtensionContext, signal: AbortSignal, onDisconnect: () => void): Send {
	const connection = connectBridge({ endpoint: process.env.PI_PAIR_BRIDGE_ENDPOINT ?? "", token: process.env.PI_PAIR_BRIDGE_TOKEN ?? "", root: ctx.cwd, signal, onDisconnect });
	return async (method, args, requestSignal, timeout) => (await connection).send(method, args, requestSignal, timeout);
}
function checked<S extends TSchema>(send: Send, schema: S, value: unknown, message: string): Static<S> {
	if (!Value.Check(schema, value)) throw new Error(editorProblem(send.editor, message));
	return value;
}
async function call(send: Send, method: string, args: unknown, signal?: AbortSignal, timeout?: number) {
	signal?.throwIfAborted();
	const reply = await send(method, args, signal, timeout);
	signal?.throwIfAborted(); // Never record a late acknowledgement in a replacement conversation.
	if (Value.Check(replySchema, reply) && !reply.ok) throw new Error(editorProblem(send.editor, `The action failed: ${reply.error}`));
	return reply;
}
export async function handshake(send: Send, coreVersion: string, signal?: AbortSignal): Promise<{ editor: string; capabilities: Set<string> }> {
	const args = checked(send, handshakeRequestSchema, { version: 1, coreVersion }, "The connection could not be set up. Update Pair and the editor integration.");
	const reply = checked(send, handshakeReplySchema, await call(send, "handshake", args, signal), "The editor integration is incompatible. Update Pair and the editor integration.");
	return { editor: reply.editor, capabilities: new Set(reply.capabilities) };
}
function location(send: Send, range: Range) {
	if (range.end_line < range.start_line) throw new Error(editorProblem(send.editor, "The source location ends before it starts. Choose the file location again."));
}
export async function show(send: Send, ranges: Range[], signal?: AbortSignal): Promise<void> {
	checked(send, showSchema, { ranges }, "The source locations are invalid. Choose an existing file and line.");
	for (const range of ranges) location(send, range);
	checked(send, replySchema, await call(send, "show", { ranges }, signal), "The editor could not show the source locations. Update the Pair integration.");
}
/** Open the actual file without taking chat focus or discarding editor changes. */
export async function open(send: Send, path: string, signal?: AbortSignal): Promise<void> {
	checked(send, openSchema, { path }, "The file location is invalid. Choose a file in the project.");
	checked(send, replySchema, await call(send, "open", { path }, signal), "The editor could not open the file. Update the Pair integration.");
}
/** Explicit navigation from a card: focus the real editor at its current source range. */
export async function openLocation(send: Send, range: Range, signal?: AbortSignal): Promise<void> {
	checked(send, openLocationSchema, range, "The source location is invalid. Choose an existing file and line."); location(send, range);
	checked(send, replySchema, await call(send, "open_location", range, signal), "The editor could not open the source location. Update the Pair integration.");
}
/** Enable the host's leader only while Pair navigation owns the keys; never move editor focus. */
export async function pairFocus(send: Send, navigation: boolean, signal?: AbortSignal): Promise<void> {
	const args = checked(send, pairFocusSchema, { navigation }, "Keyboard focus could not be changed. Try leaving and reopening Pair.");
	checked(send, replySchema, await call(send, "pair_focus", args, signal), "The editor could not change keyboard focus. Update the Pair integration.");
}
/** Prepare a one-shot handoff in the connected editor; launch stays tied to the owning terminal's exit. */
export async function prepareProject(send: Send, id: string, directory: string, signal?: AbortSignal): Promise<void> {
	const args = checked(send, projectPrepareSchema, { id, directory }, "The project could not be opened. Choose its folder again.");
	checked(send, replySchema, await call(send, "project_prepare", args, signal), "The editor could not open the project. Update the Pair integration.");
}
/** Cancel only this handoff, leaving the current editor conversation running. */
export async function cancelProject(send: Send, id: string, signal?: AbortSignal): Promise<void> {
	const args = checked(send, projectCancelSchema, { id }, "The project switch could not be cancelled. Restart Pair before trying again.");
	checked(send, replySchema, await call(send, "project_cancel", args, signal), "The editor could not cancel the project switch. Update the Pair integration.");
}
/** Read-only snapshots; neither method approves, applies or rolls back a source change. */
export async function diff(send: Send, value: Diff, signal?: AbortSignal): Promise<void> {
	try { checked(send, diffSchema, checkDiff(value), "The comparison could not be opened. Choose the file again."); }
	catch (error) { throw new Error(editorProblem(send.editor, (error as Error).message)); }
	checked(send, replySchema, await call(send, "diff", value, signal), "The editor could not show the comparison. Update the Pair integration.");
}
export async function closeDiff(send: Send, id: string, signal?: AbortSignal): Promise<void> {
	const args = checked(send, diffCloseSchema, { id }, "The comparison is still open. Close it in the editor.");
	checked(send, replySchema, await call(send, "diff_close", args, signal), "The editor could not close the comparison. Close it in the editor.");
}
/** Whether each file is open and modified in the editor, in request order. */
export async function bufferState(send: Send, paths: string[], signal?: AbortSignal): Promise<BufferState[]> {
	checked(send, bufferStateSchema, { paths }, "The file locations are invalid. Open the project and save the files, then try again.");
	if (!paths.every((path) => isBufferPath(path))) throw new Error(editorProblem(send.editor, "The file locations are invalid on this computer. Open the project and save the files, then try again."));
	const { buffers } = checked(send, bufferStateReplySchema, await call(send, "buffer_state", { paths }, signal), "Unsaved file changes could not be checked. Update the Pair integration.");
	if (buffers.length !== paths.length || buffers.some((buffer, i) => buffer.path !== paths[i])) throw new Error(editorProblem(send.editor, "The editor checked different files. Update the Pair integration before trying again."));
	return buffers;
}
export async function clear(send: Send, selection: Clear, signal?: AbortSignal): Promise<void> {
	checked(send, clearSchema, selection, "Source highlights could not be cleared. Try leaving and reopening Pair.");
	checked(send, replySchema, await call(send, "clear", selection, signal), "The editor could not clear source highlights. Update the Pair integration.");
}
