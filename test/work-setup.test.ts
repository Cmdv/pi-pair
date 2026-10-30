import assert from "node:assert/strict";
import { test } from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import { addTasks, answerQuestions, approveTask, writeTask } from "../src/core/plan.ts";
import * as store from "../src/core/store.ts";
import { call, harness, KEY } from "./fixtures/shell.ts";

test("new no-plan work saves from the profile without another confirmation or a model request", async (t) => {
	const h = await harness(t, { seed: false });
	h.state.editorText = "An unrelated unsent draft";
	h.click("New work");
	assert.match(h.text(), /Name and plan/);
	for (const ch of "Named work") h.key(ch);
	h.click("Continue to profile"); assert.match(h.text(), /Choose with or without/);
	h.click("Without a plan"); h.click("Continue to profile");
	assert.match(h.text(), /Pairing and tests/);
	assert.doesNotMatch(h.text(), /Permissions|Start with this style/);
	h.click("You write"); h.click("Explain"); h.click("Before implementation (TDD)");
	assert.equal(store.entries(h.cwd).length, 0); assert.equal(store.defaults(h.cwd).driver, "model");
	h.click("Start work"); assert.doesNotMatch(h.text(), /Review and confirm|Confirm work setup/);
	for (let i = 0; i < 4; i++) h.key(KEY.enter);
	const [entry] = store.entries(h.cwd), work = store.loadWork(h.cwd, entry.id);
	assert.equal(entry.title, "Named work"); assert.equal(entry.onPlan, false);
	assert.equal(work.styleChosen, true); assert.equal(work.settings.driver, "user");
	assert.equal(work.settings.create, "tdd"); assert.equal(work.settings.run, "handback");
	assert.equal(h.state.editorText, "An unrelated unsent draft");
	assert.equal(h.state.tools.length, 0); assert.deepEqual(work.progress, {});
	assert.match(h.text(), /Work is set up/); assert.match(h.text(), /Write your first prompt/);
	assert.match(h.text(), /Work › Named work/); assert.match(h.text(), /Send to Work/);
	await h.say("Read a.txt and explain it", [call("read", "read", { path: "a.txt" })]);
	assert.equal(h.state.contracts.length, 2); assert.ok(h.state.contracts.every((contract) => /Guide/.test(contract)));
	assert.match(h.text(), /\[Work\]/); assert.doesNotMatch(h.text(), /Write your first prompt/);
	await h.say("A second work message"); assert.equal(h.state.contracts.length, 3);
	assert.deepEqual(h.errors, []);
});

test("Escape and Cancel setup discard drafts at every setup step", async (t) => {
	for (const step of ["details", "profile"]) for (const cancel of ["Escape", "Cancel setup"]) await t.test(`${step}: ${cancel}`, async (t) => {
		const h = await harness(t, { seed: false }); h.state.editorText = "Unsent draft";
		h.click("New work"); for (const ch of "Discard me") h.key(ch);
		if (step !== "details") { h.click("Without a plan"); h.click("Continue to profile"); h.click("You write"); }
		if (cancel === "Escape") h.key(KEY.esc); else h.click(cancel);
		assert.equal(store.entries(h.cwd).length, 0); assert.equal(store.defaults(h.cwd).driver, "model");
		assert.equal(h.state.tools.length, 0); assert.equal(h.state.editorText, "Unsent draft");
		assert.doesNotMatch(h.text(), /Work setup/); assert.deepEqual(h.errors, []);
	});
});

test("work name starts empty, can be erased, and setup actions share a row when they fit", async (t) => {
	const h = await harness(t, { seed: false }); h.click("New work");
	assert.doesNotMatch(h.text(), /a short work name|_pi:/);
	for (const ch of "Erase this") h.key(ch);
	for (let i = 0; i < "Erase this".length; i++) h.key("\x7f");
	h.click("Continue to profile"); assert.match(h.text(), /Give the work a name/);
	h.key(KEY.up); h.key(KEY.up); h.key(KEY.up); // Back to Work name.
	for (const ch of "Editable work") h.key(ch);
	const besideCancel = (label: string) => assert.ok(h.text().split("\n").some((line) => line.includes(label) && line.includes("Cancel setup")));
	besideCancel("Continue to profile");
	h.click("Without a plan"); h.click("Continue to profile"); besideCancel("Start work");
	h.click("Start work"); assert.equal(store.entries(h.cwd)[0].title, "Editable work");
	assert.deepEqual(h.errors, []);
});

test("Work library n creates work, while an open work keeps its Notes shortcut", async (t) => {
	const h = await harness(t);
	h.key("n"); assert.match(h.text(), /Open notes/); h.key(KEY.esc);
	h.key(KEY.esc); h.key(KEY.esc); assert.match(h.text(), /New work/);
	h.key("n"); assert.match(h.text(), /Work setup/); assert.doesNotMatch(h.text(), /Open notes/);
	h.key(KEY.esc); assert.match(h.text(), /New work/); assert.deepEqual(h.errors, []);
});

test("hiding setup keeps ordinary Pi input usable and restores the modal draft on return", async (t) => {
	const h = await harness(t, { seed: false });
	h.click("New work"); for (const ch of "Keep this name") h.key(ch);
	h.key(KEY.toggle); assert.equal(h.shown(), false);
	await h.say("An ordinary Pi message");
	assert.ok(h.session.messages.some((message) => message.role === "user"));
	assert.equal(h.state.contracts.length, 0); assert.equal(store.entries(h.cwd).length, 0);
	h.key(KEY.toggle); assert.match(h.text(), /Name and plan/); assert.match(h.text(), /Keep this name/);
	h.click("Cancel setup"); assert.deepEqual(h.errors, []);
});

test("slash stop discards unconfirmed setup without creating work or swallowing native input", async (t) => {
	const h = await harness(t, { seed: false });
	h.click("New work"); for (const ch of "Not confirmed") h.key(ch);
	h.click("Without a plan"); h.click("Continue to profile"); h.click("You write");
	await h.command("/pair:stop"); assert.equal(h.shown(), false);
	assert.equal(store.entries(h.cwd).length, 0); assert.equal(store.defaults(h.cwd).driver, "model");
	await h.say("Native after stopping setup"); assert.equal(h.state.contracts.length, 0);
	await h.command("/pair:start"); assert.doesNotMatch(h.text(), /Work setup|Not confirmed/);
	assert.deepEqual(h.errors, []);
});

test("profile changes to an existing subject are drafts and a confirmed driver change applies to the held request", async (t) => {
	const h = await harness(t, { style: false });
	await h.say("Guide this first request"); h.click("You write");
	assert.equal(h.work().settings.driver, "model"); assert.equal(h.work().styleChosen, undefined);
	h.key(KEY.esc); assert.equal(h.state.editorText, "Guide this first request");
	assert.equal(h.work().settings.driver, "model"); assert.equal(h.work().styleChosen, undefined);
	await h.say("Guide this first request"); h.click("You write");
	await h.pick("Save profile");
	assert.equal(h.work().settings.driver, "user"); assert.equal(h.state.contracts.length, 1);
	assert.match(h.state.contracts[0], /Guide/); assert.deepEqual(h.errors, []);
});

test("setup works at narrow widths and short heights with modal-only mouse and keyboard navigation", async (t) => {
	const h = await harness(t, { seed: false });
	h.click("New work"); for (const ch of "Small screen") h.key(ch);
	h.key(KEY.enter); h.key(KEY.enter); // select Without a plan, not Continue
	assert.match(h.text(), /Name and plan/); assert.equal(store.entries(h.cwd).length, 0);
	h.click("Continue to profile"); h.resize(16);
	for (const width of [38, 42, 64, 80, 130]) assert.ok(h.draw(width).every((line) => visibleWidth(line) === width));
	h.text(); assert.match(h.text(), /Work setup/);
	h.mouse({ type: "click", button: "left", x: 1, y: 3 }); assert.match(h.text(), /Work setup/);
	for (let i = 0; i < 15; i++) h.key(KEY.tab);
	assert.match(h.text(), /Start work/); h.key(KEY.enter);
	assert.match(h.text(), /Write your first prompt/); assert.equal(h.state.tools.length, 0);
	assert.deepEqual(h.errors, []);
});

test("a plan-backed work has its own name, rechecks approval, and never renames its plan", async (t) => {
	const h = await harness(t, { seed: false });
	const plan = store.createPlan(h.cwd, "Existing plan", "Keep the goal");
	let draft = addTasks(store.loadPlan(h.cwd, plan.id), ["Task"]);
	draft = writeTask(draft, "1", { text: "Implement this.", questions: [{ q: "How?", options: ["A", "B"] }] });
	draft = answerQuestions(draft, "1", { Q1: "A" }); draft = writeTask(draft, "1", { brief: "Do it." });
	store.savePlan(h.cwd, plan.id, draft, 0);
	h.click("New work"); for (const ch of "Work name") h.key(ch);
	h.click("With a plan"); h.click("Existing plan", true); h.click("Continue to profile");
	assert.match(h.text(), /Approve every task/); assert.equal(store.entryOf(h.cwd, plan.id)!.kind, "plan");
	const current = store.loadPlan(h.cwd, plan.id); store.savePlan(h.cwd, plan.id, approveTask(current, "1"), current.revision);
	h.click("Continue to profile");
	const readyPlan = store.loadPlan(h.cwd, plan.id);
	store.savePlan(h.cwd, plan.id, writeTask(readyPlan, "1", { text: "A changed task needs approval again." }), readyPlan.revision);
	h.click("Start work"); assert.match(h.text(), /Approve every task/);
	assert.equal(store.entryOf(h.cwd, plan.id)!.kind, "plan");
	const changed = store.loadPlan(h.cwd, plan.id); store.savePlan(h.cwd, plan.id, approveTask(changed, "1"), changed.revision);
	h.click("Start work");
	assert.equal(store.loadPlan(h.cwd, plan.id).title, "Existing plan");
	assert.equal(store.entryOf(h.cwd, plan.id)!.workTitle, "Work name");
	store.saveWork(h.cwd, plan.id, store.loadWork(h.cwd, plan.id));
	assert.equal(store.entryOf(h.cwd, plan.id)!.workTitle, "Work name");
	assert.equal(h.state.tools.length, 0); assert.match(h.text(), /Work › Work name/); assert.match(h.text(), /0% complete/);
	assert.doesNotMatch(h.text(), /Open notes|Write your first prompt/);
	await h.pick("1  Task"); assert.equal(h.state.contracts.length, 1);
	assert.equal(h.session.sessionManager.getSessionName(), "Work name");
	h.key("p"); assert.match(h.text(), /Existing plan/);
	h.key(KEY.esc); assert.match(h.text(), /plan·work\s+Existing plan/);
	h.key("w"); assert.match(h.text(), /Work › Work name/);
	assert.deepEqual(h.errors, []);
});
