/** Checked SQLite connections. No lease or execution authority is created here. */
import { constants, closeSync, fstatSync, lstatSync, openSync, realpathSync, type BigIntStats } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { assertWorkspaceSchema, initializeWorkspaceSchema, isEmptyWorkspaceDatabase } from "./schema.ts";

const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT";
const identity = (stat: { dev: number | bigint; ino: number | bigint }) => `${stat.dev}:${stat.ino}`;
const require = createRequire(import.meta.url);
const BUSY_TIMEOUT_MS = 5000;

// Do not open/close extra descriptors for a live database or its sidecars: on
// POSIX that can release SQLite's process-wide advisory locks. SQLite's path API
// cannot open a verified fd, so these checks detect replacement, not hostile races.
function regular(path: string, sidecar = false): BigIntStats | undefined {
	try {
		const stat = lstatSync(path, { bigint: true });
		// A concurrent commit can unlink a journal while lstat is already in progress.
		if (sidecar && stat.isFile() && stat.nlink === 0n) return undefined;
		if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1n) throw new Error(`Unsafe workspace file: ${path}`);
		return stat;
	} catch (error) {
		if (missing(error)) return undefined;
		throw error;
	}
}
function directories(paths: string[]): string[] | undefined {
	const found: string[] = [];
	for (const path of paths) {
		let stat: BigIntStats;
		try { stat = lstatSync(path, { bigint: true }); } catch (error) { if (missing(error)) return undefined; throw error; }
		if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`Unsafe workspace directory: ${path}`);
		found.push(identity(stat));
	}
	return found;
}
function sidecars(file: string): boolean {
	let found = false;
	for (const suffix of ["-journal", "-wal", "-shm"]) {
		const opened = regular(file + suffix, true);
		if (opened) found = true;
	}
	return found;
}
function driver(): typeof import("node:sqlite").DatabaseSync {
	try { return (require("node:sqlite") as typeof import("node:sqlite")).DatabaseSync; }
	catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ERR_UNKNOWN_BUILTIN_MODULE" || (error as NodeJS.ErrnoException).code === "MODULE_NOT_FOUND") throw new Error("Pair requires a Node runtime with node:sqlite; use a supported Node version to start Pair.", { cause: error });
		throw error;
	}
}

/** A checked read-only connection. Calls must not retain the database or statements past the callback. */
export class WorkspaceSqliteReader {
	private closed = false;
	protected readonly db: DatabaseSync;
	private readonly file: string;
	private readonly paths: string[];
	private readonly identities: string[];
	private readonly fileIdentity: string;
	constructor(db: DatabaseSync, file: string, paths: string[], identities: string[], fileIdentity: string) {
		this.db = db; this.file = file; this.paths = paths; this.identities = identities; this.fileIdentity = fileIdentity;
	}
	protected check(): void {
		if (this.closed) throw new Error("Workspace database connection is closed.");
		const current = directories(this.paths);
		if (!current || current.some((value, index) => value !== this.identities[index])) throw new Error("Workspace storage directory changed; reopen the database.");
		const opened = regular(this.file);
		if (!opened) throw new Error("Workspace database was removed; reopen it.");
		if (identity(opened) !== this.fileIdentity) throw new Error("Workspace database was replaced; reopen it.");
		sidecars(this.file);
	}
	assertCurrent(): void { this.check(); }
	read<T>(query: (db: DatabaseSync) => T): T {
		this.check();
		try { return query(this.db); } finally { this.check(); }
	}
	/** Multiple related reads share one SQLite snapshot; never retain the database or wait inside the callback. */
	snapshot<T>(query: (db: DatabaseSync) => T): T {
		return this.read((db) => {
			if (db.isTransaction) throw new Error("A workspace snapshot cannot be nested in a transaction.");
			db.exec("BEGIN");
			try {
				const result = query(db);
				if (result && typeof (result as { then?: unknown }).then === "function") throw new Error("A workspace snapshot callback must be synchronous.");
				if (!db.isTransaction) throw new Error("The workspace snapshot callback ended its transaction.");
				db.exec("COMMIT"); return result;
			} catch (error) {
				try { if (db.isTransaction) db.exec("ROLLBACK"); } catch (rollback) { throw new AggregateError([error, rollback], "Workspace snapshot cleanup failed; close the connection."); }
				throw error;
			}
		});
	}
	close(): void {
		if (this.closed) return;
		this.closed = true;
		this.db.close();
	}
}

/** A failed COMMIT with no active transaction cannot safely be retried automatically. */
export class WorkspaceCommitUnknown extends Error {
	constructor(cause: unknown) { super("Workspace commit outcome is unknown; inspect the workspace before making another request.", { cause }); this.name = "WorkspaceCommitUnknown"; }
}

/** The caller supplies its session/guard check; a database lock is not execution authority. */
export class WorkspaceSqliteWriter extends WorkspaceSqliteReader {
	private readonly guard: () => void;
	private readonly afterCommit?: () => void;
	private readonly authority?: (db: DatabaseSync) => void;
	/**
	 * `guard` is the caller's cheap live check (session, cancellation, storage), run at every step.
	 * `authority` checks database-held authority once per write, inside `BEGIN IMMEDIATE`:
	 * no other connection can commit until this one does, so it still holds at `COMMIT`.
	 */
	constructor(db: DatabaseSync, file: string, paths: string[], identities: string[], fileIdentity: string, guard: () => void, afterCommit?: () => void, authority?: (db: DatabaseSync) => void) {
		super(db, file, paths, identities, fileIdentity); this.guard = guard; this.afterCommit = afterCommit; this.authority = authority;
	}
	override read<T>(query: (db: DatabaseSync) => T): T {
		this.guard(); this.db.exec("PRAGMA query_only = ON");
		try { return super.read(query); } finally { this.db.exec("PRAGMA query_only = OFF"); }
	}
	/** Synchronous callbacks only; never wait for an editor, model or permission while holding the transaction. */
	write<T>(change: (db: DatabaseSync) => T): { committed: true; value: T; warnings: string[] } {
		this.guard(); this.check(); this.db.exec("BEGIN IMMEDIATE");
		let value: T;
		try {
			this.authority?.(this.db);
			value = change(this.db);
			if (value && typeof (value as { then?: unknown }).then === "function") throw new Error("A workspace transaction callback must be synchronous.");
			if (!this.db.isTransaction) throw new WorkspaceCommitUnknown(new Error("The transaction callback ended the transaction."));
			this.guard(); this.check();
		} catch (error) {
			if (!this.db.isTransaction) throw new WorkspaceCommitUnknown(error);
			try { if (this.db.isTransaction) this.db.exec("ROLLBACK"); } catch (rollback) { throw new AggregateError([error, rollback], "Workspace rollback failed; inspect before retrying."); }
			throw error;
		}
		try { this.db.exec("COMMIT"); }
		catch (error) {
			if (!this.db.isTransaction) throw new WorkspaceCommitUnknown(error);
			try { this.db.exec("ROLLBACK"); } catch (rollback) { throw new AggregateError([error, rollback], "Workspace rollback failed; inspect before retrying."); }
			throw error;
		}
		const warnings: string[] = [];
		// A successful mutation may intentionally invalidate the captured request (for example,
		// by updating its card). Only check the storage binding and filesystem after publication.
		try { this.afterCommit?.(); this.check(); } catch (error) { warnings.push(`Committed; workspace connection changed after commit: ${(error as Error).message}`); }
		return { committed: true, value, warnings };
	}
}

/** Missing storage returns undefined without creating directories or a database. */
export function openWorkspaceReader(root: string): WorkspaceSqliteReader | undefined {
	const canonical = realpathSync(root), paths = [canonical, join(canonical, ".pi"), join(canonical, ".pi", "pi-pair")];
	const identities = directories(paths); if (!identities) return undefined;
	const file = join(paths[2], "workspace.sqlite"), opened = regular(file);
	if (!opened) {
		if (sidecars(file) && !regular(file)) throw new Error("Orphaned SQLite sidecars exist without a workspace database; inspect them before opening one.");
		return undefined;
	}
	let db: DatabaseSync | undefined;
	try {
		sidecars(file);
		const Database = driver(); db = new Database(file, { readOnly: true, timeout: BUSY_TIMEOUT_MS });
		const reader = new WorkspaceSqliteReader(db, file, paths, identities, identity(opened));
		const initialized = reader.snapshot((db) => {
			if (isEmptyWorkspaceDatabase(db)) return false;
			assertWorkspaceSchema(db); return true;
		});
		if (!initialized) { reader.close(); return undefined; }
		return reader;
	} catch (error) {
		db?.close();
		throw error;
	}
}

/** Open or create only after the caller has bound its store and created the private directories. */
export function openWorkspaceWriter(root: string, guard: () => void, afterCommit?: () => void, authority?: (db: DatabaseSync) => void): WorkspaceSqliteWriter {
	guard();
	const canonical = realpathSync(root), paths = [canonical, join(canonical, ".pi"), join(canonical, ".pi", "pi-pair")];
	const identities = directories(paths); if (!identities) throw new Error("Workspace storage directory is missing; acquire the workspace store first.");
	const Database = driver();
	const file = join(paths[2], "workspace.sqlite");
	let opened = regular(file);
	if (!opened) {
		if (sidecars(file) && !regular(file)) throw new Error("Orphaned SQLite sidecars exist without a workspace database; inspect them before creating one.");
		guard();
		try {
			const fd = openSync(file, constants.O_RDWR | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
			try { opened = fstatSync(fd, { bigint: true }); } finally { closeSync(fd); }
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
			opened = regular(file); if (!opened) throw error;
		}
	}
	let db: DatabaseSync | undefined;
	try {
		guard(); sidecars(file);
		db = new Database(file, { timeout: BUSY_TIMEOUT_MS });
		const writer = new WorkspaceSqliteWriter(db, file, paths, identities, identity(opened), guard, afterCommit, authority);
		writer.read(() => undefined);
		guard(); initializeWorkspaceSchema(db, () => { guard(); writer.assertCurrent(); });
		writer.read(assertWorkspaceSchema);
		return writer;
	} catch (error) {
		db?.close();
		throw error;
	}
}
