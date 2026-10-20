import assert from "node:assert/strict";
import { test } from "node:test";
import { replyInputs } from "../editors/vscode/src/reply.ts";

test("dedicated reply input retains failed/cancelled text, attaches explicit current context and never touches terminal input", async () => {
	const boxes: any[] = [], requests: any[] = [];
	let entry: any = {}, fail = true, stale = false;
	const owner = { id: "owner", root: "/fixture", signal: new AbortController().signal };
	const store = {
		states: new Map([[owner.id, { notes: { get: () => entry } }]]),
		async capture() { if (stale) throw new Error("Stale anchor"); return { entry, context: { path: "a.ts", start_line: 2, end_line: 2, text: "current unsaved", unsaved: true } }; },
	};
	const host = { window: { createInputBox() {
		const events = { change: new Set<any>(), accept: new Set<any>(), hide: new Set<any>() };
		const on = (key: keyof typeof events) => (fn: any) => { events[key].add(fn); return { dispose: () => events[key].delete(fn) }; };
		const box = { value: "", busy: false, enabled: true, hidden: false, disposed: false,
			onDidChangeValue: on("change"), onDidAccept: on("accept"), onDidHide: on("hide"),
			show() {}, hide() { box.hidden = true; for (const fn of [...events.hide]) fn(); }, dispose() { box.disposed = true; },
			type(text: string) { box.value = text; for (const fn of events.change) fn(text); },
			async accept() { for (const fn of [...events.accept]) await fn(); },
		}; boxes.push(box); return box;
	} } } as any;
	const replies = replyInputs(host, store as any);
	replies.connect(owner, async (args) => {
		requests.push(args);
		return args.phase === "prepare" ? { ok: true, token: "captured-scope" } : fail ? { ok: false, error: "Busy; not queued" } : { ok: true };
	});
	await replies.compose("owner", "note");
	boxes[0].type("developer reply"); await boxes[0].accept();
	assert.match(boxes[0].validationMessage, /Busy/); assert.equal(boxes[0].value, "developer reply"); assert.equal(boxes[0].hidden, false);
	assert.equal(requests[1].context.text, "current unsaved"); assert.equal(requests[1].context.unsaved, true);
	boxes[0].hide();
	await replies.compose("owner", "note"); assert.equal(boxes[1].value, "developer reply", "cancel preserves the local draft");
	entry = {}; await boxes[1].accept(); assert.match(boxes[1].validationMessage, /replaced/);
	assert.equal(requests.filter((r) => r.phase === "submit").length, 1, "replacement cannot dispatch another reply");
	boxes[1].hide(); stale = true;
	await assert.rejects(replies.compose("owner", "note"), /Stale/); stale = false;
	await replies.compose("owner", "note"); fail = false; await boxes[2].accept();
	assert.equal(boxes[2].hidden, true);
	await replies.compose("owner", "note"); assert.equal(boxes[3].value, "", "only confirmed dispatch clears the draft");
	boxes[3].type(" "); await boxes[3].accept();
	assert.equal(requests.filter((r) => r.phase === "submit").length, 2);
	await replies.compose("owner", "note"); boxes[4].type("keep after disconnect"); replies.disconnect(owner); await boxes[4].accept();
	assert.equal(boxes[4].value, "keep after disconnect"); assert.match(boxes[4].validationMessage, /replaced/);
	replies.dispose();
});
