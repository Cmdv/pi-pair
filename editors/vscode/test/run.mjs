import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const executable = process.env.VSCODE_EXECUTABLE;
if (!executable) throw new Error("Set VSCODE_EXECUTABLE to your local VS Code application executable (not the CLI wrapper).");
const directory = mkdtempSync(join(tmpdir(), "pair-vscode-smoke-"));
const permission = process.argv.includes("--permission");
let passed = false;
try {
	const workspace = join(directory, "workspace");
	mkdirSync(workspace);
	const user = join(directory, "user");
	mkdirSync(join(user, "User"), { recursive: true });
	writeFileSync(join(user, "User", "settings.json"), JSON.stringify({ "telemetry.telemetryLevel": "off", "update.mode": "none", "workbench.startupEditor": "none", "window.newWindowDimensions": "maximized", "window.zoomLevel": -1, "terminal.integrated.macOptionIsMeta": true }));
	const resultFile = join(directory, "result.json");
	const root = fileURLToPath(new URL("..", import.meta.url));
	const extensions = join(directory, "extensions");
	const installed = process.argv.includes("--vsix");
	let extensionPath = root;
	const env = { ...process.env, PI_PAIR_SMOKE_RESULT: resultFile, PI_PAIR_SMOKE_USER: user }; delete env.ELECTRON_RUN_AS_NODE;
	const bin = join(directory, "bin"); mkdirSync(bin);
	env.PI_PAIR_SMOKE_BIN = bin;
	const quote = (text) => `'${text.replaceAll("'", "'\\''")}'`;
	if (permission) {
		if (process.platform !== "darwin") throw new Error("The real-terminal permission acceptance runner currently targets macOS only.");
		const project = fileURLToPath(new URL("../../..", import.meta.url));
		const { loadSpec } = await import(join(project, "src/proposals.ts"));
		const { emptyState, stateFile, writeState } = await import(join(project, "src/state.ts"));
		// The installed, unpatched optional package; previews attach through its public authorizer seam.
		const permissions = join(project, "node_modules/@gotgenes/pi-permission-system");
		const spec = join(workspace, ".pi/pi-pair/specs/flow.md"); mkdirSync(dirname(spec), { recursive: true });
		writeFileSync(spec, "# Flow\n\n## Goal\nCheck native permission previews.\n\n## 1: Preview\n### Task\nReview the proposed change.\n### Done when\nChecked in the native editor.\n");
		writeState(stateFile(spec), { ...emptyState(), specAgreed: true,
			profile: { driver: "model", assistance: "solution", checkpoint: "after_slice", learning: "off", testing: "on_request" },
			tasks: { "1": { agreedHash: loadSpec(spec).parsed.tasks[0].hash, completedHash: null } } });
		writeFileSync(join(workspace, "a.txt"), "before\n");
		env.PI_PAIR_ACCEPTANCE_LOGS = join(directory, "observations"); mkdirSync(env.PI_PAIR_ACCEPTANCE_LOGS);
		for (const mode of ["ask", "allow", "yolo", "none"]) {
			const agent = join(directory, `agent-${mode}`); mkdirSync(join(agent, "extensions/pi-permission-system"), { recursive: true });
			writeFileSync(join(agent, "settings.json"), JSON.stringify({ quietStartup: true, compaction: { enabled: false }, retry: { enabled: false } }));
			writeFileSync(join(agent, "extensions/pi-permission-system/config.json"), JSON.stringify({ doublePressToConfirm: false, permissionReviewLog: false,
				yoloMode: mode === "yolo", authorizerChain: ["pi-pair"], permission: { "*": "allow", path_read: "allow", path_write: "allow",
					edit: mode === "allow" ? "allow" : "ask", write: mode === "allow" ? "allow" : "ask" } }));
		}
		const cli = join(project, "node_modules/@earendil-works/pi-coding-agent/dist/cli.js");
		const fixture = join(project, "test/fixtures/permission-tui.ts");
		const args = [cli, "--offline", "--no-session", "--no-extensions", "--no-skills", "--no-prompt-templates", "--no-themes", "--no-context-files", "--no-mcp", "--approve", "--thinking", "off", "--model", "pair-fixture/fixture", "-e", fixture];
		writeFileSync(join(bin, "pi"), `#!/bin/sh
mode="\${PI_PAIR_ACCEPTANCE_MODE:-ask}"
case "$mode" in ask|allow|yolo|none) ;; *) exit 2 ;; esac
unset PI_SESSION_FILE PI_SESSION_ID PI_MODEL PI_PROVIDER PI_REASONING_LEVEL PI_PAIR_EDITOR PI_MANAGED_INSTALL_ROOT PI_SUBAGENT_PARENT_SESSION
export PI_CODING_AGENT_DIR=${quote(join(directory, "agent-"))}"$mode"
export PI_PAIR_ACCEPTANCE_MODE="$mode"
if [ "\${1-}" = --version ]; then exec ${quote(process.execPath)} ${quote(cli)} --version; fi
if [ "$mode" = none ]; then exec ${quote(process.execPath)} ${args.map(quote).join(" ")}; fi
exec ${quote(process.execPath)} ${args.map(quote).join(" ")} -e ${quote(permissions)}
`, { mode: 0o755 });
	} else {
		// Existing host checks use a terminal process, but no real agent or credentials.
		const script = join(bin, "fixture.cjs");
		writeFileSync(script, 'if (process.argv.includes("--version")) console.log("0.87.1"); else setInterval(() => {}, 1000);');
		writeFileSync(join(bin, process.platform === "win32" ? "pi.cmd" : "pi"), process.platform === "win32"
			? `@"${process.execPath}" "${script}" %*\r\n`
			: `#!/bin/sh\nexec ${quote(process.execPath)} ${quote(script)} "$@"\n`, { mode: 0o755 });
	}
	const pathKey = Object.keys(env).find((key) => key.toUpperCase() === "PATH") ?? "PATH";
	env[pathKey] = `${bin}${delimiter}${env[pathKey] ?? ""}`;
	if (installed) {
		const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
		const cli = join(dirname(executable), process.platform === "darwin" ? "../Resources/app/out/cli.js" : "resources/app/out/cli.js");
		const install = spawnSync(executable, [cli, "--user-data-dir", user, "--extensions-dir", extensions,
			"--install-extension", join(root, `${manifest.name}-${manifest.version}.vsix`), "--force"],
		{ env: { ...env, ELECTRON_RUN_AS_NODE: "1" }, stdio: "inherit", timeout: 90000 });
		if (install.error) throw install.error;
		if (install.status !== 0) throw new Error(`VSIX installation failed: ${install.status ?? install.signal}`);
		env.PI_PAIR_SMOKE_EXTENSIONS = extensions;
		extensionPath = join(extensions, `${manifest.publisher}.${manifest.name}-${manifest.version}`);
	}
	const result = spawnSync(executable, [
		"--user-data-dir", user, "--extensions-dir", extensions, "--disable-workspace-trust", "--skip-welcome", "--remote-debugging-port=0", "--remote-debugging-address=127.0.0.1",
		...(installed ? [] : ["--disable-extensions"]),
		`--extensionDevelopmentPath=${extensionPath}`,
		`--extensionTestsPath=${fileURLToPath(new URL(permission ? "permission.cjs" : process.argv.includes("--placement") ? "placement.cjs" : process.argv.includes("--navigation") ? "navigation.cjs" : "smoke.cjs", import.meta.url))}`, workspace,
	], { env, stdio: "inherit", timeout: permission ? 180000 : 90000 });
	if (result.error) throw result.error;
	if (result.status !== 0) throw new Error(`VS Code smoke failed: ${result.status ?? result.signal}`);
	const report = JSON.parse(readFileSync(resultFile, "utf8"));
	console.log(permission ? "Native permission acceptance results:" : "Native host smoke passed:", report);
	if (permission && !report.acceptancePassed) throw new Error("Native permission acceptance has unresolved gaps; see the retained result.json.");
	passed = true;
} finally {
	if (permission && !passed) console.error("Failed permission acceptance sandbox retained:", directory);
	else rmSync(directory, { recursive: true, force: true });
}
