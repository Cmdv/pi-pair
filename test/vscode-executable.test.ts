import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { findPi, piInvocation, probePi } from "../editors/vscode/src/executable.ts";
import { piExecutable } from "./fixtures/pi-executable.ts";

test("Pi executable discovery requires an absolute PATH entry and probes the actual interpreter", async (t) => {
	const root = realpathSync.native(mkdtempSync(join(tmpdir(), "pair-pi-probe-")));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const executable = piExecutable(root), env = { ...process.env, PATH: root };
	assert.equal(findPi({ PATH: "." }), undefined);
	assert.equal(findPi({ PATH: root }), executable);
	assert.equal(await probePi(executable, root, env), "0.87.1");
	piExecutable(root, 'console.log("not the Pi CLI");');
	await assert.rejects(probePi(executable, root, env), /did not return a version/i);
	await assert.rejects(probePi(join(root, "absent"), root, env), /not found or inaccessible/i);
	if (process.platform !== "win32") {
		writeFileSync(executable, "#!/missing-pi-node-interpreter\n");
		await assert.rejects(probePi(executable, root, env), /Pi\/interpreter execution failed/i);
	}
});

test("Pi executable invocation keeps POSIX paths literal and constrains Windows npm shim quoting", () => {
	const executable = "/Applications/Pi CLI/pi";
	assert.deepEqual(piInvocation(executable, {}, true, "darwin"), { file: executable, args: ["--version"], windowsVerbatimArguments: false });
	assert.deepEqual(piInvocation(executable, {}, false, "darwin"), { file: executable, args: ["--pair"], windowsVerbatimArguments: false });
	const env = { ComSpec: "C:\\Windows\\System32\\cmd.exe" };
	const shim = "C:\\Program Files\\Pi & tools\\pi.cmd";
	assert.deepEqual(piInvocation(shim, env, false, "win32"), {
		file: env.ComSpec, args: ["/d", "/v:off", "/s", "/c", `""${shim}" --pair"`], windowsVerbatimArguments: true,
	});
	for (const path of ["pi", "relative/pi", "/pi\n--unsafe"]) assert.throws(() => piInvocation(path, {}, false, "linux"), /absolute.*control/i);
	assert.throws(() => piInvocation("C:\\%PATH%\\pi.cmd", env, false, "win32"), /cannot contain/i);
	assert.throws(() => piInvocation(shim, {}, false, "win32"), /ComSpec/i);
});
