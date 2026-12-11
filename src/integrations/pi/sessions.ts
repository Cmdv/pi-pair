/** Read-only discovery and validation; switching still requires an explicit native command. */
import { constants, createReadStream } from "node:fs";
import { open, realpath } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { createInterface } from "node:readline";
import { CURRENT_SESSION_VERSION, SessionManager, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { SessionOwner, SessionReference } from "../../core/storage/global/sessions.ts";

/** Local admission only. Pi owns authentication, including refresh and provider errors. */
export function modelSetupNeeded(ctx: Pick<ExtensionContext, "model" | "modelRegistry">): string | undefined {
	const model = ctx.model;
	if (!model || model.provider === "unknown" && model.api === "unknown") return "No model is selected in Pi.";
	if (!ctx.modelRegistry.hasConfiguredAuth(model)) return `Pi has no configured credentials for ${model.provider}.`;
}

/** Ignore setup metadata, not chat (including compacted, custom or other-branch messages). */
export function emptyConversation(ctx: ExtensionContext): boolean {
	return ctx.isIdle() && !ctx.hasPendingMessages() && !ctx.ui.getEditorText() && !ctx.sessionManager.getEntries().some(entry =>
		entry.type === "message" || entry.type === "custom_message" || entry.type === "compaction" || entry.type === "branch_summary");
}

/** Never open a SessionManager just to inspect a file: it can create or migrate sessions. */
export async function sessionAvailable(cwd: string, session: SessionReference): Promise<boolean> {
	if (!session?.id || typeof session.file !== "string" || !isAbsolute(session.file)) return false;
	let file: Awaited<ReturnType<typeof open>> | undefined;
	try {
		file = await open(session.file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
		const stat = await file.stat();
		if (!stat.isFile() || stat.nlink !== 1) return false;
		const bytes = Buffer.alloc(65536), { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
		const line = bytes.subarray(0, bytesRead).toString("utf8").split("\n", 1)[0];
		if (!line || !bytes.subarray(0, bytesRead).includes(10)) return false;
		const header = JSON.parse(line) as { type?: string; id?: string; cwd?: string; version?: number };
		const version = header.version ?? 1;
		return header.type === "session" && header.id === session.id && Number.isInteger(version) && version >= 1 && version <= CURRENT_SESSION_VERSION && typeof header.cwd === "string" && await realpath(header.cwd) === await realpath(cwd);
	} catch { return false; }
	finally { await file?.close(); }
}

/** Bootstrap pre-index sessions once, from explicit native ownership/bound deliveries, not labels. */
async function usedFor(file: string, owner: SessionOwner, signal?: AbortSignal): Promise<string | undefined> {
	const stream = createReadStream(file, { encoding: "utf8", signal }), lines = createInterface({ input: stream, crlfDelay: Infinity });
	let latest: string | undefined;
	try {
		for await (const line of lines) {
			if (!line.includes('"pi-pair"') && !line.includes('"pair-home"')) continue;
			try {
				const entry = JSON.parse(line) as { type?: string; customType?: string; timestamp?: string; data?: { subject?: string; scope?: { subject?: string } } };
				if (entry.type !== "custom" || typeof entry.timestamp !== "string" || !Number.isFinite(Date.parse(entry.timestamp))) continue;
				if (entry.customType === "pi-pair" && entry.data?.subject === owner.id || entry.customType === "pair-home" && entry.data?.scope?.subject === owner.id) {
					if (!latest || entry.timestamp > latest) latest = entry.timestamp;
				}
			} catch { /* Ignore malformed/unrelated historical entries; they never authorize a resume. */ }
		}
		return latest;
	} finally { lines.close(); stream.destroy(); }
}

export async function previousSession(ctx: Pick<ExtensionContext, "cwd" | "sessionManager">, owner: SessionOwner, saved?: SessionReference, signal?: AbortSignal): Promise<SessionReference | undefined> {
	const current = ctx.sessionManager.getSessionId();
	if (saved) return saved.id !== current && await sessionAvailable(ctx.cwd, saved) ? saved : undefined;
	// Old Work/Plans already have native ownership entries. No scan runs during rendering,
	// and subsequent delivered requests use the small durable SQLite index instead.
	let latest: SessionReference | undefined;
	for (const session of await SessionManager.list(ctx.cwd, ctx.sessionManager.getSessionDir(), undefined, signal)) {
		if (signal?.aborted) return;
		const usedAt = await usedFor(session.path, owner, signal).catch(() => undefined);
		if (usedAt && (!latest || usedAt > latest.usedAt)) latest = { id: session.id, file: session.path, usedAt };
	}
	return latest && latest.id !== current && await sessionAvailable(ctx.cwd, latest) ? latest : undefined;
}
