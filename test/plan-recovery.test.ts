/** Retrying failed planning is deliberate, fresh and scoped to the saved destination. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { approved, writeTask } from "../src/core/plans/plan.ts";
import { savePlan } from "./fixtures/records.ts";
import { call, harness, KEY, until } from "./fixtures/shell.ts";

const finished = { type: "text", text: "Saved the continuation." };
/** Read controls in the centre, not the retry request's own “Try again” message in Plan chat. */
const centre = (h: { text(): string }) => h.text().split("\n").map((line) => line.split("┆")[1] ?? line).join("\n");
const recovery = /Details\s+Try again/;

test("a failed task keeps its draft, hides the error behind Details and Try again sends one fresh continuation", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] }); h.click("1  First");
	await savePlan(h, (plan) => writeTask(plan, "1", { brief: "" }));
	await h.say("Write the missing brief", [call("missing-read", "read", { path: "missing-source.txt" })]);
	assert.match(h.text(), /Interrupted|failed/); assert.match(centre(h), recovery); assert.doesNotMatch(centre(h), /╌╌ Activity/);
	assert.doesNotMatch(h.text(), /ENOENT/); const saved = structuredClone(h.plan().tasks[0]), requests = h.state.contracts.length;
	h.key("d"); assert.match(h.text(), /ENOENT|No such file/); h.key(KEY.esc);
	assert.equal(h.state.contracts.length, requests); assert.deepEqual(h.plan().tasks[0], saved);
	h.state.script = [[call("recovered-brief", "pair_plan_write", { kind: "task", id: "1", brief: "## Delivery\n\nCheck the saved outcome." })], [finished]];
	h.key("t"); await until(() => !!h.result("recovered-brief") && !h.session.isStreaming, "fresh task continuation"); await h.turn();
	assert.equal(h.result("recovered-brief").isError, false); assert.match(h.state.contracts[requests], /Continue drafting task 1 from its current saved text, brief and answers/);
	assert.equal(h.session.messages.filter((message) => message.role === "toolResult" && message.toolCallId === "missing-read").length, 1);
	assert.equal(h.plan().tasks[0].text, saved.text); assert.deepEqual(h.plan().tasks[0].questions, saved.questions);
	assert.match(h.text(), /Ready to accept/); assert.doesNotMatch(centre(h), recovery, "a successful retry clears the failure"); assert.equal(h.plan().tasks[0].approved, undefined);
	assert.deepEqual(h.errors, []);
});

test("a saved version accepted after a failed update stays Accepted across a cold restart; recovery stays available without reopening Activity", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] }); h.click("1  First");
	await h.say("Tighten the brief", [call("failed-read", "read", { path: "missing-source.txt" })]);
	assert.match(h.text(), /! Interrupted/); assert.match(centre(h), recovery);
	h.key("a"); await h.turn(); assert.equal(approved(h.plan().tasks[0]), true, "the saved brief was still usable");
	assert.match(h.text(), /✓ Accepted/); assert.match(centre(h), recovery, "accepting doesn't dismiss the failure");
	const saved = structuredClone(h.plan()), requests = h.state.contracts.length; await h.close();
	const x = await harness(t, { reopen: { cwd: h.cwd, planId: h.planId } }); await x.pick("Flow"); await x.pick("1  First");
	const rail = () => x.text().split("\n").map((line) => line.split("┆")[0]).join("\n");
	assert.match(rail(), /1 First\s*\n\s*Accepted/, "the list says Accepted"); assert.match(x.text(), /First [─━]+ ✓ Accepted/, "and so does the title");
	assert.doesNotMatch(centre(x), /╌╌ Activity|Task draft saved/); assert.match(centre(x), recovery, "the failure survives the restart");
	x.key("d"); assert.match(x.text(), /ENOENT|No such file/); x.key(KEY.esc);
	x.click("Details"); assert.match(x.text(), /ENOENT|No such file/, "the Details button opens the saved failure"); x.key(KEY.esc);
	assert.match(centre(x), recovery); assert.equal(x.state.contracts.length, 0, "inspecting sends nothing"); assert.deepEqual(x.plan(), saved);
	x.state.script = [[call("retried-brief", "pair_plan_write", { kind: "task", id: "1", brief: "## Delivery\n\nCheck the saved outcome." })], [finished]];
	x.key("t"); await x.turn(); if (x.text().includes("Which Pi session")) await x.pick("Keep current session");
	await until(() => !!x.result("retried-brief") && !x.session.isStreaming, "one fresh continuation"); await x.turn();
	assert.equal(new Set(x.state.contracts.map((text) => text.match(/^Pair request \d+/)?.[0])).size, 1, "one request; its tool follow-ups belong to it");
	assert.match(x.state.contracts[0], /Continue drafting task 1 from its current saved text, brief and answers/);
	assert.equal(x.result("retried-brief").isError, false); assert.doesNotMatch(centre(x), recovery);
	assert.equal(new Set(h.state.contracts.slice(0, requests).map((text) => text.match(/^Pair request \d+/)?.[0])).size, 1, "Accept sent nothing");
	assert.deepEqual([...h.errors, ...x.errors], []);
});

test("an unfinished outline retries from the saved goal and task IDs without replaying the failed tool", async (t) => {
	const h = await harness(t, { seed: false });
	const record = (await h.edit((store) => store.createPlan({ title: "Outline recovery", goal: "Keep my original goal", initialOutline: "drafting", tasks: [{ id: "1", name: "Saved task", text: "Keep this draft", brief: "Saved brief", research: "Saved finding", questions: [] }] }))).value;
	await h.command(`/pair:start ${record.id}`); h.key("i");
	h.state.script = [[call("outline-read", "read", { path: "missing-outline.txt" })]];
	await h.session.prompt("Finish this outline");
	if (h.text().includes("Which Pi session")) await h.pick("Keep current session");
	await until(() => !!h.result("outline-read") && !h.session.isStreaming, "outline failure"); await h.turn();
	assert.match(h.text(), /Interrupted|Outline didn't finish/); assert.match(centre(h), recovery); assert.doesNotMatch(h.text(), /╌╌ Activity|grant request authority|ENOENT/);
	h.key("d"); assert.match(h.text(), /Saved: task name and draft text/); h.key(KEY.esc);
	const before = structuredClone(h.snapshot().plans[record.id]), requests = h.state.contracts.length;
	h.state.script = [[call("outline-ready", "pair_plan_write", { kind: "ready" })], [finished]];
	h.key("t"); await until(() => !!h.result("outline-ready") && !h.session.isStreaming, "fresh outline continuation"); await h.turn();
	assert.equal(h.result("outline-ready").isError, false); assert.equal(h.snapshot().plans[record.id].initialOutline, "ready");
	assert.match(h.state.contracts[requests], /Continue the unfinished Plan outline/); assert.match(h.state.contracts[requests], /Keep my original goal/);
	assert.deepEqual(h.snapshot().plans[record.id].tasks, before.tasks); assert.doesNotMatch(centre(h), recovery);
	assert.deepEqual(h.errors, []);
});

test("an older failed outline notice does not interrupt a ready Plan on reopening", async (t) => {
	const h = await harness(t, { place: "plan" });
	await h.edit(async store => {
		await store.editPlan({ planId: h.planId, revision: h.plan().revision }, { initialOutline: "ready" });
		await store.rememberPlan(h.planId, [{ id: "legacy-failure", time: Date.now(), who: "Model", text: "Initial outlining failed", notice: { kind: "outline", reason: "failed", detail: "Earlier title was too long" } }]);
	});
	await h.close(); const x = await harness(t, { reopen: { cwd: h.cwd, planId: h.planId } }); await x.pick("Flow");
	assert.match(x.text(), /First/); assert.doesNotMatch(centre(x), /Drafting didn't finish|Details\s+Try again/);
	await x.pick("2  Second"); await x.pick("1  First"); assert.doesNotMatch(centre(x), recovery);
	assert.equal(x.plan().initialOutline, "ready"); assert.deepEqual(x.errors, []);
});

test("a failed learning setup keeps the goal and chat, then c continues under route-only authority", async (t) => {
	const h = await harness(t, { overview: true });
	await h.edit((store) => store.updateWork({ workId: h.workId, revision: h.record().revision }, { profile: { ...h.record().profile, learning: { enabled: true, approach: "explain" } } }));
	await h.pick("Learning setup"); h.state.script = [[call("setup-read", "read", { path: "missing-setup.txt" })]]; h.click("Set up learning");
	await until(() => !!h.result("setup-read") && !h.session.isStreaming, "setup failure"); await h.turn();
	assert.match(h.text(), /Learning setup didn't finish/); assert.match(h.text(), /Continue setup/); assert.doesNotMatch(h.text(), /ENOENT/);
	const before = structuredClone(h.record()), requests = h.state.contracts.length;
	assert.equal(h.result("setup-read").isError, true, "Pi retains the error; continuing setup does not need an Activity warning");
	assert.doesNotMatch(h.text(), /read missing-setup.txt failed/); assert.equal(h.state.contracts.length, requests);
	h.state.script = [[call("setup-route", "pair_route", { basis: "Continue from the saved goal.", goals: ["Understand the flow"], tasks: [{ id: "1", focus: "build", writes: [] }, { id: "2", focus: "build", writes: [] }] })], [call("setup-no-write", "write", { path: "a.txt", content: "must not implement" })], [finished]];
	h.key("c"); await until(() => !!h.result("setup-no-write") && !h.session.isStreaming, "fresh setup continuation"); await h.turn();
	assert.equal(h.result("setup-route").isError, false); assert.equal(h.result("setup-no-write").isError, true); assert.equal(h.read("a.txt"), "before\n");
	assert.match(h.state.contracts[requests], /Continue my learning setup from the saved goal and setup chat/);
	assert.equal(h.record().route?.status, "draft"); assert.deepEqual(h.record().contexts, before.contexts); assert.deepEqual(h.record().learningGoals, before.learningGoals);
	assert.doesNotMatch(h.text(), /Learning setup didn't finish|write a.txt failed/, "a proposal clears the incomplete setup notice and handled warnings");
	assert.deepEqual(h.errors, []);
});

test("Manage Plan Leave returns Home without changing saved work or sending a request", async (t) => {
	const h = await harness(t, { place: "plan" }); await h.say("Keep this Plan", [finished]);
	const before = structuredClone(h.snapshot()), requests = h.state.contracts.length;
	h.key("m"); h.click("Leave Plan"); await h.turn();
	assert.match(h.text(), /⇧P New plan\s+⇧W New work/); assert.match(h.nativeDock(), /Send to Pi/);
	assert.deepEqual(h.snapshot(), before); assert.equal(h.state.contracts.length, requests); assert.deepEqual(h.errors, []);
});
