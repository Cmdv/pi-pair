import { randomUUID } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { relative, sep } from "node:path";
import { createEditTool, createWriteTool } from "@earendil-works/pi-coding-agent";
import { checkDiff, diffText, type Diff } from "../protocol/diff.ts";
import { isProjectPath } from "../protocol/paths.ts";
import { landing, within } from "./effects.ts";

export type Proposal = { call: string; input: string; target: string; before: Buffer | null; after: string; diff: Diff };
export type PromptObservation = Readonly<{
	version: 1; id: string; sessionId: string; cwd: string; requestIds: readonly string[];
	toolCallId: string; toolName: string; agentName: string | null;
	input: Readonly<Record<string, unknown>>; signal: AbortSignal;
}>;
/** Satisfied by the permission package's public `PermissionQuery`, handed to each authorizer at gate parity. */
export type PreviewPermissions = {
	checkPermission(surface: string, value?: string, agentName?: string): { state: string };
};

function bytes(target: string): Buffer | null {
	try { return readFileSync(target); }
	catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
}
const same = (a: Buffer | null, b: Buffer | null) => a === null ? b === null : b !== null && a.equals(b);

/** Rechecked at execution and after the last editor await, immediately before the live write. */
export function assertProposal(proposal: Proposal, input?: unknown): void {
	if (input !== undefined && JSON.stringify(input) !== proposal.input) throw new Error("The edit arguments changed after its preview. Send a fresh request before editing.");
	if (!same(bytes(proposal.target), proposal.before)) throw new Error("The file changed after its proposed preview. This edit was not saved; check the file and send a fresh request.");
}

/** Pi computes the result against captured bytes; every write/mkdir operation here is capture-only. */
export async function proposedDiff(root: string, prompt: PromptObservation, permissions: PreviewPermissions,
	requireSaved: (paths: string[]) => Promise<void>, signal: AbortSignal): Promise<Proposal | undefined> {
	signal.throwIfAborted();
	if (prompt.version !== 1 || !["edit", "write"].includes(prompt.toolName) || !prompt.toolCallId || !prompt.requestIds.length
		|| typeof prompt.input.path !== "string") throw new Error("Unsupported permission preview contract.");
	const project = realpathSync.native(root);
	if (realpathSync.native(prompt.cwd) !== project) throw new Error("The permission prompt belongs to another project.");
	const target = landing(project, prompt.input.path);
	if (!target || !within(project, target)) throw new Error("Proposed diffs require a checkable project-only target.");
	const path = relative(project, target).split(sep).join("/");
	if (!isProjectPath(path)) throw new Error("Unsupported proposed diff path.");
	// A preview is not permission to read. Never raise a nested read approval just to display it.
	for (const surface of ["read", "path_read"]) if (permissions.checkPermission(surface, path, prompt.agentName ?? undefined).state !== "allow") {
		throw new Error("Source read/path access is not already allowed; no proposed snapshot was read.");
	}
	await requireSaved([prompt.input.path, path]); signal.throwIfAborted();
	let before: Buffer | null;
	try { before = await readFile(target); }
	catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; before = null; }
	signal.throwIfAborted();
	if (before !== null && !diffText(before.toString("utf8"))) throw new Error("Source is not supported lossless UTF-8 text or exceeds 256 KiB.");
	let after: string | undefined;
	const capture = async (file: string, text: string) => {
		signal.throwIfAborted();
		if (landing(project, file) !== target || after !== undefined) throw new Error("The proposal attempted an unexpected write.");
		after = text;
	};
	const tool = prompt.toolName === "edit" ? createEditTool(project, { operations: {
		async readFile(file) {
			if (landing(project, file) !== target || before === null) throw new Error("The proposed edit's source is unavailable.");
			return Buffer.from(before);
		}, access: async () => {}, writeFile: capture,
	} }) : createWriteTool(project, { operations: { writeFile: capture, mkdir: async () => {} } });
	await tool.execute(prompt.toolCallId, structuredClone(prompt.input) as any, signal);
	signal.throwIfAborted();
	if (after === undefined) throw new Error("Pi produced no proposed snapshot.");
	if (before !== null && before.toString("utf8") === after) return undefined;
	const diff = checkDiff({ phase: "proposed", id: prompt.id || randomUUID(), tool: prompt.toolName, call: prompt.toolCallId,
		files: [{ path, before: before?.toString("utf8") ?? null, after }] });
	const proposal = { call: prompt.toolCallId, input: JSON.stringify(prompt.input), target, before, after, diff };
	await requireSaved([prompt.input.path, path]); signal.throwIfAborted(); assertProposal(proposal);
	return proposal;
}
