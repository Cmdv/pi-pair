import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { diffMethods } from "../editors/vscode/src/diff.ts";
import { documentMethods } from "../editors/vscode/src/documents.ts";
import { presentationMethods } from "../editors/vscode/src/presentation.ts";
import { connectBridge, listenBridge, type BridgeMethod, type Owner } from "../protocol/bridge.ts";
import { presentationHost } from "./fixtures/vscode-presentation.ts";

const diffTabs = (f: ReturnType<typeof presentationHost>) => f.tabs.filter(tab => tab.input instanceof f.host.TabInputTextDiff);
const ranges = (path = "a.ts") => ({ ranges: [{ path, start_line: 1, end_line: 1 }] });
const review = () => ({ phase: "review", id: randomUUID(), request: 2, task: "1", partial: false,
	files: [{ path: "a.ts", before: "before\r\n", after: "model version\r\n", requests: [2], changedSince: false }] });
function gate() {
	let resolve!: () => void;
	const promise = new Promise<void>((done) => { resolve = done; });
	return { promise, resolve };
}
async function fixture(t: TestContext) {
	const root = realpathSync.native(mkdtempSync(join(tmpdir(), "pair-vscode-composed-")));
	writeFileSync(join(root, "a.ts"), "saved\r\n"); writeFileSync(join(root, "b.ts"), "other\n");
	const f = presentationHost(), source = presentationMethods(f.host), diffs = diffMethods(f.host);
	const requests: Owner[] = [], finished: Promise<void>[] = [];
	const methods = Object.fromEntries(Object.entries({ ...documentMethods(f.host), ...diffs.methods, ...source.methods }).map(([key, method]) => [key,
		(async (args: unknown, owner: Owner) => {
			requests.push(owner); const done = gate(); finished.push(done.promise);
			try { return await method(args, owner); } finally { done.resolve(); }
		}) satisfies BridgeMethod,
	]));
	const bridge = await listenBridge({ root, editor: "composed VS Code fixture", methods,
		onDisconnect(owner) { source.disconnect(owner); diffs.disconnect(owner); } });
	const clients: Awaited<ReturnType<typeof connectBridge>>[] = [];
	t.after(() => { for (const client of clients) client.dispose(); bridge.dispose(); source.dispose(); diffs.dispose(); rmSync(root, { recursive: true, force: true }); });
	const connect = async () => {
		const client = await connectBridge({ endpoint: bridge.endpoint, token: bridge.token, root }); clients.push(client);
		const hello = await client.send("handshake", { version: 1, coreVersion: "test" }) as any;
		assert.deepEqual(hello.capabilities, ["open", "open_location", "buffer_state", "diff", "diff_close", "show", "clear"]);
		return client;
	};
	return { ...f, root, source, diffs, bridge, connect, requests, finished };
}

test("composed VS Code bridge preserves dirty source, explicit focus, highlights and exact read-only diff snapshots", { timeout: 10000 }, async (t) => {
	const f = await fixture(t), client = await f.connect();
	const doc = f.document(join(f.root, "a.ts"), "my unsaved version\r\n", true);
	assert.deepEqual(await client.send("buffer_state", { paths: ["a.ts", "missing.ts"] }), { ok: true, buffers: [
		{ path: "a.ts", open: true, modified: true }, { path: "missing.ts", open: false, modified: false },
	] });
	assert.equal(f.docs.length, 1, "buffer checks never open files");
	assert.deepEqual(await client.send("open", { path: "a.ts" }), { ok: true });
	assert.equal(f.shown.at(-1).options.preserveFocus, true);
	assert.deepEqual(await client.send("open_location", { path: "a.ts", start_line: 1, end_line: 1 }), { ok: true });
	assert.equal(f.shown.at(-1).options.preserveFocus, false, "explicit navigation transfers focus, unlike passive presentation");
	assert.deepEqual(await client.send("show", ranges()), { ok: true });
	assert.equal(f.source.states.size, 1); assert.equal(f.editors[0].decorations.get(f.styles[0]).length, 1);
	const value = review(); assert.deepEqual(await client.send("diff", value), { ok: true });
	assert.equal(f.opened[0].before, value.files[0].before); assert.equal(f.opened[0].after, value.files[0].after);
	assert.equal(f.opened[0].options.preserveFocus, true); assert.match(f.opened[0].title, /unsaved/);
	assert.ok(f.opened[0].left.scheme.startsWith("pi-pair-diff-"));
	assert.deepEqual(await client.send("diff_close", { id: randomUUID() }), { ok: true }); assert.equal(diffTabs(f).length, 1);
	assert.deepEqual(await client.send("diff_close", { id: value.id }), { ok: true }); assert.equal(diffTabs(f).length, 0);
	assert.deepEqual(await client.send("clear", { all: true }), { ok: true });
	assert.equal(f.editors[0].decorations.get(f.styles[0]).length, 0);
	for (const [method, args] of [["open_location", { path: "../escape", start_line: 1, end_line: 1 }],
		["show", ranges("a.ts/child")], ["diff_close", { id: value.id, approved: true }],
		["diff", { ...value, approved: true }], ["handshake", { version: 2, coreVersion: "unsupported" }]] as const) {
		assert.equal((await client.send(method, args) as any).ok, false);
	}
	assert.equal(doc.getText(), "my unsaved version\r\n"); assert.equal(doc.isDirty, true);
	assert.equal(readFileSync(join(f.root, "a.ts"), "utf8"), "saved\r\n"); assert.equal(f.threads.length, 0);
});

for (const action of ["cancel", "replace", "disconnect"] as const) test(`composed bridge ${action} cannot resurrect a late source presentation or leave owned diffs`, { timeout: 10000 }, async (t) => {
	const f = await fixture(t), client = await f.connect(), value = review();
	await client.send("show", ranges()); await client.send("diff", value);
	const entered = gate(), release = gate();
	f.state.showing = async () => { entered.resolve(); await release.promise; };
	const controller = new AbortController(), pending = client.send("show", ranges("b.ts"), controller.signal);
	// Install the rejection handler before aborting or closing the socket.
	const rejected = assert.rejects(pending, /cancelled|closed|disconnect/i);
	try {
		await entered.promise;
		const request = f.requests.at(-1)!, aborted = once(request.signal, "abort"), finished = f.finished.at(-1)!;
		let replacement: Awaited<ReturnType<typeof connectBridge>> | undefined;
		if (action === "cancel") controller.abort();
		else if (action === "replace") replacement = await f.connect();
		else client.dispose();
		await aborted; await rejected;
		if (action === "cancel") {
			assert.equal(f.source.states.size, 1, "cancelling an update keeps the previous valid owner presentation");
			assert.equal(diffTabs(f).length, 1);
		} else {
			assert.equal(f.source.states.size, 0); assert.equal(diffTabs(f).length, 0);
		}
		f.state.showing = async () => {}; if (replacement) await replacement.send("show", ranges());
		release.resolve(); await finished;
		assert.ok([...f.source.states.values()].every((owner) => owner.shown.every((entry) => entry.source.path === "a.ts")));
		if (action === "disconnect") assert.equal(f.source.states.size, 0);
		if (action === "cancel") { await client.send("clear", { all: true }); await client.send("diff_close", { id: value.id }); }
		assert.equal(diffTabs(f).length, 0);
		assert.equal(readFileSync(join(f.root, "a.ts"), "utf8"), "saved\r\n");
	} finally { release.resolve(); }
});
