import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { realpathSync, statSync } from "node:fs";
import { createConnection, createServer, type Socket } from "node:net";
import { isAbsolute, relative, sep } from "node:path";
import { checkNoteReply, checkReplyResult, type NoteReply, type ReplyResult } from "./replies.ts";

export const MAX_FRAME_BYTES = 1024 * 1024;
const LIMIT = 32;
const TIMEOUT = 5000;
export type BridgeSend = (method: string, args: unknown, signal?: AbortSignal, timeout?: number) => Promise<unknown>;
export type Owner = { id: string; root: string; signal: AbortSignal };
export type BridgeMethod = (args: unknown, owner: Owner) => Promise<unknown>;
const METHODS = new Set(["show", "annotate", "present", "clear", "open", "open_location", "buffer_state", "diff", "diff_close", "note_upsert", "note_status", "note_remove", "notes_show", "pair_focus"]);
const sessionId = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9-]{36}$/.test(value);
const requestId = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const keys = (value: Record<string, unknown>, names: string[]) => Object.keys(value).length === names.length && names.every((name) => Object.hasOwn(value, name));
const failure = (error: string) => ({ ok: false, error });

/** No terminal I/O. The byte limit is enforced before decoding or waiting for a body. */
function channel(socket: Socket, receive: (message: Record<string, unknown>) => void, closed: () => void) {
	let buffer = Buffer.alloc(0);
	let ended = false;
	const dispose = () => {
		if (ended) return;
		ended = true;
		socket.destroy();
		closed();
	};
	socket.on("error", dispose).on("end", dispose).on("close", dispose);
	socket.on("data", (chunk: Buffer) => {
		if (ended) return;
		buffer = Buffer.concat([buffer, chunk]);
		try {
			while (!ended && buffer.length >= 4) {
				const size = buffer.readUInt32BE(0);
				if (!size || size > MAX_FRAME_BYTES) return dispose();
				if (buffer.length < size + 4) return;
				const message: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(4, size + 4)));
				buffer = buffer.subarray(size + 4);
				if (!object(message)) return dispose();
				receive(message);
			}
		} catch { dispose(); }
	});
	const send = (message: object) => {
		if (ended) throw new Error("Bridge connection closed.");
		const body = Buffer.from(JSON.stringify(message));
		if (body.length > MAX_FRAME_BYTES) throw new Error("Bridge payload exceeds 1 MiB.");
		if (socket.writableLength > MAX_FRAME_BYTES * 2) { dispose(); throw new Error("Bridge output limit exceeded."); }
		const header = Buffer.alloc(4); header.writeUInt32BE(body.length);
		socket.write(Buffer.concat([header, body]));
	};
	return { send, dispose };
}

export async function connectBridge(options: { endpoint: string; token: string; root: string; signal?: AbortSignal; onDisconnect?: () => void; onNoteReply?: (args: NoteReply, signal: AbortSignal) => Promise<ReplyResult> | ReplyResult }): Promise<{ send: BridgeSend; dispose: () => void }> {
	const match = /^127\.0\.0\.1:([1-9]\d{0,4})$/.exec(options.endpoint);
	if (!match || Number(match[1]) > 65535) throw new Error("Invalid loopback bridge endpoint.");
	if (!/^[a-f0-9]{64}$/.test(options.token)) throw new Error("Invalid bridge authentication configuration.");
	options.signal?.throwIfAborted();
	const root = realpathSync.native(options.root);
	const session = randomUUID();
	const socket = createConnection({ host: "127.0.0.1", port: Number(match[1]) });
	let ready = false, ended = false, next = 0, lastReply = 0;
	const reverse = new Set<AbortController>();
	const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void; cleanup: () => void }>();
	let accept!: () => void, reject!: (error: Error) => void;
	const connected = new Promise<void>((resolve, fail) => { accept = resolve; reject = fail; });
	const timer = setTimeout(() => wire.dispose(), TIMEOUT);
	const abort = () => wire.dispose();
	const wire = channel(socket, (message) => {
		if (!ready) {
			if (!keys(message, ["type", "session"]) || message.type !== "ready" || message.session !== session) return wire.dispose();
			ready = true;
			clearTimeout(timer);
			accept();
			return;
		}
		if (message.type === "note_reply") {
			if (!options.onNoteReply || !keys(message, ["type", "session", "id", "args"]) || message.session !== session || !requestId(message.id) || message.id <= lastReply || reverse.size >= LIMIT) return wire.dispose();
			lastReply = message.id;
			const args = checkNoteReply(message.args), controller = new AbortController(); reverse.add(controller);
			const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(TIMEOUT), ...(options.signal ? [options.signal] : [])]);
			void Promise.resolve().then(() => { signal.throwIfAborted(); return options.onNoteReply!(args, signal); }).then((result) => {
				if (!ended) wire.send({ type: "note_reply_result", session, id: message.id, result: checkReplyResult(result) });
			}, (error) => { if (!ended) wire.send({ type: "note_reply_result", session, id: message.id, result: failure(String(error.message).slice(0, 4096)) }); })
				.catch(() => wire.dispose()).finally(() => reverse.delete(controller));
			return;
		}
		if (!keys(message, ["type", "session", "id", "result"]) || message.type !== "response" || message.session !== session || !requestId(message.id)) return wire.dispose();
		const entry = pending.get(message.id);
		if (!entry) return; // A timed-out/cancelled request never settles another operation.
		pending.delete(message.id);
		entry.cleanup();
		entry.resolve(message.result);
	}, () => {
		ended = true;
		clearTimeout(timer);
		options.signal?.removeEventListener("abort", abort);
		const error = new Error("Bridge connection closed; restart Pi from the VS Code Pair command to reconnect.");
		reject(error);
		for (const entry of pending.values()) { entry.cleanup(); entry.reject(error); }
		pending.clear();
		for (const controller of reverse) controller.abort(); reverse.clear();
		if (ready) options.onDisconnect?.();
	});
	options.signal?.addEventListener("abort", abort, { once: true });
	socket.once("connect", () => {
		try { wire.send({ type: "hello", version: 2, token: options.token, session, root }); } catch { wire.dispose(); }
	});
	await connected;
	const send: BridgeSend = async (method, args, signal, timeout = TIMEOUT) => {
		signal?.throwIfAborted();
		if (ended) throw new Error("Bridge connection closed.");
		if (pending.size >= LIMIT) throw new Error("Too many pending bridge requests.");
		const id = ++next;
		return new Promise((resolve, reject) => {
			let timer: ReturnType<typeof setTimeout> | undefined;
			const cleanup = () => { clearTimeout(timer); signal?.removeEventListener("abort", abort); };
			const cancel = (reason: string) => {
				if (!pending.delete(id)) return;
				cleanup();
				try { wire.send({ type: "cancel", session, id }); } catch { wire.dispose(); }
				reject(new Error(reason));
			};
			const abort = () => cancel("Bridge request cancelled.");
			pending.set(id, { resolve, reject, cleanup });
			signal?.addEventListener("abort", abort, { once: true });
			if (timeout) timer = setTimeout(() => cancel("Bridge request timed out."), timeout);
			try { wire.send({ type: "request", session, id, method, args }); }
			catch (error) { pending.delete(id); cleanup(); reject(error); }
		});
	};
	return { send, dispose: wire.dispose };
}

/** One listener/token per launched terminal; a valid replacement retires only that launch's previous owner. */
export async function listenBridge(options: { root: string; editor: string; methods?: Record<string, BridgeMethod>; onConnect?: (owner: Owner) => void; onHandshake?: (owner: Owner) => void; onDisconnect?: (owner: Owner) => void; noteReplies?: boolean; onRepliesReady?: (owner: Owner) => void }) {
	const root = realpathSync.native(options.root);
	if (!statSync(root).isDirectory()) throw new Error("Bridge workspace must be a directory.");
	const methods = options.methods ?? {};
	if (Object.keys(methods).some((method) => !METHODS.has(method))) throw new Error("Unsupported bridge capability.");
	const token = randomBytes(32).toString("hex");
	const sockets = new Set<Socket>();
	let active: { id: string; dispose: () => void; reply: (args: NoteReply) => Promise<ReplyResult> } | undefined;
	let disposed = false;
	const server = createServer((socket) => {
		sockets.add(socket);
		let owner: Owner | undefined, negotiated = false, last = 0, replyReady = false, nextReply = 0;
		const replies = new Map<number, { resolve: (result: ReplyResult) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>();
		const noteReply = (args: NoteReply): Promise<ReplyResult> => {
			if (!owner || !replyReady || lifetime.signal.aborted) return Promise.reject(new Error("This Pi session does not support note replies."));
			if (replies.size >= LIMIT) return Promise.reject(new Error("Too many pending note replies."));
			const id = ++nextReply;
			return new Promise((resolve, reject) => {
				const timer = setTimeout(() => { replies.delete(id); reject(new Error("Reply acknowledgement timed out. Text retained; retry uses the same reply identity.")); }, TIMEOUT);
				replies.set(id, { resolve, reject, timer });
				try { wire.send({ type: "note_reply", session: owner!.id, id, args: checkNoteReply(args) }); }
				catch (error) { clearTimeout(timer); replies.delete(id); reject(error); }
			});
		};
		const lifetime = new AbortController();
		const pending = new Map<number, { controller: AbortController; timer: ReturnType<typeof setTimeout> }>();
		const timer = setTimeout(() => wire.dispose(), TIMEOUT);
		const wire = channel(socket, (message) => {
			if (!owner) {
				if (!keys(message, ["type", "version", "token", "session", "root"]) || message.type !== "hello" || message.version !== 2 || !sessionId(message.session)
					|| typeof message.token !== "string" || !/^[a-f0-9]{64}$/.test(message.token)
					|| !timingSafeEqual(Buffer.from(token), Buffer.from(message.token)) || typeof message.root !== "string" || !isAbsolute(message.root)) return wire.dispose();
				let project: string;
				try {
					project = realpathSync.native(message.root);
					const child = relative(root, project);
					if (!statSync(project).isDirectory() || child === ".." || child.startsWith(`..${sep}`) || isAbsolute(child)) return wire.dispose();
				} catch { return wire.dispose(); }
				if (active?.id === message.session) return wire.dispose();
				active?.dispose();
				owner = { id: message.session, root: project, signal: lifetime.signal };
				active = { id: owner.id, dispose: wire.dispose, reply: noteReply };
				clearTimeout(timer);
				wire.send({ type: "ready", session: owner.id });
				options.onConnect?.(owner);
				return;
			}
			if (message.session !== owner.id || !requestId(message.id)) return wire.dispose();
			const id = message.id;
			if (message.type === "note_reply_result") {
				if (!replyReady || !keys(message, ["type", "session", "id", "result"])) return wire.dispose();
				const result = checkReplyResult(message.result), entry = replies.get(id);
				if (entry) { replies.delete(id); clearTimeout(entry.timer); entry.resolve(result); }
				return;
			}
			if (message.type === "cancel" && keys(message, ["type", "session", "id"])) {
				const entry = pending.get(id);
				if (entry) { pending.delete(id); clearTimeout(entry.timer); entry.controller.abort(); }
				return;
			}
			if (message.type !== "request" || !keys(message, ["type", "session", "id", "method", "args"]) || typeof message.method !== "string" || id <= last) return wire.dispose();
			last = id;
			const reply = (result: unknown) => wire.send({ type: "response", session: owner!.id, id, result });
			if (message.method === "handshake") {
				if (!object(message.args) || !keys(message.args, ["version", "coreVersion"]) || message.args.version !== 2 || typeof message.args.coreVersion !== "string" || !message.args.coreVersion) {
					reply(failure("Invalid or incompatible handshake."));
					return;
				}
				const first = !negotiated;
				negotiated = true;
				reply({ version: 2, editor: options.editor, capabilities: [...Object.keys(methods), ...(options.noteReplies ? ["reply_enable"] : [])] });
				if (first) options.onHandshake?.(owner);
				return;
			}
			if (!negotiated) return reply(failure("Handshake required."));
			if (message.method === "reply_enable" && options.noteReplies) {
				if (!object(message.args) || !keys(message.args, ["version"]) || message.args.version !== 2) return reply(failure("Invalid reply negotiation."));
				replyReady = true; reply({ ok: true }); options.onRepliesReady?.(owner); return;
			}
			if (!Object.hasOwn(methods, message.method)) return reply(failure("Unsupported bridge method."));
			if (pending.size >= LIMIT) return reply(failure("Too many pending bridge requests."));
			const controller = new AbortController();
			const request = { ...owner, signal: controller.signal };
			const timeout = setTimeout(() => {
				pending.delete(id);
				controller.abort();
				try { reply(failure("Bridge request timed out.")); } catch { wire.dispose(); }
			}, TIMEOUT);
			pending.set(id, { controller, timer: timeout });
			void Promise.resolve().then(() => {
				controller.signal.throwIfAborted();
				return methods[message.method as string](message.args, request);
			}).then((result) => {
				if (!controller.signal.aborted) reply(result);
			}, () => {
				if (!controller.signal.aborted) reply(failure("Editor operation failed."));
			}).catch(() => wire.dispose()).finally(() => {
				clearTimeout(timeout);
				pending.delete(id);
			});
		}, () => {
			clearTimeout(timer);
			sockets.delete(socket);
			lifetime.abort();
			for (const entry of pending.values()) { clearTimeout(entry.timer); entry.controller.abort(); }
			pending.clear();
			for (const entry of replies.values()) { clearTimeout(entry.timer); entry.reject(new Error("The note's Pi session disconnected. Reply text retained.")); } replies.clear();
			if (owner) {
				if (active?.id === owner.id) active = undefined;
				options.onDisconnect?.(owner);
			}
		});
	});
	server.maxConnections = 16;
	await new Promise<void>((resolve, reject) => {
		server.once("error", reject);
		server.listen(0, "127.0.0.1", () => { server.removeListener("error", reject); resolve(); });
	});
	server.on("error", () => { for (const socket of sockets) socket.destroy(); });
	const address = server.address();
	if (!address || typeof address === "string") throw new Error("Bridge listener unavailable.");
	return {
		endpoint: `127.0.0.1:${address.port}`, token,
		noteReply(ownerId: string, args: NoteReply) {
			if (!active || active.id !== ownerId) return Promise.reject(new Error("The note's Pi session is no longer connected."));
			return active.reply(args);
		},
		dispose() {
			if (disposed) return;
			disposed = true;
			active?.dispose();
			for (const socket of sockets) socket.destroy();
			server.close();
		},
	};
}
