/** Retrying failed planning is deliberate, fresh and scoped to the saved destination. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { writeTask } from "../src/core/plans/plan.ts";
import { savePlan } from "./fixtures/records.ts";
import { call, harness, KEY, until } from "./fixtures/shell.ts";

const finished = { type: "text", text: "Saved the continuation." };

test("a failed task keeps its draft, hides the error behind Details and Try again sends one fresh continuation", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] }); h.click("1  First");
	await savePlan(h, (plan) => writeTask(plan, "1", { brief: "" }));
	await h.say("Write the missing brief", [call("missing-read", "read", { path: "missing-source.txt" })]);
	assert.match(h.text(), /Interrupted|failed/); assert.match(h.text(), /t Try again/);
	assert.doesNotMatch(h.text(), /ENOENT/); const saved = structuredClone(h.plan().tasks[0]), requests = h.state.contracts.length;
	h.key("d"); assert.match(h.text(), /ENOENT|No such file/); h.key(KEY.esc);
	assert.equal(h.state.contracts.length, requests); assert.deepEqual(h.plan().tasks[0], saved);
	h.state.script = [[call("recovered-brief", "pair_plan_write", { kind: "task", id: "1", brief: "## Delivery\n\nCheck the saved outcome." })], [finished]];
	h.key("t"); await until(() => !!h.result("recovered-brief") && !h.session.isStreaming, "fresh task continuation"); await h.turn();
	assert.equal(h.result("recovered-brief").isError, false); assert.match(h.state.contracts[requests], /Continue drafting task 1 from its current saved text, brief and answers/);
	assert.equal(h.session.messages.filter((message) => message.role === "toolResult" && message.toolCallId === "missing-read").length, 1);
	assert.equal(h.plan().tasks[0].text, saved.text); assert.deepEqual(h.plan().tasks[0].questions, saved.questions);
	assert.match(h.text(), /Ready to accept/); assert.doesNotMatch(h.text(), /t Try again/); assert.equal(h.plan().tasks[0].approved, undefined);
	assert.deepEqual(h.errors, []);
});

test("an unfinished outline retries from the saved goal and task IDs without replaying the failed tool", async (t) => {
	const h = await harness(t, { seed: false });
	const record = (await h.edit((store) => store.createPlan({ title: "Outline recovery", goal: "Keep my original goal", initialOutline: "drafting", tasks: [{ id: "1", name: "Saved task", text: "Keep this draft", brief: "Saved brief", research: "Saved finding", questions: [] }] }))).value;
	await h.command(`/pair:start ${record.id}`); h.key("i");
	h.state.script = [[call("outline-read", "read", { path: "missing-outline.txt" })]];
	await h.session.prompt("Finish this outline");
	if (h.text().includes("Which Pi session")) await h.pick("Keep current session");
	await until(() => !!h.result("outline-read") && !h.session.isStreaming, "outline failure"); await h.turn();
	assert.match(h.text(), /Interrupted|Outline didn't finish/); assert.match(h.text(), /drafts and recorded answers are kept/); assert.match(h.text(), /t Try again/); assert.doesNotMatch(h.text(), /grant request authority|ENOENT/);
	const before = structuredClone(h.snapshot().plans[record.id]), requests = h.state.contracts.length;
	h.state.script = [[call("outline-ready", "pair_plan_write", { kind: "ready" })], [finished]];
	h.key("t"); await until(() => !!h.result("outline-ready") && !h.session.isStreaming, "fresh outline continuation"); await h.turn();
	assert.equal(h.result("outline-ready").isError, false); assert.equal(h.snapshot().plans[record.id].initialOutline, "ready");
	assert.match(h.state.contracts[requests], /Continue the unfinished Plan outline/); assert.match(h.state.contracts[requests], /Keep my original goal/);
	assert.deepEqual(h.snapshot().plans[record.id].tasks, before.tasks); assert.doesNotMatch(h.text(), /Outline didn't finish|t Try again/);
	assert.deepEqual(h.errors, []);
});

test("a failed learning setup keeps the goal and chat, then c continues under route-only authority", async (t) => {
	const h = await harness(t, { overview: true });
	await h.edit((store) => store.updateWork({ workId: h.workId, revision: h.record().revision }, { profile: { ...h.record().profile, learning: { enabled: true, approach: "explain" } } }));
	await h.pick("Learning setup"); h.state.script = [[call("setup-read", "read", { path: "missing-setup.txt" })]]; h.click("Set up learning");
	await until(() => !!h.result("setup-read") && !h.session.isStreaming, "setup failure"); await h.turn();
	assert.match(h.text(), /Learning setup didn't finish/); assert.match(h.text(), /Continue setup/); assert.doesNotMatch(h.text(), /ENOENT/);
	const before = structuredClone(h.record()), requests = h.state.contracts.length;
	h.key("a"); assert.match(h.text(), /ENOENT|No such file/); h.key(KEY.esc); assert.equal(h.state.contracts.length, requests);
	h.state.script = [[call("setup-route", "pair_route", { basis: "Continue from the saved goal.", goals: ["Understand the flow"], tasks: [{ id: "1", focus: "build", writes: [] }, { id: "2", focus: "build", writes: [] }] })], [call("setup-no-write", "write", { path: "a.txt", content: "must not implement" })], [finished]];
	h.key("c"); await until(() => !!h.result("setup-no-write") && !h.session.isStreaming, "fresh setup continuation"); await h.turn();
	assert.equal(h.result("setup-route").isError, false); assert.equal(h.result("setup-no-write").isError, true); assert.equal(h.read("a.txt"), "before\n");
	assert.match(h.state.contracts[requests], /Continue my learning setup from the saved goal and setup chat/);
	assert.equal(h.record().route?.status, "draft"); assert.deepEqual(h.record().contexts, before.contexts); assert.deepEqual(h.record().learningGoals, before.learningGoals);
	assert.deepEqual(h.errors, []);
});

test("Manage Plan Leave returns Home without changing saved work or sending a request", async (t) => {
	const h = await harness(t, { place: "plan" }); await h.say("Keep this Plan", [finished]);
	const before = structuredClone(h.snapshot()), requests = h.state.contracts.length;
	h.key("m"); h.click("Leave"); await h.turn();
	assert.match(h.text(), /New plan\s+Start work\s+Leave Pair/); assert.match(h.nativeDock(), /Send to Pi/);
	assert.deepEqual(h.snapshot(), before); assert.equal(h.state.contracts.length, requests); assert.deepEqual(h.errors, []);
});
