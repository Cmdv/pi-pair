/** Draft readiness is distinct from approval and updates per successful task save, not per model turn. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import { addTasks, answerQuestions, approveTask, checkPlan, finishInitialOutline, markdown, newPlan, stateOf, workable, writeTask } from "../src/core/plans/plan.ts";
import { Shell } from "../src/app/session.ts";
import { WAVE } from "../src/view/theme/paint.ts";
import { taskStatus } from "../src/view/pages/plans/page.ts";
import type { Ctx } from "../src/view/shell/state.ts";
import { call, harness, KEY, until } from "./fixtures/shell.ts";
import { fixture, planToken } from "./workspace-fixtures.ts";

const outline = () => addTasks(newPlan("Flow", "Build it"), ["First", "Second"]);
const owner = (h: Awaited<ReturnType<typeof harness>>) => (h.session.sessionManager.getBranch().findLast((entry) => entry.type === "custom" && entry.customType === "pi-pair") as { data?: { subject?: string } } | undefined)?.data?.subject;

test("saved task text means ready to discuss, never implicit approval or implementation authority", () => {
	let plan = outline(); assert.equal(stateOf(plan.tasks[0]), "drafting");
	plan = writeTask(plan, "1", { research: "Useful finding" }); assert.equal(stateOf(plan.tasks[0]), "drafting");
	plan = writeTask(plan, "1", { text: "The first outcome" }); assert.equal(stateOf(plan.tasks[0]), "ready");
	plan = writeTask(plan, "2", { text: "The second outcome", questions: [{ q: "Which direction?" }] });
	plan = checkPlan(JSON.parse(JSON.stringify(plan)));
	assert.ok(plan.tasks.every((task) => stateOf(task) === "ready")); assert.equal(workable(plan), false);
	assert.match(markdown(plan), /First \(ready\)/); assert.ok(plan.tasks.every((task) => !task.brief && !task.approved));
	plan = writeTask(plan, "1", { text: " " }); assert.equal(stateOf(plan.tasks[0]), "drafting");
});

test("initial outline needs an explicit persisted boundary before approval or answers", async (t) => {
	const f = fixture(t); f.store.acquire();
	const start = (await f.store.createPlan({ title: "Wave", goal: "Build the flow", initialOutline: "drafting" })).value;
	const reload = () => f.store.inspect()!.plans[start.id];
	assert.equal(reload().initialOutline, "drafting");
	assert.throws(() => finishInitialOutline({ ...newPlan("Wave", "Build the flow"), initialOutline: "drafting" }), /Save names and text/);
	let partial = addTasks({ ...newPlan("Wave", "Build the flow"), initialOutline: "drafting" }, ["First", "Second"]);
	await f.store.editPlan(planToken(reload()), { tasks: partial.tasks });
	assert.throws(() => finishInitialOutline(partial), /Save names and text/);
	partial = writeTask(partial, "1", { text: "Saved text", questions: [{ q: "Which source?", options: ["A", "B"] }] });
	await f.store.editPlan(planToken(reload()), { tasks: partial.tasks });
	assert.equal(reload().tasks[0].text, "Saved text");
	assert.equal(reload().initialOutline, "drafting", "the saved name/text boundary survives a reader reload");
	assert.throws(() => finishInitialOutline(partial), /Save names and text/);
	const answered = answerQuestions(partial, "1", { Q1: "A" });
	await assert.rejects(f.store.editPlan(planToken(reload()), { tasks: answered.tasks }), /cannot be approved or answered/);
	await assert.rejects(f.store.editPlan(planToken(reload()), { tasks: approveTask(writeTask(partial, "2", { text: "Saved second", brief: "Done when: saved." }), "2").tasks }), /cannot be approved or answered/);
	await assert.rejects(f.store.editPlan(planToken(reload()), { initialOutline: "ready" }), /Save every initial task draft/);
	await assert.rejects(f.store.createWork({ title: "Too soon", plan: planToken(reload()) }), /initial|ready|approved/i);
	partial = writeTask(partial, "2", { text: "Saved second" });
	await f.store.editPlan(planToken(reload()), { tasks: partial.tasks });
	assert.equal(reload().initialOutline, "drafting", "a complete set of task texts alone cannot unlock discussion");
	await f.store.editPlan(planToken(reload()), { initialOutline: finishInitialOutline(partial).initialOutline });
	assert.equal(reload().initialOutline, "ready");
	await assert.rejects(f.store.editPlan(planToken(reload()), { initialOutline: "drafting" }), /cannot return to drafting/);
	await f.store.editPlan(planToken(reload()), { tasks: addTasks(partial, ["Later"]).tasks });
	assert.equal(reload().initialOutline, "ready", "later additions never reset the initial outline");
	await f.store.editPlan(planToken(reload()), { tasks: answerQuestions({ ...partial, tasks: reload().tasks }, "1", { Q1: "A" }).tasks });
	assert.equal(reload().tasks[0].questions[0].answer, "A", "saved task answers unlock after the ready boundary");
});

test("a scoped task updates its static readiness after a successful save while shared activity owns loading", async (t) => {
	const shell = new Shell({} as ExtensionAPI); t.after(() => shell.dispose()); const f = fixture(t); f.store.acquire();
	const plan = (await f.store.createPlan({ title: "Flow", goal: "Build it", tasks: outline().tasks })).value;
	shell.subject = plan.id; shell.active = shell.on = true;
	const run = await shell.newRun(f.root, "Refine it", { key: "task:1", label: "First", place: "task" }, "plan", { subject: plan.id, task: "1", step: "discuss" });
	shell.runs.serve(shell.runs.deliver({ id: run.id, text: run.text }));
	const c = { shell, ctx: { cwd: f.root }, s: { place: "task", frame: 0, unread: new Set<string>() } } as unknown as Ctx;
	const task = writeTask(outline(), "1", { text: "A saved task" }).tasks[0];
	assert.equal(taskStatus(c, task).glyph, "○"); assert.equal(taskStatus(c, task).word, "working");
	run.planWritten.add("1"); assert.match(taskStatus(c, task).word, /ready to discuss/);
	assert.ok(!WAVE.includes(taskStatus(c, task).glyph));
	run.planWritten.delete("1"); assert.equal(taskStatus(c, task).word, "working", "another write updates status without another loader");
	run.close(); assert.match(taskStatus(c, task).word, /ready to discuss/);
	assert.equal(taskStatus(c, outline().tasks[1]).word, "waiting for draft", "interruption cannot leave an endless loader");
});

test("partial outline cards are browse-only across an interruption, and explicit completion restores drafting controls", async (t) => {
	const h = await harness(t, { seed: false, permissionConfig: { permission: { "*": "deny" } } });
	h.click("New plan"); for (const ch of "Wave plan") h.key(ch); h.key(KEY.tab); for (const ch of "Build the flow") h.key(ch);
	const first = h.block("release", [call("first-draft", "pair_plan_write", { kind: "task", id: "1", text: "The first saved outcome", brief: "Deliver the first outcome. Check the result.", research: "Reuse the existing file." })]);
	const second = h.block("release", [call("second-draft", "pair_plan_write", { kind: "task", id: "2", text: "The second saved outcome" })]);
	const finish = h.block("abort");
	h.state.script = [[call("names", "pair_plan_write", { kind: "tasks", names: ["First", "Second"] })], first.step, second.step, finish.step];
	// Creating saves the Plan; outlining waits for the explicit session choice.
	h.key(KEY.enter); await h.turn(); assert.equal(h.state.contracts.length, 0);
	assert.match(h.text(), /Which Pi session/); h.click("Keep current session");
	try {
		await first.entered; assert.match(h.state.contracts[0], /Outline the smallest useful set of tasks/); assert.match(h.text(), /Plans › Wave plan/);
		assert.equal(h.result("names").isError, false); assert.equal((h.text().match(/drafting/g) ?? []).length, 2);
		assert.match(h.text(), /Build the flow/); assert.match(h.text(), /Outlining the initial task set/);
		assert.doesNotMatch(h.text(), /approved|Enter opens a task|Linked work|No linked work yet|Add task|Create new work/);
		await until(() => h.text().includes("Updating plan"), "shared outlining activity");
		await new Promise((resolve) => setTimeout(resolve, 120));
		assert.ok(!WAVE.some((glyph) => h.text().includes(glyph)));
		const before = h.draw().map(stripTerminalSequences).join("\n"), renders = h.state.renders;
		await new Promise((resolve) => setTimeout(resolve, 160));
		assert.ok(h.state.renders > renders); assert.equal(h.draw().map(stripTerminalSequences).join("\n"), before, "static public activity does not invent progress with a spinner; Pi owns its separate native loader");
		first.release(); await second.entered;
		assert.equal(h.result("first-draft").isError, false); assert.match(h.text(), /draft saved · outlining/);
		assert.doesNotMatch(h.text(), /ready to discuss|approved|to answer|Enter opens a task|Linked work/);
		h.click("1  First"); assert.match(h.text(), /Initial outline incomplete · browse only/); assert.match(h.text(), /The first saved outcome/);
		assert.match(h.text(), /Implementation brief[\s\S]*Deliver the first outcome/);
		assert.doesNotMatch(h.text(), /Ask|Answer questions|Approve|Accept|approved|Talk about task/);
		h.key(KEY.esc); await until(() => h.text().includes("Updating plan"), "shared activity after leaving a task"); assert.ok(!WAVE.some((glyph) => h.text().includes(glyph)), "unfinished tasks use static status, not duplicate loaders");
		second.release(); await finish.entered;
		assert.equal(h.result("second-draft").isError, false); assert.equal((h.text().match(/draft saved · outlining/g) ?? []).length, 2);
		assert.doesNotMatch(h.text(), /approved|ready to discuss|Create new work|Linked work|Enter opens a task|to answer/);
		assert.ok(!WAVE.some((glyph) => h.text().includes(glyph)));
		assert.equal(h.dialogText(), "", "Pair tools do not show permission prompts even with deny rules");
	} finally { first.release(); second.release(); await h.session.abort(); await h.turn(); }
	const id = Object.values(h.snapshot().plans).find((plan) => plan.title === "Wave plan")!.id;
	assert.equal(h.snapshot().plans[id].initialOutline, "drafting", "interruption does not infer readiness from both saved texts");
	assert.equal(h.snapshot().plans[id].tasks[0].approved, undefined, "a saved brief cannot accept an interrupted draft");
	assert.match(h.text(), /Initial outlining stopped · Saved: 2 tasks, 2 draft texts/);
	const callsAtStop = h.state.contracts.length;
	h.key("π"); await h.say("Unrelated request", [{ type: "text", text: "Unrelated reply." }]);
	assert.equal(h.state.contracts.length, callsAtStop, "an unrelated native request did not dispatch a Plan continuation");
	assert.match(JSON.stringify(h.session.messages), /Unrelated reply/);
	h.key("p"); assert.match(h.text(), /Initial outlining stopped · Saved: 2 tasks, 2 draft texts/);
	h.click("Details"); assert.match(h.text(), /stopped before it finished|fresh continuation/); h.key(KEY.esc);
	h.click("1  First"); assert.match(h.text(), /Initial outline incomplete · browse only|Initial outlining stopped/); assert.doesNotMatch(h.text(), /Answer questions|Approve|Ask/);
	const beforeAttempt = h.state.contracts.length;
	await h.say("Amend task early", [{ type: "text", text: "Must not run." }]);
	assert.equal(h.snapshot().plans[id].initialOutline, "drafting"); assert.equal(h.state.contracts.length, beforeAttempt, "task-specific prompt is rejected before a run");
	await h.pick("Close"); h.key(KEY.esc); assert.match(h.text(), /Initial outlining stopped/); assert.doesNotMatch(h.text(), /approved|Linked work|Enter opens a task/);
	await h.say("Continue the outline", [call("too-early", "pair_plan_write", { kind: "ready", goal: "Surprise" })], [call("ready", "pair_plan_write", { kind: "ready" })]);
	assert.ok(h.result("too-early")?.isError, "completion accepts no other fields");
	assert.equal(h.result("ready")?.isError, false);
	assert.equal(h.snapshot().plans[id].initialOutline, "ready"); assert.match(h.state.contracts.at(-1)!, /Outline the smallest useful set of tasks/);
	assert.doesNotMatch(h.text(), /Initial outlining stopped|Initial outline incomplete · Initial outlining/);
	assert.match(h.text(), /Initial task set ready|0 of 2 approved/); assert.match(h.text(), /Enter opens a task|Linked work/);
	h.click("1  First"); assert.match(h.text(), /ready to discuss|Ask/); assert.match(h.text(), /Deliver the first outcome|Accept/); assert.doesNotMatch(h.text(), /Browse this draft now/);
	assert.equal(h.read("a.txt"), "before\n"); assert.deepEqual(h.errors, []);
});

test("an interrupted zero-task outline stays visibly pending and can resume", async (t) => {
	const h = await harness(t, { seed: false });
	h.click("New plan"); for (const ch of "Zero plan") h.key(ch); h.key(KEY.tab); for (const ch of "Decide what to build") h.key(ch);
	const waiting = h.block("abort"); h.state.script = [waiting.step]; h.key(KEY.enter); await h.turn(); h.click("Keep current session");
	try {
		await waiting.entered; assert.match(h.text(), /Decide what to build|Outlining the initial task set/);
		assert.doesNotMatch(h.text(), /approved|Enter opens a task|Linked work|No linked work yet|Add task|Create new work/);
	} finally { await h.session.abort(); await h.turn(); }
	const id = Object.values(h.snapshot().plans).find((plan) => plan.title === "Zero plan")!.id;
	assert.equal(h.snapshot().plans[id].initialOutline, "drafting"); assert.deepEqual(h.snapshot().plans[id].tasks, []);
	assert.match(h.text(), /d Details · Initial outlining stopped/);
	h.key("d"); assert.match(h.text(), /stopped before it finished/); assert.match(h.text(), /Saved: 0 tasks/);
	h.click("Dismiss", true); assert.doesNotMatch(h.text(), /Initial outlining stopped/);
	assert.equal(h.snapshot().plans[id].initialOutline, "drafting", "dismissing feedback cannot mark a Plan ready");
	await h.say("Continue with tasks", [call("new-names", "pair_plan_write", { kind: "tasks", names: ["First"] })], [call("new-text", "pair_plan_write", { kind: "task", id: "1", text: "Build the first part" })], [call("finish-set", "pair_plan_write", { kind: "ready" })]);
	assert.equal(h.result("finish-set")?.isError, false); assert.equal(h.snapshot().plans[id].initialOutline, "ready");
	assert.match(h.text(), /0 of 1 approved|Enter opens a task/); assert.deepEqual(h.errors, []);
});

test("a failed outline tool leaves its saved partial task and an inspectable Plan notice", async (t) => {
	const h = await harness(t, { seed: false });
	h.click("New plan"); for (const ch of "Failed outline") h.key(ch); h.key(KEY.tab); for (const ch of "Draft a task") h.key(ch);
	h.state.script = [[call("names", "pair_plan_write", { kind: "tasks", names: ["First"] })],
		[call("text", "pair_plan_write", { kind: "task", id: "1", text: "Saved partial task" })],
		[call("failed-ready", "pair_plan_write", { kind: "ready", goal: "Unrequested change" })]];
	h.key(KEY.enter); await h.turn(); h.click("Keep current session"); await h.turn();
	assert.equal(h.result("text")?.isError, false); assert.ok(h.result("failed-ready")?.isError);
	const plan = Object.values(h.snapshot().plans).find((item) => item.title === "Failed outline")!;
	assert.equal(plan.initialOutline, "drafting"); assert.equal(plan.tasks[0].text, "Saved partial task");
	assert.match(h.text(), /Initial outlining failed · Saved: 1 task, 1 draft text/);
	h.click("Details"); assert.match(h.text(), /failed|ready|fields/i); h.key(KEY.esc);
	h.click("1  First"); assert.match(h.text(), /Initial outline incomplete · browse only/);
	assert.doesNotMatch(h.text(), /t Try again/, "a task cannot retry a failure belonging to the Plan"); assert.doesNotMatch(h.text(), /Answer questions|Approve/);
	assert.deepEqual(h.errors, []);
});

test("a names-only outline resumes after interruption without mistaking saved cards for a finished set", async (t) => {
	const h = await harness(t, { seed: false });
	h.click("New plan"); for (const ch of "Names plan") h.key(ch); h.key(KEY.tab); for (const ch of "Build two parts") h.key(ch);
	const waiting = h.block("abort");
	h.state.script = [[call("names-only", "pair_plan_write", { kind: "tasks", names: ["First", "Second"] })], waiting.step];
	h.key(KEY.enter); await h.turn(); h.click("Keep current session");
	try {
		await waiting.entered; assert.equal(h.result("names-only")?.isError, false);
		assert.match(h.text(), /First|Second|Outlining the initial task set/);
		assert.doesNotMatch(h.text(), /approved|Enter opens a task|Linked work|to answer/);
	} finally { await h.session.abort(); await h.turn(); }
	const id = Object.values(h.snapshot().plans).find((plan) => plan.title === "Names plan")!.id;
	assert.equal(h.snapshot().plans[id].initialOutline, "drafting"); assert.deepEqual(h.snapshot().plans[id].tasks.map((task) => task.text), ["", ""]);
	h.click("1  First"); assert.match(h.text(), /No task text saved|Browse this draft now/); h.key(KEY.esc);
	await h.say("Finish the initial outline", [call("premature-ready", "pair_plan_write", { kind: "ready" })],
		[call("first-text", "pair_plan_write", { kind: "task", id: "1", text: "First part" })],
		[call("second-text", "pair_plan_write", { kind: "task", id: "2", text: "Second part" })],
		[call("now-ready", "pair_plan_write", { kind: "ready" })]);
	assert.ok(h.result("premature-ready")?.isError);
	assert.equal(h.result("now-ready")?.isError, false); assert.equal(h.snapshot().plans[id].initialOutline, "ready");
	assert.match(h.text(), /Enter opens a task/); assert.deepEqual(h.errors, []);
});

test("a failed task draft preserves saved text and answers, with scoped detail until acknowledged, even after another task write", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] });
	h.click("1  First"); h.state.editorText = "Unsent native draft";
	await h.say("Refine the first task", [call("draft", "pair_plan_write", { kind: "task", id: "1", text: "Saved before failure" })],
		[call("failed", "pair_plan_write", { kind: "task", id: "2", text: "Wrong task" })]);
	assert.equal(h.result("draft")?.isError, false); assert.ok(h.result("failed")?.isError);
	assert.match(h.text(), /! failed/); h.key("d");
	assert.match(h.text(), /Saved: task name and draft text; 1 recorded answer/); assert.match(h.text(), /What the model was told/); h.key(KEY.esc);
	assert.match(h.text(), /Saved before failure/); assert.equal(h.snapshot().plans[h.planId].tasks[0].questions[0].answer, "saved");
	assert.equal(h.state.editorText, "Unsent native draft");
	h.click("Details"); assert.match(h.text(), /Task 1|task 1|plan request/i); h.key(KEY.esc);
	h.key(KEY.esc); assert.doesNotMatch(h.text(), /! failed/);
	h.click("2  Second"); await h.say("Refine a different task", [call("other-draft", "pair_plan_write", { kind: "task", id: "2", text: "An unrelated saved change" })]);
	assert.equal(h.result("other-draft")?.isError, false);
	const count = h.state.contracts.length;
	h.key(KEY.esc); h.click("1  First");
	assert.match(h.text(), /! failed/); assert.equal(h.state.contracts.length, count, "navigation made no recovery request");
	await h.say("Continue drafting the first task", [call("recovered-draft", "pair_plan_write", { kind: "task", id: "1", text: "Recovered draft" })]);
	assert.equal(h.result("recovered-draft")?.isError, false); assert.match(h.text(), /! failed/, "later success does not hide an error");
	h.key("d"); h.click("Close", true); assert.doesNotMatch(h.text(), /! failed/);
	assert.equal(h.snapshot().plans[h.planId].tasks[0].questions[0].answer, "saved");
	assert.equal(h.state.editorText, "Unsent native draft"); assert.deepEqual(h.errors, []);
});

test("cancelling task drafting keeps the recorded answer but not an unsubmitted live selection", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] });
	h.click("1  First"); h.state.editorText = "Unsent native draft";
	h.state.script = [[call("saved-draft", "pair_plan_write", { kind: "task", id: "1", text: "A saved partial draft" })],
		[call("unsubmitted", "pair_ask", { questions: [{ label: "Scope", question: "Which scope?", options: ["Small", "Large"] }] })]];
	const prompt = h.session.prompt("Draft and clarify the first task");
	try {
		await until(() => h.nativeDock().includes("? questions"), "live question before cancellation");
		h.click("Small"); assert.equal(h.result("unsubmitted"), undefined);
	} finally { await h.session.abort(); await prompt; await h.turn(); }
	assert.match(h.text(), /! Interrupted/); h.key("d");
	assert.match(h.text(), /Saved: task name and draft text; 1 recorded answer/); assert.match(h.text(), /Why it stopped/); h.key(KEY.esc);
	assert.match(h.text(), /A saved partial draft/);
	assert.equal(h.snapshot().plans[h.planId].tasks[0].questions[0].answer, "saved");
	assert.equal(h.result("unsubmitted")?.details?.answers?.[0] ?? null, null, "a local choice was not submitted");
	assert.equal(h.state.editorText, "Unsent native draft");
	assert.deepEqual(h.errors, []);
});

test("pre-task clarifications stay actionable with folded discussion and partial tasks, without unlocking task answers", async (t) => {
	const h = await harness(t, { seed: false });
	h.click("New plan"); for (const ch of "Clarify plan") h.key(ch); h.key(KEY.tab); for (const ch of "Choose direction") h.key(ch);
	const block = h.block("release", [call("clarify", "pair_ask", { questions: [{ label: "Direction", question: "Which direction first?", options: ["Left", "Right"] }] })]);
	h.state.script = [[call("names", "pair_plan_write", { kind: "tasks", names: ["Chosen task"] })],
		[call("draft", "pair_plan_write", { kind: "task", id: "1", text: "A partial draft", questions: [{ q: "Which saved answer?", options: ["A", "B"] }] })], block.step,
		[call("after-answer", "pair_plan_write", { kind: "task", id: "1", text: "Completed after clarification" })]];
	h.key(KEY.enter); await h.turn(); h.click("Keep current session");
	await block.entered;
	try {
		h.click("1  Chosen task"); assert.match(h.text(), /Browse this draft now|A partial draft/); assert.doesNotMatch(h.text(), /Answer questions|Approve/);
		h.key("k"); block.release(); await until(() => h.nativeDock().includes("? questions"), "pre-task question");
		assert.match(h.text(), /Everywhere/); assert.equal(h.result("clarify"), undefined);
		h.key(KEY.esc); assert.match(h.text(), /↩ Reply in Plan/); h.key("r"); assert.match(h.text(), /Which direction first\?/); assert.match(h.text(), /0 of 1 answered/);
		h.key(KEY.right); h.key(KEY.enter); h.key(KEY.enter); await h.turn();
	} finally { block.release(); await h.session.abort(); }
	assert.equal(h.result("clarify")?.isError, false); assert.equal(h.result("after-answer")?.isError, false);
	assert.equal(Object.values(h.snapshot().plans).find((plan) => plan.title === "Clarify plan")!.initialOutline, "drafting");
	assert.equal(Object.values(h.snapshot().plans).find((plan) => plan.title === "Clarify plan")!.tasks[0].questions[0].answer, undefined);
	assert.deepEqual(h.errors, []);
});

test("live picks stay local until submitted, and Cancel sends no answer or agreement", async (t) => {
	const h = await harness(t, { seed: false });
	h.click("New plan"); for (const ch of "Local plan") h.key(ch); h.key(KEY.tab); for (const ch of "Plan decision") h.key(ch);
	h.state.script = [[call("local", "pair_ask", { questions: [
		{ label: "Scope", question: "Which scope?", options: ["Small", "Large"] },
		{ label: "Timing", question: "When?", options: ["Now", "Later"] },
	] })], [{ type: "text", text: "The skipped question grants no decision." }]];
	h.key(KEY.enter); await h.turn(); h.click("Keep current session");
	await until(() => h.nativeDock().includes("? questions"), "live question");
	h.click("Small"); assert.match(h.text(), /1 of 2 answered/); assert.match(h.text(), /When\?/);
	assert.equal(h.result("local"), undefined, "a local choice is not a submitted set");
	h.click("Cancel", true); await h.turn();
	const plan = Object.values(h.snapshot().plans).find((item) => item.title === "Local plan")!;
	assert.deepEqual(plan.tasks, []); assert.equal(plan.initialOutline, "drafting");
	assert.deepEqual(h.result("local")?.details.answers, [null, null], "skipping discards the partial local selection");
	assert.match(h.result("local")?.content[0].text, /No decision or authorization was given/);
	assert.doesNotMatch(h.text(), /Clarification waiting/);
	assert.deepEqual(h.errors, []);
});

for (const cancel of ["button", "escape"] as const) test(`cancelling new Plan session choice via ${cancel} leaves no Plan or request`, async (t) => {
	const h = await harness(t, { overview: true }), session = h.session, before = h.snapshot(), first = session.sessionManager.getSessionId(), previousOwner = owner(h);
	h.state.editorText = "Unsent native draft";
	h.key("h"); h.click("New plan"); for (const ch of "Not yet saved") h.key(ch); h.key(KEY.tab); for (const ch of "Outline later") h.key(ch);
	h.key(KEY.enter); await h.turn();
	assert.match(h.text(), /Which Pi session/); assert.deepEqual(h.snapshot(), before);
	if (cancel === "button") await h.pick("Cancel"); else { h.key(KEY.esc); await h.turn(); }
	assert.deepEqual(h.snapshot(), before); assert.equal(h.session, session); assert.equal(h.session.sessionManager.getSessionId(), first); assert.equal(owner(h), previousOwner);
	assert.equal(h.state.editorText, "Unsent native draft"); assert.equal(h.state.contracts.length, 0);
	assert.deepEqual(h.errors, []);
});

test("a created Plan adopts the current Pi session only after confirmation and starts outlining", async (t) => {
	const h = await harness(t, { overview: true }), session = h.session, previous = owner(h);
	h.key("h"); h.click("New plan"); for (const ch of "Current plan") h.key(ch); h.key(KEY.tab); for (const ch of "Outline in current session") h.key(ch);
	h.state.script = [[]]; h.key(KEY.enter); await h.turn();
	assert.equal(owner(h), previous); assert.equal(Object.values(h.snapshot().plans).filter((plan) => plan.title === "Current plan").length, 0);
	await h.pick("Keep current session"); await until(() => h.state.contracts.length === 1, "current session outline request"); await h.turn();
	const saved = Object.values(h.snapshot().plans).find((plan) => plan.title === "Current plan");
	assert.ok(saved); assert.equal(owner(h), saved.id); assert.equal(h.session, session); assert.match(h.state.contracts[0], /Outline the smallest useful set of tasks/);
	assert.deepEqual(h.errors, []);
});

test("a cancelled native session switch reports the already saved Plan and how to reopen it", async (t) => {
	const h = await harness(t, { overview: true, extensions: [(pi) => { pi.on("session_before_switch", () => ({ cancel: true })); }] });
	const first = h.session.sessionManager.getSessionId(), previousOwner = owner(h); h.state.editorText = "Keep this draft";
	h.key("h"); h.click("New plan"); for (const ch of "Saved despite failure") h.key(ch); h.key(KEY.tab); for (const ch of "Outline in another session") h.key(ch);
	h.key(KEY.enter); await h.turn(); assert.equal(Object.values(h.snapshot().plans).filter((plan) => plan.title === "Saved despite failure").length, 0);
	await h.pick("Start new session");
	await until(() => h.text().includes("remains saved"), "saved Plan failure feedback");
	const saved = Object.values(h.snapshot().plans).find((plan) => plan.title === "Saved despite failure");
	assert.ok(saved); assert.equal(saved.tasks.length, 0);
	assert.match(h.text(), /Reopen it from Plans to outline/);
	assert.equal(h.session.sessionManager.getSessionId(), first); assert.equal(owner(h), previousOwner);
	assert.equal(h.state.editorText, "Keep this draft"); assert.equal(h.state.contracts.length, 0);
	assert.deepEqual(h.errors, []);
});

test("a created Plan outlines in a fresh Pi session only after explicit confirmation", async (t) => {
	const h = await harness(t, { overview: true }), first = h.session.sessionManager.getSessionId();
	h.key("h"); h.click("New plan"); for (const ch of "Side plan") h.key(ch); h.key(KEY.tab); for (const ch of "Try the other flow") h.key(ch);
	h.state.script = [[]]; h.key(KEY.enter); await h.turn();
	assert.equal(h.session.sessionManager.getSessionId(), first); assert.equal(h.state.contracts.length, 0);
	assert.equal(Object.values(h.snapshot().plans).filter((plan) => plan.title === "Side plan").length, 0);
	await h.pick("Start new session");
	await until(() => h.state.contracts.length === 1, "outline request in the new session"); await h.turn();
	assert.notEqual(h.session.sessionManager.getSessionId(), first); assert.match(h.state.contracts[0], /Outline the smallest useful set of tasks/);
	assert.match(h.text(), /Plans › Side plan/); assert.deepEqual(h.errors, []);
});
