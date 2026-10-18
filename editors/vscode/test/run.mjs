import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const executable = process.env.VSCODE_EXECUTABLE;
if (!executable) throw new Error("Set VSCODE_EXECUTABLE to your local VS Code application executable (not the CLI wrapper).");
const directory = mkdtempSync(join(tmpdir(), "pair-vscode-smoke-"));
try {
	const workspace = join(directory, "workspace");
	mkdirSync(workspace);
	const user = join(directory, "user");
	mkdirSync(join(user, "User"), { recursive: true });
	writeFileSync(join(user, "User", "settings.json"), JSON.stringify({ "telemetry.telemetryLevel": "off", "update.mode": "none", "workbench.startupEditor": "none" }));
	const resultFile = join(directory, "result.json");
	const root = fileURLToPath(new URL("..", import.meta.url));
	const extensions = join(directory, "extensions");
	const installed = process.argv.includes("--vsix");
	let extensionPath = root;
	const env = { ...process.env, PI_PAIR_SMOKE_RESULT: resultFile }; delete env.ELECTRON_RUN_AS_NODE;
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
		"--user-data-dir", user, "--extensions-dir", extensions, "--disable-workspace-trust", "--skip-welcome",
		...(installed ? [] : ["--disable-extensions"]),
		`--extensionDevelopmentPath=${extensionPath}`,
		`--extensionTestsPath=${fileURLToPath(new URL("smoke.cjs", import.meta.url))}`, workspace,
	], { env, stdio: "inherit", timeout: 90000 });
	if (result.error) throw result.error;
	if (result.status !== 0) throw new Error(`VS Code smoke failed: ${result.status ?? result.signal}`);
	console.log("Native host smoke passed:", JSON.parse(readFileSync(resultFile, "utf8")));
} finally { rmSync(directory, { recursive: true, force: true }); }
