import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { realpathSync, statSync } from "node:fs";
import { createConnection, createServer, type Socket } from "node:net";
import { isAbsolute, relative, sep } from "node:path";

export const MAX_FRAME_BYTES = 1024 * 1024;
const LIMIT = 32;
const TIMEOUT = 5000;
export type BridgeSend = (method: string, args: unknown, signal?: AbortSignal, timeout?: number) => Promise<unknown>;
export type Owner = { id: string; root: string; signal: AbortSignal };
export type BridgeMethod = (args: unknown, owner: Owner) => Promise<unknown>;
const METHODS = new Set(["show", "clear", "open", "open_location", "buffer_state", "diff", "diff_close", "pair_focus", "project_prepare", "project_cancel"]);
const sessionId = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9-]{36}$/.test(value);
const requestId = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const keys = (value: Record<string, unknown>, names: string[]) => Object.keys(value).length === names.length && names.every((name) => Object.hasOwn(value, name));
const RECONNECT = "Restart Pi from your editor's Pair command to reconnect.";
const failure = (error: string) => ({ ok: false, error: `${error} Update Pair and your editor integration, then restart Pi from your editor's Pair command.` });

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
		if (ended) throw new Error(`The connection to your editor closed. ${RECONNECT}`);
		const body = Buffer.from(JSON.stringify(message));
		if (body.length > MAX_FRAME_BYTES) throw new Error("The editor message is too large. Send fewer files or a smaller selection, then try again.");
		if (socket.writableLength > MAX_FRAME_BYTES * 2) { dispose(); throw new Error(`The editor connection is overloaded. ${RECONNECT}`); }
		const header = Buffer.alloc(4); header.writeUInt32BE(body.length);
		socket.write(Buffer.concat([header, body]));
	};
	return { send, dispose };
}

export async function connectBridge(options: { endpoint: string; token: string; root: string; signal?: AbortSignal; onDisconnect?: () => void }): Promise<{ send: BridgeSend; dispose: () => void }> {
	const match = /^127\.0\.0\.1:([1-9]\d{0,4})$/.exec(options.endpoint);
	if (!match || Number(match[1]) > 65535) throw new Error(`The editor connection address is invalid. ${RECONNECT}`);
	if (!/^[a-f0-9]{64}$/.test(options.token)) throw new Error(`The editor connection could not be verified. ${RECONNECT}`);
	options.signal?.throwIfAborted();
	const root = realpathSync.native(options.root);
	const session = randomUUID();
	const socket = createConnection({ host: "127.0.0.1", port: Number(match[1]) });
	let ready = false, ended = false, next = 0;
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
		const error = new Error(`The connection to your editor closed. ${RECONNECT}`);
		reject(error);
		for (const entry of pending.values()) { entry.cleanup(); entry.reject(error); }
		pending.clear();
		if (ready) options.onDisconnect?.();
	});
	options.signal?.addEventListener("abort", abort, { once: true });
	socket.once("connect", () => {
		try { wire.send({ type: "hello", version: 1, token: options.token, session, root }); } catch { wire.dispose(); }
	});
	await connected;
	const send: BridgeSend = async (method, args, signal, timeout = TIMEOUT) => {
		signal?.throwIfAborted();
		if (ended) throw new Error(`The connection to your editor closed. ${RECONNECT}`);
		if (pending.size >= LIMIT) throw new Error("Too many editor actions are waiting. Wait for them to finish, then try again.");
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
			const abort = () => cancel("The editor action was cancelled. Try the action again when you are ready.");
			pending.set(id, { resolve, reject, cleanup });
			signal?.addEventListener("abort", abort, { once: true });
			if (timeout) timer = setTimeout(() => cancel(`The editor action timed out. ${RECONNECT}`), timeout);
			try { wire.send({ type: "request", session, id, method, args }); }
			catch (error) { pending.delete(id); cleanup(); reject(error); }
		});
	};
	return { send, dispose: wire.dispose };
}

/** One listener/token per launched terminal; a valid replacement retires only that launch's previous owner. */
export async function listenBridge(options: { root: string; editor: string; methods?: Record<string, BridgeMethod>; onConnect?: (owner: Owner) => void; onHandshake?: (owner: Owner) => void; onDisconnect?: (owner: Owner) => void }) {
	const root = realpathSync.native(options.root);
	if (!statSync(root).isDirectory()) throw new Error("The editor project must be a folder. Open the project folder, then start Pair again.");
	const methods = options.methods ?? {};
	if (Object.keys(methods).some((method) => !METHODS.has(method))) throw new Error("The editor integration is incompatible. Update Pair and your editor integration, then restart Pi.");
	const token = randomBytes(32).toString("hex");
	const sockets = new Set<Socket>();
	let active: { id: string; dispose: () => void } | undefined;
	let disposed = false;
	const server = createServer((socket) => {
		sockets.add(socket);
		let owner: Owner | undefined, negotiated = false, last = 0;
		const lifetime = new AbortController();
		const pending = new Map<number, { controller: AbortController; timer: ReturnType<typeof setTimeout> }>();
		const timer = setTimeout(() => wire.dispose(), TIMEOUT);
		const wire = channel(socket, (message) => {
			if (!owner) {
				if (!keys(message, ["type", "version", "token", "session", "root"]) || message.type !== "hello" || message.version !== 1 || !sessionId(message.session)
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
				active = { id: owner.id, dispose: wire.dispose };
				clearTimeout(timer);
				wire.send({ type: "ready", session: owner.id });
				options.onConnect?.(owner);
				return;
			}
			if (message.session !== owner.id || !requestId(message.id)) return wire.dispose();
			const id = message.id;
			if (message.type === "cancel" && keys(message, ["type", "session", "id"])) {
				const entry = pending.get(id);
				if (entry) { pending.delete(id); clearTimeout(entry.timer); entry.controller.abort(); }
				return;
			}
			if (message.type !== "request" || !keys(message, ["type", "session", "id", "method", "args"]) || typeof message.method !== "string" || id <= last) return wire.dispose();
			last = id;
			const reply = (result: unknown) => wire.send({ type: "response", session: owner!.id, id, result });
			if (message.method === "handshake") {
				if (!object(message.args) || !keys(message.args, ["version", "coreVersion"]) || message.args.version !== 1 || typeof message.args.coreVersion !== "string" || !message.args.coreVersion) {
					reply(failure("Invalid or incompatible handshake."));
					return;
				}
				const first = !negotiated;
				negotiated = true;
				reply({ version: 1, editor: options.editor, capabilities: Object.keys(methods) });
				if (first) options.onHandshake?.(owner);
				return;
			}
			if (!negotiated) return reply(failure("Handshake required."));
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
	if (!address || typeof address === "string") throw new Error(`The editor connection is unavailable. ${RECONNECT}`);
	return {
		endpoint: `127.0.0.1:${address.port}`, token,
		dispose() {
			if (disposed) return;
			disposed = true;
			active?.dispose();
			for (const socket of sockets) socket.destroy();
			server.close();
		},
	};
}
