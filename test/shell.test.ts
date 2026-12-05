import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { call, harness, KEY, textOf, until } from "./fixtures/shell.ts";
import * as store from "../src/app/workspace.ts";
import { savePlan } from "./fixtures/records.ts";
import { reviewActions, shellAction } from "./fixtures/ui-completion.ts";
import { planToken } from "./workspace-fixtures.ts";
import { answerQuestions, approved, findTask, writeTask } from "../src/core/plans/plan.ts";
import { painter } from "../src/view/theme/paint.ts";
import { BRIEF, heard } from "../src/app/session.ts";
import { UNCERTAINTY_GUIDANCE } from "../src/integrations/pi/ask.ts";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";

// Focus is not a decision: enter the list's choices, choose one, then explicitly submit.
function submitDecision(h: Awaited<ReturnType<typeof harness>>, yes: boolean) {
	h.key(KEY.right); if (!yes) h.key(KEY.down); h.key(KEY.enter); h.key(KEY.enter);
}
const said = (text: string) => ({ type: "text", text });
const report = (id = "report") => call(id, "pair_report", { status: "implemented", summary: "Finished the change.", checks: "npm test passed", commitMessage: "fix: finish the requested change", changes: [{ path: "a.txt", why: "The requested change" }] });

test("a real work request uses guarded edits, records progress, and presents the actual read-only editor diff", async (t) => {
	const review = reviewActions(t), h = await harness(t, { editor: true });
	await h.say("Make the change", [call("read", "read", { path: "a.txt" })], [call("edit", "edit", { path: "a.txt", oldText: "before", newText: "after" })], [report()]);
	assert.ok(h.state.contracts.every((contract) => contract.split("\n\n")[1] === UNCERTAINTY_GUIDANCE), "the ask-first rule is in the fresh brief throughout the tool loop, not only the standing rules");
	assert.equal(h.read("a.txt"), "after\n");
	assert.equal(h.result("edit").isError, false);
	assert.equal(h.work().progress["1"].outcome, "ready");
	assert.match(h.text(), /Handed back|Ready for review/);
	// A click on the file opens the diff recorded for this interval.
	await h.changes(); await review("diff", () => h.click("~ a.txt"));
	const diff = h.state.views.find(([method]) => method === "diff")![1];
	assert.equal(diff.files[0].before, "before\n"); assert.equal(diff.files[0].after, "after\n");
	assert.equal(diff.files[0].why, "The requested change");
	await review("diff_close", () => h.key(KEY.esc));
	assert.equal(h.state.views.at(-1)![0], "diff_close");
	h.key("a"); assert.ok(!h.record().completedTasks?.includes("1"));
	h.key("c"); await h.turn();
	assert.deepEqual(h.record().completedTasks, ["1"]);
	assert.deepEqual(h.errors, []);
});

test("unread files, unsaved buffers and newer user saves are never overwritten; a refusal does not disable later calls", async (t) => {
	const h = await harness(t, { editor: true });
	await h.say("Replace without reading", [call("unread", "write", { path: "a.txt", content: "lost user work" })]);
	assert.equal(h.result("unread").isError, true); assert.equal(h.read("a.txt"), "before\n");
	h.state.dirty = true;
	await h.say("Edit while dirty", [call("dirty", "edit", { path: "a.txt", oldText: "before", newText: "bad" })]);
	assert.match(textOf(h.result("dirty")), /unsaved/);
	h.state.dirty = false;
	h.state.gate = async (name) => { if (name === "write") h.write("a.txt", "new user save\n"); };
	await h.say("Replace what was read", [call("read", "read", { path: "a.txt" })], [call("newer", "write", { path: "a.txt", content: "old model replacement" })]);
	assert.equal(h.result("newer").isError, true); assert.equal(h.read("a.txt"), "new user save\n");
	h.state.gate = async () => {};
	await h.say("Now edit the new version", [call("ok", "edit", { path: "a.txt", oldText: "new user save", newText: "safely changed" })]);
	assert.equal(h.result("ok").isError, false); assert.equal(h.read("a.txt"), "safely changed\n");
	assert.deepEqual(h.errors, []);
});

test("an expected editor disconnect fails closed for every subsequent write", async (t) => {
	const h = await harness(t, { editor: true });
	h.disconnect();
	await h.say("Write while disconnected", [call("lost", "write", { path: "new.txt", content: "no" })]);
	assert.equal(h.result("lost").isError, true);
	assert.match(textOf(h.result("lost")), /disconnected|reconnect/i);
	await h.say("Try another file", [call("again", "write", { path: "another.txt", content: "no" })]);
	assert.equal(h.result("again").isError, true);
});

test("queued prompts retain different homes and run one at a time without cancelling the running request", async (t) => {
	const h = await harness(t, { place: "plan" });
	const block = h.block("release", [said("The Plan reply")]);
	h.state.script = [block.step, [said("The task reply")], [said("The Talk reply")]];
	const running = h.session.prompt("first"); await block.entered;
	h.key("p"); h.click("1  First");
	await h.session.prompt("second", { streamingBehavior: "steer" });
	h.key("h");
	await h.session.prompt("third", { streamingBehavior: "steer" });
	assert.equal(h.state.contracts.length, 1, "queued requests have not been delivered");
	block.release(); await running; await until(() => h.session.messages.some((message: any) => message.role === "assistant" && JSON.stringify(message.content).includes("The Talk reply")), "all queued replies delivered"); await h.turn();
	h.key("p");
	assert.match(h.text(), /The task reply/); assert.match(h.text(), /The Plan reply/); assert.doesNotMatch(h.text(), /The Talk reply/);
	h.key("h"); assert.match(h.text(), /\[Home\]/); h.key("p"); assert.match(h.text(), /The task reply/);
	h.key("π"); assert.match(h.text(), /The Plan reply/); assert.match(h.text(), /The task reply/); assert.match(h.text(), /The Talk reply/);
	assert.deepEqual(h.errors, []);
});

test("browsing while a reply streams never moves the page back; its home is marked until visited", async (t) => {
	const h = await harness(t);
	const block = h.block("release", [said("The answer stayed home")]);
	h.state.script = [block.step]; const running = h.session.prompt("first"); await block.entered;
	h.key("h"); block.release(); await running; await h.turn();
	assert.match(h.text(), /Current/);
	assert.ok(h.draw()[0].includes(painter(h.theme, true).notice("Work", "tab")));
	h.key("w"); assert.match(h.text(), /The answer stayed home/);
	assert.equal(h.draw()[0].includes(painter(h.theme, true).notice("Work", "tab")), false);
});

test("outlining keeps its brief across task saves, whose results confirm them; the next request is discussion", async (t) => {
	const h = await harness(t, { seed: false });
	// A local gh stand-in exercises actual shell execution without network or account credentials.
	writeFileSync(join(h.cwd, "gh"), '#!/bin/sh\nprintf "Issue research: %s\\n" "$*"\n', { mode: 0o700 });
	h.click("New plan");
	for (const ch of "New design") h.key(ch);
	h.key(KEY.tab);
	for (const ch of "Build the flow.") h.key(ch);
	const questions = [{ q: "Which direction?", options: ["Left", "Right"] }];
	h.state.script = [
		[call("issue", "bash", { command: "./gh issue view 2099 --repo IntersectMBO/cardano-db-sync --comments", timeout: null })],
		[call("names", "pair_plan_write", { kind: "tasks", goal: "Build the saved flow.", names: ["First", "Second"] })],
		[call("research", "read", { path: "a.txt" })],
		[call("first", "pair_plan_write", { kind: "task", id: "1", text: "First outcome.", brief: "Build the first outcome. Check the saved flow.", questions, research: "a.txt contains before." })],
		[call("second", "pair_plan_write", { kind: "task", id: "2", text: "Second outcome.", brief: "Build the second outcome. Check the saved flow." })],
		[call("ready", "pair_plan_write", { kind: "ready" })],
	];
	// Even a free conversation needs the first-prompt destination choice.
	h.key(KEY.enter); await until(() => h.text().includes("Which Pi session"), "outline destination choice"); h.click("Keep current session"); await until(() => !h.state.script.length, "outline request"); await h.turn();
	assert.doesNotMatch(h.text(), /Which Pi session/);
	for (const id of ["issue", "names", "research", "first", "second", "ready"]) assert.equal(h.result(id).isError, false);
	assert.match(textOf(h.result("issue")), /Issue research: issue view 2099 --repo IntersectMBO\/cardano-db-sync --comments/);
	assert.ok(h.state.tools.every((tools) => tools.includes("bash")), "research commands remain available during outlining");
	const plan = store.loadPlan(h.cwd, store.entries(h.cwd).find((entry) => entry.title === "New design")!.id);
	assert.deepEqual(plan.tasks.map((task) => task.text), ["First outcome.", "Second outcome."]);
	assert.deepEqual(plan.tasks[0].questions.map(({ q, options }) => ({ q, options })), questions);
	assert.equal(plan.tasks[0].research, "a.txt contains before.");
	assert.deepEqual(plan.tasks.map((task) => task.brief), ["Build the first outcome. Check the saved flow.", "Build the second outcome. Check the saved flow."]);
	assert.ok(plan.tasks.every((task) => !task.approved));
	const [initial, ...continuations] = h.state.contracts;
	assert.equal(initial.split("\n\n")[1], UNCERTAINTY_GUIDANCE, "planning has the same always-on decision rule");
	assert.match(initial, /use available tools.*gh issue view.*before asking the user to paste/);
	assert.equal(continuations.length, 5);
	for (const next of continuations) assert.equal(next, initial, "saves never rewrite or re-send the request's brief");
	assert.match(textOf(h.result("names")), /Saved the goal and task list/); assert.match(textOf(h.result("first")), /Saved task 1/);
	const job = (contract: string) => contract.split("\n")[0].replace(/^Pair request \d+: /, "");
	await h.say("Discuss the existing plan");
	assert.notEqual(job(h.state.contracts.at(-1)!), job(initial), "a later request does not inherit the outline job");
	assert.equal(h.state.contracts.at(-1)!.split("\n\n")[1], UNCERTAINTY_GUIDANCE, "the next request refreshes the decision rule without inheriting the previous job");
	assert.deepEqual(h.errors, []);
});

test("typed planning guards other tasks and stale writes; Accept saves the reviewed draft without a model turn", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] }); h.click("1  First");
	await h.say("Research only", [call("plan-source-write", "write", { path: "a.txt", content: "not planning" })]);
	assert.equal(h.result("plan-source-write").isError, true); assert.equal(h.read("a.txt"), "before\n");
	await h.say("Change this task", [call("wrong-task", "pair_plan_write", { kind: "task", id: "2", text: "No" })]);
	assert.equal(h.result("wrong-task").isError, true); assert.equal(findTask(h.plan(), "2")!.text, "First paragraph.\n\nSecond paragraph.");
	h.state.gate = async (name) => { if (name === "pair_plan_write") await savePlan(h, (plan) => ({ ...plan, goal: "User changed the goal" })); };
	await h.say("A delayed change", [call("stale", "pair_plan_write", { kind: "task", id: "1", text: "Stale" })]);
	assert.match(textOf(h.result("stale")), /changed|revision/i); assert.equal(findTask(h.plan(), "1")!.text, "First paragraph.\n\nSecond paragraph.");
	h.state.gate = async () => {};
	await h.say("Refine the draft brief", [call("brief", "pair_plan_write", { kind: "task", id: "1", brief: "Done when: the goal holds.\nStart from: a.txt.\nChecks: npm test." })]);
	assert.equal(h.result("brief").isError, false);
	assert.ok(!findTask(h.plan(), "1")!.approved);
	h.key("b"); assert.match(h.text(), /Done when: the goal holds/); h.key(KEY.esc);
	const count = h.state.contracts.length; h.key("a");
	await until(() => !!findTask(h.plan(), "1")!.approved, "synchronous acceptance");
	assert.equal(h.state.contracts.length, count, "Accept neither sends nor queues a model request");
	assert.equal(findTask(h.plan(), "1")!.text, "First paragraph.\n\nSecond paragraph.");
	assert.deepEqual(h.snapshot().works, {}, "Accept alone does not create Work");
	assert.equal("done" in findTask(h.plan(), "1")!, false);
	assert.deepEqual(h.errors, []);
});

test("Accept is unavailable without a brief or with a required question left open", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] }); h.click("1  First");
	await savePlan(h, (plan) => writeTask(plan, "1", { brief: "" }));
	assert.match(h.text(), /once the brief is written/); h.key("a"); assert.ok(!approved(findTask(h.plan(), "1")!));
	await savePlan(h, (plan) => writeTask(plan, "1", { brief: "Done when: the new decision is handled.", questions: [{ q: "New decision?", options: ["Yes", "No"] }] }));
	assert.match(h.text(), /New decision\?/); assert.match(h.text(), /1 of 2 answered/);
	h.key("a"); assert.ok(!approved(findTask(h.plan(), "1")!), "a required answer still blocks Accept");
	const task = findTask(h.plan(), "1")!, question = task.questions.find((q) => q.q === "New decision?")!;
	await savePlan(h, (plan) => answerQuestions(plan, "1", { [question.id]: "Yes" }));
	assert.match(h.text(), /Show brief\s+Accept/); const count = h.state.contracts.length;
	h.key("a"); await until(() => approved(findTask(h.plan(), "1")!), "answered draft accepted");
	assert.equal(h.state.contracts.length, count); assert.deepEqual(h.snapshot().works, {}); assert.deepEqual(h.errors, []);
});

test("changing another task asks before the write, even if the sibling is not accepted", async (t) => {
	for (const accepted of [false, true]) await t.test(accepted ? "accepted sibling" : "unaccepted sibling", async (t) => {
		const h = await harness(t, { place: "plan", approved: accepted ? ["2"] : [] }); h.click("1  First");
		const original = structuredClone(findTask(h.plan(), "2")!), first = structuredClone(findTask(h.plan(), "1")!);
		const proposal = { kind: "task", id: "2", text: "Changed sibling outcome.", brief: "Build the changed sibling outcome." };
		await h.say("Change the other task", [call("unexplained", "pair_plan_write", proposal)]);
		assert.equal(h.result("unexplained").isError, true); assert.deepEqual(findTask(h.plan(), "2"), original);
		const ask = async (id: string, apply: boolean) => {
			h.state.script = [[call(id, "pair_plan_write", { ...proposal, impact: "The new first-task approach needs a matching second-task outcome." })]];
			const running = h.session.prompt("Propose a related sibling change");
			await until(() => h.text().includes("Change another task?"), "cross-task proposal");
			assert.match(h.text(), /Apply this change to task 2/);
			assert.deepEqual(findTask(h.plan(), "2"), original, "the proposal is not yet a saved change");
			submitDecision(h, apply); await running; await h.turn();
		};
		await ask("declined", false);
		assert.equal(h.result("declined").isError, false); assert.match(textOf(h.result("declined")), /not changed/);
		assert.deepEqual(findTask(h.plan(), "2"), original, "declining does not invalidate an accepted sibling");
		await ask("allowed", true);
		assert.equal(h.result("allowed").isError, false); assert.equal(findTask(h.plan(), "2")!.text, proposal.text);
		assert.equal(findTask(h.plan(), "2")!.brief, proposal.brief);
		assert.equal(approved(findTask(h.plan(), "2")!), false, "changing accepted content invalidates only the target's acceptance");
		assert.deepEqual(findTask(h.plan(), "1"), first); assert.deepEqual(h.snapshot().works, {}); assert.deepEqual(h.errors, []);
	});
});

test("an owned shared Plan revises one task for every linked Work without revising sibling approvals or delivery", async (t) => {
	const h = await harness(t, { place: "plan" });
	await h.edit(async (storage) => {
		for (const title of ["Active delivery", "Other open delivery", "Finished delivery"]) {
			const linked = (await storage.createWork({ title, plan: planToken(storage.inspect()!.plans[h.planId]) })).value;
			if (title === "Finished delivery") await storage.updateWork({ workId: linked.id, revision: linked.revision }, { status: "finished" });
		}
	});
	const original = h.plan(), works = structuredClone(h.snapshot().works), sibling = structuredClone(findTask(original, "2")!);
	h.click("1  First"); assert.match(h.text(), /Flow  Plan/); assert.doesNotMatch(h.text(), /Plans ›/);
	await h.say("Refine the first shared task", [call("shared-revision", "pair_plan_write", { kind: "task", id: "1", text: "A refined first outcome." })]);
	assert.equal(h.result("shared-revision").isError, false);
	for (const title of ["Active delivery", "Other open delivery", "Finished delivery"]) assert.match(textOf(h.result("shared-revision")), new RegExp(title));
	assert.match(textOf(h.result("shared-revision")), /Stale Work requests have been stopped/);
	assert.equal(h.plan().tasks[0].approved, original.tasks[0].approved); assert.equal(approved(h.plan().tasks[0]), false);
	assert.deepEqual(findTask(h.plan(), "2"), sibling); assert.deepEqual(h.snapshot().works, works);
	assert.match(h.text(), /Show brief\s+Accept/); assert.match(h.text(), /A refined first outcome/);
	const calls = h.state.contracts.length; h.key("a");
	await until(() => approved(h.plan().tasks[0]), "revised shared task accepted");
	assert.equal(h.state.contracts.length, calls); assert.deepEqual(h.snapshot().works, works);
	await h.say("Do not add a task through ordinary Plan drafting", [call("used-add", "pair_plan_write", { kind: "tasks", names: ["Another task"] })]);
	assert.equal(h.result("used-add").isError, true); assert.equal(h.plan().tasks.length, 2);
	assert.deepEqual(h.errors, []);
});

test("a shared Plan cross-task proposal discloses affected Works and needs a new decision for each edit", async (t) => {
	const h = await harness(t, { place: "plan" });
	await h.edit(async (storage) => {
		for (const title of ["Active delivery", "Finished delivery"]) await storage.createWork({ title, plan: planToken(storage.inspect()!.plans[h.planId]) });
	});
	h.click("1  First"); const before = structuredClone(h.plan());
	const change = { kind: "task", id: "2", text: "A revised second outcome.", impact: "The changed first task needs a matching second outcome." };
	await h.say("Unexplained sibling edit", [call("shared-unexplained", "pair_plan_write", { kind: "task", id: "2", text: change.text })]);
	assert.equal(h.result("shared-unexplained").isError, true); assert.deepEqual(h.plan(), before);
	const propose = async (id: string, accept: boolean) => {
		h.state.script = [[call(id, "pair_plan_write", change)]];
		const running = h.session.prompt("Propose the sibling revision");
		await until(() => h.text().includes("Change another task?"), "shared impact decision");
		const detail = h.text().split("\n").map((line) => line.split("│")[2]?.trim()).filter(Boolean).join(" ");
		assert.match(h.text(), /Affected linked Works/); assert.match(detail, /Active delivery/); assert.match(detail, /Finished delivery/);
		assert.match(detail, /running and queued Work requests/); assert.deepEqual(h.plan(), before);
		submitDecision(h, accept); await running; await h.turn();
	};
	await propose("shared-declined", false);
	assert.match(textOf(h.result("shared-declined")), /not changed/); assert.deepEqual(h.plan(), before);
	await propose("shared-accepted", true);
	assert.equal(h.result("shared-accepted").isError, false);
	assert.equal(h.plan().tasks[1].text, change.text); assert.equal(approved(h.plan().tasks[1]), false);
	assert.deepEqual(h.plan().tasks[0], before.tasks[0]); assert.deepEqual(h.errors, []);
});

test("shared Plan-wide edits require a fresh decision for each proposal in the same request", async (t) => {
	const h = await harness(t, { place: "plan" });
	await h.edit(async (storage) => { await storage.createWork({ title: "Attached delivery", plan: planToken(storage.inspect()!.plans[h.planId]) }); });
	const original = h.plan().tasks[0];
	h.state.script = [[
		call("shared-first", "pair_plan_write", { kind: "task", id: "1", text: "First proposal.", impact: "Revise the first outcome for the linked Work." }),
		call("shared-second", "pair_plan_write", { kind: "task", id: "1", text: "Second proposal.", impact: "Further revise the first outcome for the linked Work." }),
	]];
	const running = h.session.prompt("Consider two Plan-wide changes to the same task");
	await until(() => h.text().includes("Change saved task?"), "first shared Plan-wide decision");
	h.key("\x1b[6~"); // Read the proposal below its impact summary in the fixed-height dialog.
	assert.match(h.text(), /First proposal/); assert.equal(h.plan().tasks[0].text, original.text);
	submitDecision(h, true);
	await until(() => h.result("shared-first") && h.text().includes("Change saved task?"), "second independent decision");
	h.key("\x1b[6~"); assert.match(h.text(), /Second proposal/);
	assert.equal(h.plan().tasks[0].text, "First proposal.");
	submitDecision(h, false); await running; await h.turn();
	assert.match(textOf(h.result("shared-second")), /not changed/);
	assert.equal(h.plan().tasks[0].text, "First proposal."); assert.deepEqual(h.errors, []);
});

test("a Plan-wide request asks before its first change to an existing task, with no implicit main task", async (t) => {
	const h = await harness(t, { place: "plan", approved: ["1", "2"] });
	const before = structuredClone(h.plan().tasks);
	const proposal = { kind: "task", id: "1", text: "A new first outcome." };
	await h.say("Change the Plan's first task", [call("unexplained-plan", "pair_plan_write", proposal)]);
	assert.equal(h.result("unexplained-plan").isError, true); assert.deepEqual(h.plan().tasks, before);
	h.state.script = [[call("declined-plan", "pair_plan_write", { ...proposal, impact: "The Plan-wide request would revise task 1's accepted outcome." })]];
	const running = h.session.prompt("Propose a Plan-wide revision");
	await until(() => h.text().includes("Change saved task?"), "Plan-wide task decision");
	assert.match(h.text(), /Apply this change to task 1/); assert.deepEqual(h.plan().tasks, before);
	submitDecision(h, false); await running; await h.turn();
	assert.match(textOf(h.result("declined-plan")), /not changed/);
	assert.deepEqual(h.plan().tasks, before); assert.deepEqual(h.errors, []);
});

test("a cross-task decision cannot save a proposal after the Plan changed while waiting", async (t) => {
	const h = await harness(t, { place: "plan", approved: ["2"] }); h.click("1  First");
	const before = structuredClone(findTask(h.plan(), "2")!);
	h.state.script = [[call("stale-impact", "pair_plan_write", { kind: "task", id: "2", text: "Stale sibling edit", impact: "The first task would change the second task." })]];
	const running = h.session.prompt("Propose a sibling edit");
	await until(() => h.text().includes("Change another task?"), "cross-task decision");
	await savePlan(h, (plan) => ({ ...plan, goal: "New goal while the question is open" }));
	submitDecision(h, true); await running; await h.turn();
	assert.equal(h.result("stale-impact").isError, true); assert.match(textOf(h.result("stale-impact")), /captured Plan revision changed|changed while waiting/);
	assert.deepEqual(findTask(h.plan(), "2"), before); assert.deepEqual(h.errors, []);
});

test("the model's questions wait at their home; Other uses a local field and the full set goes back together", async (t) => {
	const h = await harness(t);
	h.state.script = [[call("ask", "pair_ask", { questions: [
		{ label: "First", question: "Which direction?", options: ["Left", "Right"] },
		{ label: "Second", question: "Which colour?", options: ["Red", "Blue"] },
	] })], [said("Got both answers")]];
	const running = h.session.prompt("Need decisions");
	await until(() => h.text().includes("? questions"), "questions at home");
	h.key("?"); h.click("Left", true);
	assert.equal(h.state.contracts.length, 1, "the model has not continued while the decisions are unanswered");
	assert.equal(h.result("ask"), undefined);
	h.state.editorText = "Unsent native draft"; h.click("Other…");
	assert.match(h.text(), /Write your own answer/); assert.equal(h.dialogText(), "");
	h.key("Purple"); h.key(KEY.enter); assert.match(h.text(), /2 of 2 answered/); assert.match(h.text(), /● Your own answer/); assert.match(h.text(), /“Purple”/);
	assert.equal(h.state.editorText, "Unsent native draft");
	assert.equal(h.result("ask"), undefined);
	assert.equal(h.state.contracts.length, 1, "choosing answers is not submission; the model still waits");
	h.key(KEY.enter); await running; await h.turn();
	assert.deepEqual(h.result("ask").details.answers, [{ answer: "Left", typed: false }, { answer: "Purple", typed: true }]);
	assert.match(h.text(), /Got both answers/);
});

test("a long question scrolls above pinned answers; a fitting question goes straight to its choices", async (t) => {
	const h = await harness(t);
	h.resize(25);
	const context = Array.from({ length: 60 }, (_, i) => `Background line ${String(i + 1).padStart(2, "0")}.`).join("\n");
	h.state.script = [[call("long-ask", "pair_ask", { questions: [
		{ label: "Change", question: "Apply the proposed change?", context, options: ["Apply this change", "Keep unchanged"] },
		{ label: "Next", question: "Which direction?", options: ["East", "West"] },
	] })], []];
	const running = h.session.prompt("Review a long proposal");
	try {
		await until(() => h.text().includes("Apply the proposed change?"), "question dialog");
		const row = (label: string) => h.text().split("\n").findIndex(line => line.includes(label));
		const choices = ["○ Apply this change", "○ Keep unchanged", "○ Other…", "Submit answers"], positions = choices.map(row);
		assert.ok(positions.every(y => y >= 0)); assert.match(h.text(), /Tab to answers/);
		assert.match(h.text(), /Background line 01/); assert.doesNotMatch(h.text(), /Background line 60|▏○ Apply/);
		h.key(KEY.down); h.key("\x1b[6~"); assert.doesNotMatch(h.text(), /Background line 01/);
		assert.deepEqual(choices.map(row), positions);
		h.mouse({ type: "wheel", x: 85, y: positions[0] - 1, wheelDelta: 100 }); assert.match(h.text(), /Background line 60/);
		assert.deepEqual(choices.map(row), positions);
		h.key(KEY.tab); assert.match(h.text(), /▏○ Apply this change/);
		h.key("\x1b[Z"); assert.match(h.text(), /Tab to answers/); assert.match(h.text(), /Background line 60/);
		h.resize(140); assert.match(h.text(), /▏○ Apply this change/, "resizing the 55%-height dialog to fit removes the text focus stop");
		h.resize(25); assert.match(h.text(), /▏○ Apply this change/, "shrinking does not steal answer focus");
		h.click("Keep unchanged"); assert.match(h.text(), /▏○ East/, "the next, short question needs no extra Tab");
		assert.equal(h.result("long-ask"), undefined); h.key(KEY.enter); assert.match(h.text(), /▏Submit answers/);
		h.key(KEY.enter); await running;
		assert.deepEqual(h.result("long-ask").details.answers, [{ answer: "Keep unchanged", typed: false }, { answer: "East", typed: false }]);
	} finally { await h.session.abort(); await running; }
});

test("when the answer list itself cannot fit, its focused option and Other editor remain reachable", async (t) => {
	const h = await harness(t); h.resize(14);
	const options = ["First", "Second", "Third", "Fourth", "Fifth"].map(label => `${label} option`);
	h.state.script = [[call("compact-ask", "pair_ask", { questions: [{ label: "Pick", question: "Which one?", context: "Read this first.\n".repeat(40), options }] })], []];
	const running = h.session.prompt("Review options");
	try {
		await until(() => h.text().includes("○ First option"), "pinned choices");
		assert.doesNotMatch(h.text(), /Other…/); h.key(KEY.tab);
		for (const label of options) { assert.ok(h.text().includes(`▏○ ${label}`), label); h.key(KEY.down); }
		assert.match(h.text(), /▏○ Other…/); h.key(KEY.enter); h.key("Custom pick"); assert.match(h.text(), /Custom pick/);
		h.key(KEY.enter); assert.match(h.text(), /▏Submit answers/); h.key(KEY.enter); await running;
		assert.deepEqual(h.result("compact-ask").details.answers, [{ answer: "Custom pick", typed: true }]);
	} finally { await h.session.abort(); await running; }
});

test("Work cards select real editor highlights; You write cards check, mark done and reopen with saved-code safeguards", async (t) => {
	const h = await harness(t, { editor: true }); await h.setSettings({ driver: "user" });
	await h.say("Guide me", [call("read", "read", { path: "a.txt" })], [call("note", "pair_card", { path: "a.txt", start_line: 1, text: "Change before to after.", kind: "guidance" })]);
	const note = Object.values(h.work().cards)[0];
	assert.equal(h.state.views.some(([method]) => method === "show"), false, "new notes do not steal editor focus");
	await shellAction(t, "showRange", () => { h.key(KEY.right); h.key(KEY.right); h.key(KEY.enter); h.draw(); });
	assert.deepEqual(h.state.views.find(([method]) => method === "show")![1].ranges, [{ path: "a.txt", start_line: 1, end_line: 1 }]);
	h.key("c"); await until(() => h.text().includes("Save a change to a.txt first."), "unchanged-file explanation");
	h.write("a.txt", "after\n"); h.state.dirty = true; await until(() => h.text().includes("Saved change found in a.txt."));
	h.click("Check my changes", true); await until(() => h.text().includes("Save this file"), "unsaved-file refusal"); h.key(KEY.esc);
	h.state.dirty = false;
	h.state.script = [[call("assess", "pair_card", { id: note.id, path: "a.txt", start_line: 1, text: "The change now matches." })]];
	await h.settledRequest("card assessment", () => h.click("Check my changes", true)); assert.equal(h.result("assess").isError, false);
	assert.notEqual(h.work().cards[note.id].baselines!["a.txt"], note.baselines!["a.txt"]);
	h.draw(); await shellAction(t, "markDone", () => h.key("d")); assert.ok(h.work().cards[note.id].done);
	await shellAction(t, "markDone", () => h.click("Continue writing", true)); assert.ok(!h.work().cards[note.id].done);
	await shellAction(t, "markDone", () => h.click("Done writing", true)); await shellAction(t, "clearHighlight", () => h.key(KEY.esc));
	assert.match(h.text(), /✓ 1 card · all done[\s\S]*✓ You write · a\.txt:1/, "the request's box turns done once its last card is");
	assert.deepEqual(h.errors, []);
});

test("switching who writes takes effect at once, and Stop cannot let an old edit adopt a later request", async (t) => {
	const h = await harness(t, { editor: true });
	h.state.gate = async (name) => { if (name === "edit") await h.setSettings({ driver: "user" }); };
	await h.say("Edit", [call("revoked", "edit", { path: "a.txt", oldText: "before", newText: "bad" })]);
	assert.equal(h.result("revoked").isError, true); assert.equal(h.read("a.txt"), "before\n");
	h.state.gate = async () => {}; await h.setSettings({ driver: "model" });
	const block = h.block("abort"); h.state.script = [block.step];
	const running = h.session.prompt("Start another piece"); await block.entered; await h.session.abort(); await running; await h.turn();
	assert.equal(h.work().progress["1"].outcome, "interrupted");
	await h.say("A new instruction", [call("valid", "edit", { path: "a.txt", oldText: "before", newText: "safe" })]);
	assert.equal(h.result("valid").isError, false); assert.equal(h.read("a.txt"), "safe\n");
});

test("a draft still in progress cannot be accepted before it settles, even when its brief is already saved", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] }); h.click("1  First");
	const block = h.block("release", [call("revised", "pair_plan_write", { kind: "task", id: "1", text: "The changed task text.", brief: "A brief for the changed text." })]);
	h.state.script = [block.step, [said("Revised the draft.")]];
	const running = h.session.prompt("Revise this task"); await block.entered;
	assert.match(h.text(), /╌╌ Activity ╌+[\s\S]*steps? so far/);
	assert.match(h.text(), /Show brief\s+Accept/, "unavailable Accept stays visible while drafting");
	assert.match(h.text(), /once the brief is written/); h.key("a"); assert.equal(findTask(h.plan(), "1")!.approved, undefined);
	assert.equal(h.state.contracts.length, 1);
	block.release(); await running; await h.turn();
	assert.equal(h.result("revised").isError, false);
	assert.equal(findTask(h.plan(), "1")!.approved, undefined);
	assert.match(h.text(), /Show brief\s+Accept/, h.text()); h.key("a");
	await until(() => !!findTask(h.plan(), "1")!.approved, "reviewed draft accepted");
	assert.equal(h.state.contracts.length, 2, "no approval turn followed the draft");
	assert.deepEqual(h.errors, []);
});

test("Accept changes one task's approval only; a revised sibling must be accepted again", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] }); h.click("1  First");
	const count = h.state.contracts.length;
	h.key("a"); await until(() => approved(findTask(h.plan(), "1")!), "first acceptance");
	const first = structuredClone(findTask(h.plan(), "1")!);
	h.click("2  Second"); h.key("a"); await until(() => approved(findTask(h.plan(), "2")!), "second acceptance");
	const previousHash = findTask(h.plan(), "2")!.approved;
	await savePlan(h, (plan) => writeTask(plan, "2", { brief: "A changed brief for task two." }));
	assert.equal(approved(findTask(h.plan(), "2")!), false, "a changed brief invalidates the current hash");
	assert.deepEqual(findTask(h.plan(), "1"), first, "the untouched sibling retains its accepted content");
	assert.match(h.text(), /Show brief\s+Accept/); h.key("a");
	await until(() => approved(findTask(h.plan(), "2")!) && findTask(h.plan(), "2")!.approved !== previousHash, "changed task accepted again");
	assert.equal(h.state.contracts.length, count, "neither acceptance sends a model request");
	assert.deepEqual(h.snapshot().works, {}); assert.deepEqual(h.errors, []);
});

test("Chat retains ordinary Pi writes and its tool loadout after returning from Pair and resuming", async (t) => {
	const h = await harness(t, { pairOn: false });
	await h.say("Ordinary Pi", [call("plain", "write", { path: "a.txt", content: "plain chat\n" })]);
	assert.equal(h.result("plain").isError, false); assert.equal(h.state.contracts.length, 0);
	assert.ok(h.state.tools.at(-1)!.includes("write")); assert.ok(!h.state.tools.at(-1)!.includes("pair_ask"));
	await h.command("/pair:start"); h.key(KEY.focus); h.key("w"); await h.pick("1  First"); h.key(KEY.toggle);
	const file = h.session.sessionFile!; await h.runtime.switchSession(file);
	assert.equal(h.shown(), false);
	await h.say("Ordinary Pi again", [call("resumed-plain", "write", { path: "a.txt", content: "ordinary after resume\n" })]);
	assert.equal(h.result("resumed-plain").isError, false); assert.equal(h.read("a.txt"), "ordinary after resume\n");
	assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("browsing a sibling preserves the queued request and its original task", async (t) => {
	const h = await harness(t), context = h.record().selectedContextId;
	const block = h.block("release", [said("First response")]);
	h.state.script = [block.step, [call("queued-report", "pair_report", { status: "implemented", summary: "Still the first task.", checks: "Fixture", commitMessage: "Finish first task" })]];
	const running = h.session.prompt("First request"); await block.entered;
	try {
		await h.session.prompt("Queued for the first task", { streamingBehavior: "steer" });
		h.click("2  Second");
		assert.equal(h.record().selectedContextId, context); assert.doesNotMatch(h.text(), /Queued for the first task/);
	} finally { block.release(); await running; await h.turn(); }
	assert.equal(h.result("queued-report")?.isError, false);
	assert.equal(h.record().history.find((entry) => entry.report?.summary === "Still the first task.")?.contextId, context);
	assert.equal(h.record().selectedContextId, context); assert.ok(!h.work().progress["2"]?.started);
	assert.deepEqual(h.errors, []);
});

test("typed Work cannot bypass approval of the rest of the plan", async (t) => {
	const h = await harness(t, { place: "plan", approved: ["1"] });
	await assert.rejects(h.edit((storage) => storage.createWork({ title: "Not approved", plan: { planId: h.planId, revision: h.plan().revision } })), /every task accepted/);
	assert.deepEqual(h.snapshot().works, {}); assert.equal(h.read("a.txt"), "before\n");
	assert.equal(h.state.contracts.length, 0);
});

test("missing editor capabilities or authentication never turn a guarded write into a no-editor write", async (t) => {
	for (const fault of ["no-buffer-state", "bad-token", "missing-token"]) await t.test(fault, async (t) => {
		const h = await harness(t, { editor: true, bufferState: fault !== "no-buffer-state" });
		if (fault !== "no-buffer-state") {
			await h.say("Persist this session");
			if (fault === "bad-token") process.env.PI_PAIR_BRIDGE_TOKEN = "0".repeat(64); else delete process.env.PI_PAIR_BRIDGE_TOKEN;
			await h.runtime.switchSession(h.session.sessionFile!); await h.command("/pair:start");
			if (h.text().includes("Pair error")) h.key(KEY.esc);
			h.key(KEY.focus); h.key("w"); h.click("1  First");
		}
		await h.say("Attempt a write", [call("unsafe", "write", { path: "unsafe.txt", content: "must not appear" })]);
		assert.equal(h.result("unsafe").isError, true); assert.match(textOf(h.result("unsafe")), /connection|unsaved file changes/i);
		assert.throws(() => h.read("unsafe.txt"), /ENOENT/); assert.deepEqual(h.errors, []);
	});
});

test("a hand-back ends later writes in the same batch, but only the user completes the task", async (t) => {
	const h = await harness(t, { editor: true });
	await h.say("Hand back", [report(), call("after-report", "edit", { path: "a.txt", oldText: "before", newText: "too late" })]);
	assert.equal(h.read("a.txt"), "before\n"); assert.equal(h.work().progress["1"].outcome, "ready");
	assert.equal(h.record().completedTasks, undefined); assert.deepEqual(h.errors, []);
});

test("session restoration stays stopped and uses canonical Work context, without replaying old selection or source rights", async (t) => {
	const h = await harness(t); await h.say("Persist Task 1"); const file = h.session.sessionFile!;
	await h.edit((storage) => storage.selectTask({ workId: h.workId, revision: h.record().revision }, { planId: h.planId, revision: h.plan().revision }, "2"));
	const record = structuredClone(h.record()), count = h.state.contracts.length;
	await h.runtime.switchSession(file); assert.equal(h.shown(), false);
	await h.command("/pair:start"); h.key(KEY.focus); h.key("w"); await h.pick("2  Second");
	assert.deepEqual(h.record(), record); assert.equal(h.state.contracts.length, count);
	await h.say("Fresh instruction for task 2", [call("new-context-note", "pair_card", { path: "a.txt", start_line: 1, text: "Current context" })]);
	assert.equal(h.result("new-context-note").details.card.task, "2"); assert.deepEqual(h.errors, []);
});

test("loading Pair without its terminal view does not take ordinary Pi's write tools or inject a Pair contract", async (t) => {
	const h = await harness(t, { mode: "rpc" });
	await h.say("Ordinary RPC", [call("rpc-write", "write", { path: "a.txt", content: "ordinary\n" })]);
	assert.equal(h.result("rpc-write").isError, false); assert.equal(h.read("a.txt"), "ordinary\n");
	assert.equal(h.state.contracts.length, 0); assert.equal(h.shown(), false); assert.deepEqual(h.errors, []);
});

test("Talk opens from Home with ordinary Pi tools and makes no Library subject", async (t) => {
	const h = await harness(t, { seed: false });
	await h.say("Inspect and edit without a task", [call("inspect", "bash", { command: "printf inspected" })], [call("not-work", "write", { path: "a.txt", content: "ordinary Pi" })], [said("An ordinary answer")]);
	assert.equal(h.result("inspect").isError, false); assert.match(textOf(h.result("inspect")), /inspected/);
	assert.equal(h.result("not-work").isError, false); assert.equal(h.read("a.txt"), "ordinary Pi");
	assert.deepEqual(h.state.contracts, []);
	assert.match(h.text(), /An ordinary answer/); h.key(KEY.esc); assert.match(h.text(), /\[Home\][\s\S]*Nothing here yet\./);
	assert.deepEqual(store.entries(h.cwd), []); assert.deepEqual(h.errors, []);
});

test("an unattributed extension turn has no Pair write authority; normal Chat remains normal Pi", async (t) => {
	const h = await harness(t, { extensions: [(pi) => pi.registerCommand("foreign-turn", { description: "An unattributed turn", handler: async () => {
		pi.sendMessage({ customType: "foreign", content: "A foreign request", display: true }, { triggerTurn: true });
	} })] });
	h.state.script = [[call("foreign-write", "write", { path: "a.txt", content: "not a Pair request\n" })]];
	await h.command("/foreign-turn");
	assert.equal(h.result("foreign-write").isError, true); assert.equal(h.read("a.txt"), "before\n");
	h.key(KEY.toggle); h.state.script = [[call("chat-write", "write", { path: "a.txt", content: "ordinary Pi\n" })]];
	await h.command("/foreign-turn");
	assert.equal(h.result("chat-write").isError, false); assert.equal(h.read("a.txt"), "ordinary Pi\n");
	assert.deepEqual(h.errors, []);
});

test("stopping a question while Other is being typed preserves the draft and cannot swallow the next request", async (t) => {
	const h = await harness(t);
	h.state.script = [[call("stopped-ask", "pair_ask", { questions: [{ label: "Direction", question: "Which way?", options: ["Left", "Right"] }] })]];
	const running = h.session.prompt("Ask me"); await until(() => h.text().includes("? questions"), "waiting question");
	h.state.editorText = "My unsent draft"; h.key("?"); h.click("Other…");
	assert.match(h.text(), /Write your own answer/); h.key("Unfinished answer");
	await h.session.abort(); await running; await h.turn();
	assert.equal(h.state.editorText, "My unsent draft");
	await h.say("A new instruction", [said("The new answer")]);
	assert.equal(h.state.contracts.length, 2); assert.match(h.text(), /The new answer/); assert.deepEqual(h.errors, []);
});

test("a session that already holds a Work conversation is not sent its saved history again", () => {
	const base = { id: "x", parentId: null, timestamp: "2026-01-01T00:00:00.000Z" };
	const home = (task: string) => ({ ...base, type: "custom", customType: "pair-home", data: { key: "learn", scope: { workId: "w", subject: "w", task } } });
	const reply = { ...base, type: "message", message: { role: "assistant", content: [], timestamp: 0 } };
	const entries = (...items: object[]) => items as SessionEntry[];
	assert.equal(heard(entries(home("1")), "w:learn:1"), false, "opened but never answered");
	assert.equal(heard(entries(home("1"), reply), "w:learn:1"), true, "an older session where the model already replied");
	assert.equal(heard(entries(home("2"), reply, home("1")), "w:learn:1"), false, "a reply in another task's conversation");
	assert.equal(heard(entries({ ...base, type: "custom_message", customType: BRIEF, content: "", display: false, details: { talk: "w:learn:1" } }), "w:learn:1"), true);
});
