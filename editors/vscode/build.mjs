import { spawnSync } from "node:child_process";
import { copyFileSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Start clean: removed frontend modules must not survive tsc in a later VSIX.
const root = new URL("./", import.meta.url), dist = new URL("./dist/", root);
rmSync(dist, { recursive: true, force: true });
const result = spawnSync(process.execPath, [fileURLToPath(new URL("./node_modules/typescript/bin/tsc", root)), "--project", fileURLToPath(root)],
	{ cwd: root, stdio: "inherit" });
if (result.error || result.status !== 0) {
	rmSync(dist, { recursive: true, force: true });
	if (result.error) console.error(result.error.message);
	process.exit(result.status || 1);
}
// VS Code loads the entry point with require; shared Node test sources remain ESM.
writeFileSync(new URL("./package.json", dist), '{"type":"commonjs"}\n');
copyFileSync(new URL("../../LICENSE", root), new URL("./LICENSE", root));
// Decode the checked-in icon without needing an image tool on the build runner.
writeFileSync(new URL("./pair-icon.png", dist), Buffer.from(readFileSync(new URL("./images/pair-icon.png.base64", root), "utf8"), "base64"));
