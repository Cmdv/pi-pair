/** Live task questions remain actionable while the user reads another dialog. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { call, harness, KEY, until } from "./fixtures/shell.ts";

test("a live task question is actionable in the inline cue and native prompt, with no implicit answer", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] }); h.click("1  First");
	h.key("k"); // The queued ask must not replace a dialog the user is reading.
	const running = h.say("Clarify the task", [call("clarify", "pair_ask", { questions: [{ label: "Direction", question: "Which direction?", options: ["Left", "Right"] }] })]);
	try {
		await until(() => h.nativeDock().includes("? questions"), "native question status");
		assert.match(h.text(), /Everywhere/); assert.equal(h.result("clarify"), undefined);
		h.key(KEY.esc); assert.match(h.text(), /Which direction\?/); assert.match(h.text(), /0 of 1 answered/);
		h.click("Cancel", true); await running; await h.turn();
		assert.match(JSON.stringify(h.result("clarify")), /skipped|No decision/);
		assert.doesNotMatch(h.nativeDock(), /\? questions/);
		assert.equal(h.plan().tasks[0].approved, undefined);
	} finally { await h.session.abort(); await running; }
	assert.deepEqual(h.errors, []);
});
