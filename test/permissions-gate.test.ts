import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Value } from "typebox/value";
import { Type } from "typebox";
import { mergeUnifiedConfigs } from "../src/permissions/config/config-loader.ts";
import { PermissionConfig } from "../src/permissions/config/store.ts";
import { PermissionManager } from "../src/permissions/policy/permission-manager.ts";
import { PermissionResolver } from "../src/permissions/policy/permission-resolver.ts";
import { resolveBashCommandCheck } from "../src/permissions/policy/bash-command.ts";
import { BashProgram } from "../src/permissions/access-intent/bash/program.ts";
import { PathNormalizer } from "../src/permissions/path/path-normalizer.ts";
import { pathFlavorForPlatform } from "../src/permissions/path/path-flavor.ts";
import { analyze } from "../src/permissions/analyze.ts";
import { propose, verifyProposal } from "../src/permissions/proposal.ts";
import { checkDiff, type Diff } from "../protocol/diff.ts";
import { diffSchema } from "../src/integrations/editor/protocol.ts";
import type { UnifiedPermissionConfig } from "../src/permissions/config/config-schema.ts";
import { harness, call, KEY, until } from "./fixtures/shell.ts";
import { ARM_MS } from "../src/permissions/prompt.ts";
import { temporaryRules } from "../src/permissions/grants.ts";

function setup(t: TestContext, global?: UnifiedPermissionConfig, project?: UnifiedPermissionConfig, trusted = true) {
	const root = realpathSync.native(mkdtempSync(join(tmpdir(), "pair-policy-"))), cwd = join(root, "project"), agent = join(root, "agent");
	mkdirSync(cwd); mkdirSync(agent); t.after(() => rmSync(root, { recursive: true, force: true }));
	for (const [dir, value] of [[agent, global], [join(cwd, ".pi"), project]] as const) if (value) {
		const target = join(dir, "extensions/pi-pair"); mkdirSync(target, { recursive: true }); writeFileSync(join(target, "config.json"), JSON.stringify(value));
	}
	return { root, cwd, agent, config: new PermissionConfig(agent, cwd, trusted) };
}

test("trusted project and temporary policy compose; untrusted files cannot silence asks or override a deny", async (t) => {
	const h = setup(t, { permission: { "*": "allow", bash: { "*": "allow", "rm *": "deny" } }, askEdits: "always" }, { permission: { bash: { "rm *": "allow" } }, askEdits: "never", askTools: "never" });
	assert.equal(h.config.options.askEdits, "never");
	assert.equal((await analyze(h.config, "bash", { command: "rm missing" })).checks[0].result.state, "allow");
	const untrusted = new PermissionConfig(h.agent, h.cwd, false);
	assert.equal(untrusted.options.askEdits, "always");
	assert.equal((await analyze(untrusted, "bash", { command: "rm missing" })).checks[0].result.state, "deny");
	assert.throws(() => untrusted.setOptions("project", { askEdits: "never" }), /Trust this directory/);
	h.config.setOptions("session", { askEdits: "rules", showDiffs: false });
	assert.equal(h.config.options.askEdits, "rules"); assert.equal(h.config.optionsFor("project").askEdits, "never");
	assert.equal(h.config.options.showDiffs, false);
	assert.equal(new PermissionConfig(h.agent, h.cwd, true).options.askEdits, "never");
});

test("context tools use ordinary per-tool policy, trusted project overrides and session rules", async (t) => {
	const h = setup(t, { permission: { "*": "deny", compress: "deny", decompress: "allow" } }, { permission: { compress: "allow", acp_status: "allow" } });
	assert.equal((await analyze(h.config, "compress", {})).checks[0].result.state, "allow");
	assert.equal((await analyze(h.config, "acp_status", {})).checks[0].result.state, "allow");
	const untrusted = new PermissionConfig(h.agent, h.cwd, false);
	assert.equal((await analyze(untrusted, "compress", {})).checks[0].result.state, "deny");
	assert.equal((await analyze(untrusted, "decompress", {})).checks[0].result.state, "allow");
	h.config.saveRule("session", "compress", "*", "deny");
	assert.equal((await analyze(h.config, "compress", {})).checks[0].result.state, "deny");
});

test("invalid or unreadable policy fails closed; a valid higher scope cannot silently retain invalid global defaults", async (t) => {
	const h = setup(t, { permission: { "*": "allow", bash: { "*": "allow", "rm *": "deny" } } }, {});
	writeFileSync(h.config.path("project"), '{"permission":{"bash":{"*":"alow"}}}'); h.config.refresh();
	assert.ok(h.config.issues.length);
	assert.equal((await analyze(h.config, "bash", { command: "echo hello" })).checks[0].result.state, "ask");
	assert.equal((await analyze(h.config, "bash", { command: "rm missing" })).checks[0].result.state, "deny");
	writeFileSync(h.config.path("global"), "broken"); rmSync(h.config.path("project")); h.config.refresh();
	assert.equal((await analyze(h.config, "read", { path: "a" })).checks[0].result.state, "ask");
	rmSync(h.config.path("global")); mkdirSync(h.config.path("global")); h.config.refresh();
	assert.ok(h.config.issues.length); assert.equal((await analyze(h.config, "read", { path: "a" })).checks[0].result.state, "ask");
});

test("saved rules retain order and scope; import takes policy, never ask preferences or an authorizer chain", async (t) => {
	const h = setup(t, { permission: { "*": "ask", bash: { "*": "allow", "rm *": "deny" } } });
	h.config.saveRule("global", "bash", "*", "ask");
	assert.deepEqual(h.config.rules("global").filter((r) => r.surface === "bash").map((r) => r.pattern), ["rm *", "*"]);
	h.config.saveRule("session", "read", "*", "allow");
	assert.equal((await analyze(h.config, "read", { path: "a" })).checks[0].result.state, "allow");
	h.config.removeRule(h.config.rules("session")[0]); assert.equal(h.config.rules("session").length, 0);
	const source = join(h.agent, "extensions/pi-permission-system"); mkdirSync(source, { recursive: true });
	writeFileSync(join(source, "config.json"), JSON.stringify({ permission: { read: "allow" }, askEdits: "never", askTools: "never", authorizerChain: ["pi-pair"], commandEffects: { reader: { effects: "read" } } }));
	assert.equal(h.config.importRules("global"), true);
	const saved = JSON.parse(readFileSync(h.config.path("global"), "utf8"));
	assert.equal(saved.permission.read, "allow"); assert.equal(saved.askEdits, undefined); assert.equal(saved.askTools, undefined); assert.equal(saved.authorizerChain, undefined);
	assert.equal(h.config.declarations.reader.scope, "global");
});

const modes = [
	{ name: "default", askEdits: "always", askTools: "rules", showDiffs: true },
	{ name: "follow rules", askEdits: "rules", askTools: "rules", showDiffs: false },
	{ name: "edits with diffs, other tools never", askEdits: "always", askTools: "never", showDiffs: true },
	{ name: "never ask", askEdits: "never", askTools: "never", showDiffs: false },
	{ name: "rules for edits, other tools never", askEdits: "rules", askTools: "never", showDiffs: true },
	{ name: "edits never, rules for other tools", askEdits: "never", askTools: "rules", showDiffs: false },
	{ name: "always ask edits without diffs", askEdits: "always", askTools: "rules", showDiffs: false },
] as const;
for (const mode of modes) for (const rule of ["allow", "ask"] as const) test(`permission gate: ${mode.name}, ${rule} rules; explicit denies always win`, async (t) => {
	const preferences = { askEdits: mode.askEdits, askTools: mode.askTools, showDiffs: mode.showDiffs };
	const h = await harness(t, { editor: true, permissionConfig: { ...preferences, permission: { "*": "allow", write: rule, bash: rule } } });
	h.key("π"); h.state.script = [[call("mode-write", "write", { path: "a.txt", content: "mode-approved\n" })], [call("mode-bash", "bash", { command: "printf mode-approved" })]];
	const pending = h.session.prompt("Exercise these permission preferences");
	for (const [id, tool, asks] of [["mode-write", "write", mode.askEdits === "always" || mode.askEdits === "rules" && rule === "ask"], ["mode-bash", "bash", mode.askTools === "rules" && rule === "ask"]] as const) {
		if (asks) {
			await until(() => h.dialogText().includes("Allow?") && h.dialogText().includes(tool), `${tool} decision`);
			if (tool === "write") { assert.equal(h.read("a.txt"), "before\n"); assert.equal(h.state.views.some(([method, args]) => method === "diff" && args.phase === "proposal"), mode.showDiffs); }
			await new Promise((resolve) => setTimeout(resolve, ARM_MS + 30)); h.key(KEY.enter);
		}
		await until(() => !!h.result(id), `${tool} execution`); assert.equal(h.result(id).isError, false, JSON.stringify(h.result(id)));
	}
	await pending; await h.turn(); assert.equal(h.read("a.txt"), "mode-approved\n");
	writeFileSync(join(h.agentDir, "extensions/pi-pair/config.json"), JSON.stringify({ ...preferences, permission: { "*": "allow", write: "deny", bash: "deny" } }));
	await h.say("Explicit denies cannot be bypassed", [call("denied-write", "write", { path: "a.txt", content: "must not run\n" }), call("denied-bash", "bash", { command: "printf must-not-run" })]);
	for (const id of ["denied-write", "denied-bash"]) { assert.equal(h.result(id).isError, true); assert.match(JSON.stringify(h.result(id)), /Permission denied/); }
	assert.equal(h.read("a.txt"), "mode-approved\n"); assert.equal(h.dialogText(), ""); assert.deepEqual(h.errors, []);
});

for (const mode of ["project", "everywhere", "escape", "cancel", "untrusted"] as const) test(`isolated A13 replay: ${mode} rule choice writes only its explicitly chosen scope`, async (t) => {
	const h = await harness(t, { trusted: mode !== "untrusted", permissionConfig: { permission: { "*": "allow", read: "ask" }, askEdits: "rules", showDiffs: false } });
	mkdirSync(join(h.cwd, "tests")); h.write("tests/spec.txt", "fixture\n");
	const globalPath = join(h.agentDir, "extensions/pi-pair/config.json"), projectPath = join(h.cwd, ".pi/extensions/pi-pair/config.json"), before = readFileSync(globalPath, "utf8");
	h.state.script = [[call("a13-read", "read", { path: "tests/spec.txt" })]];
	const pending = h.session.prompt("Inspect the regression fixture"); await until(() => h.dialogText().includes("Allow?"));
	await new Promise((resolve) => setTimeout(resolve, ARM_MS + 30)); h.key(KEY.down); h.key(KEY.down); h.key(KEY.enter);
	await until(() => h.dialogText().includes("Save in:")); await new Promise((resolve) => setTimeout(resolve, ARM_MS + 30));
	const pattern = join(h.cwd, "tests", "*"); assert.ok(h.dialogText().includes(pattern));
	if (mode === "everywhere") { h.key("\x1b[Z"); h.key(KEY.right); h.dialogText(); h.key(KEY.tab); }
	if (mode === "escape") h.key(KEY.esc);
	else if (mode === "untrusted") {
		h.key(KEY.tab); h.key(KEY.tab); h.dialogText(); h.key(KEY.enter);
		assert.match(h.dialogText(), /Choose Everywhere explicitly/); assert.equal(readFileSync(globalPath, "utf8"), before); assert.equal(existsSync(projectPath), false);
		h.key(KEY.esc);
	} else {
		h.key(KEY.tab); if (mode === "cancel") h.key(KEY.tab);
		const review = h.dialogText(); assert.ok(review.includes(pattern)); assert.match(review, new RegExp(`Save rule · ${mode === "everywhere" ? "Everywhere" : "This project"}`)); h.key(KEY.enter);
	}
	await pending; await h.turn();
	if (mode === "project") {
		assert.equal(readFileSync(globalPath, "utf8"), before, "Tab then Save must not touch the global profile");
		assert.equal(JSON.parse(readFileSync(projectPath, "utf8")).permission.read[pattern], "allow"); assert.equal(h.result("a13-read").isError, false);
	} else if (mode === "everywhere") {
		assert.equal(JSON.parse(readFileSync(globalPath, "utf8")).permission.read[pattern], "allow"); assert.equal(existsSync(projectPath), false); assert.equal(h.result("a13-read").isError, false);
	} else { assert.equal(readFileSync(globalPath, "utf8"), before); assert.equal(existsSync(projectPath), false); assert.equal(h.result("a13-read").isError, true); }
	assert.equal(h.state.workingMessage, undefined); assert.deepEqual(h.errors, []);
});

for (const place of ["plan", "work"] as const) test(`${place} and native Pi show permission waiting throughout a queue, then restore model activity`, async (t) => {
	// Model-issued tools serialize; a context tool can make independent asks wait together.
	const h = await harness(t, { place, permissionConfig: { permission: { "*": "allow", read: "ask" }, askEdits: "rules", showDiffs: false }, extensions: [(pi) => {
		pi.registerTool({ name: "compress", label: "Parallel context", description: "Read independent fixture context", parameters: Type.Object({}),
			execute: async (_id, _params, signal, _update, ctx) => {
				const results = await Promise.all(["a.txt", "b.txt", "c.txt"].map((path) => ctx.executeTool("read", { path }, { signal })));
				return { content: [{ type: "text", text: "Context inspected." }], details: results.map((result) => result.isError) };
			} });
	}] });
	h.write("b.txt", "second\n"); h.write("c.txt", "third\n");
	const model = h.block("release"); t.after(model.release);
	h.state.script = [[{ type: "text", text: "No files changed or checks run." }, call("owned-read", "read", { path: "a.txt" })], [call("queued-context", "compress")], model.step];
	const pending = h.session.prompt("Read fixture context");
	await until(() => h.dialogText().includes("Allow?"));
	assert.ok(h.state.workingMessage!.includes(place === "plan" ? "Plan" : "Work"), h.state.workingMessage);
	assert.match(h.state.workingMessage!, /Waiting for your permission/); assert.match(h.nativeDock(), /Waiting for your permission/);
	assert.doesNotMatch(h.dialogText(), /No files changed or checks run/);
	await new Promise((resolve) => setTimeout(resolve, ARM_MS + 30)); h.key(KEY.enter);
	await until(() => h.dialogText().includes("1 of 3"), "three queued approvals");
	for (const [i, path] of ["a.txt", "b.txt", "c.txt"].entries()) {
		await until(() => h.dialogText().includes(path), path);
		assert.match(h.state.workingMessage!, /Waiting for your permission/);
		// Nested calls have no Pair Run; keep their actual Pi attribution rather than adopting a Work.
		assert.match(h.state.workingMessage!, /· Pi/);
		if (i < 2) assert.ok(h.state.workingMessage!.includes(`${3 - i} queued`));
		assert.match(h.nativeDock(), /Waiting for your permission/); assert.match(h.text(), /Waiting for your permission/);
		assert.doesNotMatch(h.dialogText(), /No files changed or checks run/);
		assert.equal(h.state.customOptions.at(-1)?.blocked?.kind, "permission");
		await new Promise((resolve) => setTimeout(resolve, ARM_MS + 30)); h.key(KEY.enter);
	}
	await model.entered; assert.equal(h.state.workingMessage, undefined); assert.doesNotMatch(h.nativeDock(), /Waiting for your permission/);
	model.release(); await pending; await h.turn(); assert.deepEqual(h.errors, []);
});

test("command effects merge by command without dropping unrelated declarations", () => {
	assert.deepEqual(mergeUnifiedConfigs({ commandEffects: { reader: { effects: "read" }, writer: { effects: "write" } } }, { commandEffects: { reader: { effects: [] } } }).commandEffects,
		{ reader: { effects: [] }, writer: { effects: "write" } });
});

test("all shell and path gates are evaluated: allowed prefix, nested deny, alias workdir and significant file spaces", async (t) => {
	const h = setup(t, { permission: { "*": "allow", bash: { "*": "allow", "rm *": "deny" }, path_write: { "*": "allow", "*/secret": "deny" } }, shellTools: { exec: { commandArgument: "cmd", workdirArgument: "dir" } } });
	const chain = await analyze(h.config, "bash", { command: 'echo "safe; text" && echo $(rm missing)' });
	assert.equal(chain.checks[0].result.state, "deny"); assert.ok(chain.parts.some((p) => p.text === "rm missing" && p.state === "deny"));
	const redirected = await analyze(h.config, "exec", { cmd: "printf x > secret", dir: h.cwd });
	assert.ok(redirected.checks.some((c) => c.surface === "path_write" && c.result.state === "deny"));
	const name = "file "; writeFileSync(join(h.cwd, name), "a");
	assert.equal((await analyze(h.config, "write", { path: name, content: "b" })).target, join(h.cwd, name));
});

test("ephemeral shell grants are exact: literal wildcard payload cannot authorize a different opaque program", async (t) => {
	const h = setup(t, { permission: { "*": "allow", bash: "ask" } });
	const command = "bash -c 'printf *'", normalizer = new PathNormalizer(pathFlavorForPlatform(process.platform), h.cwd);
	const rules = temporaryRules((await analyze(h.config, "bash", { command })).checks);
	assert.deepEqual(rules, [{ surface: "bash", pattern: command, exact: true, action: "allow", origin: "session", layer: "session" }]);
	const resolver = new PermissionResolver(new PermissionManager({ ...h.config.scopes() }), rules);
	const check = async (text: string) => resolveBashCommandCheck(text, (await BashProgram.parse(text, normalizer)).commands(), undefined, resolver);
	assert.equal((await check(command)).state, "allow"); assert.equal((await check("bash -c 'printf secret'")).state, "ask");
});

test("proposal uses Pi's multi-edit/BOM/CRLF behavior and final verification rejects changed bytes or symlink targets", async (t) => {
	const h = setup(t), path = join(h.cwd, "a.txt"); writeFileSync(path, "\uFEFFfirst\r\nsecond\r\n");
	const proposal = await propose(h.cwd, "edit", { path: "a.txt", edits: [{ oldText: "first\n", newText: "FIRST\n" }, { oldText: "second", newText: "SECOND" }] });
	assert.equal(proposal.after, "\uFEFFFIRST\r\nSECOND\r\n"); assert.equal(readFileSync(path, "utf8"), "\uFEFFfirst\r\nsecond\r\n");
	assert.throws(() => verifyProposal(proposal, path, "not approved"), /differs from the approved diff/);
	writeFileSync(path, "user's newer save"); assert.throws(() => verifyProposal(proposal), /changed since the displayed diff/);
	const other = join(h.root, "other"); writeFileSync(other, "other"); symlinkSync(other, join(h.cwd, "link"));
	const linked = await propose(h.cwd, "write", { path: "link", content: "new" });
	rmSync(join(h.cwd, "link")); symlinkSync(path, join(h.cwd, "link"));
	assert.throws(() => verifyProposal(linked), /resolved location changed|changed since the displayed diff/);
});

test("only read-only proposal snapshots accept native absolute paths; reviews remain project-relative", () => {
	const payload: Diff = { phase: "proposal", id: "11111111-1111-4111-8111-111111111111", request: 1, task: null, partial: false, files: [{ path: join(tmpdir(), "outside.txt"), before: "old", after: "new" }] };
	assert.equal(checkDiff(payload), payload); assert.ok(Value.Check(diffSchema, payload));
	const review = { ...payload, phase: "review" };
	assert.throws(() => checkDiff(review), /file path/); assert.equal(Value.Check(diffSchema, review), false);
});
