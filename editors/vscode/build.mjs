import { copyFileSync, writeFileSync } from "node:fs";

// VS Code loads the entry point with require; sources remain ESM for the shared Node tests.
writeFileSync(new URL("./dist/package.json", import.meta.url), '{"type":"commonjs"}\n');
copyFileSync(new URL("../../LICENSE", import.meta.url), new URL("./LICENSE", import.meta.url));
