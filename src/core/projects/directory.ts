/** A live filesystem identity, never persisted or inferred from a saved project ID. */
import { realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";

export const DRIVE_UNAVAILABLE = "Project drive unavailable";
export class ProjectUnavailable extends Error {
	constructor(cause?: unknown) {
		super(`${DRIVE_UNAVAILABLE}. Reconnect the original project directory to continue.`, { cause });
		this.name = "ProjectUnavailable";
	}
}

function identify(path: string) {
	try {
		const canonical = realpathSync.native(path), stat = statSync(canonical, { bigint: true });
		if (stat.isDirectory()) return { path, canonical, dev: stat.dev, ino: stat.ino };
	} catch (error) { throw new ProjectUnavailable(error); }
	throw new ProjectUnavailable();
}

/** Pin both the resolved project and the starting directory (possibly a subdirectory or symlink). */
export class ProjectDirectory {
	private readonly project: ReturnType<typeof identify>;
	private readonly start: ReturnType<typeof identify>;
	get root() { return this.project.canonical; }
	get cwd() { return this.start.canonical; }
	constructor(cwd: string, root = cwd) {
		this.start = identify(resolve(cwd));
		this.project = resolve(root) === this.start.path ? this.start : identify(resolve(root));
		const suffix = relative(this.root, this.cwd);
		if (isAbsolute(suffix) || suffix === ".." || suffix.startsWith(`..${sep}`)) throw new ProjectUnavailable();
	}
	verify() {
		const check = (pin: typeof this.start) => {
			const now = identify(pin.path);
			if (now.canonical !== pin.canonical || now.dev !== pin.dev || now.ino !== pin.ino) throw new ProjectUnavailable();
		};
		check(this.start);
		if (this.project !== this.start) check(this.project);
	}
}
