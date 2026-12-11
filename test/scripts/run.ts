import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { selectSuites } from "./suites.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const files = readdirSync(new URL("../", import.meta.url)).filter(file => file.endsWith(".test.ts")).sort();
const args = process.argv.slice(2), list = args[0] === "--list";
const name = args[0] && !args[0].startsWith("--") ? args.shift() ?? "all" : "all";
try {
	const selected = selectSuites(files, name === "all" ? undefined : [name]);
	if (list) {
		for (const suite of selected) console.log(`${suite.name}: ${suite.files.length} files`);
	} else {
		for (const suite of selected) {
			console.log(`\n=== ${suite.name} (${suite.files.length} files, at most 2 workers) ===\n`);
			const result = spawnSync(process.execPath, ["--test", "--test-concurrency=2", ...args, ...suite.files.map(file => `test/${file}`)], { cwd: root, stdio: "inherit" });
			if (result.error) throw result.error;
			if (result.status !== 0) { process.exitCode = result.status ?? 1; break; }
		}
	}
} catch (error) {
	console.error(error instanceof Error ? error.message : String(error));
	process.exitCode = 1;
}
