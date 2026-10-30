import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("cli.js", import.meta.resolve("@earendil-works/pi-coding-agent")));
const extension = fileURLToPath(new URL("./fixtures/offline-extension.ts", import.meta.url));

test("ordinary Pi RPC ignores the retired editor environment and does not call a model", { timeout: 20000 }, async (t) => {
	const cwd = mkdtempSync(join(tmpdir(), "pair-rpc-"));
	const child = spawn(process.execPath, [cli, "--mode", "rpc", "--offline", "--no-session", "--no-extensions", "--no-skills",
		"--no-prompt-templates", "--no-themes", "--no-context-files", "--no-tools", "--no-approve", "--extension", extension], {
		cwd, env: { PATH: process.env.PATH, HOME: cwd, PI_CODING_AGENT_DIR: join(cwd, "agent"), PI_TELEMETRY: "0", PI_PAIR_EDITOR: "retired" },
		stdio: ["pipe", "pipe", "pipe"],
	});
	const exit = new Promise<number | null>((resolve) => child.once("close", resolve));
	t.after(async () => { if (child.exitCode === null) child.kill("SIGKILL"); await exit; rmSync(cwd, { recursive: true, force: true }); });
	let stderr = "", buffer = "";
	child.stderr.setEncoding("utf8").on("data", (text) => { stderr += text; });
	const events: any[] = [];
	const finished = new Promise<void>((resolve, reject) => {
		child.once("error", reject); child.stdin.on("error", reject);
		child.once("close", (code) => code === 0 ? resolve() : reject(new Error(stderr)));
		child.stdout.setEncoding("utf8").on("data", (text) => {
			buffer += text;
			try {
				let end: number;
				while ((end = buffer.indexOf("\n")) !== -1) {
					const event = JSON.parse(buffer.slice(0, end)); buffer = buffer.slice(end + 1); events.push(event);
					if (event.type === "response" && event.id === "mode") { assert.equal(event.success, true); child.stdin.end(); }
				}
			} catch (error) { reject(error); }
		});
	});
	child.stdin.write(`${JSON.stringify({ id: "mode", type: "prompt", message: "/pair:start" })}\n`); await finished;
	assert.ok(events.some((event) => event.method === "notify" && /terminal UI/.test(event.message ?? "")));
	assert.equal(events.some((event) => event.type === "agent_start" || event.type === "extension_error" || event.method === "input" || event.method === "select"), false);
});
