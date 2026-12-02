import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { connectBridge } from "../protocol/bridge.ts";

const emacs = process.env.EMACS ?? "emacs";
const addon = fileURLToPath(new URL("../editors/emacs/", import.meta.url));
const fixture = fileURLToPath(new URL("./emacs-bridge.el", import.meta.url));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function hasEmacs() {
	const match = spawnSync(emacs, ["--version"], { encoding: "utf8" }).stdout?.match(/Emacs (\d+)\.(\d+)/);
	return process.platform !== "win32" && !!match && (+match[1] > 29 || +match[1] === 29 && +match[2] >= 1);
}

test("Emacs straight-style loading, review ownership, first-launch setup, navigation-only leader and terminal switching", (t) => {
	if (!hasEmacs()) { t.skip("requires Emacs 29.1+ on macOS/Linux"); return; }
	// Older straight.el recipes link only the top-level Lisp files, not vendor/.
	const build = realpathSync.native(mkdtempSync(join(tmpdir(), "pair-emacs-build-")));
	t.after(() => rmSync(build, { recursive: true, force: true }));
	for (const file of ["pi-pair-terminal.el", "pi-pair-bridge.el", "pi-pair-code.el", "pi-review.el"]) {
		symlinkSync(join(addon, file), join(build, file));
	}
	const result = spawnSync(emacs, ["-Q", "--batch", "-L", build,
		"-l", fileURLToPath(new URL("./emacs-review.el", import.meta.url)),
		"-l", fileURLToPath(new URL("./emacs-review-bridge.el", import.meta.url)),
		"-l", fileURLToPath(new URL("./emacs-bridge-filter.el", import.meta.url)),
		"-l", fileURLToPath(new URL("./emacs-focus.el", import.meta.url)),
		"-l", fileURLToPath(new URL("./emacs-setup.el", import.meta.url)),
		"-l", fileURLToPath(new URL("./emacs-window.el", import.meta.url)),
		"-f", "ert-run-tests-batch-and-exit"], { encoding: "utf8", timeout: 15000 });
	assert.equal(result.status, 0, result.stdout + result.stderr);
});

test("standalone Emacs bridge: launch argv, authentication, dirty aliases, source focus and read-only snapshots", { timeout: 20000 }, async (t) => {
	for (const file of ["pi-pair-terminal.el", "pi-pair-bridge.el", "pi-pair-code.el", "pi-review.el"]) assert.ok(existsSync(join(addon, file)), file);
	if (!hasEmacs()) { t.skip("requires Emacs 29.1+ on macOS/Linux"); return; }
	const cwd = realpathSync.native(mkdtempSync(join(tmpdir(), "pair-emacs-")));
	const outside = realpathSync.native(mkdtempSync(join(tmpdir(), "pair-outside-")));
	writeFileSync(join(cwd, "clean.txt"), "old\n");
	writeFileSync(join(cwd, "code.txt"), "one\ntwo\n"); symlinkSync("code.txt", join(cwd, "alias.txt"));
	const child = spawn(emacs, ["-Q", "--batch", "-L", addon, "-l", fixture], { env: { ...process.env, PAIR_TEST_ROOT: cwd }, stdio: ["ignore", "pipe", "pipe"] });
	const exit = new Promise<number | null>((resolve) => child.once("close", resolve));
	let output = "";
	child.stdout.on("data", (chunk) => { output += chunk; }); child.stderr.on("data", (chunk) => { output += chunk; });
	t.after(async () => {
		writeFileSync(join(cwd, "done"), "");
		await Promise.race([exit, sleep(1000)]);
		if (child.exitCode === null) child.kill("SIGKILL"); await exit;
		rmSync(cwd, { recursive: true, force: true }); rmSync(outside, { recursive: true, force: true });
	});
	const json = (file: string) => { try { return JSON.parse(readFileSync(join(cwd, file), "utf8")); } catch { return undefined; } };
	const until = async (check: () => unknown) => {
		for (let i = 0; i < 500; i++) { if (check()) return; if (child.exitCode !== null) assert.fail(output); await sleep(10); }
		assert.fail(`Emacs did not settle: ${output}\n${JSON.stringify(json("state.json"))}`);
	};
	await until(() => json("ready.json"));
	const config = { ...json("ready.json"), root: cwd };
	let disconnected = false;
	const first = await connectBridge({ ...config, onDisconnect: () => { disconnected = true; } }); t.after(() => first.dispose());
	assert.equal((await first.send("handshake", { version: 2, coreVersion: "unsupported" }) as any).ok, false);
	assert.deepEqual(await first.send("pair_focus", { navigation: true }), { ok: false, error: "Handshake required" });
	const hello = await first.send("handshake", { version: 1, coreVersion: "test" }) as any;
	assert.equal(hello.version, 1);
	assert.deepEqual(hello.capabilities, ["buffer_state", "open", "open_location", "show", "clear", "diff", "diff_close", "pair_focus", "project_prepare", "project_cancel"]);
	assert.equal(hello.editor, "emacs");
	assert.deepEqual(await first.send("pair_focus", { navigation: true }), { ok: true });
	await until(() => json("state.json")?.navigation === true);
	for (const args of [{}, { navigation: "yes" }, { navigation: null }, { navigation: true, extra: 1 }]) {
		assert.equal((await first.send("pair_focus", args) as any).ok, false);
	}
	assert.deepEqual(await first.send("pair_focus", { navigation: false }), { ok: true });
	await until(() => json("state.json")?.navigation === false);
	const state = await first.send("buffer_state", { paths: ["code.txt", "alias.txt", join(cwd, "code.txt")] }) as any;
	assert.deepEqual(state.buffers.map((buffer: any) => [buffer.open, buffer.modified]), [[true, true], [true, true], [true, true]]);
	assert.deepEqual(await first.send("show", { ranges: [{ path: "code.txt", start_line: 2, end_line: 3 }] }), { ok: true });
	await until(() => json("state.json")?.overlays === 1);
	for (const args of [{ ids: ["unknown"] }, { ids: ["duplicate", "duplicate"] }, { all: false }, { all: true, ids: [] }]) {
		assert.equal((await first.send("clear", args) as any).ok, false);
	}
	assert.deepEqual(await first.send("clear", { all: true }), { ok: true });
	await until(() => json("state.json")?.overlays === 0);
	assert.deepEqual(await first.send("show", { ranges: [{ path: "code.txt", start_line: 2, end_line: 3 }] }), { ok: true });
	await until(() => json("state.json")?.overlays === 1);
	assert.equal((await first.send("show", { ranges: [{ path: "../escape", start_line: 1, end_line: 1 }] }) as any).ok, false);
	const id = randomUUID(), file = join(outside, "external.txt");
	const diff = { phase: "proposal", id, request: 1, task: "Task 4", partial: false, files: [{ path: file, before: "heading\nbefore\ntail\n", after: "heading\nafter\ntail\n", why: "A proposed change" }] };
	assert.deepEqual(await first.send("diff", diff), { ok: true });
	await until(() => json("state.json")?.preview === true);
	assert.match(json("state.json").headers[0], /BEFORE.*PROPOSED/);
	assert.match(json("state.json").headers[1], /AFTER.*PROPOSED/);
	assert.deepEqual(json("state.json").sides, ["heading\nbefore\ntail\n", "heading\nafter\ntail\n"]);
	assert.equal(json("state.json").readonly, true);
	assert.equal(existsSync(file), false, "snapshot must not create or apply the proposed file");
	assert.equal((await first.send("diff", { ...diff, phase: "review" }) as any).ok, false);
	assert.deepEqual(await first.send("diff_close", { id: randomUUID() }), { ok: true });
	assert.equal(json("state.json").preview, true, "an old close cannot dismiss another snapshot");
	await assert.rejects(connectBridge({ ...config, token: "0".repeat(64) }));
	await assert.rejects(connectBridge({ ...config, root: outside }));
	assert.deepEqual(await first.send("diff_close", { id }), { ok: true });
	await until(() => json("state.json")?.preview === false);
	await first.send("pair_focus", { navigation: true });
	const second = await connectBridge(config); t.after(() => second.dispose());
	await until(() => disconnected && json("state.json")?.overlays === 0 && json("state.json")?.navigation === false);
	assert.deepEqual(await second.send("open", { path: "code.txt" }), { ok: false, error: "Handshake required" });
	await second.send("handshake", { version: 1, coreVersion: "test" });
	assert.deepEqual(await second.send("open", { path: "code.txt" }), { ok: true });
	writeFileSync(join(cwd, "clean.txt"), "new disk version\n");
	assert.deepEqual(await second.send("open", { path: "clean.txt" }), { ok: true });
	await until(() => json("state.json")?.clean === "new disk version\n");
	assert.equal((await second.send("ask", { questions: [] }) as any).ok, false, "decisions never move to Emacs");
	assert.equal(json("state.json").modified, true); assert.equal(json("state.json").text, "one\ntwo\nunsaved\n");
	assert.equal(readFileSync(join(cwd, "code.txt"), "utf8"), "one\ntwo\n");
	writeFileSync(join(cwd, "done"), ""); assert.equal(await exit, 0, output);
});
