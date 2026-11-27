import assert from "node:assert/strict";
import { test } from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import { approved } from "../src/core/plans/plan.ts";
import { planToken, requestDraft } from "./fixtures/append.ts";
import { call, harness, KEY } from "./fixtures/shell.ts";

test("New task collects a local name and multiline description; Keys and Cancel preserve the current Plan and Work", async (t) => {
	const h = await harness(t), before = h.snapshot(), session = h.session.sessionFile;
	h.state.editorText = "Keep this unsent Pi draft";
	h.key("p"); h.click("New task", true);
	for (const [width, height] of [[120, 40], [80, 30]]) {
		h.resize(height);
		const text = h.text(width), rows = h.draw(width);
		assert.match(text, /New task/); assert.match(text, /Plan · Flow/); assert.match(text, /Description/);
		assert.match(text, /Add draft/); assert.doesNotMatch(text, /Create plan/);
		assert.ok(rows.every((row) => visibleWidth(row) <= width));
	}
	h.click("Add draft", true); assert.match(h.text(), /Give the task a name/);
	h.key("rulebook demo k r"); h.click("Add draft", true); assert.match(h.text(), /at most 14 characters/);
	for (let i = 0; i < 4; i++) h.key("\x7f");
	h.key(KEY.enter);
	h.click("Add draft", true); assert.match(h.text(), /Describe what this task should do/);
	h.key("Update the demo to match the current screens."); h.key("\x1b[13;2u"); h.key("Keep k and r as description text.");
	h.key(KEY.enter); // Focus Add draft; merely finishing the text must not send it.
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.snapshot(), before);
	h.key("k"); assert.match(h.text(), /Here[\s\S]*Everywhere/);
	h.key(KEY.esc); assert.match(h.text(), /rulebook demo/); assert.match(h.text(), /Keep k and r as description text/);
	h.click("Cancel", true); await h.turn();
	assert.deepEqual(h.snapshot(), before); assert.equal(h.state.contracts.length, 0);
	assert.equal(h.session.sessionFile, session); assert.equal(h.state.editorText, "Keep this unsent Pi draft");
	assert.deepEqual(h.errors, []);
});

test("Add draft sends both fields once to the current Plan and saves only an unaccepted task", async (t) => {
	const h = await harness(t, { place: "plan" }), before = h.snapshot();
	const name = "Rulebook demo", text = "Show the current keys and labels, without changing the application.";
	h.click("New task", true);
	h.state.script = [[call("named-draft", "pair_add_tasks", { tasks: [{ name, text }] })], []];
	requestDraft(h, name, text); await h.turn();
	assert.equal(h.result("named-draft")?.isError, false);
	const after = h.snapshot(), plan = after.plans[h.planId], draft = plan.tasks.at(-1)!;
	assert.equal(Object.keys(after.plans).length, Object.keys(before.plans).length);
	assert.equal(plan.tasks.length, before.plans[h.planId].tasks.length + 1);
	assert.equal(draft.name, name); assert.equal(draft.text, text); assert.equal(approved(draft), false);
	assert.deepEqual(plan.tasks.slice(0, -1), before.plans[h.planId].tasks); assert.equal(plan.goal, before.plans[h.planId].goal);
	assert.deepEqual(after.works, before.works); assert.equal(h.state.contracts.length, 1);
	assert.ok(h.state.contracts[0].includes(JSON.stringify({ name, text }, null, 2)));
	assert.match(h.state.contracts[0], /without before/); assert.deepEqual(h.errors, []);
});

test("a changed Plan cannot reuse an open New task form to send a stale addition", async (t) => {
	const h = await harness(t, { place: "plan" });
	h.click("New task", true); h.key("Kept draft"); h.key(KEY.enter); h.key("Keep the description while reporting the change.");
	await h.edit((storage) => storage.editPlan(planToken(h.snapshot().plans[h.planId]), { title: "Changed while typing" }));
	const changed = h.snapshot();
	h.key(KEY.enter); h.key(KEY.enter); await h.turn();
	assert.match(h.text(), /This changed while you were looking at it/);
	assert.match(h.text(), /Kept draft/); assert.match(h.text(), /Keep the description/);
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.snapshot(), changed);
	h.key(KEY.esc); assert.deepEqual(h.errors, []);
});
