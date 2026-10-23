import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultSettings } from "../src/core/settings.ts";
import { refusal, Runs } from "../src/run.ts";

const settings = defaultSettings(); // The model writes.
const make = (runs: Runs, purpose: Parameters<Runs["create"]>[0] = "work", text = "do it") => runs.create(purpose, text, { planName: "s", task: "1" }, settings);

test("a delivered message becomes the served request: matched by id, else by text in arrival order; unknown messages match nothing", () => {
	const runs = new Runs();
	const first = make(runs, "work", "same words"), second = make(runs, "guide", "same words"), own = make(runs, "plan", "dispatched");
	assert.equal(runs.deliver({ text: "never seen" }), undefined);
	assert.equal(runs.deliver({ text: "same words" }), first);
	assert.equal(runs.deliver({ id: own.id, text: "whatever the transcript says" }), own);
	assert.equal(runs.deliver({ text: "same words" }), second);
	assert.deepEqual(runs.pending, []);
});

test("queuing a request ends nothing; delivering the next one ends the one before it, and its calls stay bound to it", () => {
	const runs = new Runs();
	const current = make(runs);
	runs.serve(runs.deliver({ text: "do it" }));
	runs.bind("call-1");
	make(runs, "work", "queued while the first runs"); // Queued, not delivered.
	assert.equal(current.open, true);
	assert.equal(refusal(runs.ownerOf("call-1"), "edit", "model"), undefined);
	const next = runs.deliver({ text: "queued while the first runs" });
	runs.serve(next);
	assert.equal(current.open, false);
	assert.equal(current.controller.signal.aborted, true);
	assert.equal(runs.ownerOf("call-1"), current); // A late call from the old request cannot adopt the new one.
	assert.match(refusal(runs.ownerOf("call-1"), "edit", "model")!, /ended or its work was handed back/);
	runs.bind("call-2");
	assert.equal(runs.ownerOf("call-2"), next);
	assert.equal(refusal(next, "edit", "model"), undefined);
});

test("settling ends the served request and drops queued ones only when Pi no longer holds them", () => {
	const runs = new Runs();
	const served = make(runs), queued = make(runs, "work", "later");
	runs.serve(runs.deliver({ text: "do it" }));
	assert.equal(runs.settle(true), served);
	assert.deepEqual([served.open, queued.open, runs.pending.length, runs.serving], [false, true, 1, undefined]);
	assert.equal(runs.settle(false), undefined);
	assert.deepEqual([queued.open, runs.pending.length], [false, 0]);
});

test("one refused call is only a refusal: the same request's other tools keep working", () => {
	const runs = new Runs();
	const run = make(runs);
	assert.match(refusal(run, "pair_plan_write", "model")!, /not available for this kind of request/);
	assert.equal(refusal(run, "edit", "model"), undefined);
	assert.equal(refusal(run, "pair_report", "model"), undefined);
	assert.equal(refusal(run, "read", "model"), undefined);
});

test("what each kind of request may do, and who writes decides editing live", () => {
	const runs = new Runs();
	const user = { ...settings, driver: "user" as const };
	const allowed = (purpose: Parameters<Runs["create"]>[0], tool: string, driver: "user" | "model" = "model", own = settings) =>
		refusal(runs.create(purpose, "x", { planName: "s" }, own), tool, driver) === undefined;
	for (const purpose of ["plan", "guide", "feedback", "progress", "ordinary"] as const) assert.equal(allowed(purpose, "edit"), false, `${purpose} cannot edit`);
	assert.deepEqual(["pair_plan_write", "pair_note", "pair_report"].map((tool) => allowed("plan", tool)), [true, false, false]);
	assert.deepEqual(["pair_note", "pair_plan_write"].map((tool) => allowed("guide", tool, "user", user)), [true, false]);
	assert.equal(allowed("progress", "pair_read_task"), true);
	assert.equal(allowed("ordinary", "read"), true);
	// Switching to User stops a model run's edits immediately; switching to Model does not revive a run that began with the user writing.
	assert.equal(allowed("work", "edit", "user"), false);
	assert.equal(allowed("work", "edit", "model", user), false);
	assert.equal(allowed("work", "edit", "model"), true);
});

test("compile-only plan steps read saved task data only; discussion may read source", () => {
	const runs = new Runs();
	const plan = (step: "discuss" | "prepare") => runs.create("plan", "x", { planName: "s", step }, settings);
	assert.equal(refusal(plan("discuss"), "read", "model"), undefined);
	assert.match(refusal(plan("prepare"), "read", "model")!, /saved task data only/);
	assert.equal(refusal(plan("prepare"), "pair_plan_write", "model"), undefined);
});

test("shell and web research are open to every Pair request under the user's permissions, except compile-only steps and calls outside a request", () => {
	const runs = new Runs();
	for (const purpose of ["plan", "work", "guide", "feedback", "progress", "ordinary"] as const) {
		assert.equal(refusal(runs.create(purpose, "x", { planName: "s" }, settings), "bash", "user", true), undefined, `${purpose} may use the shell`);
	}
	assert.match(refusal(runs.create("plan", "x", { planName: "s", step: "prepare" }, settings), "web_search", "model", true)!, /saved task data only/);
	assert.match(refusal(undefined, "bash", "model", true)!, /does not belong to a Pair request/);
	assert.match(refusal(runs.create("guide", "x", {}, settings), "spawn_agent", "user")!, /not available/); // Anything else stays off.
});

test("closing a request cancels what it is waiting on", () => {
	const run = make(new Runs());
	run.close();
	assert.deepEqual([run.open, run.controller.signal.aborted], [false, true]);
	run.close(); // Closing again changes nothing.
});
