import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { Type } from "typebox";
import { visibleWidth } from "@earendil-works/pi-tui";
import { PermissionPrompt, ARM_MS, type PermissionRequest, type PermissionAnswer } from "../src/permissions/prompt.ts";
import { harness, call, KEY, until } from "./fixtures/shell.ts";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const said = (text: string) => ({ type: "text", text });
const reviewPolicy = { permission: { "*": "allow" as const }, yoloMode: false, reviewEdits: true };
const commandPolicy = { permission: { "*": "allow" as const, bash: "ask" as const }, yoloMode: false, reviewEdits: false };
const request = (): PermissionRequest => ({ tool: "bash", what: "printf hello", home: "Task 4", task: true, why: "Check it.", input: { command: "printf hello" }, parts: [], trusted: true, count: () => 1,
	checks: [{ surface: "bash", value: "printf hello", patterns: ["printf hello"], result: { toolName: "bash", state: "ask", source: "bash", origin: "global", matchedPattern: "*" } }] });

test("ACP context tools use normal JSON policy without granting delegation or file-write authority", async (t) => {
	for (const action of ["allow", "deny"] as const) await t.test(action, async (t) => {
		const executions: string[] = [];
		const h = await harness(t, { permissionConfig: { permission: { "*": "allow", compress: action }, yoloMode: true }, extensions: [(pi) => {
			const register = (name: string) => pi.registerTool({ name, label: name, description: "ACP fixture", parameters: Type.Object({ toFile: Type.Optional(Type.String()) }),
				execute: async () => { executions.push(name); return { content: [{ type: "text", text: "Context managed." }], details: undefined }; } });
			for (const name of ["compress", "decompress", "acp_status", "acp_delegate", "unclassified_tool"]) register(name);
			// The inline fixture stands in for the installed npm package's provenance.
			const source = () => { for (const tool of pi.getAllTools()) if (["compress", "decompress", "acp_status", "search_context", "acp_delegate", "unclassified_tool"].includes(tool.name))
				Object.assign(tool.sourceInfo, { source: action === "allow" ? "npm:billion-context" : "npm:billion-context@0.1.208", path: "/node_modules/billion-context/dist/agent/pi-native.js" }); };
			pi.on("session_start", source);
			pi.registerCommand("add-acp-context-tool", { description: "Late ACP registration", handler: async () => { register("search_context"); source(); } });
		}] });
		h.setSettings({ driver: "user" });
		await h.say("Manage context while I write", [call("context", "compress"), call("restore", "decompress"), call("status", "acp_status"),
			call("export", "decompress", { toFile: "a.txt" }), call("delegate", "acp_delegate"), call("unknown", "unclassified_tool"), call("edit", "write", { path: "a.txt", content: "Overwritten" })]);
		assert.equal(h.result("context").isError, action === "deny");
		if (action === "deny") assert.match(JSON.stringify(h.result("context")), /Permission denied: compress/);
		assert.equal(h.result("restore").isError, false); assert.equal(h.result("status").isError, false);
		for (const id of ["export", "delegate", "unknown", "edit"]) assert.equal(h.result(id).isError, true);
		assert.match(JSON.stringify(h.result("export")), /omit toFile/);
		assert.equal(h.read("a.txt"), "before\n");
		assert.deepEqual(executions, action === "allow" ? ["compress", "decompress", "acp_status"] : ["decompress", "acp_status"]);
		assert.ok(h.state.tools[0].includes("compress")); assert.ok(h.state.tools[0].includes("decompress"));
		assert.ok(!h.state.tools[0].includes("acp_delegate"));
		const warning = h.notices.filter((text) => text.startsWith("Pair compatibility warning")).join("\n");
		assert.match(warning, /acp_delegate/); assert.doesNotMatch(warning, /compress|acp_status/);
		await h.command("/add-acp-context-tool");
		await h.say("Search context", [call("late", "search_context")]);
		assert.equal(h.result("late").isError, false); assert.ok(h.state.tools.at(-1)!.includes("search_context"));
		assert.deepEqual(h.errors, []);
	});
});

test("unsupported extension tools warn once before Pair runs, stay blocked, and work again outside Pair", async (t) => {
	let executions = 0;
	const h = await harness(t, { pairOn: false, extensions: [(pi) => {
		const register = (name: string) => pi.registerTool({ name, label: name, description: "An external context tool", parameters: Type.Object({}),
			execute: async () => { executions++; return { content: [{ type: "text", text: "Context managed." }], details: undefined }; } });
		register("compress"); register("acp_status");
		pi.on("before_agent_start", (_event, ctx) => { ctx.ui.select = async () => { throw new Error("Compatibility warnings must not block on a dialog."); }; });
		pi.registerCommand("add-context-tool", { description: "Register a context tool late", handler: async () => { register("search_context"); } });
	}] });
	const warnings = () => h.notices.filter((title) => title.startsWith("Pair compatibility warning"));
	await h.say("Ordinary Pi", [call("ordinary-context", "compress")]);
	assert.equal(h.result("ordinary-context").isError, false); assert.deepEqual(warnings(), []);
	await h.command("/pair"); h.key(KEY.focus); h.key("w");
	await h.say("A Pair request", [call("blocked-context", "compress")]);
	assert.equal(h.result("blocked-context").isError, true); assert.equal(executions, 1);
	assert.equal(warnings().length, 1); assert.match(warnings()[0], /compress, acp_status/);
	assert.match(warnings()[0], /Task-scoped requests/);
	assert.doesNotMatch(warnings()[0], /Close Pair/);
	assert.ok(!h.state.tools.at(-1)!.includes("compress"));
	assert.doesNotMatch(h.text(), /extension tools unavailable/);
	await h.say("Another Pair request"); assert.equal(warnings().length, 1);
	await h.command("/add-context-tool");
	await h.say("A newly registered tool", [call("blocked-search", "search_context")]);
	assert.equal(h.result("blocked-search").isError, true); assert.equal(executions, 1);
	assert.equal(warnings().length, 2); assert.match(warnings()[1], /search_context/);
	h.key(KEY.toggle);
	await h.say("Ordinary Pi again", [call("restored-context", "compress")]);
	assert.equal(h.result("restored-context").isError, false); assert.equal(executions, 2);
	assert.equal(warnings().length, 2); assert.deepEqual(h.errors, []);
});

test("Talk keeps ordinary Pi tools and diff approvals without a task contract or read-before-write rule", async (t) => {
	let executions = 0;
	const h = await harness(t, { permissionConfig: reviewPolicy, extensions: [(pi) => {
		pi.registerTool({ name: "compress", label: "compress", description: "External context tool", parameters: Type.Object({}),
			execute: async () => { executions++; return { content: [{ type: "text", text: "Context managed." }], details: undefined }; } });
	}] });
	h.key("c"); h.setSettings({ driver: "user" });
	h.state.script = [[call("talk-context", "compress"), call("talk-write", "write", { path: "a.txt", content: "Talk edit\n" })], [said("Finished.")]];
	const pending = h.session.prompt("Make a change from Talk");
	await until(() => h.dialogText().includes("⚠ asking"));
	assert.ok(h.state.tools[0].includes("compress")); assert.ok(h.state.tools[0].includes("write"));
	await sleep(ARM_MS + 30); h.key(KEY.enter); await pending; await h.turn();
	assert.equal(executions, 1); assert.equal(h.result("talk-write").isError, false);
	assert.equal(h.read("a.txt"), "Talk edit\n"); assert.deepEqual(h.state.contracts, []);
	assert.equal(h.notices.some((text) => text.startsWith("Pair compatibility warning")), false);
	assert.deepEqual(h.errors, []);
});

test("Pair's own tools and built-ins do not trigger an extension compatibility warning", async (t) => {
	const h = await harness(t);
	await h.say("A normal Pair request");
	assert.equal(h.notices.some((title) => title.startsWith("Pair compatibility warning")), false);
	assert.deepEqual(h.errors, []);
});

test("permission keys arm for 500ms, never use letters, and editable Always rearms before saving its visible scope", async (t) => {
	const h = await harness(t, { pairOn: false }); let now = 0; const answers: PermissionAnswer[] = [];
	const prompt = new PermissionPrompt(request(), h.theme, (answer) => answers.push(answer), () => now);
	prompt.renderContent(100, 24); prompt.handleInput(KEY.enter); now = ARM_MS - 1; prompt.handleInput(KEY.esc); assert.deepEqual(answers, []);
	now = ARM_MS; prompt.handleInput("y"); assert.deepEqual(answers, []);
	prompt.handleInput(KEY.down); prompt.handleInput(KEY.down); prompt.handleInput(KEY.enter);
	let lines = prompt.renderContent(100, 24).map(stripVTControlCharacters).join("\n"); assert.match(lines, /Save in: this directory/);
	prompt.handleInput(KEY.enter); assert.deepEqual(answers, []);
	now += ARM_MS; prompt.handleInput(KEY.down); prompt.handleInput("\x01"); prompt.handleInput("\x0b"); prompt.handleInput("printf *");
	lines = prompt.renderContent(100, 24).map(stripVTControlCharacters).join("\n"); assert.match(lines, /Save in: global/); assert.match(lines, /printf \*/);
	prompt.handleInput(KEY.enter); assert.deepEqual(answers, [{ kind: "always", scope: "global", pattern: "printf *" }]);
});

test("diff asks have no scope/Always shortcuts and a too-short prompt cannot approve an invisible request", async (t) => {
	const h = await harness(t, { pairOn: false }); let now = 0; const answers: PermissionAnswer[] = [];
	const req = { ...request(), tool: "write", proposal: { cwd: h.cwd, path: "a.txt", target: "a.txt", stamp: "missing", before: null, after: "new", patch: "+new" } };
	const prompt = new PermissionPrompt(req, h.theme, (answer) => answers.push(answer), () => now);
	for (const width of [18, 42, 80, 130]) {
		const lines = prompt.renderContent(width, 20); assert.ok(lines.every((line) => visibleWidth(line) <= width));
		assert.doesNotMatch(lines.map(stripVTControlCharacters).join("\n"), /Always|Yes for this/);
	}
	now = ARM_MS; prompt.renderContent(42, 3); prompt.handleInput(KEY.enter); assert.deepEqual(answers, []);
	prompt.handleInput(KEY.esc); assert.deepEqual(answers, [{ kind: "no" }]);
});

test("ordinary Pi is gated before /pair: a write's diff waits, then applies exactly once without opening Pair", async (t) => {
	const h = await harness(t, { pairOn: false, permissionConfig: reviewPolicy });
	h.state.script = [[call("ordinary-write", "write", { path: "a.txt", content: "approved\n" })], [said("Finished.")]];
	const pending = h.session.prompt("Write it");
	await until(() => h.dialogText().includes("⚠ asking"), "write permission");
	assert.match(h.dialogText(), /before/); assert.match(h.dialogText(), /approved/); assert.equal(h.shown(), false);
	h.key(KEY.enter); assert.equal(h.read("a.txt"), "before\n");
	await sleep(ARM_MS + 30); h.key(KEY.enter); await pending; await h.turn();
	assert.equal(h.result("ordinary-write").isError, false); assert.equal(h.read("a.txt"), "approved\n");
	assert.equal(h.shown(), false); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

for (const external of [false, true]) test(`Pair uses one permission decision for ${external ? "a symlink to an external file" : "a Pair-owned file"}, not a second legacy file gate`, async (t) => {
	const h = await harness(t, { permissionConfig: reviewPolicy });
	const path = external ? "alias.txt" : ".pi/pi-pair/permission-fixture.txt";
	let target = join(h.cwd, path);
	if (external) {
		const outside = mkdtempSync(join(tmpdir(), "pair-permission-outside-"));
		t.after(() => rmSync(outside, { recursive: true, force: true }));
		target = join(outside, "source.txt"); writeFileSync(target, "before\n"); symlinkSync(target, join(h.cwd, path));
	} else h.write(path, "before\n");
	h.state.script = [[call("read-target", "read", { path })], [call("write-target", "write", { path, content: "approved\n" })], [said("Finished.")]];
	const pending = h.session.prompt("Update the file"); await until(() => h.dialogText().includes("⚠ asking"), "the single diff decision");
	assert.equal(readFileSync(target, "utf8"), "before\n");
	await sleep(ARM_MS + 30); h.key(KEY.enter); await pending; await h.turn();
	assert.equal(h.result("write-target").isError, false, JSON.stringify(h.result("write-target"))); assert.equal(readFileSync(target, "utf8"), "approved\n");
	assert.equal(h.session.sessionManager.getBranch().filter((entry) => entry.type === "custom" && entry.customType === "pair-permission").length, 1);
	assert.equal(h.dialogText(), ""); assert.deepEqual(h.errors, []);
});

test("a user's newer save after the displayed ordinary-Pi diff is never overwritten", async (t) => {
	const h = await harness(t, { pairOn: false, permissionConfig: reviewPolicy });
	h.state.script = [[call("stale-preview", "write", { path: "a.txt", content: "model\n" })]];
	const pending = h.session.prompt("Write it"); await until(() => h.dialogText().includes("⚠ asking"), "stale preview");
	h.write("a.txt", "user's newer save\n"); await sleep(ARM_MS + 30); h.key(KEY.enter); await pending; await h.turn();
	assert.equal(h.read("a.txt"), "user's newer save\n"); assert.equal(h.result("stale-preview").isError, true);
	assert.match(JSON.stringify(h.result("stale-preview")), /changed since the displayed diff/); assert.deepEqual(h.errors, []);
});

test("turning diff review off does not let a pending permission overwrite a newer user save", async (t) => {
	const h = await harness(t, { pairOn: false, permissionConfig: { permission: { "*": "allow", write: "ask" }, reviewEdits: false } });
	h.state.script = [[call("stale-no-diff", "write", { path: "a.txt", content: "model\n" })]];
	const pending = h.session.prompt("Write it"); await until(() => h.dialogText().includes("⚠ asking"), "permission without a diff");
	h.write("a.txt", "newer user save\n"); await sleep(ARM_MS + 30); h.key(KEY.enter); await pending; await h.turn();
	assert.equal(h.read("a.txt"), "newer user save\n"); assert.equal(h.result("stale-no-diff").isError, true);
	assert.match(JSON.stringify(h.result("stale-no-diff")), /changed after permission/); assert.deepEqual(h.errors, []);
});

test("later tool-call input changes cannot substitute another write for the approved diff", async (t) => {
	const h = await harness(t, { pairOn: false, permissionConfig: reviewPolicy });
	h.state.gate = async (name, input) => { if (name === "write") input.content = "substituted\n"; };
	h.state.script = [[call("altered-input", "write", { path: "a.txt", content: "approved\n" })]];
	const pending = h.session.prompt("Write it"); await until(() => h.dialogText().includes("⚠ asking"), "input-bound preview");
	await sleep(ARM_MS + 30); h.key(KEY.enter); await pending; await h.turn();
	assert.equal(h.read("a.txt"), "before\n"); assert.equal(h.result("altered-input").isError, true);
	assert.match(JSON.stringify(h.result("altered-input")), /no longer matches its permission/); assert.deepEqual(h.errors, []);
});

test("No-and-why closes the editor proposal first, uses Pi's prompt, and restores the old draft without sending the reason as chat", async (t) => {
	const h = await harness(t, { pairOn: false, editor: true, permissionConfig: reviewPolicy }); h.state.editorText = "unsent draft";
	h.state.script = [[call("declined-write", "write", { path: "a.txt", content: "not saved\n" })]];
	const pending = h.session.prompt("Write it"); await until(() => h.dialogText().includes("⚠ asking"), "editor preview permission");
	const opened = h.state.views.find(([method]) => method === "diff")![1]; assert.equal(opened.phase, "proposal");
	await sleep(ARM_MS + 30); h.key(KEY.down); h.key(KEY.down); h.key(KEY.enter);
	await until(() => h.widgets.has("pair-permission-input"), "reason prompt");
	assert.ok(h.state.views.some(([method, args]) => method === "diff_close" && args.id === opened.id));
	await h.session.prompt("Keep my existing implementation", { streamingBehavior: "steer" }); await pending; await h.turn();
	assert.equal(h.read("a.txt"), "before\n"); assert.match(JSON.stringify(h.result("declined-write")), /Keep my existing implementation/);
	assert.equal(h.state.editorText, "unsent draft"); assert.equal(h.widgets.size, 0); assert.equal(h.session.messages.filter((message) => message.role === "user").length, 1); assert.deepEqual(h.errors, []);
});

test("stopping ordinary Pi cancels an open permission without saving or leaving a stale dialog", async (t) => {
	const h = await harness(t, { pairOn: false, permissionConfig: reviewPolicy });
	h.state.script = [[call("cancelled-write", "write", { path: "a.txt", content: "not saved\n" })]];
	const pending = h.session.prompt("Write it"); await until(() => h.dialogText().includes("⚠ asking"), "cancelable permission");
	await h.session.abort(); await pending; await h.turn();
	assert.equal(h.read("a.txt"), "before\n"); assert.equal(h.dialogText(), ""); assert.deepEqual(h.errors, []);
});

test("parallel nested asks queue; each new front waits its own 500ms, and permission outcomes remain independent", async (t) => {
	const h = await harness(t, { pairOn: false, permissionConfig: commandPolicy, extensions: [(pi) => {
		pi.registerTool({ name: "parallel_checks", label: "Parallel checks", description: "Exercise independent permission requests", parameters: Type.Object({}),
			execute: async (_id, _params, signal, _update, ctx) => {
				const results = await Promise.allSettled([ctx.executeTool("bash", { command: "printf first" }, { signal }), ctx.executeTool("bash", { command: "printf second" }, { signal })]);
				return { content: [{ type: "text", text: "Both checks finished." }], details: results.map((r) => r.status === "fulfilled" ? { error: r.value.isError } : { error: true }) };
			} });
	}] });
	h.state.script = [[call("parallel", "parallel_checks", {})]]; const pending = h.session.prompt("Check both");
	await until(() => h.dialogText().includes("1 of 2"), "two queued asks");
	await sleep(ARM_MS + 30); h.key(KEY.enter); await until(() => h.dialogText().includes("printf second"), "second ask");
	h.key(KEY.enter); assert.match(h.dialogText(), /printf second/);
	await sleep(ARM_MS + 30); h.key(KEY.esc); await pending; await h.turn();
	assert.deepEqual(h.result("parallel").details, [{ error: false }, { error: true }]); assert.deepEqual(h.errors, []);
});

test("Options edits real session policy; sequential rule inputs preserve the draft, and filtered rules can be removed", async (t) => {
	const h = await harness(t); h.key("o"); h.key("3"); h.text();
	h.click("This session", true); h.draw(); h.click("Off", true);
	h.state.editorText = "keep my draft"; h.click("Add rule");
	await h.session.prompt("bash"); await h.turn(); await h.session.prompt("printf *"); await h.turn();
	assert.match(h.text(), /Save permission rule/); h.key(KEY.enter); h.draw();
	assert.match(h.text(), /bash · printf \* · allow/); assert.equal(h.state.editorText, "keep my draft");
	h.key("f"); for (const key of "missing") h.key(key); assert.match(h.text(), /Nothing matches/);
	h.key(KEY.esc); h.key(KEY.enter); h.key(KEY.enter); assert.match(h.text(), /0 saved rules/);
	assert.equal(JSON.parse(readFileSync(join(h.agentDir, "extensions/pi-pair/config.json"), "utf8")).yoloMode, true);
	assert.deepEqual(h.errors, []);
});
