import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultSettings } from "../src/core/work/profile.ts";
import { Runs, type Run } from "../src/app/requests/run.ts";
import { refusal } from "../src/permissions/authority.ts";

const settings = defaultSettings();
const make = (runs: Runs, text = "do it") => runs.create("work", text, { subject: "plan:flow", task: "1" }, settings);
test("delivery matches id or text in arrival order, never an unrelated message; queued requests do not cancel the current run", () => {
	const runs = new Runs(), first = make(runs, "same"), second = make(runs, "same"), third = make(runs, "third");
	assert.equal(runs.deliver({ text: "unknown" }), undefined);
	assert.equal(runs.deliver({ text: "same" }), first);
	runs.serve(first); runs.bind("old-call");
	assert.equal(first.open, true);
	assert.equal(runs.deliver({ id: third.id, text: "expanded words" }), third);
	runs.serve(third);
	assert.equal(first.open, false); assert.equal(first.controller.signal.aborted, true);
	assert.equal(runs.ownerOf("old-call"), first);
	assert.match(refusal(first, "edit", "model")!, /ended/);
	assert.equal(runs.deliver({ text: "same" }), second);
	assert.deepEqual(runs.pending, []);
});

test("settlement closes old calls; no stale call can gain the authority of a later request", () => {
	const runs = new Runs(), run = make(runs), queued = make(runs, "queued");
	runs.serve(runs.deliver({ id: run.id, text: "" })); runs.bind("call");
	assert.equal(runs.settle(true), run);
	assert.equal(run.open, false); assert.equal(runs.ownerOf("call"), undefined);
	assert.deepEqual(runs.pending, [queued]);
	runs.settle(false); assert.equal(queued.open, false); assert.deepEqual(runs.pending, []);
});

test("one refused call does not disable the rest, and live who-writes changes only revoke edits", () => {
	const runs = new Runs(), work = make(runs);
	assert.match(refusal(work, "pair_plan_write", "model")!, /not available/);
	assert.equal(refusal(work, "edit", "model"), undefined);
	assert.equal(refusal(work, "pair_report", "model"), undefined);
	assert.match(refusal(work, "edit", "user")!, /user is writing/);
	const user = runs.create("work", "x", {}, { ...settings, driver: "user" });
	assert.match(refusal(user, "edit", "model")!, /user is writing/);
	for (const purpose of ["plan", "guide", "feedback", "progress"] as const) assert.match(refusal(runs.create(purpose, "x", {}, settings), "edit", "model")!, /cannot edit/);
	const chat = runs.create("ordinary", "x", {}, { ...settings, driver: "user" });
	assert.equal(refusal(chat, "edit", "user"), undefined);
	assert.equal(refusal(chat, "compress", "user"), undefined);
	assert.equal(refusal(chat, "pair_ask", "user"), undefined);
	// Context tools stay available everywhere except Check my changes, whose few messages have nothing to fold.
	const check = Object.assign(runs.create("feedback", "x", {}, settings), { codeCheck: {} as NonNullable<Run["codeCheck"]> }), card = runs.create("guide", "x", { card: "c" }, settings);
	for (const tool of ["compress", "acp_status"]) { assert.match(refusal(check, tool, "user", true)!, /no context to manage/); assert.equal(refusal(card, tool, "user", true), undefined); }
	assert.equal(refusal(check, "read", "user"), undefined); assert.equal(refusal(check, "pair_lesson", "user"), undefined);
	chat.close(); assert.match(refusal(chat, "edit", "model")!, /ended/);
});

test("addition-like text, a driver or an append label never creates captured append authority", () => {
	const runs = new Runs();
	for (const purpose of ["work", "guide", "ordinary", "feedback", "progress", "plan"] as const) {
		const run = runs.create(purpose, "Add a task", { subject: "owner", step: "append" }, settings);
		assert.match(refusal(run, "pair_add_tasks", "model")!, /explicit addition request/i);
		run.close(); assert.match(refusal(run, "pair_add_tasks", "model")!, /explicit addition request/i);
	}
});

test("approval compiles the saved brief only; outlining and discussion can read source; unapproved external tools stay off", () => {
	const runs = new Runs(), plan = (step: "outline" | "discuss" | "approve") => runs.create("plan", "x", { subject: "plan:flow", step }, settings);
	for (const step of ["outline", "discuss"] as const) {
		assert.equal(refusal(plan(step), "read", "model"), undefined);
		assert.equal(refusal(plan(step), "bash", "model", true), undefined);
		assert.match(refusal(plan(step), "edit", "model")!, /cannot edit/);
	}
	assert.match(refusal(plan("approve"), "read", "model")!, /saved task data/);
	assert.match(refusal(plan("approve"), "bash", "model", true)!, /saved task data/);
	assert.equal(refusal(plan("approve"), "pair_plan_write", "model"), undefined);
	assert.match(refusal(runs.create("guide", "x", {}, settings), "spawn_agent", "user")!, /not available/);
	for (const purpose of ["plan", "work", "guide", "feedback", "progress", "ordinary"] as const) assert.equal(refusal(runs.create(purpose, "x", {}, settings), "bash", "model", true), undefined);
});
