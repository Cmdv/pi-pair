import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

if (process.argv.slice(2).some((arg) => arg !== "--vsix")) throw new Error("Usage: node test/run.mjs [--vsix]");
const executable = process.env.VSCODE_EXECUTABLE;
if (!executable) throw new Error("Set VSCODE_EXECUTABLE to your local VS Code application executable (not the CLI wrapper).");
const directory = mkdtempSync(join(tmpdir(), "pair-vscode-smoke-"));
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
	// Exercise native source/diff presentation without a real agent or credentials.
	const script = join(bin, "fixture.cjs");
	writeFileSync(script, 'if (process.argv.includes("--version")) console.log("1.3.0"); else setInterval(() => {}, 1000);');
	writeFileSync(join(bin, process.platform === "win32" ? "pi.cmd" : "pi"), process.platform === "win32"
		? `@"${process.execPath}" "${script}" %*\r\n`
		: `#!/bin/sh\nexec ${quote(process.execPath)} ${quote(script)} "$@"\n`, { mode: 0o755 });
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
		`--extensionTestsPath=${fileURLToPath(new URL("smoke.cjs", import.meta.url))}`, workspace,
	], { env, stdio: "inherit", timeout: 90000 });
	if (result.error) throw result.error;
	if (result.status !== 0) throw new Error(`VS Code smoke failed: ${result.status ?? result.signal}`);
	console.log("Native host smoke passed:", JSON.parse(readFileSync(resultFile, "utf8")));
} finally {
	rmSync(directory, { recursive: true, force: true });
}
