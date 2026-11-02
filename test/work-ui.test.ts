/** Footer policy and read-only plan browsing while Work owns a plan. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import { addTasks, approveTask, newPlan, writeTask } from "../src/core/plan.ts";
import { WORK_TASK } from "../src/core/store.ts";
import type { HistoryEntry } from "../src/core/history.ts";
import { workActions } from "../src/view/work.ts";
import type { Ctx } from "../src/view/state.ts";
import { call, harness, KEY } from "./fixtures/shell.ts";

function context({ driver = "model", changes = false, started = false, outcome, busy = "", done = false, closed = false, standalone = false, approved = true, guidance = false, history = [] }:
	{ driver?: "model" | "user"; changes?: boolean; started?: boolean; outcome?: "ready" | "paused"; busy?: string; done?: boolean; closed?: boolean; standalone?: boolean; approved?: boolean; guidance?: boolean; history?: HistoryEntry[] } = {}): Ctx {
	const plan = approveTask(writeTask(addTasks(newPlan("Flow", "Goal"), ["First"]), "1", { text: "Task", brief: "Brief" }), "1");
	const task = { ...plan.tasks[0], done, ...(!approved ? { approved: undefined } : {}) };
	const progress = { started: started ? true : undefined, outcome };
	return { ctx: { cwd: "/project", isIdle: () => busy !== "native" }, shell: {
		subject: "work:flow", selection: standalone ? undefined : "1",
		entry: () => ({ open: !closed, onPlan: !standalone }), selectedTask: () => standalone ? undefined : task,
		ledger: { has: () => changes }, taskKey: () => "task", settings: () => ({ driver }),
		work: () => ({ progress: { "1": progress, [WORK_TASK]: progress }, history, notes: guidance ? { note: { kind: "guidance", task: "1" } } : {} }),
		runs: { serving: busy === "serving" ? { open: true } : undefined, pending: busy === "pending" ? [{ open: true }] : [] },
		queue: { length: busy === "queue" ? 1 : 0 },
	} } as unknown as Ctx;
}
const navigation = ["Choose task", "View plan"];
test("footer actions follow the driver/task lifecycle matrix", () => {
	for (const driver of ["user", "model"] as const) {
		assert.deepEqual(workActions(context({ driver })), ["Write first prompt", ...navigation]);
		for (const changes of [false, true]) {
			for (const busy of ["native", "serving", "pending", "queue"]) assert.deepEqual(workActions(context({ driver, changes, started: true, outcome: "ready", busy })), [...(changes ? ["View changes"] : []), ...navigation]);
			assert.deepEqual(workActions(context({ driver, changes, started: true, outcome: "ready" })), [changes ? "Review changes" : "Check progress", "Continue", "Mark task complete", ...navigation]);
			assert.deepEqual(workActions(context({ driver, changes, done: true })), [...(changes ? ["Review changes"] : []), "Reopen task", ...navigation]);
			assert.deepEqual(workActions(context({ driver, changes, closed: true })), [...(changes ? ["Review changes"] : []), "Reopen work", ...navigation]);
		}
	}
	for (const outcome of [undefined, "paused"] as const) assert.deepEqual(workActions(context({ started: true, outcome, changes: true })), ["Continue", "View changes", ...navigation], "model checkpoints/aborts/blockers are not completion");
	assert.deepEqual(workActions(context({ driver: "user", started: true })), ["Check progress", "Continue", "Mark task complete", ...navigation]);
	assert.deepEqual(workActions(context({ driver: "user", started: true, changes: true, guidance: true })), ["Check my changes", "View changes", "Continue", "Mark task complete", ...navigation]);
	assert.deepEqual(workActions(context({ approved: false })), ["View task plan", ...navigation]);
	assert.deepEqual(workActions(context({ standalone: true })), ["Write first prompt"]);
	assert.deepEqual(workActions(context({ standalone: true, started: true, outcome: "ready" })), ["Check progress", "Continue", "Close work"]);
	assert.deepEqual(workActions(context({ standalone: true, closed: true })), ["Reopen work"]);
	assert.deepEqual(workActions(context({ standalone: true, busy: "serving" })), []);
});

test("Work's existing tasks remain read-only; Plan offers only the append-task authoring exception", async (t) => {
	const h = await harness(t), before = structuredClone(h.plan()), history = h.work().history;
	// Even after leaving Plan on its library, View plan opens the attached plan, not that library.
	h.key("p"); h.key(KEY.esc); h.key("w"); h.click("View plan");
	assert.match(h.text(), /Read only/); assert.match(h.text(), /Do the flow/); assert.match(h.text(), /Back to work/);
	assert.match(h.text(), /Add task/); assert.doesNotMatch(h.text(), /Start work|Delete|Send to Plan/);
	h.click("1  First");
	assert.match(h.text(), /Text 1\./); assert.match(h.text(), /Questions & answers/); assert.match(h.text(), /Which way\?/);
	assert.doesNotMatch(h.text(), /Approve|Ask|Answer|Send to Task/);
	h.key(KEY.tab); assert.match(h.text(), /Brief 1\./);
	h.key("?"); assert.doesNotMatch(h.text(), /The model asks/);
	h.click("Next task"); assert.match(h.text(), /Text 2\./);
	const contracts = h.state.contracts.length;
	await h.say("A normal Chat question", [{ type: "text", text: "A normal Chat answer" }]);
	assert.equal(h.state.contracts.length, contracts); assert.ok(!h.state.tools.at(-1)!.includes("pair_plan_write"));
	assert.deepEqual(h.plan(), before); assert.deepEqual(h.work().history, history);
	for (const width of [38, 64, 130]) for (const rows of [12, 30]) {
		h.resize(rows); assert.ok(h.draw(width).every((line) => visibleWidth(line) <= width));
	}
	h.resize(48); h.key(KEY.focus); h.key("p"); h.click("Back"); h.click("Back to work"); assert.match(h.text(), /Work › Flow/);
	assert.equal(h.state.contracts.length, contracts); assert.deepEqual(h.errors, []);
});

test("model driving retains review/completion after handback, but never while working", async (t) => {
	const h = await harness(t), block = h.block("release", [call("write", "write", { path: "new.txt", content: "file contents\n" })]);
	h.state.script = [block.step, [call("ready", "pair_report", { status: "implemented", summary: "**Finished** the change.", checks: "`npm test` passed", commitMessage: "feat: finish the change", changes: [{ path: "new.txt", why: "New file" }] })]];
	const running = h.session.prompt("Make a change"); await block.entered;
	try {
		assert.match(h.text(), /Choose task.*View plan/); assert.doesNotMatch(h.text(), /Review changes|Check progress|Mark task complete|Continue|Edit plan/);
		h.click("View plan"); h.click("1  First"); assert.match(h.text(), /Read only/);
		h.key("b"); h.click("Back to work");
	} finally { block.release(); await running; await h.turn(); }
	assert.match(h.text(), /Review changes.*Continue.*Mark task complete/);
	assert.match(h.text(), /Handed back[\s\S]*Finished[\s\S]*Checks[\s\S]*Changes/);
	await h.say("Continue but hit a blocker", [call("blocked", "pair_report", { status: "blocked", summary: "Need a decision", checks: "Local checks passed; waiting for a decision" })]);
	assert.match(h.text(), /! Blocked/); assert.match(h.text(), /Review changes.*Continue.*Mark task complete/);
	h.click("Review changes"); assert.match(h.text(), /Mark task complete/);
	h.key(KEY.esc); assert.deepEqual(h.errors, []);
});

test("task completion survives follow-up questions and still requires explicit acceptance", async (t) => {
	const h = await harness(t);
	const report = { status: "implemented", summary: "Finished.", checks: "All checks passed", commitMessage: "fix: preserve explicit task acceptance", changes: [] };
	await h.say("Finish the task", [call("ready", "pair_report", report)]);
	assert.deepEqual(h.work().history!.find((entry) => entry.report)?.report, report);
	assert.match(h.text(), /Task implementation: complete/);
	assert.match(h.text(), /Commit message[\s\S]*fix: preserve explicit task acceptance/);
	for (const question of ["Is the task complete?", "Give me a commit message"]) {
		await h.say(question, [{ type: "text", text: "The implementation is finished; review and accept it." }]);
		assert.equal(h.work().progress["1"].outcome, "paused", "latest run status stays distinct from acceptance eligibility");
		assert.match(h.text(), /Mark task complete/);
		assert.equal(h.plan().tasks[0].done, undefined);
	}
	await h.pick("Mark task complete");
	assert.equal(h.plan().tasks[0].done, true); assert.equal(h.plan().tasks[1].done, undefined);
	assert.match(h.text(), /50% complete/);
	assert.deepEqual(h.errors, []);
});

test("only an owning task handback persists completion eligibility, without bypassing busy or approval gates", () => {
	const finished: HistoryEntry = { id: "report", time: 1, task: "1", channel: "work", kind: "message", who: "Model", text: "Finished",
		report: { status: "implemented", summary: "Finished", changes: [] } };
	for (const started of [false, true]) assert.ok(workActions(context({ started, outcome: "paused", history: [finished] })).includes("Mark task complete"));
	for (const item of [{ ...finished, task: "2" }, { ...finished, note: "note" }, { ...finished, channel: "learn" as const },
		{ ...finished, who: "You" as const }, { ...finished, report: { ...finished.report!, status: "blocked" as const } }]) {
		assert.ok(!workActions(context({ started: true, outcome: "paused", history: [item] })).includes("Mark task complete"));
	}
	for (const busy of ["native", "serving", "pending", "queue"]) {
		assert.ok(!workActions(context({ started: true, history: [finished], busy })).includes("Mark task complete"));
	}
	for (const controls of [{ approved: false }, { closed: true }, { done: true }]) {
		assert.ok(!workActions(context({ started: true, history: [finished], ...controls })).includes("Mark task complete"));
	}
	assert.ok(workActions(context({ standalone: true, started: true, outcome: "paused", history: [{ ...finished, task: undefined }] })).includes("Close work"));
	assert.ok(!workActions(context({ standalone: true, started: true, outcome: "paused", history: [finished] })).includes("Close work"));
});

test("new completed reports require a commit message and incomplete reports cannot offer one", async (t) => {
	const h = await harness(t);
	for (const [id, params, error] of [
		["missing-commit", { status: "implemented" }, /requires a nonblank commitMessage/],
		["blank-commit", { status: "implemented", commitMessage: "   " }, /requires a nonblank commitMessage/],
		["blocked-commit", { status: "blocked", commitMessage: "fix: not actually complete" }, /incomplete report cannot include/],
	] as const) {
		await h.say("Report this request", [call(id, "pair_report", { ...params, summary: "Not saved", checks: "No checks run" })]);
		assert.equal(h.result(id).isError, true); assert.match(JSON.stringify(h.result(id).content), error);
		assert.ok(h.work().history!.every((item) => !item.report));
		assert.doesNotMatch(h.text(), /Mark task complete/);
	}
	await h.say("Report the block", [call("incomplete", "pair_report", { status: "blocked", summary: "Need a decision", checks: "No checks run" })]);
	assert.equal(h.result("incomplete").isError, false);
	assert.match(h.text(), /Task implementation: incomplete/);
	assert.doesNotMatch(h.text(), /Mark task complete|Commit message/);
	await h.say("Finish after the decision", [call("complete", "pair_report", { status: "implemented", summary: "Finished", checks: "No checks needed", commitMessage: "  fix: finish the task\n\nKeep the handback.\n" })]);
	assert.equal(h.result("complete").isError, false);
	assert.equal(h.result("complete").details.report.commitMessage, "fix: finish the task\n\nKeep the handback.");
	assert.match(h.result("complete").content[0].text, /Task implementation: complete[\s\S]*Commit message:/);
	assert.match(h.text(), /Mark task complete/);
	assert.equal(h.plan().tasks[0].done, undefined);
	assert.deepEqual(h.errors, []);
});
