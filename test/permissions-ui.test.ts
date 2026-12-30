import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { Type } from "typebox";
import { visibleWidth } from "@earendil-works/pi-tui";
import { PermissionPrompt, ARM_MS, type PermissionRequest, type PermissionAnswer } from "../src/permissions/prompt.ts";
import { painter } from "../src/view/theme/paint.ts";
import { filledChip } from "../src/view/components/chip.ts";
import { modalPlacement } from "../src/view/components/modal-frame.ts";
import { filePatch } from "../src/integrations/pi/file-patch.ts";
import { harness, call, KEY, modalWords, until } from "./fixtures/shell.ts";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const said = (text: string) => ({ type: "text", text });
const reviewPolicy = { permission: { "*": "allow" as const }, askEdits: "always" as const, showDiffs: true };
const commandPolicy = { permission: { "*": "allow" as const, bash: "ask" as const }, askEdits: "rules" as const, showDiffs: false };
async function hiddenPair(t: Parameters<typeof harness>[0], options: Parameters<typeof harness>[1] = {}) {
	const h = await harness(t, { ...options, pairOn: false });
	await h.command("/pair:start"); h.key(KEY.toggle);
	return h;
}
const request = (): PermissionRequest => ({ tool: "bash", what: "printf hello", home: "Task 4", task: true, input: { command: "printf hello" }, parts: [], trusted: true, count: () => 1,
	checks: [{ surface: "bash", value: "printf hello", patterns: ["printf hello"], result: { toolName: "bash", state: "ask", source: "bash", origin: "global", matchedPattern: "*" } }] });

test("active Work refuses unclassified extensions; ordinary Chat still applies JSON policy regardless of provenance", async (t) => {
	for (const action of ["allow", "deny"] as const) await t.test(action, async (t) => {
		const executions: string[] = [];
		const h = await harness(t, { permissionConfig: { permission: { "*": "allow", compress: action }, askEdits: "never", askTools: "never" }, extensions: [(pi) => {
			const register = (name: string) => pi.registerTool({ name, label: name, description: "ACP fixture", parameters: Type.Object({ toFile: Type.Optional(Type.String()) }),
				execute: async () => { executions.push(name); return { content: [{ type: "text", text: "Context managed." }], details: undefined }; } });
			for (const name of ["compress", "decompress", "acp_status", "acp_delegate", "unclassified_tool"]) register(name);
			// The inline fixture stands in for the installed npm package's provenance.
			const source = () => { for (const tool of pi.getAllTools()) if (["compress", "decompress", "acp_status", "search_context", "acp_delegate", "unclassified_tool"].includes(tool.name))
				Object.assign(tool.sourceInfo, { source: action === "allow" ? "npm:billion-context" : "npm:billion-context@0.1.208", path: "/node_modules/billion-context/dist/agent/pi-native.js" }); };
			pi.on("session_start", source);
			pi.registerCommand("add-acp-context-tool", { description: "Late ACP registration", handler: async () => { register("search_context"); source(); } });
		}] });
		await h.setSettings({ driver: "user" });
		await h.say("Manage context while I write", [call("context", "compress"), call("restore", "decompress"), call("status", "acp_status"),
			call("export", "decompress", { toFile: "a.txt" }), call("delegate", "acp_delegate"), call("unknown", "unclassified_tool"), call("edit", "write", { path: "a.txt", content: "Overwritten" })]);
		assert.equal(h.result("context").isError, action === "deny");
		for (const id of ["restore", "status"]) assert.equal(h.result(id).isError, false);
		for (const id of ["export", "edit", "delegate", "unknown"]) assert.equal(h.result(id).isError, true);
		assert.equal(h.read("a.txt"), "before\n"); assert.deepEqual(executions, action === "deny" ? ["decompress", "acp_status"] : ["compress", "decompress", "acp_status"], "only recognized context operations execute; unclassified effects and exports remain blocked");
		h.key("π");
		await h.say("Ordinary Chat context", [call("chat-context", "compress"), call("chat-status", "acp_status")]);
		assert.equal(h.result("chat-context").isError, action === "deny"); assert.equal(h.result("chat-status").isError, false);
		assert.ok(h.state.tools[0].includes("compress")); assert.ok(h.state.tools[0].includes("decompress"));
		assert.ok(h.state.tools[0].includes("acp_delegate")); assert.ok(h.state.tools[0].includes("unclassified_tool"));
		assert.equal(h.notices.some((text) => text.startsWith("Pair compatibility warning")), false);
		await h.command("/add-acp-context-tool");
		await h.say("Search context", [call("late", "search_context")]);
		assert.equal(h.result("late").isError, false); assert.ok(h.state.tools.at(-1)!.includes("search_context"));
		assert.deepEqual(h.errors, []);
	});
});

test("unconfigured Chat extension tools ask, including late registrations; explicit denies and Pair stop still apply", async (t) => {
	let executions = 0;
	const notifications: string[] = [];
	const h = await harness(t, { pairOn: false, permissionConfig: { askEdits: "rules", showDiffs: false, promptNotifications: ["bell", "osc9", "osc777"] }, extensions: [(pi) => {
		const register = (name: string) => pi.registerTool({ name, label: name, description: "An external context tool", parameters: Type.Object({}),
			execute: async () => { executions++; return { content: [{ type: "text", text: "Context managed." }], details: undefined }; } });
		register("compress"); register("acp_status");
		pi.registerCommand("add-context-tool", { description: "Register a context tool late", handler: async () => { register("search_context"); } });
	}] });
	h.screen.terminal.write = (data: string) => notifications.push(data);
	await h.say("Ordinary Pi", [call("ordinary-context", "compress")]);
	assert.equal(h.result("ordinary-context").isError, false); assert.equal(notifications.length, 0);
	await h.command("/pair:start"); h.key(KEY.focus); h.key("π");
	for (const [id, name, approve] of [["asked-context", "compress", true], ["declined-context", "compress", false], ["late-context", "search_context", true]] as const) {
		if (name === "search_context") await h.command("/add-context-tool");
		h.state.script = [[call(id, name)]];
		const pending = h.session.prompt("Manage context");
		await until(() => h.dialogText().includes("Allow?"));
		assert.match(h.dialogText(), new RegExp(name)); assert.ok(h.state.tools.at(-1)!.includes(name));
		await sleep(ARM_MS + 30); h.key(approve ? KEY.enter : KEY.esc); await pending; await h.turn();
		assert.equal(h.result(id).isError, !approve);
	}
	assert.equal(executions, 3); assert.equal(notifications.length, 9);
	assert.equal(notifications[0], "\x07"); assert.match(notifications[1], /Pi permission: compress/);
	writeFileSync(join(h.agentDir, "extensions/pi-pair/config.json"), JSON.stringify({ permission: { "*": "allow", compress: "deny" } }));
	await h.say("A denied tool", [call("denied-context", "compress")]);
	assert.match(JSON.stringify(h.result("denied-context")), /Permission denied: compress/); assert.equal(executions, 3);
	assert.equal(h.notices.some((text) => text.startsWith("Pair compatibility warning")), false);
	await h.command("/pair:stop");
	await h.say("Ordinary Pi again", [call("restored-context", "compress")]);
	assert.equal(h.result("restored-context").isError, false); assert.equal(executions, 4); assert.deepEqual(h.errors, []);
});

test("Talk keeps ordinary Pi tools and diff approvals without a task contract or read-before-write rule", async (t) => {
	let executions = 0;
	const h = await harness(t, { editor: true, permissionConfig: reviewPolicy, extensions: [(pi) => {
		pi.registerTool({ name: "compress", label: "compress", description: "External context tool", parameters: Type.Object({}),
			execute: async () => { executions++; return { content: [{ type: "text", text: "Context managed." }], details: undefined }; } });
	}] });
	h.state.bridgeGate = async (method) => { if (method === "diff_close") throw new Error("Bridge request timed out."); };
	h.key("π"); await h.setSettings({ driver: "user" });
	h.state.script = [[call("talk-context", "compress"), call("talk-write", "write", { path: "a.txt", content: "Talk edit\n" })], [said("Finished.")]];
	const pending = h.session.prompt("Make a change from Talk");
	await until(() => h.dialogText().includes("Allow?"));
	assert.ok(h.state.tools[0].includes("compress")); assert.ok(h.state.tools[0].includes("write"));
	await sleep(ARM_MS + 30); h.key(KEY.enter); await pending; await h.turn();
	assert.equal(executions, 1); assert.equal(h.result("talk-write").isError, false);
	assert.equal(h.read("a.txt"), "Talk edit\n"); assert.deepEqual(h.state.contracts, []);
	assert.ok(h.notices.some((text) => /cleanup failed.*decision was kept/.test(text)));
	assert.equal(h.notices.some((text) => text.startsWith("Pair compatibility warning")), false);
	// An explicit matching diff decision carries forward only after the guarded Work save succeeds.
	h.state.bridgeGate = async () => {}; await h.setSettings({ driver: "model" }); h.key("w");
	if (!h.text().includes("Choose task")) await h.pick("1  First");
	h.state.script = [[call("work-read", "read", { path: "a.txt" })], [call("work-write", "write", { path: "a.txt", content: "Reviewed Work edit\n" })],
		[call("work-report", "pair_report", { status: "implemented", summary: "Saved reviewed edit", checks: "Fixture only", commitMessage: "fix: reviewed edit", changes: [{ path: "a.txt", why: "Exact approved replacement" }] })]];
	const work = h.session.prompt("Make the reviewed Work change"); await until(() => h.dialogText().includes("Allow?"));
	await sleep(ARM_MS + 30); h.key(KEY.enter); await work; await h.turn();
	assert.equal(h.result("work-write").isError, false); assert.equal(h.result("work-report").isError, false); assert.equal(h.snapshot().reviews![h.workId].at(-1)!.approved?.length, 1);
	await h.changes(); assert.match(h.text(), /▌~ a\.txt/); assert.doesNotMatch(h.text(), /a\.txt[^\n]*✓/, "approval is not a viewed tick");
	h.key(KEY.enter); await h.turn(); h.key(KEY.esc); await h.turn(); assert.match(h.text(), /▌~ a\.txt[^\n]*✓/);
	await h.runtime.switchSession(h.session.sessionFile!); await h.command("/pair:start"); h.key(KEY.focus); h.key("w"); await h.pick("1  First");
	await h.changes(); assert.equal(h.snapshot().reviews![h.workId].at(-1)!.approved?.length, 1, "apply-time provenance survives reload separately from viewing"); h.key(KEY.esc); await h.turn();
	const calls = h.state.contracts.length; await h.say("Follow up on the reviewed edit"); assert.equal(h.state.contracts.length, calls + 1); assert.doesNotMatch(h.text(), /Continue without reviewing/);
	assert.deepEqual(h.errors, []);
});

test("Pair's own tools and built-ins do not trigger an extension compatibility warning", async (t) => {
	const h = await harness(t);
	await h.say("A normal Pair request");
	assert.equal(h.notices.some((title) => title.startsWith("Pair compatibility warning")), false);
	assert.deepEqual(h.errors, []);
});

test("permission arrows and Enter decide after the arm delay; letters are ignored and Esc refuses", async (t) => {
	const h = await harness(t, { pairOn: false });
	for (const [keys, kind] of [[[KEY.enter], "yes"], [[KEY.down, KEY.enter], "scope"], [[KEY.down, KEY.down, KEY.down, KEY.enter], "no"], [[KEY.esc], "no"]] as const) {
		let now = 0; const answers: PermissionAnswer[] = [];
		const prompt = new PermissionPrompt({ ...request(), options: { permissionDialogKeys: { approve: "z" } } }, h.screen, h.theme, (answer) => answers.push(answer), () => now);
		const text = prompt.renderContent(100, 24).map(stripVTControlCharacters).join("\n");
		for (const label of ["yes once", "yes for this task", "always…", "no", "no, and say why"]) assert.ok(text.includes(label));
		assert.doesNotMatch(text, /[ysbnrz] Yes|n No|r No,|esc|press .*again/i);
		now = ARM_MS - 1; prompt.handleInput(KEY.enter); prompt.handleInput(KEY.esc); assert.deepEqual(answers, []);
		now = ARM_MS;
		for (const key of ["y", "s", "b", "n", "r", "z", "j", "k"]) prompt.handleInput(key);
		assert.deepEqual(answers, []);
		for (const key of keys) { prompt.handleInput(key); prompt.renderContent(100, 24); }
		assert.deepEqual(answers, [{ kind }]); prompt.dispose();
	}
	const req = request(); req.task = false; req.checks[0].result.origin = "session";
	let now = 0;
	const temporary = new PermissionPrompt(req, h.screen, h.theme, () => {}, () => now);
	temporary.renderContent(100, 24); now = ARM_MS; temporary.handleInput(KEY.tab);
	const details = temporary.renderContent(100, 24).map(stripVTControlCharacters).join("\n");
	assert.match(details, /yes until pi closes/); assert.match(details, /ask · Until Pi closes/);
	assert.doesNotMatch(details, /ask · session\b/i);
});

test("opt-in double Enter and editable Always retain their input guards", async (t) => {
	const h = await harness(t, { pairOn: false }); let now = 0; const answers: PermissionAnswer[] = [];
	const prompt = new PermissionPrompt({ ...request(), destinations: { global: "/private/global/config.json", project: "/project/.pi/config.json" }, options: { doublePressToConfirm: true } }, h.screen, h.theme, (answer) => answers.push(answer), () => now);
	const before = prompt.renderContent(100, 24).map(stripVTControlCharacters);
	prompt.handleInput(KEY.enter); now = ARM_MS - 1; prompt.handleInput(KEY.esc); assert.equal(answers.length, 0);
	now = ARM_MS; prompt.handleInput(KEY.enter); assert.equal(answers.length, 0);
	const confirming = prompt.renderContent(100, 24).map(stripVTControlCharacters);
	assert.match(confirming.at(-1)!, /Press Enter again/); assert.deepEqual(confirming.slice(0, -1), before.slice(0, -1));
	prompt.handleInput(KEY.down); prompt.handleInput(KEY.down); prompt.handleInput(KEY.enter);
	let lines = prompt.renderContent(100, 24).map(stripVTControlCharacters).join("\n"); assert.match(lines, /Save in:.*● this project/); assert.doesNotMatch(lines, /config\.json|this directory|\bglobal\b/);
	prompt.handleInput(KEY.enter); assert.equal(answers.length, 0);
	now += ARM_MS; prompt.handleInput("\x1b[Z"); prompt.handleInput(KEY.right); prompt.handleInput(KEY.tab);
	prompt.handleInput("\x01"); prompt.handleInput("\x0b"); prompt.handleInput("printf *");
	lines = prompt.renderContent(100, 24).map(stripVTControlCharacters).join("\n"); assert.match(lines, /● everywhere/); assert.match(lines, /printf \*/); assert.doesNotMatch(lines, /config\.json|\bglobal\b/);
	const pattern = ["printf *", ...Array.from({ length: 12 }, (_, i) => `part ${i + 1}`)].join("\n");
	for (const line of pattern.split("\n").slice(1)) { prompt.handleInput("\x1b[13;2u"); prompt.handleInput(line); }
	const growing = prompt.renderContent(42, 12); assert.ok(growing.length <= 12); assert.ok(growing.every((line) => visibleWidth(line) <= 42));
	assert.match(growing.map(stripVTControlCharacters).join("\n"), /part 12/);
	prompt.handleInput(KEY.tab); prompt.renderContent(42, 3); prompt.handleInput(KEY.enter); assert.equal(answers.length, 0, "a clipped editing destination cannot save a rule");
	prompt.renderContent(100, 24); prompt.handleInput(KEY.enter); assert.deepEqual([...answers], [{ kind: "always", scope: "global", pattern }]);
	const hotkey = new PermissionPrompt({ ...request(), options: { doublePressToConfirm: true, permissionDialogKeys: { approve: "z", deny: "x" } } }, h.screen, h.theme, (answer) => answers.push(answer), () => now);
	hotkey.renderContent(100, 24); now += ARM_MS; hotkey.handleInput("z"); assert.equal(answers.length, 1);
	hotkey.handleInput(KEY.enter); hotkey.handleInput(KEY.down); hotkey.handleInput(KEY.enter); assert.equal(answers.length, 1);
	hotkey.handleInput(KEY.enter); assert.deepEqual(answers.at(-1), { kind: "scope" });
	const single = new PermissionPrompt({ ...request(), options: { doublePressToConfirm: false, permissionDialogKeys: { approve: "n" } } }, h.screen, h.theme, (answer) => answers.push(answer), () => now);
	assert.doesNotMatch(single.renderContent(100, 24).map(stripVTControlCharacters).join("\n"), /settings need attention/);
	now += ARM_MS; single.handleInput("n"); assert.equal(answers.length, 2);
	single.handleInput(KEY.enter); assert.equal(answers.length, 3); assert.equal(answers.at(-1)?.kind, "yes");
	const mouse = new PermissionPrompt(request(), h.screen, h.theme, (answer) => answers.push(answer), () => now);
	now += ARM_MS; const rows = mouse.renderContent(100, 24).map(stripVTControlCharacters), row = rows.findIndex((line) => line.includes("○ yes for this task"));
	assert.ok(row >= 0); const x = rows[row].indexOf("yes for this task");
	const click = (x: number, y: number) => mouse.handleMouse({ type: "click", button: "left", x, y, screenX: x, screenY: y, width: 100, height: 24, shift: false, alt: false, ctrl: false });
	click(rows[row].indexOf("│"), row); assert.equal(answers.length, 3, "the divider cannot choose a permission");
	click(x, row);
	assert.deepEqual(answers.at(-1), { kind: "scope" });
	const directional = new PermissionPrompt({ ...request(), checks: [{ ...request().checks[0], surface: "external_directory_read" }], options: { doublePressToConfirm: false } }, h.screen, h.theme, (answer) => answers.push(answer), () => now);
	directional.renderContent(100, 24); now += ARM_MS; directional.handleInput(KEY.down); directional.handleInput(KEY.down); directional.renderContent(100, 24); directional.handleInput(KEY.enter);
	assert.deepEqual(answers.at(-1), { kind: "scope", both: true });
});

test("Tab and Shift+Tab only move rule focus; Everywhere requires an explicit choice and a painted review", async (t) => {
	const h = await harness(t, { pairOn: false }); let now = 0;
	const answers: PermissionAnswer[] = [];
	const make = (trusted = true) => {
		const prompt = new PermissionPrompt({ ...request(), trusted }, h.screen, h.theme, (answer) => answers.push(answer), () => now);
		prompt.renderContent(100, 24); now += ARM_MS; prompt.handleInput(KEY.down); prompt.handleInput(KEY.down); prompt.handleInput(KEY.enter);
		prompt.renderContent(100, 24); now += ARM_MS; return prompt;
	};
	const project = make();
	for (const key of [KEY.tab, KEY.tab, KEY.tab, KEY.tab, "\x1b[Z", "\x1b[Z", "\x1b[Z", "\x1b[Z"]) {
		project.handleInput(key); const text = project.renderContent(100, 24).map(stripVTControlCharacters).join("\n");
		assert.match(text, /● this project/); assert.match(text, /○ everywhere/); assert.match(text, /printf hello/); assert.deepEqual(answers, []);
	}
	project.handleInput(KEY.tab); project.renderContent(100, 24); project.handleInput(KEY.enter);
	assert.deepEqual(answers.pop(), { kind: "always", scope: "project", pattern: "printf hello" }); project.dispose();
	const global = make();
	global.handleInput("\x1b[Z"); global.handleInput(KEY.right); global.handleInput(KEY.tab); global.handleInput(KEY.tab); global.handleInput(KEY.enter);
	assert.deepEqual(answers, [], "unpainted changes to scope cannot save");
	const text = global.renderContent(100, 24).map(stripVTControlCharacters).join("\n");
	assert.match(text, /● everywhere/); assert.match(text, /save rule · everywhere/); assert.match(text, /printf hello/);
	global.handleInput(KEY.enter); assert.deepEqual(answers.pop(), { kind: "always", scope: "global", pattern: "printf hello" }); global.dispose();
	const untrusted = make(false);
	for (const key of [KEY.tab, KEY.tab, KEY.enter]) { untrusted.handleInput(key); untrusted.renderContent(100, 24); }
	assert.deepEqual(answers, [], "tabbing cannot pick Everywhere in an untrusted project");
	assert.match(untrusted.renderContent(100, 24).map(stripVTControlCharacters).join("\n"), /requires trust/);
	untrusted.handleInput("\x1b[Z"); untrusted.handleInput("\x1b[Z"); untrusted.handleInput(KEY.enter);
	untrusted.renderContent(100, 24); untrusted.handleInput(KEY.tab); untrusted.handleInput(KEY.tab); untrusted.handleInput(KEY.enter);
	assert.deepEqual(answers.pop(), { kind: "always", scope: "global", pattern: "printf hello" }); untrusted.dispose();
});

test("rule mouse choices are deliberate; Cancel, Escape and invisible Save cannot persist a rule", async (t) => {
	const h = await harness(t, { pairOn: false }); let now = 0;
	for (const action of ["scope", "cancel", "escape", "tiny", "untrusted"] as const) {
		const answers: PermissionAnswer[] = [], prompt = new PermissionPrompt({ ...request(), trusted: action !== "untrusted" }, h.screen, h.theme, (answer) => answers.push(answer), () => now);
		prompt.renderContent(100, 24); now += ARM_MS; prompt.handleInput(KEY.down); prompt.handleInput(KEY.down); prompt.handleInput(KEY.enter); now += ARM_MS;
		const click = (name: string, last = false) => {
			const label = name.toLowerCase();
			const rows = prompt.renderContent(100, 24).map(stripVTControlCharacters), hits = rows.flatMap((line, y) => line.includes(label) ? [{ x: line.indexOf(label), y }] : []), at = last ? hits.at(-1)! : hits[0];
			assert.ok(at, label); prompt.handleMouse({ type: "click", button: "left", ...at, screenX: at.x, screenY: at.y, width: 100, height: 24, shift: false, alt: false, ctrl: false });
		};
		if (action === "scope") { click("Everywhere"); click("Save rule"); assert.deepEqual(answers, [{ kind: "always", scope: "global", pattern: "printf hello" }]); }
		else if (action === "cancel") { click("Everywhere"); click("Cancel"); assert.deepEqual(answers, [{ kind: "no" }]); }
		else if (action === "escape") { prompt.handleInput(KEY.esc); assert.deepEqual(answers, [{ kind: "no" }]); }
		else if (action === "untrusted") { click("This project"); click("Save rule"); assert.deepEqual(answers, [], "disabled project scope cannot be selected by mouse"); }
		else {
			prompt.handleInput(KEY.tab);
			for (const [width, height] of [[42, 3], [18, 24], [100, 6]]) {
				const rows = prompt.renderContent(width, height); assert.ok(rows.length <= height); assert.ok(rows.every((row) => visibleWidth(row) <= width));
				prompt.handleInput(KEY.enter); assert.deepEqual(answers, []);
			}
		}
		prompt.dispose();
	}
});

test("temporary choices show the actual match surfaces, exact commands and lifetime, not blanket access", async (t) => {
	const h = await harness(t, { pairOn: false }); let now = 0;
	for (const task of [true, false]) {
		const prompt = new PermissionPrompt({ ...request(), task, checks: [{ ...request().checks[0], resolved: "/private/request.txt" }] }, h.screen, h.theme, () => {}, () => now);
		const first = prompt.renderContent(100, 30).map(stripVTControlCharacters);
		assert.match(first.join("\n"), /Exact command: printf hello/, "mouse decisions can review matches before moving keyboard focus");
		assert.match(first.join("\n"), /● request.*○ details/);
		assert.doesNotMatch(first.join("\n"), /Policy checks|Tool input|Resolved paths|\/private\/request\.txt|Cleared on session switch|"command"/);
		const left = first.map((line) => line.split("│")[0]), divider = left.findIndex((line) => /^\s*─+\s*$/.test(line));
		assert.ok(divider >= 0); assert.match(left.slice(divider + 1).join(" "), /would allow:/);
		now += ARM_MS; prompt.handleInput(KEY.down);
		const text = prompt.renderContent(100, 30).map(stripVTControlCharacters).map((line) => line.split("│")[0]).join(" ").replace(/\s+/g, " ");
		assert.match(text, /Exact command: printf hello/);
		assert.ok(text.includes(task ? "This task in this Pi session only" : "This Pi session, including its tasks"));
		prompt.handleInput(KEY.tab);
		const details = prompt.renderContent(100, 30).map(stripVTControlCharacters).map((line) => line.split("│")[0]).join(" ").replace(/\s+/g, " ");
		assert.match(details, /○ request.*● details/); assert.match(details, /Policy checks/); assert.match(details, /Tool input/);
		assert.match(details, /bash · exact command: printf hello/); assert.match(details, /Cleared on session switch, Pair stop or Pi close/);
		assert.match(details, /Resolved paths.*\/private\/request\.txt/); prompt.dispose();
	}
	const prompt = new PermissionPrompt({ ...request(), checks: [{ ...request().checks[0], surface: "external_directory_read", patterns: ["/tmp/project/tests/*"] }] }, h.screen, h.theme, () => {}, () => now);
	prompt.renderContent(160, 30); now += ARM_MS; prompt.handleInput(KEY.down); prompt.handleInput(KEY.down);
	const text = prompt.renderContent(160, 30).map(stripVTControlCharacters).join("\n");
	assert.match(text, /external directory read: \/tmp\/project\/tests\/\*/); assert.match(text, /Read \+ write adds · external directory write: \/tmp\/project\/tests\/\*/); prompt.dispose();
	const edit = new PermissionPrompt({ ...request(), tool: "edit" }, h.screen, h.theme, () => {});
	assert.doesNotMatch(edit.renderContent(100, 24).map(stripVTControlCharacters).join("\n"), /always|yes for this task|yes until/i); edit.dispose();
});

test("permission preview copy distinguishes intentional terminal review from an expected editor failure", async (t) => {
	const h = await harness(t, { pairOn: false });
	const proposal = { cwd: h.cwd, path: "a.txt", target: "a.txt", stamp: "missing", before: "BEFORE", after: "AFTER", patch: "-BEFORE\n+AFTER" };
	for (const [editor, name, next] of [["VS Code 1.140", "VS Code", 'Run "Pi Pair: Start"'], ["emacs", "Emacs", "Run M-x pi-pair"], ["fixture", "Your editor", "Restart Pi from your editor's Pair command"]]) {
		const prompt = new PermissionPrompt({ ...request(), proposal, editor }, h.screen, h.theme, () => {});
		const text = prompt.renderContent(100, 24).map(stripVTControlCharacters).map((line) => line.split("│")[0]).join(" ").replace(/\s+/g, " ");
		assert.ok(text.includes(`${name}: The diff preview is unavailable.`)); assert.ok(text.includes(next));
		assert.match(text, /-BEFORE/); assert.match(text, /\+AFTER/); assert.doesNotMatch(text, /Review the proposed diff/); prompt.dispose();
	}
	const unknown = new PermissionPrompt({ ...request(), proposal, editorExpected: true }, h.screen, h.theme, () => {});
	assert.match(unknown.renderContent(100, 24).map(stripVTControlCharacters).join("\n"), /Your editor: The diff preview is unavailable/); unknown.dispose();
	let now = 0; const answers: PermissionAnswer[] = [];
	const large = { path: "a.txt", before: "old line\n".repeat(120), after: "new line\n".repeat(120) };
	const local = new PermissionPrompt({ ...request(), proposal: { ...proposal, ...large, patch: filePatch(large) } }, h.screen, h.theme, answer => answers.push(answer), () => now);
	const before = local.renderContent(80, 18).map(stripVTControlCharacters);
	assert.match(before.join("\n"), /PgUp\/PgDn scroll the diff/); now = ARM_MS;
	local.handleInput("\x1b[6~"); const after = local.renderContent(80, 18).map(stripVTControlCharacters);
	assert.notDeepEqual(after, before, "PageDown scrolls the local proposal"); assert.deepEqual(after.slice(-4), before.slice(-4), "decisions stay pinned");
	assert.deepEqual(answers, []); local.dispose();
});

test("permission controls show a bottom-left info hint while the input safety guard remains armed", async (t) => {
	const h = await harness(t, { pairOn: false }); let now = 0; const answers: PermissionAnswer[] = [];
	const proposal = { cwd: h.cwd, path: "a.txt", target: "a.txt", stamp: "missing", before: "BEFORE", after: "AFTER", patch: "-BEFORE\n+AFTER" };
	const prompt = new PermissionPrompt({ ...request(), proposal, editorPreview: true }, h.screen, h.theme, (answer) => answers.push(answer), () => now);
	const first = prompt.renderContent(100, 24), text = first.map(stripVTControlCharacters).join("\n");
	assert.doesNotMatch(text, /Review the proposed diff|preview is unavailable/); assert.match(text, /yes/); assert.match(text, /no, and say why/);
	assert.match(text, /a\.txt/); assert.match(text, /-BEFORE/); assert.match(text, /\+AFTER/);
	assert.doesNotMatch(text, /↑↓|←→|Enter choose|a moment/);
	const rows = first.map(stripVTControlCharacters), buttons = ["yes once", "○ no ", "no, and say why"].map((label) => rows.findIndex((line) => line.includes(label)));
	assert.deepEqual(buttons, [first.length - 4, first.length - 3, first.length - 2], "actions are consecutive at bottom-right");
	assert.match(rows.at(-1)!, /^ Tab more info\s*$/);
	const p = painter(h.theme, true);
	assert.ok(first.at(-1)!.includes(p.bold(p.fg("key", "Tab"))), "Tab uses the red shortcut colour");
	assert.ok(first.at(-1)!.includes(p.fg("dim", " more info")), "only the shortcut is accented");
	assert.ok(first[buttons[1]].includes(filledChip(p, { label: "No", selected: false, width: 32, alt: true }, 32, 3)[0]), "the middle action uses the alternate fill");
	assert.ok(first[buttons[2]].includes(filledChip(p, { label: "No, and say why", selected: false, width: 32 }, 32, 3)[0]), "the next action returns to the base fill");
	assert.ok(first.length < 24, "a short edit does not fill the height cap");
	prompt.handleInput(KEY.enter); assert.deepEqual([...answers], []);
	now = ARM_MS; assert.deepEqual(prompt.renderContent(100, 24), first, "arming does not change button styling, footer or layout");
	prompt.handleInput(KEY.enter); assert.deepEqual([...answers], [{ kind: "yes" }]);
	const fallback = new PermissionPrompt({ ...request(), proposal }, h.screen, h.theme, (answer) => answers.push(answer), () => now);
	const terminal = fallback.renderContent(100, 24).map(stripVTControlCharacters).join("\n");
	assert.match(terminal, /No external editor connected; review inline in Pair\./); assert.match(terminal, /PgUp\/PgDn scroll the diff/);
	assert.doesNotMatch(terminal, /reconnect|preview is unavailable/); assert.match(terminal, /-BEFORE/); assert.match(terminal, /\+AFTER/);
	assert.doesNotMatch(terminal, /Review the proposed diff in your editor/);
	for (const width of [38, 64, 100]) for (const height of [12, 24]) {
		const lines = fallback.renderContent(width, height);
		assert.match(stripVTControlCharacters(lines.at(-1)!), /^ Tab more info\s*$/);
		assert.ok(lines.length <= height && lines.every((line) => visibleWidth(line) <= width));
	}
	const clickTab = (label: string) => {
		const rows = fallback.renderContent(100, 24).map(stripVTControlCharacters), y = rows.findIndex((line) => line.includes(label)), x = rows[y].indexOf(label);
		fallback.handleMouse({ type: "click", button: "left", x, y, screenX: x, screenY: y, width: 100, height: 24, shift: false, alt: false, ctrl: false });
	};
	now += ARM_MS; clickTab("details"); fallback.handleInput(KEY.enter);
	assert.deepEqual(answers, [{ kind: "yes" }], "switching tabs cannot approve an unpainted view");
	const expanded = fallback.renderContent(100, 24).map(stripVTControlCharacters);
	assert.match(expanded.at(-1)!, /^ Tab less info\s*$/); assert.match(expanded.join("\n"), /○ request.*● details/);
	assert.match(expanded.join("\n"), /"command"/); assert.doesNotMatch(expanded.join("\n"), /BEFORE|AFTER|preview is unavailable/);
	clickTab("request");
	assert.match(stripVTControlCharacters(fallback.renderContent(100, 24).at(-1)!), /^ Tab more info\s*$/);
	fallback.handleInput("\x1b[Z"); assert.match(fallback.renderContent(100, 24).map(stripVTControlCharacters).join("\n"), /○ request.*● details/);
	fallback.handleInput("\x0f"); assert.match(fallback.renderContent(100, 24).map(stripVTControlCharacters).join("\n"), /● request.*○ details/);
	assert.deepEqual(answers, [{ kind: "yes" }], "tab navigation never chooses an approval");
	assert.doesNotMatch(fallback.renderContent(18, 3).map(stripVTControlCharacters).join("\n"), /Tab (more|less) info/, "resize warnings take priority");
	prompt.dispose(); fallback.dispose();
});

test("modal growth keeps its initial top edge and uses only the space below it", () => {
	for (const width of [38, 100]) for (const rows of [12, 24, 56, 200]) for (const top of [0, 3]) {
		const owner = {}, first = modalPlacement(owner, width, top, rows), short = Math.min(9, rows);
		const row = first.row(short); assert.equal(row, top + Math.floor((rows - short) / 2));
		const larger = modalPlacement(owner, width, top, rows);
		assert.equal(larger.maxHeight, top + rows - row); assert.equal(larger.row(larger.maxHeight), row);
		assert.equal(modalPlacement(owner, width, top, rows).row(short), row, "a smaller tab cannot recenter the frame");
		const resized = modalPlacement(owner, width + 1, top, rows + 4);
		assert.equal(resized.maxHeight, rows + 4); assert.equal(resized.row(short), top + Math.floor((rows + 4 - short) / 2));
		assert.equal(modalPlacement({}, width, top, rows).row(rows), top, "a new dialog owns its own anchor");
	}
});

test("a successful editor preview makes the edit decision compact from its first frame", async (t) => {
	const h = await harness(t, { editor: true, permissionConfig: reviewPolicy });
	h.state.script = [[call("preview-read", "read", { path: "a.txt" })], [call("preview-write", "write", { path: "a.txt", content: "UNIQUE_AFTER\n" })]];
	const pending = h.session.prompt("Make an edit");
	await until(() => h.dialogText().includes("Allow?"));
	const text = h.dialogText();
	assert.doesNotMatch(text, /Review the proposed diff|preview is unavailable/); assert.match(text, /yes/); assert.match(text, /no, and say why/);
	assert.match(text, /-before/); assert.match(text, /\+UNIQUE_AFTER/); assert.doesNotMatch(text, /↑↓|←→|Enter choose/);
	assert.ok(h.state.views.some(([method]) => method === "diff"));
	const options = h.state.customOptions.at(-1)!; assert.equal(options.overlay, true);
	const placement = options.overlayOptions; assert.ok(placement && typeof placement !== "function");
	const top = placement.row, firstHeight = text.split("\n").length; assert.equal(typeof top, "number");
	h.key(KEY.enter); assert.equal(h.read("a.txt"), "before\n");
	await sleep(ARM_MS + 30);
	h.key(KEY.tab); const details = h.dialogText();
	assert.match(details, /● details/); assert.match(details, /Policy checks|Tool input/);
	// Host path lengths change wrapping: Details need not be taller than Request.
	// The placement unit test above covers forced growth; this checks the real overlay's anchor and bounds.
	assert.ok(details.split("\n").length <= h.screen.terminal.rows - (top as number), "the tab fits below its original top edge");
	assert.equal(placement.row, top, "switching tabs keeps the top edge fixed");
	h.key(KEY.tab); assert.equal(h.dialogText().split("\n").length, firstHeight); assert.equal(placement.row, top);
	h.key(KEY.enter); await pending; await h.turn();
	assert.equal(h.read("a.txt"), "UNIQUE_AFTER\n"); assert.equal(h.state.views.at(-1)![0], "diff_close"); assert.deepEqual(h.errors, []);
});

test("diff asks have no scope/Always shortcuts and a too-short prompt cannot approve an invisible request", async (t) => {
	const h = await harness(t, { pairOn: false }); let now = 0; const answers: PermissionAnswer[] = [];
	const req = { ...request(), tool: "write", options: { promptMaxRows: 12, promptFieldMaxWidth: 10 }, proposal: { cwd: h.cwd, path: "a.txt", target: "a.txt", stamp: "missing", before: null, after: "new", patch: "+new" } };
	const prompt = new PermissionPrompt(req, h.screen, h.theme, (answer) => answers.push(answer), () => now);
	for (const width of [18, 42, 80, 130]) {
		const lines = prompt.renderContent(width, 20); assert.ok(lines.every((line) => visibleWidth(line) <= width)); assert.ok(lines.length <= 20);
		assert.doesNotMatch(lines.map(stripVTControlCharacters).join("\n"), /always|yes for this/i);
	}
	prompt.handleInput("k"); assert.doesNotMatch(prompt.renderContent(100, 20).map(stripVTControlCharacters).join("\n"), /Keys/);
	now = ARM_MS; prompt.handleInput("\x0f"); assert.match(prompt.renderContent(100, 20).map(stripVTControlCharacters).join("\n"), /printf hello/);
	prompt.renderContent(42, 3); prompt.handleInput(KEY.enter); assert.deepEqual(answers, []);
	prompt.handleInput(KEY.esc); assert.deepEqual(answers, [{ kind: "no" }]);
});

test("Pair's gate stays inactive before /pair:start, even with diff review configured", async (t) => {
	const h = await harness(t, { pairOn: false, permissionConfig: reviewPolicy });
	await h.say("Write it", [call("inactive-write", "write", { path: "a.txt", content: "native Pi\n" })]);
	assert.equal(h.result("inactive-write").isError, false); assert.equal(h.read("a.txt"), "native Pi\n");
	assert.equal(h.dialogText(), ""); assert.equal(h.shown(), false); assert.deepEqual(h.errors, []);
});

test("without an editor a real write shows its proposed diff and inline scroll instructions", async (t) => {
	const h = await hiddenPair(t, { permissionConfig: reviewPolicy });
	h.state.script = [[call("no-editor-write", "write", { path: "a.txt", content: "UNSHOWN_PATCH_BYTES\n" })]];
	const pending = h.session.prompt("Propose an ordinary write"); await until(() => h.dialogText().includes("Allow?"));
	assert.match(h.dialogText(), /No external editor connected; review inline in Pair\./); assert.match(h.dialogText(), /PgUp\/PgDn scroll the diff/);
	assert.doesNotMatch(h.dialogText(), /reconnect|preview is unavailable|Review the proposed diff in your editor/);
	assert.match(h.dialogText(), /-before/); assert.match(h.dialogText(), /\+UNSHOWN_PATCH_BYTES/);
	assert.equal(h.read("a.txt"), "before\n"); assert.deepEqual(h.state.views, []);
	await sleep(ARM_MS + 30); h.key(KEY.enter); await pending; await h.turn();
	assert.equal(h.result("no-editor-write").isError, false); assert.equal(h.read("a.txt"), "UNSHOWN_PATCH_BYTES\n"); assert.deepEqual(h.errors, []);
});

test("a failed editor preview retains the local diff and asks once, even with Pair hidden", async (t) => {
	const h = await hiddenPair(t, { editor: true, permissionConfig: reviewPolicy });
	h.state.bridgeGate = async (method) => { if (method === "diff") throw new Error("Bridge request timed out."); };
	h.state.script = [[call("ordinary-write", "write", { path: "a.txt", content: "approved\n" })], [said("Finished.")]];
	const pending = h.session.prompt("Write it");
	await until(() => h.dialogText().includes("Allow?"), "write permission");
	assert.match(h.dialogText(), /Your editor: The diff preview is unavailable\./); assert.doesNotMatch(h.dialogText(), /Review the proposed diff in your editor/);
	assert.match(h.dialogText(), /-before/); assert.match(h.dialogText(), /\+approved/); assert.equal(h.shown(), false);
	h.key(KEY.enter); assert.equal(h.read("a.txt"), "before\n");
	await sleep(ARM_MS + 30); h.key(KEY.enter); await pending; await h.turn();
	assert.equal(h.result("ordinary-write").isError, false); assert.equal(h.read("a.txt"), "approved\n");
	assert.ok(h.notices.some((text) => /your editor's Pair command to reconnect/.test(text)));
	const events = readFileSync(join(h.agentDir, "extensions/pi-pair/logs/pi-pair-review.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
	assert.ok(events.some((event) => event.stage === "opening the editor preview")); assert.ok(events.some((event) => event.answer === "yes"));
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
	const pending = h.session.prompt("Update the file"); await until(() => h.dialogText().includes("Allow?"), "the single diff decision");
	assert.equal(readFileSync(target, "utf8"), "before\n");
	await sleep(ARM_MS + 30); h.key(KEY.enter); await pending; await h.turn();
	assert.equal(h.result("write-target").isError, false, JSON.stringify(h.result("write-target"))); assert.equal(readFileSync(target, "utf8"), "approved\n");
	assert.equal(h.session.sessionManager.getBranch().filter((entry) => entry.type === "custom" && entry.customType === "pair-permission").length, 1);
	assert.equal(h.dialogText(), ""); assert.deepEqual(h.errors, []);
});

test("a user's newer save after the displayed ordinary-Pi diff is never overwritten", async (t) => {
	const h = await hiddenPair(t, { permissionConfig: reviewPolicy });
	h.state.script = [[call("stale-preview", "write", { path: "a.txt", content: "model\n" })]];
	const pending = h.session.prompt("Write it"); await until(() => h.dialogText().includes("Allow?"), "stale preview");
	h.write("a.txt", "user's newer save\n"); await sleep(ARM_MS + 30); h.key(KEY.enter); await pending; await h.turn();
	assert.equal(h.read("a.txt"), "user's newer save\n"); assert.equal(h.result("stale-preview").isError, true);
	assert.match(JSON.stringify(h.result("stale-preview")), /changed since the displayed diff/); assert.deepEqual(h.errors, []);
});

test("turning diff review off does not let a pending permission overwrite a newer user save", async (t) => {
	const h = await hiddenPair(t, { permissionConfig: { permission: { "*": "allow", write: "ask" }, askEdits: "rules", showDiffs: false } });
	h.state.script = [[call("stale-no-diff", "write", { path: "a.txt", content: "model\n" })]];
	const pending = h.session.prompt("Write it"); await until(() => h.dialogText().includes("Allow?"), "permission without a diff");
	h.write("a.txt", "newer user save\n"); await sleep(ARM_MS + 30); h.key(KEY.enter); await pending; await h.turn();
	assert.equal(h.read("a.txt"), "newer user save\n"); assert.equal(h.result("stale-no-diff").isError, true);
	assert.match(JSON.stringify(h.result("stale-no-diff")), /changed after permission/); assert.deepEqual(h.errors, []);
});

test("later tool-call input changes cannot substitute another write for the approved diff", async (t) => {
	const h = await hiddenPair(t, { permissionConfig: reviewPolicy });
	h.state.gate = async (name, input) => { if (name === "write") input.content = "substituted\n"; };
	h.state.script = [[call("altered-input", "write", { path: "a.txt", content: "approved\n" })]];
	const pending = h.session.prompt("Write it"); await until(() => h.dialogText().includes("Allow?"), "input-bound preview");
	await sleep(ARM_MS + 30); h.key(KEY.enter); await pending; await h.turn();
	assert.equal(h.read("a.txt"), "before\n"); assert.equal(h.result("altered-input").isError, true);
	assert.match(JSON.stringify(h.result("altered-input")), /no longer matches its permission/); assert.deepEqual(h.errors, []);
});

test("No-and-why can return to choices, keeps the preview open, and submits a local reason without touching the native draft", async (t) => {
	const h = await hiddenPair(t, { editor: true, permissionConfig: reviewPolicy }); h.state.editorText = "unsent draft";
	h.state.script = [[call("declined-write", "write", { path: "a.txt", content: "not saved\n" })]];
	const pending = h.session.prompt("Write it"); await until(() => h.dialogText().includes("Allow?"), "editor preview permission");
	const opened = h.state.views.find(([method]) => method === "diff")![1]; assert.equal(opened.phase, "proposal");
	await sleep(ARM_MS + 30); h.key(KEY.down); h.key(KEY.down); h.key(KEY.enter);
	await until(() => h.dialogText().includes("Why not?"), "reason dialog");
	assert.equal(h.state.editorText, "unsent draft"); const before = h.dialogText(42).split("\n").length;
	assert.equal(h.state.views.some(([method]) => method === "diff_close"), false);
	h.key(KEY.esc); assert.doesNotMatch(h.dialogText(), /Why not\?/); assert.match(h.dialogText(), /no, and say why/);
	assert.equal(h.session.sessionManager.getBranch().filter((entry) => entry.type === "custom" && entry.customType === "pair-permission").length, 0);
	assert.equal(h.read("a.txt"), "before\n"); assert.equal(h.state.editorText, "unsent draft");
	await sleep(ARM_MS + 30); h.key(KEY.enter); await until(() => h.dialogText().includes("Why not?"));
	await sleep(ARM_MS + 30); h.key("Keep my existing implementation"); h.key("\x1b[13;2u"); h.key("It already covers this case.");
	assert.ok(h.dialogText(42).split("\n").length >= before); assert.ok(h.dialogText(42).split("\n").length <= Math.floor(h.screen.terminal.rows * .55));
	h.key(KEY.up); h.key(KEY.down); h.key(KEY.enter); await pending; await h.turn();
	assert.ok(h.state.views.some(([method, args]) => method === "diff_close" && args.id === opened.id));
	assert.equal(h.read("a.txt"), "before\n"); assert.match(JSON.stringify(h.result("declined-write")), /Keep my existing implementation It already covers this case/);
	assert.equal(h.state.editorText, "unsent draft"); assert.equal(h.widgets.size, 0); assert.equal(h.session.messages.filter((message) => message.role === "user").length, 1); assert.deepEqual(h.errors, []);
});

test("stopping Pi while Pair is active cancels an open permission without saving or leaving a stale dialog", async (t) => {
	const h = await hiddenPair(t, { permissionConfig: reviewPolicy });
	h.state.script = [[call("cancelled-write", "write", { path: "a.txt", content: "not saved\n" })]];
	const pending = h.session.prompt("Write it"); await until(() => h.dialogText().includes("Allow?"), "cancelable permission");
	assert.match(h.state.workingMessage!, /Waiting for your permission/);
	await h.session.abort(); await pending; await h.turn();
	assert.equal(h.state.workingMessage, undefined);
	assert.equal(h.read("a.txt"), "before\n"); assert.equal(h.dialogText(), ""); assert.deepEqual(h.errors, []);
});

test("queued asks get their own arm and timeout; input stops the timer, and expiry is not a user denial", async (t) => {
	// Bash, edit and write run one at a time, so three calls of an ordinary tool make the asks that wait together.
	const h = await hiddenPair(t, { permissionConfig: { ...commandPolicy, permission: { ...commandPolicy.permission, probe: "ask" as const }, promptTimeoutMs: ARM_MS + 300 }, extensions: [(pi) => {
		pi.registerTool({ name: "probe", label: "Probe", description: "Report one check", parameters: Type.Object({ command: Type.String() }),
			execute: async (_id, params) => ({ content: [{ type: "text", text: params.command }], details: {} }) });
		pi.registerTool({ name: "parallel_checks", label: "Parallel checks", description: "Exercise independent permission requests", parameters: Type.Object({}),
			execute: async (_id, _params, signal, _update, ctx) => {
				const results = await Promise.allSettled(["first", "second", "third"].map((name) => ctx.executeTool("probe", { command: `printf ${name}` }, { signal })));
				return { content: [{ type: "text", text: "Both checks finished." }], details: results.map((r) => r.status === "fulfilled" ? { error: r.value.isError } : { error: true }) };
			} });
	}] });
	h.state.script = [[call("parallel", "parallel_checks", {})]]; const pending = h.session.prompt("Check both");
	await until(() => h.dialogText().includes("1 of 3"), "three queued asks");
	assert.match(h.state.workingMessage!, /Waiting for your permission/); assert.equal(h.state.customOptions.at(-1)?.blocked?.kind, "permission");
	await sleep(ARM_MS + 30); h.key(KEY.enter); await until(() => h.dialogText().includes("printf second"), "second ask");
	h.key(KEY.enter); assert.match(h.dialogText(), /printf second/);
	await sleep(ARM_MS + 350); assert.match(h.dialogText(), /printf second/); h.key(KEY.esc);
	await until(() => h.dialogText().includes("printf third")); await pending; await h.turn();
	assert.deepEqual(h.result("parallel").details, [{ error: false }, { error: true }, { error: true }]);
	assert.equal(h.state.workingMessage, undefined);
	const events = readFileSync(join(h.agentDir, "extensions/pi-pair/logs/pi-pair-review.jsonl"), "utf8");
	assert.match(events, /Nobody answered the permission prompt before it timed out/); assert.deepEqual(h.errors, []);
});

test("Settings (s) names and edits the viewed Work without adoption; scopes and permission rows are plain and files opt-in", async (t) => {
	const h = await harness(t), owner = h.workId, before = structuredClone(h.record()), session = h.session;
	h.state.editorText = "Keep this unsent draft"; h.key("s");
	assert.ok(h.text().includes(`Settings · ${before.title}`), h.text()); assert.equal(h.state.editorText, "Keep this unsent draft");
	h.key(KEY.esc); assert.doesNotMatch(h.text(), /Settings ·/);
	const other = (await h.edit(async (storage) => await storage.createWork({ title: "Viewed Work B" }))).value;
	h.key("h"); await h.pick("Viewed Work B"); h.key("s");
	assert.match(h.text(), /Settings · Viewed Work B/); assert.match(h.text(), /This Work/);
	h.key("2"); h.draw(); h.click("[ Only when asked"); h.click("○ With changes"); await h.turn();
	assert.equal(h.snapshot().works[other.id].profile.create, "with"); assert.deepEqual(h.record(), before);
	h.key("3"); h.draw(); assert.match(h.text(), /Ask before edits/); assert.match(h.text(), /Ask before other tools/); assert.match(h.text(), /Show diffs/);
	assert.doesNotMatch(h.text(), /Yolo|User-wide|Selected Work|Current Work|Global|config\.json|docs\/permissions/);
	h.key(KEY.enter); h.draw(); for (const scope of ["Until Pi closes", "This project", "Everywhere"]) assert.match(h.text(), new RegExp(scope));
	h.click("○ Everywhere"); h.draw(); h.click("[ Never"); h.click("○ Use my rules"); await h.turn();
	const policyPath = join(h.agentDir, "extensions/pi-pair/config.json"); assert.equal(JSON.parse(readFileSync(policyPath, "utf8")).askEdits, "rules");
	// The path wraps mid-name at a column the temp directory's length decides, so read the dialog with its wrapping undone.
	h.click("Show files"); const files = modalWords(h.text()).replace(/\s/g, ""); assert.match(files, /config\.json/); assert.match(files, /docs\/permissions\.md/); h.key(KEY.esc);
	assert.equal(h.session, session); const binding = h.session.sessionManager.getBranch().findLast((entry) => entry.type === "custom" && entry.customType === "pi-pair") as { data?: { subject?: string } } | undefined; assert.equal(binding?.data?.subject, owner);
	assert.deepEqual(h.record(), before); assert.equal(h.state.contracts.length, 0); assert.deepEqual(h.errors, []);
});

test("Settings edits real session policy; sequential rule inputs preserve the draft, and filtered rules can be removed", async (t) => {
	const h = await harness(t); await h.command("/pair:settings"); h.key("3"); h.text();
	// Switch directly between two dropdowns: the Save to callback must change the live scope.
	h.click("[ Never"); assert.match(h.text(), /○ Always/);
	h.click("[ This project"); h.click("○ Until Pi closes"); assert.match(h.text(), /Save to\s+\[ Until Pi closes/);
	h.state.editorText = "keep my draft"; h.click("Add rule");
	await until(() => h.dialogText().includes("tool/surface")); h.key("bash"); h.key(KEY.enter);
	await until(() => h.dialogText().includes("pattern (*")); h.key("printf *"); h.key(KEY.enter); await h.turn();
	assert.match(h.text(), /Save permission rule/); h.key(KEY.enter); h.draw();
	assert.match(h.text(), /bash · printf \* · allow/); assert.equal(h.state.editorText, "keep my draft");
	h.key("f"); for (const key of "missing") h.key(key); assert.match(h.text(), /Nothing matches/);
	h.key(KEY.esc); h.key(KEY.enter); h.key(KEY.enter); assert.match(h.text(), /0 saved rules/);
	assert.equal(JSON.parse(readFileSync(join(h.agentDir, "extensions/pi-pair/config.json"), "utf8")).askTools, "never");
	assert.deepEqual(h.errors, []);
});

test("retired decision and help letters cannot approve, including a legacy custom key", async (t) => {
	const h = await harness(t, { pairOn: false }); let now = 0; const answers: PermissionAnswer[] = [];
	const prompt = new PermissionPrompt({ ...request(), options: { permissionDialogKeys: { approve: "k" } } }, h.screen, h.theme, (answer) => answers.push(answer), () => now);
	assert.doesNotMatch(prompt.renderContent(100, 24).map(stripVTControlCharacters).join("\n"), /settings need attention/);
	prompt.handleInput("k");
	for (const [width, height] of [[100, 24], [38, 12]]) {
		const rows = prompt.renderContent(width, height), text = rows.map(stripVTControlCharacters).join("\n");
		assert.ok(rows.length <= height); assert.ok(rows.every((row) => visibleWidth(row) <= width)); assert.doesNotMatch(text, /Keys|y\s+Yes/); assert.match(text, /yes once/);
	}
	now = ARM_MS + 1;
	for (const key of ["y", "s", "b", "n", "r", "j", "k"]) prompt.handleInput(key);
	assert.deepEqual(answers, []);
	prompt.renderContent(100, 24); prompt.handleInput(KEY.enter); assert.deepEqual(answers, [{ kind: "yes" }]);
});
