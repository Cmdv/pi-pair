import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import pkg from "../package.json" with { type: "json" };

const cli = fileURLToPath(new URL("cli.js", import.meta.resolve("@earendil-works/pi-coding-agent")));
const extension = fileURLToPath(new URL("./fixtures/offline-extension.ts", import.meta.url));

test("real Pi RPC starts and falls back without any model calls", async (t) => {
	for (const response of ["no-adapter", "valid", "invalid"] as const) {
		await t.test(response, { timeout: 20000 }, async (t) => {
			const cwd = mkdtempSync(join(tmpdir(), "pi-pair-rpc-"));
			const child = spawn(process.execPath, [
				cli, "--mode", "rpc", "--offline", "--no-session", "--no-extensions",
				"--no-skills", "--no-prompt-templates", "--no-themes", "--no-context-files",
				"--no-tools", "--no-approve", "--extension", extension,
			], {
				cwd,
				// No inherited credentials, settings, extensions or provider jobs.
				env: {
					PATH: process.env.PATH, HOME: cwd, PI_CODING_AGENT_DIR: join(cwd, "agent"), PI_TELEMETRY: "0",
					...(response === "no-adapter" ? {} : { PI_PAIR_EDITOR: "test" }),
				},
				stdio: ["pipe", "pipe", "pipe"],
			});
			const exited = new Promise<number | null>((resolve) => child.once("close", resolve));
			t.after(async () => {
				if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
				await exited;
				rmSync(cwd, { recursive: true, force: true });
			});
			let stderr = "";
			child.stderr.setEncoding("utf8").on("data", (text) => { stderr += text; });
			const events: any[] = [];
			const send = (record: object) => child.stdin.write(`${JSON.stringify(record)}\n`);
			const expectsWarning = !["no-adapter", "valid"].includes(response);
			let modeDone = false;
			let warned = false;
			let buffer = "";

			const finished = new Promise<void>((resolve, reject) => {
				child.once("error", reject);
				child.stdin.on("error", reject);
				child.once("close", (code) => {
					if (code === 0) resolve();
					else reject(new Error(`Pi exited with ${code}: ${stderr}`));
				});
				child.stdout.setEncoding("utf8").on("data", (text) => {
					buffer += text;
					try {
						let end: number;
						while ((end = buffer.indexOf("\n")) !== -1) {
							const event = JSON.parse(buffer.slice(0, end));
							buffer = buffer.slice(end + 1);
							events.push(event);
							// /pair opens Home; closing it ends the command.
							if (event.type === "extension_ui_request" && event.method === "select") send({ type: "extension_ui_response", id: event.id, cancelled: true });
							if (event.type === "extension_ui_request" && event.title === "pi-pair:v1:handshake") {
								assert.equal(event.method, "input");
								assert.deepEqual(JSON.parse(event.placeholder), { version: 1, coreVersion: pkg.version });
								assert.equal(event.timeout, 5000);
								send({
									type: "extension_ui_response",
									id: event.id,
									value: response === "invalid" ? "not JSON" : JSON.stringify({
										version: 1, editor: "any-editor", capabilities: ["annotate", "clear"],
									}),
								});
							}
							if (event.type === "response") {
								assert.equal(event.success, true, event.error);
								if (event.id === "commands") {
									assert.deepEqual(event.data.commands.filter((command: any) => command.name.startsWith("pair")).map((command: any) => command.name).sort(), ["pair", "pair:options"]);
									send({ id: "mode", type: "prompt", message: "/pair" });
								}
								if (event.id === "mode") modeDone = true;
							}
							if (event.type === "extension_ui_request" && event.notifyType === "warning") warned = true;
							if (modeDone && (!expectsWarning || warned)) child.stdin.end();
						}
					} catch (error) { reject(error); }
				});
			});
			send({ id: "commands", type: "get_commands" });
			await finished;
			assert.equal(modeDone, true);
			assert.equal(events.filter((event) => event.title === "pi-pair:v1:handshake").length, response === "no-adapter" ? 0 : 1);
			assert.equal(warned, expectsWarning);
			const warnings = events.filter((event) => event.notifyType === "warning");
			assert.equal(warnings.length, expectsWarning ? 1 : 0);
			if (expectsWarning) assert.match(warnings[0].message, /Editor connection failed/);
			assert.ok(events.some((event) => event.statusKey === "pair" && /^Pair · model writes$/.test(event.statusText ?? "")), "opening Pair shows its status");
			// Opening Pair shows Home and asks nothing else: no setup dialog, and the defaults apply.
			assert.deepEqual(events.filter((event) => event.method === "select" || event.method === "input" && !event.title.startsWith("pi-pair:v1:")).map((event) => event.title), ["Pair"]);
			assert.equal(events.some((event) => event.type === "agent_start" || event.type === "extension_error"), false);
		});
	}
});
