import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, mkdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { connect } from "node:net";
import { once } from "node:events";
import { connectBridge, listenBridge, MAX_FRAME_BYTES } from "../protocol/bridge.ts";
import { clear, handshake } from "../src/integrations/editor/adapter.ts";

test("bridge authenticates a launch, binds its canonical root and replaces only its own session", async (t) => {
	const root = realpathSync.native(mkdtempSync(join(tmpdir(), "pair-bridge-")));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	mkdirSync(join(root, "project"));
	const calls: string[] = [];
	const closed: string[] = [], negotiated: string[] = [];
	const start = () => listenBridge({ root, editor: "fixture", methods: {
		clear: async (args, owner) => { assert.deepEqual(args, { all: true }); calls.push(owner.id); return { ok: true }; },
	}, onDisconnect: (owner) => { closed.push(owner.id); }, onHandshake: (owner) => { negotiated.push(owner.id); } });
	const a = await start(), b = await start();
	t.after(() => { a.dispose(); b.dispose(); });
	assert.notEqual(a.token, b.token);
	assert.match(a.endpoint, /^127\.0\.0\.1:\d+$/);
	assert.match(a.token, /^[a-f0-9]{64}$/);
	const connect = (bridge: typeof a, token = bridge.token, path = join(root, "project")) =>
		connectBridge({ endpoint: bridge.endpoint, token, root: path });
	await assert.rejects(connect(a, b.token), /closed|disconnect/i);
	await assert.rejects(connect(a, a.token, tmpdir()), /closed|disconnect/i);
	assert.deepEqual(calls, []);
	const first = await connect(a), other = await connect(b);
	t.after(() => { first.dispose(); other.dispose(); });
	assert.deepEqual(negotiated, [], "authentication alone is not a working Pair handshake");
	assert.deepEqual(await handshake(first.send, "0.1.0"), { editor: "fixture", capabilities: new Set(["clear"]) });
	await handshake(other.send, "0.1.0");
	await handshake(first.send, "0.1.0");
	assert.equal(negotiated.length, 2, "report successful negotiation once per owner");
	await clear(first.send, { all: true });
	await clear(other.send, { all: true });
	const replacement = await connect(a);
	t.after(() => replacement.dispose());
	await handshake(replacement.send, "0.1.0");
	await assert.rejects(clear(first.send, { all: true }), /closed|disconnect/i);
	await clear(replacement.send, { all: true });
	await clear(other.send, { all: true });
	assert.deepEqual(negotiated, [calls[0], calls[1], calls[2]]);
	assert.equal(new Set(calls).size, 3);
	assert.equal(calls[1], calls[3]);
	assert.notEqual(calls[0], calls[2]);
	assert.deepEqual(closed, [calls[0]]);
});

test("bridge accepts only v1 authentication and handshake without letting unsupported peers replace its owner", async (t) => {
	const root = realpathSync.native(mkdtempSync(join(tmpdir(), "pair-bridge-version-")));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	let calls = 0;
	const bridge = await listenBridge({ root, editor: "fixture", methods: {
		clear: async () => { calls++; return { ok: true }; },
	} });
	t.after(() => bridge.dispose());
	const client = await connectBridge({ endpoint: bridge.endpoint, token: bridge.token, root });
	t.after(() => client.dispose());
	for (const version of [0, 2, 99]) {
		assert.deepEqual(await client.send("handshake", { version, coreVersion: "test" }), { ok: false, error: "Invalid or incompatible handshake. Update Pair and your editor integration, then restart Pi from your editor's Pair command." });
	}
	assert.deepEqual(await client.send("clear", { all: true }), { ok: false, error: "Handshake required. Update Pair and your editor integration, then restart Pi from your editor's Pair command." });
	assert.deepEqual(await client.send("handshake", { version: 1, coreVersion: "test" }), { version: 1, editor: "fixture", capabilities: ["clear"] });
	for (const version of [0, 2, 99]) {
		const socket = connect(Number(bridge.endpoint.split(":")[1]), "127.0.0.1");
		await once(socket, "connect");
		const closed = once(socket, "close");
		const body = Buffer.from(JSON.stringify({ type: "hello", version, token: bridge.token, session: randomUUID(), root }));
		const header = Buffer.alloc(4); header.writeUInt32BE(body.length);
		socket.write(Buffer.concat([header, body]));
		await closed;
	}
	await clear(client.send, { all: true });
	assert.equal(calls, 1, "unsupported versions never dispatch effects or replace the valid owner");
});

 test("bridge bounds invalid input and exposes no command or write authority", async (t) => {
	const root = realpathSync.native(mkdtempSync(join(tmpdir(), "pair-bridge-invalid-")));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	let calls = 0;
	const bridge = await listenBridge({ root, editor: "fixture", methods: {
		clear: async () => { calls++; return { ok: true }; },
	} });
	t.after(() => bridge.dispose());
	const client = await connectBridge({ endpoint: bridge.endpoint, token: bridge.token, root });
	t.after(() => client.dispose());
	assert.deepEqual(await client.send("clear", { all: true }), { ok: false, error: "Handshake required. Update Pair and your editor integration, then restart Pi from your editor's Pair command." });
	await handshake(client.send, "test");
	for (const method of ["__proto__", "executeCommand", "write"]) {
		assert.deepEqual(await client.send(method, {}), { ok: false, error: "Unsupported bridge method. Update Pair and your editor integration, then restart Pi from your editor's Pair command." });
	}
	assert.equal(calls, 0);
	for (const bytes of [Buffer.from("not JSON"), Buffer.from("null"), Buffer.from('{"type":"request"}')]) {
		const socket = connect(Number(bridge.endpoint.split(":")[1]), "127.0.0.1");
		await once(socket, "connect");
		const closed = once(socket, "close");
		const header = Buffer.alloc(4); header.writeUInt32BE(bytes.length);
		socket.write(Buffer.concat([header, bytes]));
		await closed;
	}
	const socket = connect(Number(bridge.endpoint.split(":")[1]), "127.0.0.1");
	await once(socket, "connect");
	const closed = once(socket, "close");
	const header = Buffer.alloc(4); header.writeUInt32BE(MAX_FRAME_BYTES + 1);
	socket.write(header); // Refuse before waiting for or allocating the body.
	await closed;
	await clear(client.send, { all: true }); // Invalid unauthenticated peers never evict this owner.
	assert.equal(calls, 1);
	for (const endpoint of ["example.com:1234", "0.0.0.0:1234", "127.0.0.1:0", "127.0.0.1:65536"]) {
		await assert.rejects(connectBridge({ endpoint, token: bridge.token, root }), /address/i);
	}
});

test("bridge cancels timed-out/aborted work, ignores late replies and fails pending work on disconnect", { timeout: 5000 }, async (t) => {
	const root = realpathSync.native(mkdtempSync(join(tmpdir(), "pair-bridge-cancel-")));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const signals: AbortSignal[] = [];
	const releases: (() => void)[] = [], entered: (() => void)[] = [];
	const started = Array.from({ length: 3 }, () => new Promise<void>((resolve) => { entered.push(resolve); }));
	const bridge = await listenBridge({ root, editor: "fixture", methods: {
		clear: async (_args, owner) => {
			signals.push(owner.signal); entered[signals.length - 1]();
			await new Promise<void>((resolve) => { releases.push(resolve); });
			return { ok: true };
		},
	} });
	t.after(() => { bridge.dispose(); releases.forEach((release) => release()); });
	let disconnected = 0;
	const client = await connectBridge({ endpoint: bridge.endpoint, token: bridge.token, root, onDisconnect: () => { disconnected++; } });
	t.after(() => client.dispose());
	await handshake(client.send, "test");
	// Trigger the timeout only once the server is handling this request, then await the cancellation frame.
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const timedOut = assert.rejects(client.send("clear", { all: true }, undefined, 20), /timed out/i);
	await started[0];
	const timeoutCancelled = once(signals[0], "abort");
	t.mock.timers.tick(20);
	await timedOut; await timeoutCancelled;
	assert.equal(signals[0].aborted, true);
	releases[0]();
	const abort = new AbortController();
	const pending = client.send("clear", { all: true }, abort.signal, 0);
	const rejected = assert.rejects(pending, /cancel|abort/i);
	await started[1];
	const explicitlyCancelled = once(signals[1], "abort");
	abort.abort();
	await rejected; await explicitlyCancelled;
	assert.equal(signals[1].aborted, true);
	releases[1]();
	await handshake(client.send, "test"); // Late clear replies cannot settle a different ID.
	const held = client.send("clear", { all: true });
	const failed = assert.rejects(held, /closed|disconnect/i);
	await started[2];
	bridge.dispose();
	await failed;
	assert.equal(signals[2].aborted, true);
	assert.equal(disconnected, 1);
	await assert.rejects(client.send("clear", { all: true }), /closed|disconnect/i);
});
