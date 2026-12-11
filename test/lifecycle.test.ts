import assert from "node:assert/strict";
import { test } from "node:test";
import { Type } from "typebox";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { ARM_MS } from "../src/permissions/prompt.ts";
import { PAIR_TOOLS } from "../src/permissions/authority.ts";
import { call, harness, KEY, until } from "./fixtures/shell.ts";
import { reorderPlan, savePlan } from "../src/app/workspace/commands.ts";
import { approveTask, writeTask } from "../src/core/plans/plan.ts";

const reviewPolicy = { permission: { "*": "allow" as const }, askEdits: "always" as const, showDiffs: true };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function assertStopped(pi: ExtensionAPI) {
	assert.ok(pi.getAllTools().filter((tool) => PAIR_TOOLS.includes(tool.name)).every((tool) => tool.exposure === "hidden"));
	assert.ok(pi.getActiveTools().every((name) => !PAIR_TOOLS.includes(name)));
	assert.deepEqual(pi.getCommands().filter((command) => command.name.startsWith("pair")).map((command) => command.name), ["pair:start", "pair:settings", "pair:stop"]);
}

test("the slash menu advertises /pair:start, /pair:settings and /pair:stop, whether Pair is running or stopped", async (t) => {
	let pi!: ExtensionAPI;
	const h = await harness(t, { pairOn: false, extensions: [(api) => { pi = api; }] });
	const commands = () => pi.getCommands().filter(({ name }) => name.startsWith("pair")).map(({ name, description }) => ({ name, description }));
	const expected = [
		{ name: "pair:start", description: "Start Pair" },
		{ name: "pair:settings", description: "Open Pair settings" },
		{ name: "pair:stop", description: "Stop Pair and return to normal Pi" },
	];
	assert.deepEqual(commands(), expected);
	await h.command("/pair:settings"); assert.equal(h.shown(), false); assert.match(h.notices.join(" "), /Start Pair/);
	await h.command("/pair:start"); assert.equal(h.shown(), true); assert.deepEqual(commands(), expected);
	assert.match(h.text().split("\n")[1], /Settings/);
	await h.command("/pair:settings"); assert.match(h.text(), /Work profile|No current Work/); h.key(KEY.esc);
	h.state.editorText = "unsent"; h.key(KEY.toggle); assert.equal(h.shown(), false);
	await h.command("/pair:settings"); assert.equal(h.shown(), true); assert.match(h.text(), /Work profile|No current Work/);
	assert.equal(h.state.editorText, "unsent"); h.key(KEY.esc);
	await h.command("/pair:start"); assert.deepEqual(commands(), expected);
	await h.command("/pair:stop"); assert.equal(h.shown(), false); assert.deepEqual(commands(), expected);
	assert.equal(h.state.tools.length, 0, "lifecycle commands do not start model turns");
	assertStopped(pi); assert.deepEqual(h.errors, []);
});

test("Pair is fully opt-in: no policy, editor connection, prompt replacement or tools before start", async (t) => {
	let pi!: ExtensionAPI;
	const h = await harness(t, { pairOn: false, editor: true, permissionConfig: { permission: { "*": "deny" }, askEdits: "always", showDiffs: true }, extensions: [(api) => { pi = api; }] });
	h.state.dirty = true;
	assertStopped(pi); assert.equal(h.state.connections, 0);
	assert.equal(h.session.extensionRunner!.getUIContext().getEditorComponent(), undefined);
	for (const key of [KEY.toggle, KEY.focus, "h", "i"]) assert.equal(h.key(key), false);
	await h.say("Use native Pi", [call("native-read", "read", { path: "a.txt" })],
		[call("native-write", "write", { path: "a.txt", content: "written\n" })],
		[call("native-edit", "edit", { path: "a.txt", oldText: "written", newText: "edited" })],
		[call("native-bash", "bash", { command: "printf native" })]);
	for (const id of ["native-read", "native-write", "native-edit", "native-bash"]) assert.equal(h.result(id).isError, false);
	assert.equal(h.read("a.txt"), "edited\n");
	assert.equal(h.shown(), false); assert.equal(h.dialogText(), "");
	assert.deepEqual(h.state.contracts, []); assert.deepEqual(h.state.focus, []); assert.deepEqual(h.state.views, []);
	assert.equal(h.notices.length, 1); assert.match(h.notices[0], /Pair available: \/pair:start/); assert.deepEqual(h.errors, []);
	assert.ok(!h.session.sessionManager.getBranch().some((entry) => entry.type === "custom" && entry.customType === "pair-permission"));
});

test("/pair:stop withdraws every Pair surface until an explicit start, preserves the draft and restores current native tools", async (t) => {
	let pi!: ExtensionAPI;
	const h = await harness(t, { editor: true, extensions: [(api) => { pi = api; }] });
	await h.say("Pair request");
	h.state.editorText = "my unsent draft";
	await h.command("/pair:stop");
	await until(() => h.state.disconnects === 1, "editor disconnect on stop");
	assertStopped(pi);
	assert.equal(h.session.extensionRunner!.getUIContext().getEditorComponent(), undefined);
	assert.equal(h.shown(), false); assert.equal(h.dialogText(), ""); assert.equal(h.state.editorText, "my unsent draft");
	for (const key of [KEY.toggle, KEY.focus, "h", "i"]) assert.equal(h.key(key), false);
	h.state.dirty = true;
	await h.say("Native again", [call("native-after-stop", "write", { path: "a.txt", content: "native again\n" })]);
	assert.equal(h.result("native-after-stop").isError, false); assert.equal(h.state.contracts.length, 1);
	await h.say("Cannot call stopped tools", [call("stopped-note", "pair_card", { path: "a.txt", start_line: 1, text: "Not available" })]);
	assert.equal(h.result("stopped-note").isError, true); assert.deepEqual(h.work().cards, {});
	// Pair must not overwrite tool changes made while it is off with an old saved loadout.
	pi.setActiveTools(["read"]);
	await h.say("Keep my loadout"); assert.deepEqual(pi.getActiveTools(), ["read"]);
	await h.command("/pair:stop"); assert.deepEqual(pi.getActiveTools(), ["read"]);
	await h.command("/pair:start"); assert.equal(h.shown(), true);
	await until(() => h.state.connections === 2, "explicit start reconnects editor");
	assert.equal(h.key(KEY.toggle), true); assert.equal(h.key(KEY.toggle), true);
	await h.command("/pair:stop"); assertStopped(pi); assert.deepEqual(pi.getActiveTools(), ["read"]);
	assert.deepEqual(h.errors, []);
});

test("/pair:stop cancels pending diff approval, drops queued work and cannot replay it after start", async (t) => {
	let pi!: ExtensionAPI;
	const h = await harness(t, { permissionConfig: reviewPolicy, extensions: [(api) => { pi = api; }] });
	h.state.script = [[call("read", "read", { path: "a.txt" })], [call("cancelled", "write", { path: "a.txt", content: "must not save\n" })]];
	const running = h.session.prompt("Make a change");
	await until(() => h.dialogText().includes("Allow?"), "pending diff");
	await h.session.prompt("Queued Pair follow-up", { streamingBehavior: "steer" });
	assert.match(h.text(), /◌ Queued Queued Pair follow-up/);
	await h.command("/pair:stop"); await running;
	assert.equal(h.dialogText(), ""); assert.equal(h.read("a.txt"), "before\n");
	assertStopped(pi); assert.equal(h.work().progress["1"].outcome, "interrupted");
	const calls = h.state.tools.length;
	await h.command("/pair:start"); await h.turn();
	assert.equal(h.state.tools.length, calls, "starting Pair does not replay cancelled work");
	assert.doesNotMatch(h.text(), /◌ Queued/); assert.deepEqual(h.errors, []);
});

test("a committed shared Plan revision revokes running and queued Work turns; only a fresh request can resume", async (t) => {
	const h = await harness(t), first = h.plan(), before = h.record();
	const held = h.block("release", [call("stale-write", "write", { path: "a.txt", content: "must not run\n" })]);
	h.state.script = [held.step]; const running = h.session.prompt("Implement the original task"); await held.entered;
	await h.session.prompt("Queued follow-up", { streamingBehavior: "steer" });
	await until(() => h.text().includes("◌ Queued Queued follow-up"), "queued Work turn");
	await savePlan(h.cwd, h.planId, writeTask(first, "1", { text: "Revised task for every Work." }), first.revision);
	assert.equal(h.plan().tasks[0].text, "Revised task for every Work.");
	assert.equal(h.record().selectedContextId, before.selectedContextId); assert.equal(h.record().status, before.status);
	held.release(); await running; await h.turn();
	assert.equal(h.read("a.txt"), "before\n");
	assert.equal(h.result("stale-write")?.isError, true);
	assert.ok(h.state.contracts.every((contract) => !contract.includes("Queued follow-up")), JSON.stringify(h.state.contracts.map((contract) => contract.slice(-900))));
	assert.match(h.text().split("\n").map((row) => row.includes("┆") ? row.split("┆")[1] : row).join(" ").replace(/\s+/g, " "), /Accept its outline and brief before starting/);
	h.key(KEY.esc);
	const revised = h.plan(); await savePlan(h.cwd, h.planId, approveTask(revised, "1"), revised.revision);
	await h.turn(); if (h.text().includes("Pair error")) h.key(KEY.esc);
	assert.doesNotMatch(h.text(), /Pair error|Not sent/);
	const settled = h.state.contracts.length; await h.say("Fresh request about the revised task");
	assert.equal(h.state.contracts.length, settled + 1, "a newly captured Work request uses the current shared definition");
	let fresh = "Fresh request about the revised task";
	if (h.text().includes("This request is stopped or cancelled")) { // A late stale-queue notice can interrupt input; it never resends it.
		assert.match(h.text(), /This request is stopped or cancelled/);
		h.key(KEY.esc); await h.turn(); fresh = "Retry fresh request about the revised task"; await h.say(fresh);
	}
	const delivered = h.text().slice(h.text().indexOf(fresh));
	assert.match(delivered, /Finished/); assert.doesNotMatch(delivered, /Not sent/);
	assert.equal(h.record().selectedContextId, before.selectedContextId); assert.deepEqual(h.errors, []);
});

test("a moved shared Plan stops running and queued Work requests without changing their contexts", async (t) => {
	const h = await harness(t), first = h.plan();
	const held = h.block("release", [call("stale-move-write", "write", { path: "a.txt", content: "must not run\n" })]);
	h.state.script = [held.step]; const running = h.session.prompt("Implement before moving tasks"); await held.entered;
	await h.session.prompt("Queued work before the move", { streamingBehavior: "steer" });
	await until(() => h.text().includes("◌ Queued Queued work before the move"), "queued Work turn");
	const runningState = h.snapshot().works;
	await reorderPlan(h.cwd, h.planId, ["2", "1"], first.revision);
	assert.deepEqual(h.plan().tasks.map((task) => task.id), ["2", "1"]);
	assert.equal(h.plan().revision, first.revision + 1);
	assert.deepEqual(h.snapshot().works, runningState, "the move alone does not alter Work progress or selection");
	held.release(); await running; await h.turn();
	assert.equal(h.read("a.txt"), "before\n"); assert.equal(h.result("stale-move-write")?.isError, true);
	assert.ok(h.state.contracts.every((contract) => !contract.includes("Queued work before the move")));
	assert.equal(h.record().selectedContextId, runningState[h.workId].selectedContextId);
	assert.equal(h.record().status, runningState[h.workId].status); assert.deepEqual(h.errors, []);
});

test("a previously approved call cannot fall through to native execution when Pair stops before execute", async (t) => {
	let stop!: () => Promise<void>;
	const h = await harness(t, { permissionConfig: reviewPolicy });
	stop = () => h.session.prompt("/pair:stop");
	h.state.gate = async (name) => { if (name === "write") await stop(); };
	h.state.script = [[call("read-before-stop", "read", { path: "a.txt" })], [call("late-write", "write", { path: "a.txt", content: "must not fall through\n" })]];
	const running = h.session.prompt("Make a change");
	await until(() => h.dialogText().includes("Allow?"), "diff approval");
	await sleep(ARM_MS + 30); h.key(KEY.enter); await running; await h.turn();
	assert.equal(h.read("a.txt"), "before\n"); assert.equal(h.result("late-write").isError, true);
	assert.equal(h.shown(), false); assert.deepEqual(h.errors, []);
});

test("/pair:stop cancels a question's Other input without swallowing native Pi's next message", async (t) => {
	const h = await harness(t);
	h.state.script = [[call("question", "pair_ask", { questions: [{ label: "Choice", question: "Which direction?", options: ["Left", "Right"] }] })]];
	const running = h.session.prompt("Ask a question");
	await until(() => h.text().includes("? questions"), "Pair question");
	h.state.editorText = "my unfinished answer"; h.key("?"); h.click("Other…");
	await until(() => h.text().includes("Write your own answer"), "local answer field"); h.key("unfinished local answer");
	await h.command("/pair:stop"); await running;
	assert.equal(h.state.editorText, "my unfinished answer"); assert.equal(h.dialogText(), "");
	await h.say("A native instruction", [call("after-question", "write", { path: "a.txt", content: "native\n" })]);
	assert.equal(h.result("after-question").isError, false); assert.equal(h.state.contracts.length, 1);
	assert.deepEqual(h.errors, []);
});

test("/pair:stop restores the pre-permission draft when a denial reason is being typed", async (t) => {
	const h = await harness(t, { permissionConfig: reviewPolicy });
	h.state.editorText = "original unsent draft";
	h.state.script = [[call("reason-write", "write", { path: "a.txt", content: "not saved\n" })]];
	// Chat has no task read-before-write requirement; the permission decision still applies.
	h.key("π");
	const running = h.session.prompt("Propose a change");
	await until(() => h.dialogText().includes("Allow?"), "proposal");
	await sleep(ARM_MS + 30); h.key(KEY.down); h.key(KEY.down); h.key(KEY.enter);
	await until(() => h.dialogText().includes("Why not?"), "denial reason input");
	assert.equal(h.state.editorText, "original unsent draft"); h.key("unfinished reason");
	await h.command("/pair:stop"); await running;
	assert.equal(h.state.editorText, "original unsent draft"); assert.equal(h.dialogText(), "");
	assert.equal(h.widgets.size, 0); assert.equal(h.read("a.txt"), "before\n");
	await h.say("Native after cancellation", [call("after-reason", "write", { path: "a.txt", content: "native after reason\n" })]);
	assert.equal(h.result("after-reason").isError, false); assert.deepEqual(h.errors, []);
});

test("stopping an already inactive Pair does not abort native Pi's running request", async (t) => {
	const h = await harness(t, { pairOn: false });
	const block = h.block("release", [{ type: "text", text: "Native reply" }]);
	h.state.script = [block.step]; const running = h.session.prompt("Native work"); await block.entered;
	await h.session.prompt("/pair:stop");
	block.release(); await running; await h.turn();
	const reply = h.session.messages.findLast((message) => message.role === "assistant");
	assert.ok(reply?.role === "assistant" && reply.stopReason !== "aborted");
	assert.deepEqual(h.state.contracts, []); assert.equal(h.key(KEY.toggle), false); assert.deepEqual(h.errors, []);
});

test("stopped Pair does not filter other extension tools or issue coexistence warnings", async (t) => {
	let executions = 0;
	const h = await harness(t, { pairOn: false, permissionConfig: { permission: { "*": "deny" } }, extensions: [(pi) => {
		pi.registerTool({ name: "other_tool", label: "Other", description: "Another extension", parameters: Type.Object({}), execute: async () => {
			executions++; return { content: [{ type: "text", text: "Other extension ran." }], details: undefined };
		} });
		pi.on("session_start", () => { pi.events.emit("permissions:ready", {}); });
		pi.on("before_agent_start", (_event, ctx) => { ctx.ui.select = async () => { throw new Error("Inactive Pair must not ask to take over permissions."); }; });
	}] });
	await h.say("Other extension", [call("other-before", "other_tool")]);
	await h.command("/pair:start"); await h.command("/pair:stop");
	await h.say("Other extension again", [call("other-after", "other_tool")]);
	assert.equal(executions, 2); assert.equal(h.result("other-after").isError, false);
	assert.ok(h.state.tools.at(-1)!.includes("other_tool")); assert.deepEqual(h.notices.filter((text) => text.startsWith("Pair compatibility warning")), []);
	assert.deepEqual(h.errors, []);
});
