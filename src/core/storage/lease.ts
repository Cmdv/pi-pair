/** Short-lived process-owned maintenance/memory lease. Runtime sessions never hold this lock. */
import { randomUUID } from "node:crypto";
import { constants, closeSync, existsSync, fstatSync, linkSync, lstatSync, openSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";

export class WorkspaceLeaseError extends Error {
	constructor(message: string) { super(message); this.name = "WorkspaceLeaseError"; }
}
export type Lease = { nonce: string; identity: string; directory: string; owners: Set<WorkspaceWriterLease>; queue: Promise<void>; exit: () => void };
const leases = new Map<string, Lease>();
export const workspaceLeaseAt = (directory: string) => leases.get(directory);
const identity = (stat: { dev: number | bigint; ino: number | bigint }) => `${stat.dev}:${stat.ino}`;
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT";
const busy = (pid: unknown) => `Another Pair${typeof pid === "number" ? ` (process ${pid})` : ""} is saving shared Pair data. Wait for it to finish, then try again.`;
const running = (pid: number) => {
	try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code !== "ESRCH"; }
};
function readRegular(path: string): string | undefined {
	let fd: number | undefined;
	try {
		const before = lstatSync(path);
		if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1) throw new Error(`Unsafe workspace file: ${path}`);
		fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
		const stat = fstatSync(fd);
		if (!stat.isFile() || identity(stat) !== identity(before)) throw new Error(`Workspace file changed while opening: ${path}`);
		return readFileSync(fd, "utf8");
	} catch (error) { if (missing(error)) return undefined; throw error; }
	finally { if (fd !== undefined) closeSync(fd); }
}

/** Directory validation stays with the owner; acquiring does not create a database. */
export class WorkspaceWriterLease {
	current?: Lease;
	releasing = false;
	readonly lockFile: string;
	readonly dir: string;
	private readonly directories: (create: boolean) => boolean;
	constructor(dir: string, directories: (create: boolean) => boolean) { this.dir = dir; this.directories = directories; this.lockFile = join(dir, "writer.lock"); }
	acquire(): void {
		if (this.releasing) throw new WorkspaceLeaseError("This store is releasing its writer lease.");
		if (this.current) { this.assert(); return; }
		this.directories(true);
		const shared = leases.get(this.dir);
		if (shared) { this.current = shared; shared.owners.add(this); try { this.assert(); } catch (error) { shared.owners.delete(this); this.current = undefined; throw error; } return; }
		// Publish complete owner metadata without replacing an existing writer. A crash before
		// link leaves only a private temp file; after link, takeover can identify the owner.
		const nonce = randomUUID(), staged = join(this.dir, `writer.${nonce}.tmp`);
		const fd = openSync(staged, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
		let lockIdentity: string;
		try {
			try { lockIdentity = identity(fstatSync(fd)); writeFileSync(fd, JSON.stringify({ nonce, pid: process.pid, host: hostname() })); }
			finally { closeSync(fd); }
			try { linkSync(staged, this.lockFile); }
			catch (error) {
				if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
				this.takeOver();
				try { linkSync(staged, this.lockFile); }
				catch (again) { if ((again as NodeJS.ErrnoException).code === "EEXIST") throw new WorkspaceLeaseError(busy(undefined)); throw again; }
			}
		} finally { unlinkSync(staged); }
		const lockFile = this.lockFile, exit = () => {
			try { if (JSON.parse(readRegular(lockFile) ?? "{}").nonce === nonce && identity(lstatSync(lockFile)) === lockIdentity) unlinkSync(lockFile); } catch { /* leave it for recovery */ }
		};
		process.once("exit", exit);
		this.current = { nonce, identity: lockIdentity, directory: identity(lstatSync(this.dir)), owners: new Set([this]), queue: Promise.resolve(), exit };
		leases.set(this.dir, this.current);
	}
	/** Only recover an unchanged lock from a stopped process on this machine. */
	private takeOver(): void {
		let held: { pid?: unknown; host?: unknown }, before: string;
		try {
			const stat = lstatSync(this.lockFile); before = identity(stat);
			// A writer killed between link and unlink left two names for its private inode.
			// Don't read arbitrary multi-linked files or disturb a live publisher.
			if (stat.isFile() && stat.nlink === 2) {
				const name = readdirSync(this.dir).find((name) => /^writer\.[0-9a-f-]{36}\.tmp$/.test(name) && identity(lstatSync(join(this.dir, name))) === before);
				if (name) {
					const staged = join(this.dir, name), fd = openSync(staged, constants.O_RDONLY | constants.O_NOFOLLOW);
					try {
						if (identity(fstatSync(fd)) !== before) throw new WorkspaceLeaseError(busy(undefined));
						const owner = JSON.parse(readFileSync(fd, "utf8"));
						if (name !== `writer.${owner.nonce}.tmp` || owner.host !== hostname() || !Number.isSafeInteger(owner.pid) || owner.pid <= 0 || running(owner.pid)) throw new WorkspaceLeaseError(busy(owner.pid));
						if (identity(lstatSync(staged)) === before) unlinkSync(staged);
					} finally { closeSync(fd); }
				}
			}
			held = JSON.parse(readRegular(this.lockFile) ?? "");
		}
		catch (error) { if (missing(error)) return; throw new WorkspaceLeaseError(busy(undefined)); }
		const pid = held?.pid, host = held?.host;
		if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0 || pid === process.pid || host !== undefined && host !== hostname() || running(pid)) throw new WorkspaceLeaseError(busy(pid));
		try { if (identity(lstatSync(this.lockFile)) === before && JSON.parse(readRegular(this.lockFile) ?? "").pid === pid) unlinkSync(this.lockFile); }
		catch (error) { if (!missing(error)) throw error; }
	}
	assert(): Lease {
		const lease = this.current;
		if (!lease || !lease.owners.has(this)) throw new WorkspaceLeaseError("Acquire the maintenance lease before changing shared Pair data.");
		if (!this.directories(false) || identity(lstatSync(this.dir)) !== lease.directory) throw new WorkspaceLeaseError("Workspace storage target changed; writer authority was lost.");
		const text = readRegular(this.lockFile);
		let nonce: unknown; try { nonce = text && JSON.parse(text).nonce; } catch { /* refuse below */ }
		if (nonce !== lease.nonce || !existsSync(this.lockFile) || identity(lstatSync(this.lockFile)) !== lease.identity) throw new WorkspaceLeaseError("Workspace writer nonce/ownership changed; stop and inspect before recovery.");
		return lease;
	}
	async release(): Promise<void> {
		const lease = this.current; if (!lease) return;
		this.releasing = true; await lease.queue;
		try { this.assert(); if (lease.owners.size === 1) unlinkSync(this.lockFile); }
		finally {
			lease.owners.delete(this);
			if (!lease.owners.size) process.off("exit", lease.exit);
			if (!lease.owners.size && leases.get(this.dir) === lease) leases.delete(this.dir);
			this.current = undefined;
		}
	}
}
