import { writeFileSync } from "node:fs";
import { join } from "node:path";

/** A real, credential-free process for the launcher's version probe. */
export function piExecutable(directory: string, body = 'console.log("0.87.1");'): string {
	const script = join(directory, "fixture.cjs");
	writeFileSync(script, body);
	const executable = join(directory, process.platform === "win32" ? "pi.cmd" : "pi");
	const quote = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;
	writeFileSync(executable, process.platform === "win32"
		? `@"${process.execPath}" "${script}" %*\r\n`
		: `#!/bin/sh\nexec ${quote(process.execPath)} ${quote(script)} "$@"\n`, { mode: 0o755 });
	return executable;
}
