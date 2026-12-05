/** Observe the operation a UI gesture actually started, without replacing its implementation. */
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { Shell } from "../../src/app/session.ts";
import { Editor } from "../../src/integrations/editor/connection.ts";
import { until } from "./shell.ts";

export async function shellAction(t: TestContext, method: "showRange" | "editAt" | "clearHighlight" | "markDone", gesture: () => void) {
	const action = t.mock.method(Shell.prototype, method);
	try {
		gesture();
		await until(() => action.mock.callCount() > 0, `${method} to start`);
		await action.mock.calls[0].result;
	} finally { action.mock.restore(); }
}

/** A review navigator also works outside Shell. Wait on its client-side RPC, not the server's request log. */
export function reviewActions(t: TestContext) {
	const connect = t.mock.method(Editor.prototype, "connect");
	return async (method: "diff" | "diff_close", gesture: () => void) => {
		const editor = connect.mock.calls.at(-1)?.this;
		assert.ok(editor instanceof Editor, "Expected the harness to have connected its editor");
		const connection = await editor.connection;
		assert.ok(connection, "Expected a connected review editor");
		const send = t.mock.method(connection, "send");
		try {
			gesture();
			const call = () => send.mock.calls.find(({ arguments: [name] }) => name === method);
			await until(() => !!call(), `review ${method} to start`);
			assert.deepEqual(await call()!.result, { ok: true }, `review ${method} acknowledgement`);
		} finally { send.mock.restore(); }
	};
}
