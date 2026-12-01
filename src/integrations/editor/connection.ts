/** The authenticated code/focus connection to the developer's editor. Decisions stay in Pi. */
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { bridgeTransport, bufferState, expectedEditor, handshake, type Send } from "./adapter.ts";
import { landing } from "../../permissions/path/target.ts";
import { editorName, editorProblem } from "./messages.ts";

export type Connected = { send: Send; editor?: string; capabilities: Set<string>; signal: AbortSignal };

export class Editor {
	connection: Promise<Connected | undefined> = Promise.resolve(undefined);
	capabilities = new Set<string>();
	/** An editor was configured, so writes need its unsaved-buffer answers. Without one, the saved files are all there is. */
	expected = false;
	/** Retained after a disconnect so the recovery step still names the right editor. */
	editor?: string;
	private abort?: AbortController;
	private cwd = process.cwd();

	reset() {
		this.abort?.abort();
		this.abort = undefined;
		this.connection = Promise.resolve(undefined);
		this.capabilities = new Set();
		this.editor = undefined;
	}

	/** Start connecting; never blocks Pi's startup. DISCONNECTED fires once if a working connection is lost. */
	connect(ctx: ExtensionContext, hooks: { version: string; disconnected: () => void; problem: (message: string) => void }) {
		this.reset();
		this.cwd = ctx.cwd;
		this.expected = expectedEditor();
		if (!this.expected) return;
		const controller = new AbortController();
		this.abort = controller;
		const transport = bridgeTransport(ctx, controller.signal, () => {
			if (controller.signal.aborted) return;
			controller.abort();
			try { ctx.isIdle(); } catch { return; } // SDK disposal can retire the context without session_shutdown.
			this.capabilities = new Set();
			hooks.disconnected();
		});
		const send: Send = async (...args) => {
			try { return await transport(...args); }
			catch (error) { throw new Error(editorProblem(send.editor, (error as Error).message)); }
		};
		this.connection = handshake(send, hooks.version, controller.signal).then((reported) => {
			if (controller.signal.aborted) return undefined;
			this.editor = reported.editor; send.editor = reported.editor;
			this.capabilities = reported.capabilities;
			return { send, editor: reported.editor, capabilities: this.capabilities, signal: controller.signal };
		}).catch((error) => {
			if (!controller.signal.aborted) hooks.problem(editorProblem(this.editor, (error as Error).message));
			return undefined;
		});
	}

	disconnected(): string { return editorProblem(this.editor, "Disconnected; unsaved file changes cannot be checked."); }

	/** A display-only capability check. Actions still await and validate the actual connection. */
	unavailable(capability: string): string | undefined {
		if (this.capabilities.has(capability)) return undefined;
		const action = capability === "buffer_state" ? "confirm unsaved files before checking changes" : "open files";
		if (!this.expected) return `Connect your editor to ${action}. Start Pair from VS Code or Emacs, or use :Pair in Neovim with the Pair integration enabled.`;
		if (!this.capabilities.size) return editorProblem(this.editor, `Reconnect to ${action}.`);
		return editorProblem(this.editor, `Update the Pair integration to ${action}.`);
	}

	/** The connection if it supports CAPABILITY; otherwise an error saying what to update. */
	async require(capability: string): Promise<Connected> {
		const pending = this.connection;
		const connected = await pending;
		if (pending !== this.connection || !connected || connected.signal.aborted || !connected.capabilities.has(capability)) {
			throw new Error(this.unavailable(capability) ?? editorProblem(this.editor, "The connection changed; try the action again after reconnecting."));
		}
		return connected;
	}

	/** Whether each of PATHS has unsaved changes in the editor. Throws when an editor is expected but cannot say (no connection, no
	 * buffer_state, a timeout or a malformed reply). With no editor configured every file counts as saved. */
	async modified(paths: string[]): Promise<Record<string, boolean>> {
		const pending = this.connection, connected = await pending;
		if (pending !== this.connection || !connected || connected.signal.aborted) {
			if (this.expected) throw new Error(editorProblem(this.editor, "Unsaved file changes cannot be checked while disconnected."));
			return Object.fromEntries(paths.map((path) => [path, false]));
		}
		if (!connected.capabilities.has("buffer_state")) throw new Error(editorProblem(this.editor, "Unsaved file changes cannot be checked. Update the Pair integration."));
		const targets = paths.map((path) => {
			const target = landing(this.cwd, path);
			if (!target) throw new Error(`The file location is unavailable in ${editorName(this.editor)}. Open the project and save the file, then try again.`);
			return target;
		});
		let state: Awaited<ReturnType<typeof bufferState>>;
		try { state = await bufferState(connected.send, [...new Set(targets)], connected.signal); }
		catch (error) { throw new Error(editorProblem(this.editor, (error as Error).message)); }
		const modified = new Map(state.map((buffer) => [buffer.path, buffer.modified]));
		return Object.fromEntries(paths.map((path, i) => [path, modified.get(targets[i])!]));
	}

	/** The developer's own edits win: refuse while any of PATHS is modified in the editor, or when that cannot be checked. */
	async requireSaved(paths: string[], what: string) {
		let state: Record<string, boolean>;
		try { state = await this.modified(paths); } catch (error) { throw new Error((error as Error).message); }
		if (Object.values(state).some(Boolean)) throw new Error(`${what} has unsaved changes in ${editorName(this.editor)}. Save those files, then try again.`);
	}
}
