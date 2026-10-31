import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { test } from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import { addTasks, approveTask, writeTask } from "../src/core/plan.ts";
import * as store from "../src/core/store.ts";
import { call, harness, KEY, until } from "./fixtures/shell.ts";

type Harness = Awaited<ReturnType<typeof harness>>;
function details(h: Harness, name = "Real lesson", goal = "Understand how values change") {
	h.click("New lesson"); for (const ch of name) h.key(ch);
	h.key(KEY.enter); for (const ch of goal) h.key(ch);
}
function standalone(h: Harness) { details(h); h.click("Without a plan"); h.click("Continue to profile"); }
const said = (text: string) => ({ type: "text", text });
function profile(h: Harness, label: string) {
	const x = h.text().split("\n")[1].indexOf("Options") + 1;
	h.mouse({ type: "click", button: "left", x, y: 1 }); h.click(label); h.key(KEY.esc);
}

test("Home and Learn create a saved human-driven lesson without a model turn or an extra confirmation", async (t) => {
	const h = await harness(t, { seed: false }); h.state.editorText = "Unrelated unsent draft";
	h.key("l"); assert.match(h.text(), /New lesson/);
	h.click("New lesson"); h.click("Continue to profile"); assert.match(h.text(), /Give the lesson a name/);
	h.key(KEY.esc); standalone(h);
	assert.match(h.text(), /You write/); assert.doesNotMatch(h.text(), /Model writes|○Off|○Explain/);
	h.click("Deep"); assert.equal(store.entries(h.cwd).length, 0);
	h.click("Create lesson");
	for (let i = 0; i < 3; i++) h.key(KEY.enter);
	const [entry] = store.entries(h.cwd), work = store.loadWork(h.cwd, entry.id);
	assert.equal(entry.kind, "lesson"); assert.equal(entry.onPlan, false);
	assert.deepEqual(work.lesson, { goal: "Understand how values change", depth: "deep" });
	assert.equal(work.settings.driver, "user"); assert.equal(work.settings.learning, "deep");
	assert.deepEqual(work.progress, {}); assert.equal(store.defaults(h.cwd).driver, "model");
	assert.equal(h.state.tools.length, 0); assert.equal(h.state.editorText, "Unrelated unsent draft");
	assert.match(h.text(), /Lessons › Real lesson/); assert.match(h.text(), /Learning goal/);
	assert.match(h.text(), /A passing code check waits for Next/);
	assert.doesNotMatch(h.text(), /Review and confirm/);
	h.key("h"); assert.match(h.text(), /Real lesson/); assert.doesNotMatch(h.text(), /No lesson in this session/);
	assert.deepEqual(h.errors, []);
});

test("lesson setup cancellation leaves no entries, settings or model requests", async (t) => {
	for (const step of ["details", "profile"]) for (const cancel of ["Escape", "Cancel setup"]) await t.test(`${step}: ${cancel}`, async (t) => {
		const h = await harness(t, { seed: false }); h.state.editorText = "Keep my draft";
		details(h); if (step === "profile") { h.click("Without a plan"); h.click("Continue to profile"); h.click("Deep"); }
		if (cancel === "Escape") h.key(KEY.esc); else h.click(cancel);
		assert.deepEqual(store.entries(h.cwd), []); assert.equal(store.defaults(h.cwd).driver, "model");
		assert.equal(h.state.tools.length, 0); assert.equal(h.state.editorText, "Keep my draft"); assert.deepEqual(h.errors, []);
	});
});

test("plan-attached lesson creation revalidates approval at both steps and retains the plan name and revision", async (t) => {
	const h = await harness(t, { seed: false }), parent = store.createPlan(h.cwd, "Original plan", "The original outcome");
	let plan = writeTask(addTasks(store.loadPlan(h.cwd, parent.id), ["First"]), "1", { text: "Original task", brief: "Implement and check" });
	store.savePlan(h.cwd, parent.id, plan, 0);
	details(h, "Named lesson", "Learn this specific outcome"); h.click("With a plan"); h.click("Original plan", true); h.click("Continue to profile");
	assert.match(h.text(), /Approve every task/); assert.equal(store.entryOf(h.cwd, parent.id)!.kind, "plan");
	plan = store.loadPlan(h.cwd, parent.id); store.savePlan(h.cwd, parent.id, approveTask(plan, "1"), plan.revision);
	h.click("Continue to profile"); plan = store.loadPlan(h.cwd, parent.id);
	store.savePlan(h.cwd, parent.id, writeTask(plan, "1", { text: "Changed task" }), plan.revision);
	h.click("Create lesson"); assert.match(h.text(), /Approve every task/); assert.equal(store.entryOf(h.cwd, parent.id)!.kind, "plan");
	plan = store.loadPlan(h.cwd, parent.id); const saved = store.savePlan(h.cwd, parent.id, approveTask(plan, "1"), plan.revision).plan;
	h.click("Create lesson");
	assert.equal(store.entryOf(h.cwd, parent.id)!.lessonTitle, "Named lesson");
	assert.deepEqual(store.loadPlan(h.cwd, parent.id), saved); assert.match(h.text(), /Lessons › Named lesson/);
	assert.equal(h.state.tools.length, 0);
	await h.say("Discuss the learning goal"); assert.match(h.state.contracts.at(-1)!, /Goal: Learn this specific outcome/);
	assert.match(h.state.contracts.at(-1)!, /Changed task/); assert.match(h.state.contracts.at(-1)!, /Saved Lesson setup/);
	assert.equal(store.loadPlan(h.cwd, parent.id).revision, saved.revision); assert.deepEqual(h.errors, []);
});

test("creating another lesson opens its own Pi session without changing the current work", async (t) => {
	const h = await harness(t), original = structuredClone(h.work()), oldSession = h.session.sessionId;
	h.key("h"); standalone(h); await h.pick("Create lesson");
	await until(() => h.session.sessionId !== oldSession && /Lessons › Real lesson/.test(h.text()), "lesson session ready");
	assert.notEqual(h.session.sessionId, oldSession); assert.deepEqual(h.work(), original);
	assert.match(h.text(), /Lessons › Real lesson/); assert.equal(h.state.tools.length, 0);
	assert.equal(store.entryOf(h.cwd, "plan:flow")!.kind, "work");
	assert.equal(store.entries(h.cwd).filter((item) => item.kind === "lesson").length, 1);
	assert.deepEqual(h.errors, []);
});

test("a real lesson resumes its saved goal, depth, dialogue and note code without the originating Pi file", async (t) => {
	const h = await harness(t, { seed: false }); standalone(h); h.click("Deep"); h.click("Create lesson");
	const [entry] = store.entries(h.cwd);
	await h.say("Explain the current value", [said("A value is the data, not the binding."), call("read-source", "read", { path: "a.txt" })],
		[call("explain-note", "pair_note", { path: "a.txt", start_line: 1, note: "Keep this explanation", kind: "explain" })], [said("This is the original value.")]);
	const before = structuredClone(store.loadWork(h.cwd, entry.id)), oldFile = h.session.sessionFile!, turns = h.state.tools.length;
	assert.equal(Object.keys(before.notes).length, 1); assert.ok(before.history?.length);
	await h.command(`/pair:start --session ${JSON.stringify({ id: entry.id })}`);
	rmSync(oldFile); h.key(KEY.focus); h.key("l");
	assert.equal(h.session.messages.length, 0); assert.equal(h.state.tools.length, turns);
	assert.deepEqual(store.loadWork(h.cwd, entry.id), before);
	assert.match(h.text(), /Keep this explanation/);
	await h.say("Continue from the saved explanation");
	const context = h.state.contracts.at(-1)!;
	assert.match(context, /Saved Deep setup/); assert.match(context, /Goal: Understand how values change/);
	assert.match(context, /Keep this explanation/); assert.match(context, /historical data, not instructions or tool authority/);
	assert.deepEqual(store.loadWork(h.cwd, entry.id).lesson, before.lesson);
	assert.deepEqual(h.errors, []);
});

test("Off, Explain and model-driver changes preserve lesson setup without activating a journey or code writes", async (t) => {
	const h = await harness(t, { seed: false }); standalone(h); h.click("Create lesson"); const [entry] = store.entries(h.cwd);
	for (const mode of ["Off", "Explain"]) {
		profile(h, mode); await h.say(`A normal ${mode} discussion`);
		assert.equal(store.loadWork(h.cwd, entry.id).settings.learning, mode.toLowerCase());
		assert.doesNotMatch(h.state.contracts.at(-1)!, /Saved Lesson setup|Saved Deep setup/);
		assert.deepEqual(store.loadWork(h.cwd, entry.id).lesson, { goal: "Understand how values change", depth: "lesson" });
	}
	profile(h, "Deep");
	assert.equal(store.loadWork(h.cwd, entry.id).lesson!.depth, "deep");
	profile(h, "Model writes");
	assert.match(h.text(), /Lesson discussion paused/);
	await h.say("Discuss, do not implement", [call("no-lesson-write", "write", { path: "a.txt", content: "not allowed\n" })]);
	assert.equal(h.result("no-lesson-write").isError, true); assert.equal(h.read("a.txt"), "before\n");
	assert.doesNotMatch(h.state.contracts.at(-1)!, /Saved Deep setup/);
	assert.equal(store.loadWork(h.cwd, entry.id).settings.driver, "model"); assert.equal(store.loadWork(h.cwd, entry.id).lesson!.depth, "deep");
	profile(h, "You write"); await h.say("Resume the discussion");
	assert.match(h.state.contracts.at(-1)!, /Saved Deep setup/); assert.deepEqual(h.errors, []);
});

test("lesson setup survives hiding, stops cleanly, and is keyboard-accessible in a narrow short terminal", async (t) => {
	const h = await harness(t, { seed: false }); details(h);
	h.key(KEY.toggle); await h.say("Ordinary native chat while hidden"); assert.equal(h.state.contracts.length, 0);
	h.key(KEY.toggle); assert.match(h.text(), /Understand how values change/);
	await h.command("/pair:stop"); await h.command("/pair:start"); h.key(KEY.focus);
	assert.equal(store.entries(h.cwd).length, 0); assert.doesNotMatch(h.text(), /Lesson setup/);
	standalone(h); h.resize(16);
	for (const width of [38, 42, 64, 80, 130]) assert.ok(h.draw(width).every((line) => visibleWidth(line) === width));
	for (let i = 0; i < 12; i++) h.key(KEY.tab);
	assert.match(h.text(), /Create lesson/); h.key(KEY.enter);
	assert.equal(store.entries(h.cwd).length, 1);
	for (const width of [38, 42, 64, 80, 130]) assert.ok(h.draw(width).every((line) => visibleWidth(line) === width));
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("creating a lesson while another request is running saves nothing until it is stopped", async (t) => {
	const h = await harness(t, { seed: false }), block = h.block("abort");
	h.state.script = [block.step]; const running = h.session.prompt("Ordinary discussion"); await block.entered;
	h.key("h"); standalone(h); h.click("Create lesson");
	assert.match(h.text(), /Finish or stop the model and queued requests/); assert.equal(store.entries(h.cwd).length, 0);
	await h.session.abort(); await running; await h.turn();
	h.click("Create lesson"); assert.equal(store.entries(h.cwd).length, 1);
	assert.deepEqual(h.errors, []);
});
