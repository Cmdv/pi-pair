import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { call, harness, KEY, textOf, until } from "./fixtures/shell.ts";
import * as store from "../src/app/workspace.ts";
import { savePlan } from "./fixtures/records.ts";
import { findTask } from "../src/core/plans/plan.ts";
import { painter } from "../src/view/theme/paint.ts";
import { BRIEF, heard } from "../src/app/session.ts";
import { UNCERTAINTY_GUIDANCE } from "../src/integrations/pi/ask.ts";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";

const said = (text: string) => ({ type: "text", text });
const report = (id = "report") => call(id, "pair_report", { status: "implemented", summary: "Finished the change.", checks: "npm test passed", commitMessage: "fix: finish the requested change", changes: [{ path: "a.txt", why: "The requested change" }] });

test("a real work request uses guarded edits, records progress, and presents the actual read-only editor diff", async (t) => {
	const h = await harness(t, { editor: true });
	await h.say("Make the change", [call("read", "read", { path: "a.txt" })], [call("edit", "edit", { path: "a.txt", oldText: "before", newText: "after" })], [report()]);
	assert.ok(h.state.contracts.every((contract) => contract.split("\n\n")[1] === UNCERTAINTY_GUIDANCE), "the ask-first rule is in the fresh brief throughout the tool loop, not only the standing rules");
	assert.equal(h.read("a.txt"), "after\n");
	assert.equal(h.result("edit").isError, false);
	assert.equal(h.work().progress["1"].outcome, "ready");
	assert.match(h.text(), /Handed back/);
	await h.changes(); h.key(KEY.enter); await h.turn();
	const diff = h.state.views.find(([method]) => method === "diff")![1];
	assert.equal(diff.files[0].before, "before\n"); assert.equal(diff.files[0].after, "after\n");
	assert.equal(diff.files[0].why, "The requested change");
	h.key(KEY.esc); await h.turn();
	assert.equal(h.state.views.at(-1)![0], "diff_close");
	await h.pick("Mark task complete");
	assert.equal(findTask(h.plan(), "1")!.done, true);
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
	assert.match(textOf(h.result("lost")), /connection|unavailable/i);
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
	assert.match(h.text(), /The task reply/); assert.doesNotMatch(h.text(), /The Plan reply|The Talk reply/);
	h.key(KEY.esc); assert.match(h.text(), /The Plan reply/); assert.doesNotMatch(h.text(), /The task reply/);
	h.key("π"); assert.match(h.text(), /The Plan reply/); assert.match(h.text(), /The task reply/); assert.match(h.text(), /The Talk reply/);
	assert.deepEqual(h.errors, []);
});

test("browsing while a reply streams never moves the page back; its home is marked until visited", async (t) => {
	const h = await harness(t);
	const block = h.block("release", [said("The answer stayed home")]);
	h.state.script = [block.step]; const running = h.session.prompt("first"); await block.entered;
	h.key("h"); block.release(); await running; await h.turn();
	assert.match(h.text(), /This session/);
	assert.ok(h.draw()[0].includes(painter(h.theme, true).notice(" Work ")));
	h.key("w"); assert.match(h.text(), /The answer stayed home/);
	assert.equal(h.draw()[0].includes(painter(h.theme, true).notice(" Work ")), false);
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
		[call("first", "pair_plan_write", { kind: "task", id: "1", text: "First outcome.", questions, research: "a.txt contains before." })],
		[call("second", "pair_plan_write", { kind: "task", id: "2", text: "Second outcome." })],
	];
	// Creating saves the Plan; outlining waits for an explicit session choice.
	h.key(KEY.enter); await h.turn(); assert.equal(h.state.contracts.length, 0);
	await h.pick("Keep current session"); await until(() => !h.state.script.length, "outline request"); await h.turn();
	for (const id of ["issue", "names", "research", "first", "second"]) assert.equal(h.result(id).isError, false);
	assert.match(textOf(h.result("issue")), /Issue research: issue view 2099 --repo IntersectMBO\/cardano-db-sync --comments/);
	assert.ok(h.state.tools.every((tools) => tools.includes("bash")), "research commands remain available during outlining");
	const plan = store.loadPlan(h.cwd, store.entries(h.cwd).find((entry) => entry.title === "New design")!.id);
	assert.deepEqual(plan.tasks.map((task) => task.text), ["First outcome.", "Second outcome."]);
	assert.deepEqual(plan.tasks[0].questions.map(({ q, options }) => ({ q, options })), questions);
	assert.equal(plan.tasks[0].research, "a.txt contains before.");
	assert.ok(plan.tasks.every((task) => !task.brief && !task.approved));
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

test("typed planning stays inside its task, stale plan writes fail, and approval writes only the brief", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] }); h.click("1  First");
	await h.say("Research only", [call("plan-source-write", "write", { path: "a.txt", content: "not planning" })]);
	assert.equal(h.result("plan-source-write").isError, true); assert.equal(h.read("a.txt"), "before\n");
	await h.say("Change this task", [call("wrong-task", "pair_plan_write", { kind: "task", id: "2", text: "No" })]);
	assert.equal(h.result("wrong-task").isError, true); assert.equal(findTask(h.plan(), "2")!.text, "First paragraph.\n\nSecond paragraph.");
	h.state.gate = async (name) => { if (name === "pair_plan_write") await savePlan(h, (plan) => ({ ...plan, goal: "User changed the goal" })); };
	await h.say("A delayed change", [call("stale", "pair_plan_write", { kind: "task", id: "1", text: "Stale" })]);
	assert.match(textOf(h.result("stale")), /changed|revision/i); assert.equal(findTask(h.plan(), "1")!.text, "First paragraph.\n\nSecond paragraph.");
	h.state.gate = async () => {};
	h.state.script = [[call("brief", "pair_plan_write", { kind: "task", id: "1", brief: "Done when: the goal holds.\nStart from: a.txt.\nChecks: npm test." })]];
	await h.pick("Approve");
	assert.equal(h.result("brief").isError, false);
	assert.ok(findTask(h.plan(), "1")!.approved);
	assert.equal(findTask(h.plan(), "1")!.text, "First paragraph.\n\nSecond paragraph.");
	assert.deepEqual(h.errors, []);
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
	await until(() => h.dialogText().includes("Enter submits"), "local answer field");
	h.key("Purple"); h.key(KEY.enter); await until(() => h.text().includes("Send answers"), "answer review");
	assert.equal(h.state.editorText, "Unsent native draft");
	assert.equal(h.result("ask"), undefined);
	assert.equal(h.state.contracts.length, 1, "choosing answers is not submission; the model still waits");
	h.click("Send answers"); await running; await h.turn();
	assert.deepEqual(h.result("ask").details.answers, [{ answer: "Left", typed: false }, { answer: "Purple", typed: true }]);
	assert.match(h.text(), /Got both answers/);
});

test("Work cards select real editor highlights; You write cards check, mark done and reopen with saved-code safeguards", async (t) => {
	const h = await harness(t, { editor: true }); await h.setSettings({ driver: "user" });
	await h.say("Guide me", [call("read", "read", { path: "a.txt" })], [call("note", "pair_card", { path: "a.txt", start_line: 1, text: "Change before to after.", kind: "guidance" })]);
	const note = Object.values(h.work().cards)[0];
	assert.equal(h.state.views.some(([method]) => method === "show"), false, "new notes do not steal editor focus");
	h.key(KEY.right); h.key(KEY.enter); h.draw(); await until(() => h.state.views.some(([method]) => method === "show"), "selected card highlight");
	assert.deepEqual(h.state.views.find(([method]) => method === "show")![1].ranges, [{ path: "a.txt", start_line: 1, end_line: 1 }]);
	await h.pick("Check my changes"); assert.match(h.text(), /No saved source changes found/); h.key(KEY.esc);
	h.write("a.txt", "after\n"); h.state.dirty = true;
	await h.pick("Check my changes"); assert.match(h.text(), /Save this file/); h.key(KEY.esc);
	h.state.dirty = false;
	h.state.script = [[call("assess", "pair_card", { id: note.id, path: "a.txt", start_line: 1, text: "The change now matches." })]];
	await h.pick("Check my changes"); assert.equal(h.result("assess").isError, false);
	assert.notEqual(h.work().cards[note.id].baselines!["a.txt"], note.baselines!["a.txt"]);
	await h.pick("Mark done"); assert.ok(h.work().cards[note.id].done); await h.pick("Reopen"); assert.ok(!h.work().cards[note.id].done);
	await h.pick("Mark done"); h.key(KEY.esc);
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
	assert.equal(h.work().progress["1"].outcome, "paused");
	await h.say("A new instruction", [call("valid", "edit", { path: "a.txt", oldText: "before", newText: "safe" })]);
	assert.equal(h.result("valid").isError, false); assert.equal(h.read("a.txt"), "safe\n");
});

test("queued approval cannot approve text revised after the user clicked Approve", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] }); h.click("1  First");
	const block = h.block("release", [call("revised", "pair_plan_write", { kind: "task", id: "1", text: "The changed task text." })]);
	h.state.script = [block.step, [said("Revised the text.")], [call("late-approval", "pair_plan_write", { kind: "task", id: "1", brief: "A brief for the changed text." })]];
	const running = h.session.prompt("Revise this task"); await block.entered;
	h.click("Approve"); assert.equal(h.state.contracts.length, 1, "approval waits for the current request");
	block.release(); await running; await h.turn();
	assert.equal(h.result("revised").isError, false);
	assert.ok(!h.result("late-approval") || h.result("late-approval").isError, "stale queued approval never acquires a fresh grant");
	assert.match(h.text().replace(/[\s│]+/g, " "), /Task 1 changed while this request waited to approve it\. Read it again and approve it once more\./, "the captured approval is refused rather than rebound to revised text");
	assert.equal(findTask(h.plan(), "1")!.text, "The changed task text."); assert.equal(findTask(h.plan(), "1")!.approved, undefined);
	assert.deepEqual(h.errors, []);
});

test("an approval queued behind another task's approval starts on the Plan as that one left it", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] }); h.click("1  First");
	const block = h.block("release", [call("brief-1", "pair_plan_write", { kind: "task", id: "1", brief: "Done when: one.\nStart from: a.txt.\nChecks: npm test." })]);
	h.state.script = [block.step, [call("brief-2", "pair_plan_write", { kind: "task", id: "2", brief: "Done when: two.\nStart from: a.txt.\nChecks: npm test." })]];
	h.click("Approve"); await block.entered;
	h.click("2 Second"); h.click("Approve"); assert.equal(h.state.contracts.length, 1, "the second approval waits its turn");
	block.release(); await until(() => !!h.result("brief-2"), "queued approval runs"); await h.turn();
	assert.equal(h.result("brief-1").isError, false); assert.equal(h.result("brief-2").isError, false);
	assert.ok(findTask(h.plan(), "1")!.approved); assert.ok(findTask(h.plan(), "2")!.approved);
	assert.doesNotMatch(h.text(), /captured Plan revision changed/i); assert.deepEqual(h.errors, []);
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

test("an actual context switch revokes queued Work authority; passive selection does not start the next task", async (t) => {
	const h = await harness(t);
	const block = h.block("release", [said("First response")]);
	h.state.script = [block.step, [call("queued-note", "pair_card", { path: "a.txt", start_line: 1, text: "Still the first task." })]];
	const running = h.session.prompt("First request"); await block.entered;
	await h.session.prompt("Queued for the first task", { streamingBehavior: "steer" });
	h.key("p"); h.key("w");
	h.click("Choose task"); h.click("2  Second"); h.key(KEY.toggle);
	block.release(); await running; await h.turn();
	assert.ok(!h.result("queued-note") || h.result("queued-note").isError);
	assert.deepEqual(h.work().cards, {}); assert.ok(!h.work().progress["2"].started);
	assert.equal(h.shown(), false); assert.deepEqual(h.errors, []);
});

test("typed Work cannot bypass approval of the rest of the plan", async (t) => {
	const h = await harness(t, { place: "plan", approved: ["1"] });
	await assert.rejects(h.edit((storage) => storage.createWork({ title: "Not approved", plan: { planId: h.planId, revision: h.plan().revision } })), /fully approved/);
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
	assert.equal(findTask(h.plan(), "1")!.done, undefined); assert.deepEqual(h.errors, []);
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
	assert.match(h.text(), /An ordinary answer/); h.key(KEY.esc); assert.match(h.text(), /Open library/);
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
	await until(() => h.dialogText().includes("Enter submits"), "local answer field"); h.key("Unfinished answer");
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
