import { createHash, randomUUID } from "node:crypto";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { relative, sep } from "node:path";
import { createEditToolDefinition, generateUnifiedPatch } from "@earendil-works/pi-coding-agent";
import { diffText } from "../../protocol/diff.ts";
import { isProjectPath } from "../../protocol/paths.ts";
import { within } from "../app/source-effects.ts";
import { diff, closeDiff } from "../integrations/editor/adapter.ts";
import type { Editor } from "../integrations/editor/connection.ts";
import { PathNormalizer } from "./path/path-normalizer.ts";
import { pathFlavorForPlatform } from "./path/path-flavor.ts";

const digest = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
export const inputDigest = (input: unknown) => digest(JSON.stringify(input));
export type Proposal = { cwd: string; path: string; target: string; stamp: string; before: string | null; after: string; patch: string };

function snapshot(cwd: string, path: string) {
  const target = new PathNormalizer(pathFlavorForPlatform(process.platform), cwd).forToolPath("write", path).boundaryValue();
  if (!target) throw new Error("The proposed file's location cannot be resolved.");
  const stamp = () => { const s = statSync(target); if (!s.isFile()) throw new Error("The proposed path is not a regular file."); return [s.dev, s.ino, s.mode, s.size, s.mtimeMs, s.ctimeMs].join(":"); };
  let first: string;
  try { first = stamp(); } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return { target, stamp: "missing", bytes: null }; throw error; }
  const bytes = readFileSync(target), last = stamp();
  if (first !== last) throw new Error("The file changed while preparing its diff. Read it again and retry.");
  return { target, stamp: `${last}:${digest(bytes)}`, bytes };
}

/** Review opt-out removes the diff, not protection for saves made while permission is pending. */
export function fileVersion(cwd: string, path: string): string {
  const saved = snapshot(cwd, path);
  return JSON.stringify([saved.target, saved.stamp]);
}

/** Use Pi's actual edit algorithm, including BOM, line endings and fuzzy matches, with in-memory operations only. */
export async function propose(cwd: string, tool: "edit" | "write", input: Record<string, unknown>, signal?: AbortSignal): Promise<Proposal> {
  if (typeof input.path !== "string") throw new Error("The proposed edit has no file path.");
  const path = new PathNormalizer(pathFlavorForPlatform(process.platform), cwd).forToolPath(tool, input.path).value();
  const saved = snapshot(cwd, path), before = saved.bytes?.toString("utf8") ?? null;
  if (before !== null && !diffText(before)) throw new Error("This file is not lossless UTF-8 text within the 256 KiB review limit. Make a smaller change or explicitly turn off edit review.");
  let after: string;
  if (tool === "write") {
    if (typeof input.content !== "string") throw new Error("The proposed write has no text content.");
    after = input.content;
  } else {
    if (!saved.bytes) throw new Error("The file to edit does not exist.");
    let replacement: string | undefined;
    const edit = createEditToolDefinition(cwd, { operations: {
      access: async () => {}, readFile: async () => saved.bytes!, writeFile: async (_path, content) => { replacement = content; },
    } });
    await edit.execute("pair-permission-preview", input as Parameters<typeof edit.execute>[1], signal, undefined, undefined!);
    if (replacement === undefined) throw new Error("The edit produced no proposed file.");
    after = replacement;
  }
  if (!diffText(after)) throw new Error("The proposed file exceeds the 256 KiB text review limit. Make a smaller change or explicitly turn off edit review.");
  const proposal = { cwd, path, target: saved.target, stamp: saved.stamp, before, after, patch: before === after ? `${input.path}: no content change` : generateUnifiedPatch(input.path, before ?? "", after) };
  verifyProposal(proposal);
  return proposal;
}

let previewSequence = 0;
/** Editor snapshots never decide or apply; even cancellation closes the matching preview only. */
export async function previewProposal(editor: Editor, proposal: Proposal, task: string | null, signal: AbortSignal): Promise<() => Promise<void>> {
  if (!editor.expected || proposal.before === proposal.after) return async () => {};
  const connection = await editor.require("diff"), id = randomUUID(), root = realpathSync.native(proposal.cwd);
  const name = relative(root, proposal.target).split(sep).join("/");
  const path = within(root, proposal.target) && isProjectPath(name) ? name : proposal.target;
  const close = async () => { try { await closeDiff(connection.send, id, connection.signal); } catch (error) { if (!connection.signal.aborted) throw error; } };
  try {
    await diff(connection.send, { phase: "proposal", id, request: ++previewSequence, task, partial: false,
      files: [{ path, before: proposal.before, after: proposal.after, why: "Proposed change — not saved; decide in Pi." }] }, AbortSignal.any([signal, connection.signal]));
  } catch (error) {
    // The terminal has the same diff. Do not spend a second timeout waiting on failed-preview cleanup.
    void close().catch(() => {});
    throw error;
  }
  return close;
}

/** Called again at the final synchronous write boundary, not merely when the user answers. */
export function verifyProposal(proposal: Proposal, actualPath = proposal.path, content?: string) {
  const now = snapshot(proposal.cwd, actualPath);
  if (now.target !== proposal.target || now.stamp !== proposal.stamp) throw new Error("The file or its resolved location changed since the displayed diff. Nothing was saved; read it again and ask again.");
  if (content !== undefined && content !== proposal.after) throw new Error("This write differs from the approved diff. Nothing was saved; ask again.");
}
