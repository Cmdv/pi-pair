/** Draft readiness is distinct from approval and updates per successful task save, not per model turn. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import { addTasks, checkPlan, markdown, newPlan, stateOf, workable, writeTask } from "../src/core/plans/plan.ts";
import { Shell } from "../src/app/session.ts";
import { WAVE } from "../src/view/theme/paint.ts";
import { taskStatus } from "../src/view/pages/plans/page.ts";
import type { Ctx } from "../src/view/shell/state.ts";
import { call, harness, KEY, until } from "./fixtures/shell.ts";
import { fixture } from "./workspace-fixtures.ts";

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

test("outline cards update readiness independently, with shared activity outside the conversation, and survive interruption without approval", async (t) => {
	const h = await harness(t, { seed: false, permissionConfig: { permission: { "*": "deny" } } });
	h.click("New plan"); for (const ch of "Wave plan") h.key(ch); h.key(KEY.tab); for (const ch of "Build the flow") h.key(ch);
	const first = h.block("release", [call("first-draft", "pair_plan_write", { kind: "task", id: "1", text: "The first saved outcome" })]);
	const second = h.block("release", [call("second-draft", "pair_plan_write", { kind: "task", id: "2", text: "The second saved outcome" })]);
	const finish = h.block("abort");
	h.state.script = [[call("names", "pair_plan_write", { kind: "tasks", names: ["First", "Second"] })], first.step, second.step, finish.step];
	// Creating saves the Plan; outlining waits for the explicit session choice.
	h.key(KEY.enter); await h.turn(); assert.equal(h.state.contracts.length, 0);
	assert.match(h.text(), /Which Pi session/); h.click("Keep current session");
	try {
		await first.entered; assert.match(h.state.contracts[0], /Outline the smallest useful set of tasks/); assert.match(h.text(), /Plans › Wave plan/);
		assert.equal(h.result("names").isError, false); assert.equal((h.text().match(/drafting/g) ?? []).length, 2); assert.match(h.text(), /0 of 2 approved/);
		await until(() => h.text().includes("Updating plan"), "shared outlining activity");
		await new Promise((resolve) => setTimeout(resolve, 120));
		assert.ok(!WAVE.some((glyph) => h.text().includes(glyph)));
		const before = h.draw().map(stripTerminalSequences).join("\n"), renders = h.state.renders;
		await new Promise((resolve) => setTimeout(resolve, 160));
		assert.ok(h.state.renders > renders); assert.equal(h.draw().map(stripTerminalSequences).join("\n"), before, "static public activity does not invent progress with a spinner; Pi owns its separate native loader");
		first.release(); await second.entered;
		assert.equal(h.result("first-draft").isError, false); assert.equal((h.text().match(/ready to discuss/g) ?? []).length, 1); assert.match(h.text(), /0 of 2 approved/);
		h.click("1  First"); assert.match(h.text(), /ready to discuss/); assert.match(h.text(), /The first saved outcome/);
		h.key("b"); await until(() => h.text().includes("Updating plan"), "shared activity after leaving a task"); assert.ok(!WAVE.some((glyph) => h.text().includes(glyph)), "unfinished tasks use static status, not duplicate loaders");
		second.release(); await finish.entered;
		assert.equal(h.result("second-draft").isError, false); assert.equal((h.text().match(/ready to discuss/g) ?? []).length, 2);
		assert.match(h.text(), /0 of 2 approved/); assert.match(h.text(), /░{10}/);
		assert.doesNotMatch(h.text(), /Start work|✓ task approved/); assert.ok(!WAVE.some((glyph) => h.text().includes(glyph)));
		assert.equal(h.dialogText(), "", "Pair tools do not show permission prompts even with deny rules");
	} finally { first.release(); second.release(); await h.session.abort(); await h.turn(); }
	h.click("1  First"); assert.match(h.text(), /ready to discuss/); assert.doesNotMatch(h.text(), /waiting for draft/);
	assert.equal(h.read("a.txt"), "before\n"); assert.deepEqual(h.errors, []);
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
