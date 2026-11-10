/** Draft readiness is distinct from approval and updates per successful task save, not per model turn. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { addTasks, checkPlan, markdown, newPlan, stateOf, workable, writeTask } from "../src/core/plans/plan.ts";
import { Shell } from "../src/app/session.ts";
import { WAVE } from "../src/view/theme/paint.ts";
import { taskStatus } from "../src/view/pages/plans/page.ts";
import type { Ctx } from "../src/view/shell/state.ts";
import { call, harness, KEY, until } from "./fixtures/shell.ts";
import { fixture } from "./workspace-fixtures.ts";

const outline = () => addTasks(newPlan("Flow", "Build it"), ["First", "Second"]);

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

test("a scoped task stops its Wave after a successful save even while the planning turn continues", async (t) => {
	const shell = new Shell({} as ExtensionAPI); t.after(() => shell.dispose()); const f = fixture(t); f.store.acquire();
	const plan = (await f.store.createPlan({ title: "Flow", goal: "Build it", tasks: outline().tasks })).value;
	shell.subject = plan.id; shell.active = shell.on = true;
	const run = await shell.newRun(f.root, "Refine it", { key: "task:1", label: "First", place: "task" }, "plan", { subject: plan.id, task: "1", step: "discuss" });
	shell.runs.serve(shell.runs.deliver({ id: run.id, text: run.text }));
	const c = { shell, ctx: { cwd: f.root }, s: { place: "task", frame: 0, unread: new Set<string>() } } as unknown as Ctx;
	const task = writeTask(outline(), "1", { text: "A saved task" }).tasks[0];
	assert.equal(taskStatus(c, task).glyph, WAVE[0]);
	run.planWritten.add("1"); assert.match(taskStatus(c, task).word, /ready to discuss/);
	assert.ok(!WAVE.includes(taskStatus(c, task).glyph));
	run.planWritten.delete("1"); assert.equal(taskStatus(c, task).glyph, WAVE[0], "another write shows the loader again");
	run.close(); assert.match(taskStatus(c, task).word, /ready to discuss/);
	assert.equal(taskStatus(c, outline().tasks[1]).word, "waiting for draft", "interruption cannot leave an endless loader");
});

test("outline cards animate independently, become readable after each save, and survive interruption without approval", async (t) => {
	const h = await harness(t, { seed: false, permissionConfig: { permission: { "*": "deny" } } });
	h.click("New plan"); for (const ch of "Wave plan") h.key(ch); h.key(KEY.tab); for (const ch of "Build the flow") h.key(ch);
	const first = h.block("release", [call("first-draft", "pair_plan_write", { kind: "task", id: "1", text: "The first saved outcome" })]);
	const second = h.block("release", [call("second-draft", "pair_plan_write", { kind: "task", id: "2", text: "The second saved outcome" })]);
	const finish = h.block("abort");
	h.state.script = [[call("names", "pair_plan_write", { kind: "tasks", names: ["First", "Second"] })], first.step, second.step, finish.step];
	// Creating the Plan opens its page and asks Pair to outline it from what was written.
	h.key(KEY.enter);
	try {
		await first.entered; assert.match(h.state.contracts[0], /Outline the smallest useful set of tasks/); assert.match(h.text(), /Plans › Wave plan/);
		assert.equal(h.result("names").isError, false); assert.equal((h.text().match(/drafting/g) ?? []).length, 2); assert.match(h.text(), /0 of 2 approved/);
		assert.ok(WAVE.some((glyph) => h.text().includes(glyph)));
		const before = h.text(), renders = h.state.renders;
		await new Promise((resolve) => setTimeout(resolve, 160));
		assert.ok(h.state.renders > renders); assert.notEqual(h.text(), before);
		first.release(); await second.entered;
		assert.equal(h.result("first-draft").isError, false); assert.equal((h.text().match(/ready to discuss/g) ?? []).length, 1); assert.match(h.text(), /0 of 2 approved/);
		h.click("1  First"); assert.match(h.text(), /ready to discuss/); assert.match(h.text(), /The first saved outcome/);
		h.key("b"); assert.ok(WAVE.some((glyph) => h.text().includes(glyph)), "unfinished card keeps animating while the first is readable");
		second.release(); await finish.entered;
		assert.equal(h.result("second-draft").isError, false); assert.equal((h.text().match(/ready to discuss/g) ?? []).length, 2);
		assert.match(h.text(), /0 of 2 approved/); assert.match(h.text(), /░{10}/);
		assert.doesNotMatch(h.text(), /Start work|✓ task approved/); assert.ok(!WAVE.some((glyph) => h.text().includes(glyph)));
		assert.equal(h.dialogText(), "", "Pair tools do not show permission prompts even with deny rules");
	} finally { first.release(); second.release(); await h.session.abort(); await h.turn(); }
	h.click("1  First"); assert.match(h.text(), /ready to discuss/); assert.doesNotMatch(h.text(), /waiting for draft/);
	assert.equal(h.read("a.txt"), "before\n"); assert.deepEqual(h.errors, []);
});

test("a Plan created from a session that owns a Work opens in its own Pi session, already outlining", async (t) => {
	const h = await harness(t, { overview: true }), first = h.session.sessionManager.getSessionId();
	h.key("h"); h.click("New plan"); for (const ch of "Side plan") h.key(ch); h.key(KEY.tab); for (const ch of "Try the other flow") h.key(ch);
	h.state.script = [[]]; h.key(KEY.enter);
	await until(() => h.state.contracts.length === 1, "outline request in the new session"); await h.turn();
	assert.notEqual(h.session.sessionManager.getSessionId(), first); assert.match(h.state.contracts[0], /Outline the smallest useful set of tasks/);
	assert.match(h.text(), /Plans › Side plan/); assert.deepEqual(h.errors, []);
});
