import { execFile } from "node:child_process";
import { statSync } from "node:fs";
import { delimiter, isAbsolute, join, win32 } from "node:path";

export const INSTALL_GUIDE = "https://pi.dev/docs/latest/quickstart";
const BRIDGE_ENV = new Set(["PI_PAIR_EDITOR", "PI_PAIR_BRIDGE_ENDPOINT", "PI_PAIR_BRIDGE_TOKEN"]);

/** Probe and terminal share an explicit environment, not two different shell startup environments. */
export function launchEnvironment(): NodeJS.ProcessEnv {
	const env = Object.fromEntries(Object.entries(process.env).filter(([key, value]) => value !== undefined && !BRIDGE_ENV.has(key.toUpperCase())));
	// strictEnv skips VS Code's normal terminal hints. Identify this terminal, not
	// the extension host (or the outer terminal that launched the editor).
	return { ...env, TERM_PROGRAM: "vscode", COLORTERM: "truecolor" };
}

export function findPi(env: NodeJS.ProcessEnv): string | undefined {
	const path = Object.entries(env).find(([key]) => process.platform === "win32" ? key.toUpperCase() === "PATH" : key === "PATH")?.[1];
	const names = process.platform === "win32" ? ["pi.exe", "pi.com", "pi.cmd", "pi.bat"] : ["pi"];
	for (const directory of (path ?? "").split(delimiter)) {
		// Do not discover an executable from cwd or another relative PATH entry.
		if (!isAbsolute(directory)) continue;
		for (const name of names) {
			const file = join(directory, name);
			try { if (statSync(file).isFile()) return file; } catch { /* Try the next PATH entry. */ }
		}
	}
	return undefined;
}

/** npm's Windows shim needs cmd; no user-supplied arguments or shell command are accepted. */
export function piInvocation(executable: string, env: NodeJS.ProcessEnv, version = false, platform = process.platform) {
	if (!(platform === "win32" ? win32 : { isAbsolute }).isAbsolute(executable) || /[\x00-\x1f\x7f]/.test(executable)) {
		throw new Error("Choose an absolute Pi executable path, without arguments or control characters.");
	}
	if (platform === "win32" && /\.(cmd|bat)$/i.test(executable)) {
		// Percent expansion occurs even inside cmd quotes; refuse it rather than execute a different path.
		if (/[%"]/.test(executable)) throw new Error("A Windows Pi shim path cannot contain % or double quotes; choose an installation at another path.");
		const shell = Object.entries(env).find(([key]) => key.toUpperCase() === "COMSPEC")?.[1];
		if (!shell || !win32.isAbsolute(shell)) throw new Error("Windows cmd.exe (ComSpec) is unavailable; check the VS Code environment.");
		return { file: shell, args: ["/d", "/v:off", "/s", "/c", `""${executable}" ${version ? "--version" : "--pair"}"`], windowsVerbatimArguments: true };
	}
	return { file: executable, args: [version ? "--version" : "--pair"], windowsVerbatimArguments: false };
}

export async function probePi(executable: string, cwd: string, env: NodeJS.ProcessEnv): Promise<string> {
	const command = piInvocation(executable, env, true);
	try {
		if (!statSync(executable).isFile()) throw new Error("Not a file.");
	} catch {
		throw new Error(`Pi executable not found or inaccessible: ${executable}. Select an installed Pi executable.`);
	}
	return new Promise((resolve, reject) => {
		execFile(command.file, command.args, {
			cwd, env, encoding: "utf8", windowsHide: true, windowsVerbatimArguments: command.windowsVerbatimArguments,
			timeout: 5000, killSignal: "SIGKILL", maxBuffer: 16 * 1024,
		}, (error, stdout) => {
			if (error) {
				const reason = error.killed ? "timed out or exceeded the output limit" : `failed (${error.code ?? "execution error"})`;
				reject(new Error(`Pi/interpreter execution ${reason}: ${executable}. Check Pi, its Node.js interpreter and PATH in the VS Code environment, then Retry.`));
				return;
			}
			const version = stdout.trim();
			if (!/^\d+\.\d+\.\d+(?:-[\da-z.-]+)?(?:\+[\da-z.-]+)?$/i.test(version)) {
				reject(new Error(`Pi --version did not return a version: ${executable}. Select the Pi CLI executable, not another program.`));
				return;
			}
			resolve(version);
		});
	});
}
