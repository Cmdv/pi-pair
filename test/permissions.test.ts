import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { BashProgram } from "../src/permissions/access-intent/bash/program.ts";
import { loadUnifiedConfig } from "../src/permissions/config/config-loader.ts";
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

test("native file paths retain canonical aliases so symlinks cannot bypass a later sensitive-path deny", (t) => {
	const root = directory(t), cwd = join(root, "project"), secret = join(root, "secret.env");
	mkdirSync(cwd); writeFileSync(secret, "secret"); symlinkSync(secret, join(cwd, "alias"));
	const normalizer = new PathNormalizer(flavor, cwd), path = normalizer.forToolPath("read", "alias");
	const rules = normalizeFlatConfig({ path_read: { "*": "allow", "*secret.env": "deny" } });
	assert.equal(evaluateAnyValue("path_read", path.matchValues(), rules, flavor).rule.action, "deny");
	assert.equal(normalizer.isBoundaryOutsideWorkingDirectory(path.boundaryValue()), true);
	assert.ok(path.resolvedAlias());
});

test("real bash AST splits chains without splitting quotes and includes command substitutions", async (t) => {
	const normalizer = new PathNormalizer(flavor, directory(t));
	const program = await BashProgram.parse("echo 'a;b' && ls .; echo $(rm build.tmp)", normalizer);
	const commands = program.commands();
	assert.ok(commands.some((unit) => unit.text === "echo 'a;b'"));
	assert.ok(commands.some((unit) => unit.text === "rm build.tmp" && unit.context === "command_substitution"));
	assert.equal(commands.some((unit) => unit.text === "b'"), false);
	const literal = await BashProgram.parse("cat <<'EOF'\n$(rm a)\nEOF", normalizer);
	assert.equal(literal.commands().some((unit) => unit.context === "command_substitution"), false);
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

test("JSON comments load without changing strings; malformed or mistyped policy rejects the whole scope", (t) => {
	const file = join(directory(t), "config.json");
	writeFileSync(file, '{ // comment\n "permission": { "bash": { "https://example.test/*": "deny" } } /* end */ }');
	assert.deepEqual(loadUnifiedConfig(file).config.permission, { bash: { "https://example.test/*": "deny" } });
	for (const text of ['{"permission":{"path_wrote":"deny"}}', '{"permission":{"bash":"allow",}}', '{"permission":{"bash":"alow"}}']) {
		writeFileSync(file, text); const loaded = loadUnifiedConfig(file);
		assert.deepEqual(loaded.config, {}); assert.ok(loaded.issues.length);
	}
});

test("fail-closed floors and Yolo preserve deny rules", () => {
	const rules = normalizeFlatConfig({ bash: { "*": "allow", "rm *": "deny" } });
	const floored = floorAllowsToAsk(rules);
	assert.equal(evaluateAnyValue("bash", ["ls"], floored, flavor).rule.action, "ask");
	const yolo = rewriteAsksToYolo(floored);
	assert.equal(evaluateAnyValue("bash", ["ls"], yolo, flavor).rule.action, "allow");
	assert.equal(evaluateAnyValue("bash", ["rm x"], yolo, flavor).rule.action, "deny");
});
