import assert from "node:assert/strict";
import { test } from "node:test";
import { bufferState, clear, handshake, open, openLocation, pairFocus, show, type Send } from "../src/integrations/editor/adapter.ts";
import type { Clear } from "../src/integrations/editor/protocol.ts";
import { sep } from "node:path";

test("open validates project paths and adapter acknowledgement", async () => {
	let calls = 0;
	const send: Send = async (method, args) => { calls++; assert.equal(method, "open"); assert.deepEqual(args, { path: ".pi/pi-pair/plans/test/plan.md" }); return { ok: true }; };
	await open(send, ".pi/pi-pair/plans/test/plan.md");
	for (const path of ["/etc/passwd", "../x", "a/../x", "./x", "a\\\\b", "x\n"]) await assert.rejects(open(send, path), /file location is invalid/);
	assert.equal(calls, 1);
	await assert.rejects(open(async () => ({ ok: false, error: "Unavailable" }), "spec.md"), /Unavailable/);
});

test("buffer_state accepts host-absolute targets and refuses incomplete, reordered, malformed or late acknowledgements", async () => {
	const paths = ["src/a.ts", sep === "\\" ? "C:\\external\\b.ts" : "/external/b.ts"];
	const buffers = paths.map((path) => ({ path, open: true, modified: true }));
	assert.deepEqual(await bufferState(async () => ({ ok: true, buffers }), paths), buffers);
	for (const reply of [{ ok: true, buffers: [] }, { ok: true, buffers: [...buffers].reverse() },
		{ ok: true, buffers: buffers.map((buffer) => ({ ...buffer, modified: "false" })) }, { ok: false, error: "Uncheckable" }, null]) {
		await assert.rejects(bufferState(async () => reply, paths));
	}
	const controller = new AbortController();
	await assert.rejects(bufferState(async () => { controller.abort(); return { ok: true, buffers }; }, paths, controller.signal), /abort/i);
	for (const paths of [[], ["a", "a"], ["/bad\npath"], ["../escape"], ["vscode://host/file"], ["C:relative"]]) {
		await assert.rejects(bufferState(async () => assert.fail("invalid paths never reach the editor"), paths));
	}
});

test("handshake negotiates and validates the current wire contract", async () => {
	const valid = { version: 1, editor: "test", capabilities: ["show", "open_location"] };
	const reported = await handshake(async (method, args) => {
		assert.equal(method, "handshake"); assert.deepEqual(args, { version: 1, coreVersion: "0.1.0" }); return valid;
	}, "0.1.0");
	assert.deepEqual(reported, { editor: valid.editor, capabilities: new Set(valid.capabilities) });
	for (const reply of [null, {}, { ...valid, version: 2 }, { ...valid, editor: 42 }, { ...valid, capabilities: [42] },
		{ ...valid, capabilities: ["show", "show"] }, { ...valid, unexpected: true }]) {
		await assert.rejects(handshake(async () => reply, "0.1.0"), /integration is incompatible/);
	}
});

test("source highlights and clear validate whole payloads, acknowledgements and cancellation without retries", async () => {
	const calls: unknown[][] = [];
	let reply: unknown = { ok: true };
	const send: Send = async (...args) => { calls.push(args); return reply; };
	const range = { path: "src/one.ts", start_line: 2, end_line: 4 };
	for (const path of ["", "/etc/passwd", "../x", "src/../x", "./x", "src/.", "a//b", "a/", "C:/x", "a\\b", "x\n", "x\u0000"]) {
		await assert.rejects(show(send, [{ ...range, path }]));
	}
	for (const ranges of [[], [{ ...range, start_line: 0 }], [{ ...range, end_line: 1 }], [{ ...range, end_line: 2.5 }],
		[{ ...range, end_line: Number.MAX_SAFE_INTEGER + 1 }], [{ ...range, note: "retired" }], [{ path: "a", start_line: 1 }]]) {
		await assert.rejects(show(send, ranges as never));
	}
	for (const selection of [{}, { all: false }, { ids: ["old-note"] }, { ids: [] }, { ids: ["x", "x"] }, { ids: ["x"], all: true }]) {
		await assert.rejects(clear(send, selection as Clear), /Source highlights could not be cleared/);
	}
	assert.equal(calls.length, 0);
	await show(send, [range]); await clear(send, { all: true });
	assert.deepEqual(calls.map(([method, args]) => [method, args]), [["show", { ranges: [range] }], ["clear", { all: true }]]);
	calls.length = 0;
	for (reply of [null, {}, { ok: "yes" }, { ok: true, error: "contradictory" }, { ok: false, error: "File unavailable" }]) {
		await assert.rejects(show(send, [range])); await assert.rejects(clear(send, { all: true }));
	}
	assert.equal(calls.length, 10, "no automatic retry after invalid/negative acknowledgements");
	await assert.rejects(handshake(send, "0.1.0"), /File unavailable/);
	const controller = new AbortController(); controller.abort(); const count = calls.length;
	await assert.rejects(show(send, [range], controller.signal), /abort/i); assert.equal(calls.length, count);
	const late = new AbortController();
	await assert.rejects(show(async () => { late.abort(); return { ok: true }; }, [range], late.signal), /abort/i);
});

test("current-source focus and host navigation remain distinct strict capabilities", async () => {
	const calls: unknown[][] = [], range = { path: "a.ts", start_line: 1, end_line: 2 };
	const send: Send = async (...args) => { calls.push(args); return { ok: true }; };
	await openLocation(send, range); await pairFocus(send, true); await pairFocus(send, false);
	assert.deepEqual(calls.map(([method, args]) => [method, args]), [["open_location", range], ["pair_focus", { navigation: true }], ["pair_focus", { navigation: false }]]);
	await assert.rejects(openLocation(send, { ...range, end_line: 0 }));
	await assert.rejects(openLocation(send, { ...range, path: "../escape" }));
	await assert.rejects(pairFocus(send, "yes" as never)); assert.equal(calls.length, 3);
	await assert.rejects(openLocation(async () => ({ ok: false, error: "stale source" }), range), /stale source/);
});
