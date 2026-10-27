/** The authenticated code/focus connection to the developer's editor. Decisions stay in Pi. */
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { bridgeTransport, bufferState, expectedEditor, handshake, type Send } from "./adapter.ts";
import { landing } from "./permissions/path/target.ts";
import { checkReplyResult, type NoteReply, type ReplyResult } from "../protocol/replies.ts";

export type Connected = { send: Send; capabilities: Set<string>; signal: AbortSignal };

export class Editor {
	connection: Promise<Connected | undefined> = Promise.resolve(undefined);
	capabilities = new Set<string>();
	/** The editor shows code even while Pair is off. */
	whenOff = false;
	/** An editor was configured, so writes need its unsaved-buffer answers. Without one, the saved files are all there is. */
	expected = false;
	private abort?: AbortController;
	private cwd = process.cwd();

	reset() {
		this.abort?.abort();
		this.abort = undefined;
		this.connection = Promise.resolve(undefined);
		this.capabilities = new Set();
		this.whenOff = false;
	}

	/** Start connecting; never blocks Pi's startup. DISCONNECTED fires once if a working connection is lost. */
	connect(ctx: ExtensionContext, hooks: { version: string; receiveReply: (args: NoteReply, signal: AbortSignal) => Promise<ReplyResult>; disconnected: () => void; problem: (message: string) => void }) {
		this.reset();
		this.cwd = ctx.cwd;
		this.expected = expectedEditor();
		if (!this.expected) return;
		const controller = new AbortController();
		this.abort = controller;
		const send = bridgeTransport(ctx, controller.signal, () => {
			if (controller.signal.aborted) return;
			controller.abort();
			try { ctx.isIdle(); } catch { return; } // SDK disposal can retire the context without session_shutdown.
			this.capabilities = new Set();
			this.whenOff = false;
			hooks.disconnected();
		}, hooks.receiveReply);
		this.connection = handshake(send, hooks.version, controller.signal).then(async (reported) => {
			if (controller.signal.aborted) return undefined;
			this.capabilities = reported.capabilities;
			this.whenOff = reported.showWhenOff;
			if (this.capabilities.has("reply_enable")) {
				try {
					const enabled = checkReplyResult(await send("reply_enable", { version: 2 }, controller.signal));
					if (!enabled.ok) throw new Error(enabled.error);
				} catch (error) { if (!controller.signal.aborted) hooks.problem(`Editor note replies unavailable: ${(error as Error).message}`); }
			}
			return controller.signal.aborted ? undefined : { send, capabilities: this.capabilities, signal: controller.signal };
		}).catch((error) => {
			if (!controller.signal.aborted) hooks.problem(`Editor connection failed. Pair cannot safely edit files until the connection works. ${(error as Error).message}`);
			return undefined;
		});
	}

	/** The connection if it supports CAPABILITY; otherwise an error saying what to update. */
	async require(capability: string): Promise<Connected> {
		const pending = this.connection;
		const connected = await pending;
		if (pending !== this.connection || !connected || connected.signal.aborted || !connected.capabilities.has(capability)) {
			throw new Error(`The editor connection does not support ${capability}. Update or reconnect the editor integration.`);
		}
		return connected;
	}

	/** Whether each of PATHS has unsaved changes in the editor. Throws when an editor is expected but cannot say (no connection, no
	 * buffer_state, a timeout or a malformed reply). With no editor configured every file counts as saved. */
	async modified(paths: string[]): Promise<Record<string, boolean>> {
		const pending = this.connection, connected = await pending;
		if (pending !== this.connection || !connected || connected.signal.aborted) {
			if (this.expected) throw new Error("The editor connection is unavailable, so unsaved file changes cannot be checked. Reconnect the editor before retrying.");
			return Object.fromEntries(paths.map((path) => [path, false]));
		}
		if (!connected.capabilities.has("buffer_state")) throw new Error("The connected editor cannot report unsaved file changes. Update or reconnect the editor integration before retrying.");
		const targets = paths.map((path) => {
			const target = landing(this.cwd, path);
			if (!target) throw new Error("The file location is unavailable; unsaved buffers cannot be checked.");
			return target;
		});
		const state = await bufferState(connected.send, [...new Set(targets)], connected.signal);
		const modified = new Map(state.map((buffer) => [buffer.path, buffer.modified]));
		return Object.fromEntries(paths.map((path, i) => [path, modified.get(targets[i])!]));
	}

	/** The developer's own edits win: refuse while any of PATHS is modified in the editor, or when that cannot be checked. */
	async requireSaved(paths: string[], what: string) {
		let state: Record<string, boolean>;
		try { state = await this.modified(paths); } catch (error) { throw new Error(`${(error as Error).message} This operation did not save changes.`); }
		if (Object.values(state).some(Boolean)) throw new Error(`${what} has unsaved changes in the editor. The user must save them before retrying. This operation did not save changes.`);
	}
}
