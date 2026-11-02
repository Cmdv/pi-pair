import assert from "node:assert/strict";
import { test } from "node:test";
import { call, harness, KEY, textOf, until } from "./fixtures/shell.ts";
import * as store from "../src/core/runtime-store.ts";
import { savePlan } from "./fixtures/records.ts";
import { findTask } from "../src/core/plan.ts";
import { painter } from "../src/view/paint.ts";

const said = (text: string) => ({ type: "text", text });
const report = (id = "report") => call(id, "pair_report", { status: "implemented", summary: "Finished the change.", checks: "npm test passed", commitMessage: "fix: finish the requested change", changes: [{ path: "a.txt", why: "The requested change" }] });

test("a real work request uses guarded edits, records progress, and presents the actual read-only editor diff", async (t) => {
	const h = await harness(t, { editor: true });
	await h.say("Make the change", [call("read", "read", { path: "a.txt" })], [call("edit", "edit", { path: "a.txt", oldText: "before", newText: "after" })], [report()]);
	assert.equal(h.read("a.txt"), "after\n");
	assert.equal(h.result("edit").isError, false);
	assert.equal(h.work().progress["1"].outcome, "ready");
	assert.match(h.text(), /Handed back/);
	await h.pick("Review changes");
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
	h.key("c"); assert.match(h.text(), /The Plan reply/); assert.match(h.text(), /The task reply/); assert.match(h.text(), /The Talk reply/);
	assert.deepEqual(h.errors, []);
});

test("browsing while a reply streams never moves the page back; its home is marked until visited", async (t) => {
	const h = await harness(t);
	const block = h.block("release", [said("The answer stayed home")]);
	h.state.script = [block.step]; const running = h.session.prompt("first"); await block.entered;
	h.key("h"); block.release(); await running; await h.turn();
	assert.match(h.text(), /Welcome back/);
	assert.ok(h.draw()[0].includes(painter(h.theme, true).notice(" Work ")));
	h.key("w"); assert.match(h.text(), /The answer stayed home/);
	assert.equal(h.draw()[0].includes(painter(h.theme, true).notice(" Work ")), false);
});

test("outlining keeps its intent across task saves while plan context stays live; the next request is discussion", async (t) => {
	const h = await harness(t, { seed: false });
	h.click("New plan");
	for (const ch of "New design") h.key(ch);
	h.key(KEY.tab);
	for (const ch of "Build the flow.") h.key(ch);
	const questions = [{ q: "Which direction?", options: ["Left", "Right"] }];
	h.state.script = [
		[call("names", "pair_plan_write", { kind: "tasks", goal: "Build the saved flow.", names: ["First", "Second"] })],
		[call("research", "read", { path: "a.txt" })],
		[call("first", "pair_plan_write", { kind: "task", id: "1", text: "First outcome.", questions, research: "a.txt contains before." })],
		[call("second", "pair_plan_write", { kind: "task", id: "2", text: "Second outcome." })],
	];
	h.key(KEY.enter); await h.turn(); assert.equal(h.state.contracts.length, 0);
	await h.session.prompt("Outline the new Plan"); await h.turn();
	for (const id of ["names", "research", "first", "second"]) assert.equal(h.result(id).isError, false);
	const plan = store.loadPlan(h.cwd, store.entries(h.cwd).find((entry) => entry.title === "New design")!.id);
	assert.deepEqual(plan.tasks.map((task) => task.text), ["First outcome.", "Second outcome."]);
	assert.deepEqual(plan.tasks[0].questions.map(({ q, options }) => ({ q, options })), questions);
	assert.equal(plan.tasks[0].research, "a.txt contains before.");
	assert.ok(plan.tasks.every((task) => !task.brief && !task.approved));
	const [initial, ...continuations] = h.state.contracts;
	assert.equal(continuations.length, 4);
	for (const next of continuations) {
		assert.equal(next.split("\n")[0], initial.split("\n")[0], "saving task names or details must not change the request's job");
		assert.ok(next.includes(plan.goal), "the current saved goal still reaches the model");
		assert.ok(next.includes("1: First") && next.includes("2: Second"), "the current task list still reaches the model");
	}
	const job = (contract: string) => contract.split("\n")[0].replace(/^Pair request \d+: /, "");
	await h.say("Discuss the existing plan");
	assert.notEqual(job(h.state.contracts.at(-1)!), job(initial), "a later request does not inherit the outline job");
	assert.deepEqual(h.errors, []);
});

test("typed planning stays inside its task, stale plan writes fail, and approval writes only the brief", async (t) => {
	const h = await harness(t, { place: "plan", approved: [] }); h.click("1  First");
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

test("the model's questions wait at their home; Other uses Pi's prompt and the full set goes back together", async (t) => {
	const h = await harness(t);
	h.state.script = [[call("ask", "pair_ask", { questions: [
		{ label: "First", question: "Which direction?", options: ["Left", "Right"] },
		{ label: "Second", question: "Which colour?", options: ["Red", "Blue"] },
	] })], [said("Got both answers")]];
	const running = h.session.prompt("Need decisions");
	await until(() => h.text().includes("? questions"), "questions at home");
	h.key("?"); h.click("Left", true);
	assert.equal(h.result("ask"), undefined);
	h.click("Other…");
	await h.session.prompt("Purple");
	assert.equal(h.result("ask"), undefined);
	h.click("Send answers"); await running; await h.turn();
	assert.deepEqual(h.result("ask").details.answers, [{ answer: "Left", typed: false }, { answer: "Purple", typed: true }]);
	assert.match(h.text(), /Got both answers/);
});

test("notes select real editor highlights; done notes reopen and review/check actions keep saved-code safeguards", async (t) => {
	const h = await harness(t, { editor: true }); await h.setSettings({ driver: "user" });
	await h.say("Guide me", [call("read", "read", { path: "a.txt" })], [call("note", "pair_note", { path: "a.txt", start_line: 1, note: "Change before to after.", kind: "guidance" })]);
	const note = Object.values(h.work().notes)[0];
	assert.equal(h.state.views.some(([method]) => method === "show"), false, "new notes do not steal editor focus");
	h.key("n"); h.draw(); await until(() => h.state.views.some(([method]) => method === "show"), "selected note highlight");
	assert.deepEqual(h.state.views.find(([method]) => method === "show")![1].ranges, [{ path: "a.txt", start_line: 1, end_line: 1 }]);
	h.key(KEY.tab);
	await h.pick("Check my changes"); assert.match(h.text(), /No saved source changes found/); h.key(KEY.esc);
	h.write("a.txt", "after\n"); h.state.dirty = true;
	await h.pick("Check my changes"); assert.match(h.text(), /Save this file/); h.key(KEY.esc);
	h.state.dirty = false;
	h.state.script = [[call("assess", "pair_note", { id: note.id, path: "a.txt", start_line: 1, note: "The change now matches." })]];
	await h.pick("Check my changes"); assert.equal(h.result("assess").isError, false);
	assert.notEqual(h.work().notes[note.id].baselines!["a.txt"], note.baselines!["a.txt"]);
	await h.pick("Done"); h.key(KEY.esc);
	assert.match(h.text(), /a\.txt:1/);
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
	assert.match(h.text(), /captured Plan revision changed/i, "the captured approval is refused rather than rebound to revised text");
	assert.equal(findTask(h.plan(), "1")!.text, "The changed task text."); assert.equal(findTask(h.plan(), "1")!.approved, undefined);
	assert.deepEqual(h.errors, []);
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
	h.state.script = [block.step, [call("queued-note", "pair_note", { path: "a.txt", start_line: 1, note: "Still the first task." })]];
	const running = h.session.prompt("First request"); await block.entered;
	await h.session.prompt("Queued for the first task", { streamingBehavior: "steer" });
	h.key("p"); h.key("w");
	h.click("Choose task"); h.click("2  Second"); h.key(KEY.toggle);
	block.release(); await running; await h.turn();
	assert.ok(!h.result("queued-note") || h.result("queued-note").isError);
	assert.deepEqual(h.work().notes, {}); assert.ok(!h.work().progress["2"].started);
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
	await h.say("Fresh instruction for task 2", [call("new-context-note", "pair_note", { path: "a.txt", start_line: 1, note: "Current context" })]);
	assert.equal(h.result("new-context-note").details.note.task, "2"); assert.deepEqual(h.errors, []);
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
	assert.match(h.text(), /An ordinary answer/); h.key(KEY.esc); assert.match(h.text(), /Welcome to Pair/);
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
	h.key("?"); h.click("Other…"); h.state.editorText = "My unsent draft";
	await h.session.abort(); await running; await h.turn();
	assert.equal(h.state.editorText, "My unsent draft");
	await h.say("A new instruction", [said("The new answer")]);
	assert.equal(h.state.contracts.length, 2); assert.match(h.text(), /The new answer/); assert.deepEqual(h.errors, []);
});
