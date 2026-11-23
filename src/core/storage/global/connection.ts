/** Checked shared SQLite connections. Callers supply session guards or a short maintenance lease. */
import { closeSync, constants, fstatSync, lstatSync, openSync, realpathSync, type BigIntStats } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { assertGlobalWorkspaceSchema, GlobalWorkspaceMigrationRequired, initializeGlobalWorkspaceSchema } from "./schema.ts";
import { WorkspaceSqliteReader, WorkspaceSqliteWriter } from "../sqlite/connection.ts";
import { WorkspaceLeaseError, WorkspaceWriterLease } from "../lease.ts";

const require = createRequire(import.meta.url);
// Independent sessions share SQLite; only their short transactions serialize.
const BUSY_TIMEOUT_MS = 5000;
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT";
const identity = (stat: { dev: number | bigint; ino: number | bigint }) => `${stat.dev}:${stat.ino}`;

function regular(file: string): BigIntStats | undefined {
	try {
		const stat = lstatSync(file, { bigint: true });
		if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1n) throw new Error(`Unsafe workspace file: ${file}`);
		return stat;
	} catch (error) { if (missing(error)) return undefined; throw error; }
}
function sidecars(file: string): boolean {
	let found = false;
	for (const suffix of ["-journal", "-wal", "-shm"]) if (regular(file + suffix)) found = true;
	return found;
}
function locations(agentDirectory: string): { paths: string[]; identities: string[]; file: string } | undefined {
	let root: string;
	try { root = realpathSync(agentDirectory); } catch (error) { if (missing(error)) return undefined; throw error; }
	const paths = [root, join(root, "pi-pair")], identities: string[] = [];
	for (const path of paths) {
		let stat: BigIntStats;
		try { stat = lstatSync(path, { bigint: true }); } catch (error) { if (missing(error)) return undefined; throw error; }
		if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`Unsafe workspace directory: ${path}`);
		identities.push(identity(stat));
	}
	return { paths, identities, file: join(paths[1], "workspace.sqlite") };
}
function driver(): typeof import("node:sqlite").DatabaseSync {
	try { return (require("node:sqlite") as typeof import("node:sqlite")).DatabaseSync; }
	catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ERR_UNKNOWN_BUILTIN_MODULE" || (error as NodeJS.ErrnoException).code === "MODULE_NOT_FOUND") throw new Error("Pair requires a Node runtime with node:sqlite; use a supported Node version to start Pair.", { cause: error });
		throw error;
	}
}

/** An absent database never creates a directory or file. */
export function openGlobalWorkspaceReader(agentDirectory: string): WorkspaceSqliteReader | undefined {
	const target = locations(agentDirectory); if (!target) return undefined;
	const opened = regular(target.file);
	if (!opened) {
		if (sidecars(target.file)) throw new Error("Orphaned SQLite sidecars exist without a workspace database; inspect them before opening one.");
		return undefined;
	}
	let db: DatabaseSync | undefined;
	try {
		sidecars(target.file);
		const Database = driver(); db = new Database(target.file, { readOnly: true, timeout: BUSY_TIMEOUT_MS });
		const reader = new WorkspaceSqliteReader(db, target.file, target.paths, target.identities, identity(opened));
		reader.read(assertGlobalWorkspaceSchema); return reader;
	} catch (error) { db?.close(); throw error; }
}

/** Explicit startup only: upgrade known legacy storage before the first catalog read. */
export async function prepareGlobalWorkspaceDatabase(agentDirectory: string, verifyProject?: () => void): Promise<void> {
	const target = locations(agentDirectory), opened = target && regular(target.file);
	try { const reader = openGlobalWorkspaceReader(agentDirectory); reader?.close(); return; }
	catch (error) { if (!(error instanceof GlobalWorkspaceMigrationRequired)) throw error; }
	if (!target || !opened) throw new Error("Workspace database changed before migration; reopen it.");
	const owner = new WorkspaceWriterLease(target.paths[1], () => {
		const current = locations(agentDirectory), file = regular(target.file);
		if (!current || current.paths.some((path, index) => path !== target.paths[index]) || current.identities.some((value, index) => value !== target.identities[index]) || !file || identity(file) !== identity(opened)) {
			throw new WorkspaceLeaseError("Workspace storage target changed before migration; reopen it.");
		}
		return true;
	});
	verifyProject?.();
	owner.acquire();
	try {
		const lease = owner.assert();
		const pending = lease.queue.then(() => {
			// The project may disappear in the queue. Guard publication, but still release the agent-directory lease.
			const guard = () => { owner.assert(); verifyProject?.(); };
			const writer = openGlobalWorkspaceWriter(agentDirectory, guard);
			writer.close();
		});
		lease.queue = pending.then(() => undefined, () => undefined);
		await pending;
	} finally { await owner.release(); }
}

/** The caller must already have established its guard and created the private directory. */
export function openGlobalWorkspaceWriter(agentDirectory: string, guard: () => void, afterCommit?: () => void): WorkspaceSqliteWriter {
	guard();
	const target = locations(agentDirectory); if (!target) throw new Error("Global workspace directory is missing; initialize the workspace store first.");
	const Database = driver(); let opened = regular(target.file);
	if (!opened) {
		if (sidecars(target.file)) throw new Error("Orphaned SQLite sidecars exist without a workspace database; inspect them before creating one.");
		guard();
		try {
			const fd = openSync(target.file, constants.O_RDWR | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
			try { opened = fstatSync(fd, { bigint: true }); } finally { closeSync(fd); }
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
			// Another session's first commit may have created the shared database.
			opened = regular(target.file); if (!opened) throw error;
		}
	}
	let db: DatabaseSync | undefined;
	try {
		guard(); sidecars(target.file); db = new Database(target.file, { timeout: BUSY_TIMEOUT_MS });
		const writer = new WorkspaceSqliteWriter(db, target.file, target.paths, target.identities, identity(opened), guard, afterCommit);
		writer.read(() => undefined);
		initializeGlobalWorkspaceSchema(db, () => { guard(); writer.assertCurrent(); });
		writer.read(assertGlobalWorkspaceSchema); return writer;
	} catch (error) { db?.close(); throw error; }
}
