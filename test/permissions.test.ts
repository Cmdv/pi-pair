import assert from "node:assert/strict";
import { existsSync, readFileSync, mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { ExtensionAPI, ExtensionContext, ToolCallEvent } from "@earendil-works/pi-coding-agent";
import { defaultProfile, defaultSettings } from "../src/core/work/profile.ts";
import { WorkspaceStore } from "../src/core/storage/workspace-store.ts";
import { Permissions } from "../src/permissions/index.ts";
import { PAIR_TOOLS } from "../src/permissions/authority.ts";
import { Run } from "../src/app/requests/run.ts";
import { Shell } from "../src/app/session.ts";
import { BashProgram } from "../src/permissions/access-intent/bash/program.ts";
import { loadUnifiedConfig } from "../src/permissions/config/config-loader.ts";
import { PermissionConfig } from "../src/permissions/config/store.ts";
import { analyze } from "../src/permissions/analyze.ts";
import { PathNormalizer } from "../src/permissions/path/path-normalizer.ts";
import { pathFlavorForPlatform } from "../src/permissions/path/path-flavor.ts";
import { expandHomePath } from "../src/permissions/path/expand-home.ts";
import { mergeFlatPermissions } from "../src/permissions/policy/permission-merge.ts";
import { mergeScopesWithOrigins } from "../src/permissions/policy/scope-merge.ts";
import { normalizeFlatConfig } from "../src/permissions/policy/normalize.ts";
import { evaluateAnyValue, floorAllowsToAsk, rewriteAsksToYolo } from "../src/permissions/policy/rule.ts";
import { wildcardMatch } from "../src/permissions/policy/wildcard-matcher.ts";

const flavor = pathFlavorForPlatform(process.platform);
function directory(t: TestContext) {
	const root = mkdtempSync(join(tmpdir(), "pair-permissions-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	return root;
}

test("permission scopes preserve ordered overrides and expand explicit directions after bare path rules", () => {
	const merged = mergeFlatPermissions({ bash: { "*": "ask", "rm *": "deny" } }, { bash: { "*": "allow", "git push *": "ask" } });
	const bash = merged.bash; assert.ok(bash && typeof bash === "object");
	assert.deepEqual(Object.keys(bash), ["*", "rm *", "git push *"]);
	const { mergedPermission, origins } = mergeScopesWithOrigins([
		["global", { permission: { path: { "*": "ask", "src/*": "allow" }, bash } }],
		["project", { permission: { path_write: { "src/*": "deny" }, path: { "src/*": "allow" } } }],
	]);
	const rules = normalizeFlatConfig(mergedPermission);
	assert.equal(evaluateAnyValue("path_read", ["src/a.ts"], rules, flavor).rule.action, "allow");
	assert.equal(evaluateAnyValue("path_write", ["src/a.ts"], rules, flavor).rule.action, "deny");
	assert.equal(evaluateAnyValue("bash", ["rm a"], rules, flavor).rule.action, "deny");
	assert.equal(origins.get("path_write")?.get("src/*"), "project");
});

test("wildcards match whole commands, bare command arity, home paths and Windows path aliases", () => {
	assert.equal(wildcardMatch("git *", "git"), true);
	assert.equal(wildcardMatch("git *", "gitlab"), false);
	assert.equal(wildcardMatch("src/*", "src/deep/a.ts"), true);
	assert.equal(wildcardMatch("~/x/*", join(homedir(), "x/a")), true);
	assert.equal(expandHomePath("$HOMEDIR/x"), "$HOMEDIR/x");
	assert.equal(wildcardMatch("C:/Work/*", "c:\\work\\a.ts", { windowsSeparators: true, caseInsensitive: true }), true);
});

test("native file paths retain canonical aliases; infrastructure roots cannot bypass symlinks or explicit denies", async (t) => {
	const root = directory(t), cwd = join(root, "project"), secret = join(root, "secret.env");
	mkdirSync(cwd); writeFileSync(secret, "secret"); symlinkSync(secret, join(cwd, "alias"));
	const normalizer = new PathNormalizer(flavor, cwd), path = normalizer.forToolPath("read", "alias");
	const rules = normalizeFlatConfig({ path_read: { "*": "allow", "*secret.env": "deny" } });
	assert.equal(evaluateAnyValue("path_read", path.matchValues(), rules, flavor).rule.action, "deny");
	assert.equal(normalizer.isBoundaryOutsideWorkingDirectory(path.boundaryValue()), true);
	assert.ok(path.resolvedAlias());
	const infra = join(root, "infrastructure"); mkdirSync(infra); writeFileSync(join(infra, "help.txt"), "help"); symlinkSync(secret, join(infra, "alias"));
	const config = new PermissionConfig(join(root, "agent"), cwd, true);
	config.update("global", () => ({ permission: { read: "allow" }, piInfrastructureReadPaths: [infra] }));
	assert.equal((await analyze(config, "read", { path: join(infra, "help.txt") })).checks.find((check) => check.surface === "external_directory_read")?.result.state, "allow");
	assert.equal((await analyze(config, "read", { path: join(infra, "alias") })).checks.find((check) => check.surface === "external_directory_read")?.result.state, "ask");
	config.saveRule("global", "external_directory_read", "*", "deny");
	assert.equal((await analyze(config, "read", { path: join(infra, "help.txt") })).checks.find((check) => check.surface === "external_directory_read")?.result.state, "deny");
});

test("real bash AST splits chains without splitting quotes and includes command substitutions", async (t) => {
	const cwd = directory(t), normalizer = new PathNormalizer(flavor, cwd);
	const program = await BashProgram.parse("echo 'a;b' && ls .; echo $(rm build.tmp)", normalizer);
	const commands = program.commands();
	assert.ok(commands.some((unit) => unit.text === "echo 'a;b'"));
	assert.ok(commands.some((unit) => unit.text === "rm build.tmp" && unit.context === "command_substitution"));
	assert.equal(commands.some((unit) => unit.text === "b'"), false);
	const literal = await BashProgram.parse("cat <<'EOF'\n$(rm a)\nEOF", normalizer);
	assert.equal(literal.commands().some((unit) => unit.context === "command_substitution"), false);
	const config = new PermissionConfig(join(cwd, "agent"), cwd, true);
	config.update("global", () => ({ permission: { bash: "allow" }, shellTools: { execute_shell: { commandArgument: "script", workdirArgument: "dir" } } }));
	const aliased = await analyze(config, "execute_shell", { script: "printf hello", dir: cwd });
	assert.equal(aliased.checks[0].surface, "bash"); assert.equal(aliased.checks[0].result.state, "allow");
	await assert.rejects(analyze(config, "execute_shell", { script: "printf hello", dir: {} }), /invalid working directory/);
});

test("bash wrapper and partial-parse evidence survives the port for fail-closed gating", async (t) => {
	const normalizer = new PathNormalizer(flavor, directory(t));
	const wrapped = await BashProgram.parse("sudo rm x; timeout 5 git push; bash -c 'rm y'", normalizer);
	assert.ok(wrapped.commands().some((unit) => unit.wrapperKind === "indirection" && unit.executedUnit === "rm x" && !unit.floorExemption));
	assert.ok(wrapped.commands().some((unit) => unit.floorExemption === "execution-modifier" && unit.executedUnit === "git push"));
	assert.ok(wrapped.commands().some((unit) => unit.wrapperKind === "opaque-payload"));
	const broken = await BashProgram.parse("echo $(( > out.txt", normalizer);
	assert.ok(broken.commands().some((unit) => unit.parseUnresolved));
	assert.equal(broken.readsVerbatim(), false);
});

test("JSON comments, ask-by-default initialization, logging and conservative invalid Pair configs", async (t) => {
	const file = join(directory(t), "config.json");
	writeFileSync(file, '{ // comment\n "permission": { "bash": { "https://example.test/*": "deny" } } /* end */ }');
	assert.deepEqual(loadUnifiedConfig(file).config.permission, { bash: { "https://example.test/*": "deny" } });
	for (const text of ['{"permission":{"path_wrote":"deny"}}', '{"permission":{"bash":"allow",}}', '{"permission":{"bash":"alow"}}']) {
		writeFileSync(file, text); const loaded = loadUnifiedConfig(file);
		assert.deepEqual(loaded.config, {}); assert.ok(loaded.issues.length);
	}
	const root = directory(t), cwd = join(root, "project"); mkdirSync(cwd);
	const config = new PermissionConfig(join(root, "agent"), cwd, true);
	assert.equal(existsSync(config.path("global")), false);
	assert.equal((await analyze(config, "unknown_extension", {})).checks[0].result.state, "ask");
	config.initialize(); const initial = readFileSync(config.path("global"), "utf8"); config.initialize();
	assert.equal(readFileSync(config.path("global"), "utf8"), initial); assert.deepEqual(JSON.parse(initial), { permission: { "*": "ask" } });
	config.update("global", () => ({ permission: { "*": "allow" }, yoloMode: true, reviewLogFieldMaxWidth: 4 }));
	config.log("debug", { tool: "abc" }); assert.equal(existsSync(join(root, "agent/extensions/pi-pair/logs/pi-pair-debug.jsonl")), false);
	config.log("review", { tool: "abc", note: "abcdefgh" });
	const log = join(root, "agent/extensions/pi-pair/logs/pi-pair-review.jsonl"); assert.equal(JSON.parse(readFileSync(log, "utf8")).note, "abcd…");
	config.update("global", (value) => ({ ...value, permissionReviewLog: false, debugLog: true }));
	const before = readFileSync(log, "utf8"); config.log("review", { tool: "skip" }); assert.equal(readFileSync(log, "utf8"), before);
	config.log("debug", { tool: "abc" }); assert.ok(existsSync(join(root, "agent/extensions/pi-pair/logs/pi-pair-debug.jsonl")));
	mkdirSync(join(cwd, ".pi/extensions/pi-pair"), { recursive: true });
	for (const unsupported of [{ authorizerChain: ["judge"] }, { forwardingTimeoutMs: 1000 }, { unknownOption: true }]) {
		writeFileSync(config.path("project"), JSON.stringify(unsupported)); config.refresh();
		assert.ok(config.issues.length); assert.equal(config.options.yolo, "off");
		assert.equal((await analyze(config, "unknown_extension", {})).checks[0].result.state, "ask");
		assert.throws(() => config.setOptions("project", { yolo: "on" }), /invalid/);
	}
	const invalid = readFileSync(config.path("project"), "utf8"); config.initialize(); assert.equal(readFileSync(config.path("project"), "utf8"), invalid);
});

test("fail-closed floors, Yolo and path-bearing MCP tools preserve deny rules", async (t) => {
	const rules = normalizeFlatConfig({ bash: { "*": "allow", "rm *": "deny" } });
	const floored = floorAllowsToAsk(rules);
	assert.equal(evaluateAnyValue("bash", ["ls"], floored, flavor).rule.action, "ask");
	const yolo = rewriteAsksToYolo(floored);
	assert.equal(evaluateAnyValue("bash", ["ls"], yolo, flavor).rule.action, "allow");
	assert.equal(evaluateAnyValue("bash", ["rm x"], yolo, flavor).rule.action, "deny");
	const cwd = directory(t), config = new PermissionConfig(join(cwd, "agent"), cwd, true);
	config.update("global", () => ({ permission: { "*": "allow", mcp: "deny" } }));
	const mcp = await analyze(config, "mcp__docs__read", { path: "a.txt" });
	assert.equal(mcp.checks[0].surface, "mcp"); assert.equal(mcp.checks[0].result.state, "deny");
	config.update("global", () => ({ permission: { "*": "allow", mcp: "ask", path: "deny" } }));
	const gated = await analyze(config, "mcp__docs__read", { path: "a.txt" });
	assert.equal(gated.checks[0].result.state, "ask"); assert.equal(gated.checks[1].result.state, "deny");
});

test("an aborted Pi turn or Pair request blocks workflow tools without implying a user permission decision", async (t) => {
	const cwd = directory(t), shell = new Shell({} as ExtensionAPI); shell.active = shell.on = true;
	const permissions = new Permissions({} as ExtensionAPI, shell, join(cwd, "agent"));
	t.after(async () => { permissions.reset(); await shell.dispose(); });
	const ctx = { cwd, signal: AbortSignal.abort(), hasUI: false, isProjectTrusted: () => true,
		sessionManager: { getSessionId: () => "aborted-test" }, ui: { notify() {} } } as unknown as ExtensionContext;
	const run = new Run(1, "work", "Hand back", {}, defaultSettings());
	const event = (toolName: string) => ({ type: "tool_call", toolName, toolCallId: toolName, input: {} }) as ToolCallEvent;
	const stopped = await permissions.authorize(event("pair_report"), ctx, run);
	assert.match(stopped!.reason, /Pi turn stopped/); assert.doesNotMatch(stopped!.reason, /permission request was cancelled|user declined/i);
	assert.match((await permissions.authorize(event("read"), ctx, run))!.reason, /Pi turn stopped/);
	run.close();
	const active = { ...ctx, signal: new AbortController().signal } as ExtensionContext;
	assert.match((await permissions.authorize(event("pair_report"), active, run))!.reason, /Pair request ended or changed/);
	const pending = permissions.authorize(event("read"), active, new Run(2, "work", "Read", {}, defaultSettings()));
	permissions.reset(false);
	assert.match((await pending)!.reason, /permission gate was reset/, "a reset must identify the original aborted gate, not the replacement");
	const reviews = readFileSync(join(cwd, "agent/extensions/pi-pair/logs/pi-pair-review.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
	for (const [reason, source] of [["Pi turn stopped", "pi-turn"], ["Pair request ended", "pair-request"], ["permission gate was reset", "gate-reset"]]) {
		assert.deepEqual(reviews.findLast((row) => row.reason?.includes(reason))?.abortSources, [source]);
	}
	assert.equal(permissions.count, 0, "an already-aborted call never opens a permission prompt");
});

for (const action of ["ask", "deny"] as const) test(`Pair workflow tools bypass ${action} policy but not request authority; unknown pair_* tools stay gated`, async (t) => {
	const cwd = mkdtempSync(join(tmpdir(), "pair-workflow-")), storage = new WorkspaceStore(cwd), shell = new Shell({} as ExtensionAPI); shell.active = shell.on = true;
	const permissions = new Permissions({} as ExtensionAPI, shell, join(cwd, "agent"));
	t.after(async () => { permissions.reset(); await shell.dispose(); await storage.release(); rmSync(cwd, { recursive: true, force: true }); });
	storage.acquire(); const plan = (await storage.createPlan({ title: "Draft", goal: "Plan only" })).value;
	const work = (await storage.createWork({ title: "Learning", profile: { ...defaultProfile(), learning: { enabled: true, approach: "checked" } } })).value;
	await storage.setParticipation({ workId: work.id, revision: work.revision }, work.selectedContextId, true);
	const ctx = { cwd, hasUI: false, isProjectTrusted: () => true, sessionManager: { getSessionId: () => "workflow-test" }, ui: { notify() {} } } as unknown as ExtensionContext;
	permissions.config(ctx).update("global", () => ({ permission: { "*": action } }));
	const event = (toolName: string, toolCallId = toolName) => ({ type: "tool_call", toolName, toolCallId, input: {} }) as ToolCallEvent;
	for (const tool of PAIR_TOOLS.filter((tool) => tool !== "pair_add_tasks")) {
		const planning = tool === "pair_plan_write" || tool === "pair_plan_reorder" || tool === "pair_read_task", teaching = tool === "pair_lesson" || tool === "pair_card";
		shell.subject = planning ? plan.id : work.id;
		const home = planning ? { key: "plan", label: "Plan", place: "plan" as const } : teaching ? { key: "learn", label: "Learning", place: "learn" as const } : { key: "work", label: "Work", place: "work" as const };
		const route = tool === "pair_route";
		// These are already authorized requests, not the fresh learning prompt that first asks for a route.
		const captured = !planning && !route ? shell.runtime(cwd).capture({ owner: { kind: "work", workId: work.id }, operation: teaching ? "teach" : "implement" }) : undefined;
		const run = await shell.newRun(cwd, "An authorized request", home, planning ? "plan" : teaching || route ? "guide" : "work", { subject: shell.subject, ...(route ? { route: true as const } : {}), ...(tool === "pair_plan_reorder" ? { step: "reorder" as const } : {}) }, captured);
		assert.equal(await permissions.authorize(event(tool), ctx, run), undefined, tool);
		assert.equal(permissions.requireRun(cwd, tool, tool), run, "the auto-allow receipt keeps its originating request");
		permissions.release(tool); run.close();
	}
	const planning = new Run(2, "plan", "Discuss it", { step: "discuss" }, defaultSettings());
	assert.match((await permissions.authorize(event("pair_untrusted_extension"), ctx, planning))!.reason, /Unknown extension effects/);
	assert.ok((await permissions.authorize(event("pair_plan_write", "missing"), ctx))?.block);
	const implementation = new Run(3, "work", "Implement it", {}, defaultSettings());
	assert.match((await permissions.authorize(event("pair_add_tasks", "not-explicit"), ctx, implementation))!.reason, /explicit addition request/);
	assert.match((await permissions.authorize(event("pair_plan_write", "wrong-purpose"), ctx, implementation))!.reason, /not available/);
	planning.close(); assert.ok((await permissions.authorize(event("pair_plan_write", "ended"), ctx, planning))?.block);
	assert.equal(permissions.count, 0);

	// Planning commands reach ordinary policy instead of a blanket implementation-only refusal.
	shell.subject = plan.id;
	const research = await shell.newRun(cwd, "Read the issue", { key: "plan", label: "Plan", place: "plan" }, "plan", { subject: plan.id, step: "outline" });
	const input = { command: "gh issue view 2099 --repo IntersectMBO/cardano-db-sync --comments", timeout: null };
	const command = (id: string) => ({ ...event("bash", id), input });
	assert.match((await permissions.authorize(command("policy-command"), ctx, research))!.reason,
		action === "ask" ? /Permission requires an interactive decision/ : /Permission denied: bash/);
	permissions.config(ctx).saveRule("global", "bash", "*", "allow");
	assert.equal(await permissions.authorize(command("allowed-command"), ctx, research), undefined);
	assert.equal(permissions.assertCall("allowed-command", "bash", input).aborted, false);
	assert.throws(() => permissions.assertCall("allowed-command", "bash", { command: "gh issue close 2099" }), /different input/);
	const discussion = new Run(4, "plan", "Refine outline and brief", { step: "discuss" }, defaultSettings());
	assert.equal(await permissions.authorize(command("discussion-command"), ctx, discussion), undefined);
	const check = Object.assign(new Run(5, "feedback", "Check saved code", {}, defaultSettings()), { codeCheck: {} });
	assert.match((await permissions.authorize(command("check-command"), ctx, check))!.reason, /supplied saved snapshots/);
	research.close(); assert.throws(() => permissions.assertCall("allowed-command", "bash", input));
});
