/** Plan-task operation and next action share a scrollable cue rather than a padded Activity/footer dock. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { call, harness, KEY, until } from "./fixtures/shell.ts";

const rows = (h: Awaited<ReturnType<typeof harness>>, width = 130) => h.draw(width).map(stripTerminalSequences);

test("idle and accepted task text stays visible in narrow and short layouts without pinned guidance", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] }); h.click("1  First");
	for (const [width, height] of [[38, 12], [64, 16], [130, 30]] as const) {
		h.resize(height); const lines = h.draw(width), text = lines.map(stripTerminalSequences).join("\n");
		assert.ok(lines.length <= height && lines.every((line) => visibleWidth(line) <= width));
		assert.match(text, /First paragraph/); assert.doesNotMatch(text, /╌╌ Activity|╌╌ Next/);
		assert.match(text, /Back/); assert.doesNotMatch(rows(h, width).find((line) => line.includes("Back"))!, /Accept|Research|Implementation brief|Activity/);
	}
	h.resize(30); assert.match(h.text(), /Review outline and brief, then Accept/);
	const requests = h.state.contracts.length; h.key("a"); await until(() => /Accepted · outline and brief saved/.test(h.text()), "one direct Accept");
	assert.equal(h.state.contracts.length, requests, "Accept does not dispatch another model turn");
	assert.equal(Object.keys(h.snapshot().works).length, 0); assert.deepEqual(h.errors, []);
});

test("a queued task request is visible in the same inline cue, without hiding the draft or starting it automatically", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] }); h.click("1  First");
	const block = h.block("release");
	h.state.script = [block.step, [{ type: "text", text: "Queued reply." }]];
	const running = h.session.prompt("Draft task");
	try {
		await block.entered;
		await h.session.prompt("Follow up on this task", { streamingBehavior: "steer" });
		await until(() => /1 queued · Drafting/.test(h.text()), "queued inline operation");
		assert.equal(h.state.contracts.length, 1);
		assert.match(h.text(), /First paragraph/); assert.doesNotMatch(h.text(), /╌╌ Activity|╌╌ Next/);
		assert.doesNotMatch(rows(h).find((line) => line.includes("Back"))!, /queued|Activity|Accept/);
		for (const [width, height] of [[38, 12], [64, 16], [130, 30]] as const) {
			h.resize(height); const lines = h.draw(width), text = lines.map(stripTerminalSequences).join("\n");
			assert.ok(lines.length <= height && lines.every((line) => visibleWidth(line) <= width));
			assert.match(text, /First paragraph/); assert.doesNotMatch(text, /╌╌ Activity/);
		}
	} finally { block.release(); await running; await h.turn(); }
	assert.deepEqual(h.errors, []);
});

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
