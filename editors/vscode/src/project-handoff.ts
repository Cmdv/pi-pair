import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";

const age = 10 * 60 * 1000;
const marker = (storage: string, root: string) => join(storage, `project-handoff-${createHash("sha256").update(root).digest("hex")}.json`);

/** Check destination transfer storage before asking Pi to shut down. */
export function preflightProjectHandoff(storage: string, root: string): void {
	mkdirSync(storage, { recursive: true, mode: 0o700 });
	if (existsSync(marker(storage, root))) throw new Error(`A project handoff is already waiting for ${root}; open that folder in a trusted VS Code window before retrying.`);
	const probe = join(storage, `.project-handoff-probe-${randomUUID()}`);
	writeFileSync(probe, "", { flag: "wx", mode: 0o600 });
	unlinkSync(probe);
}

/** Create a one-shot handoff only after the originating terminal has exited. */
export function writeProjectHandoff(storage: string, root: string): void {
	if (!isAbsolute(root) || realpathSync.native(root) !== root) throw new Error("The project directory changed.");
	mkdirSync(storage, { recursive: true, mode: 0o700 });
	const path = marker(storage, root);
	try { writeFileSync(path, JSON.stringify({ root, expires: Date.now() + age }), { flag: "wx", mode: 0o600 }); }
	catch (error) { throw new Error(`Could not prepare the new window for ${root}: ${(error as Error).message}`); }
}

/** Claim atomically; a second window cannot start the same handoff. */
export function claimProjectHandoff(storage: string, root: string): boolean {
	const path = marker(storage, root), claimed = `${path}.${randomUUID()}`;
	try { renameSync(path, claimed); }
	catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return false; throw error; }
	try {
		const value: unknown = JSON.parse(readFileSync(claimed, "utf8"));
		if (!value || typeof value !== "object") return false;
		const item = value as Record<string, unknown>;
		return item.root === root && typeof item.expires === "number" && item.expires >= Date.now() && item.expires <= Date.now() + age && realpathSync.native(root) === root;
	} finally { try { unlinkSync(claimed); } catch { /* Keep a failed cleanup from changing the launch decision. */ } }
}
