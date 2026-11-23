/** Final file operations owned by the permission system. Approval never bypasses version/editor/request safety. */
import { constants, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { access, readFile } from "node:fs/promises";
import { relative, resolve } from "node:path";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { sha256 } from "../core/files/hash.ts";
import { checkWrite, openSlice, recordWrite, within } from "../app/source-effects.ts";
import type { Run } from "../app/requests/run.ts";
import type { Shell } from "../app/session.ts";
import type { Permissions } from "./index.ts";
import { nativeChat } from "./authority.ts";
import { projectReviewPath } from "../integrations/editor/diff.ts";

export function requireReadVersion(run: Run, target: string, name: string) {
	if (existsSync(target) && run.reads.get(target) !== sha256(readFileSync(target))) {
		throw new Error(`${name} was not read in this request, or has changed since the model last read it. Read it again before replacing it. This edit was not saved.`);
	}
}

export function fileOperations(shell: Shell, permissions: Permissions, ctx: ExtensionContext, id: string, tool: "edit" | "write", params: unknown, signal?: AbortSignal, run?: Run) {
  return run && !nativeChat(run) ? guardedOps(ctx, run, tool, (params as { path: string }).path, signal, id, params) : ordinaryOps(id, tool, params, signal);
function ordinaryOps(id: string, tool: "edit" | "write", params: unknown, signal?: AbortSignal) {
		return {
			readFile: async (target: string) => { signal?.throwIfAborted(); permissions.assertCall(id, tool, params, target); return readFile(target); },
			access: (target: string) => { permissions.assertCall(id, tool, params, target); return access(target, constants.W_OK); },
			mkdir: async () => {}, // Defer directory creation until after the final permission/buffer check.
			writeFile: async (target: string, content: string) => {
				signal?.throwIfAborted(); permissions.assertCall(id, tool, params, target);
				await shell.editor.requireSaved([target, (params as { path: string }).path], "This file");
				signal?.throwIfAborted();
				await shell.sourceEffect(ctx.cwd, run, async () => {
					permissions.assertCall(id, tool, params, target, content);
					if (tool === "write") mkdirSync(resolve(target, ".."), { recursive: true });
					writeFileSync(target, content, "utf-8");
				});
			},
		};
	}

function guardedOps(ctx: ExtensionContext, run: Run, tool: "edit" | "write", path: string, signal: AbortSignal | undefined, id: string, params: unknown) {
		const live = () => {
			if (signal?.aborted) throw new Error("Operation aborted.");
			const why = permissions.refusal(ctx.cwd, tool, run);
			if (why) throw new Error(`${why} This edit was not saved.`);
			return run.slice ??= openSlice(ctx.cwd, []);
		};
		openSlice(ctx.cwd, [path], live()); // The baseline is the file as it is when this call starts.
		return {
			readFile: (target: string) => readFile(target),
			access: (target: string) => access(target, constants.R_OK | constants.W_OK),
			mkdir: async () => {}, // Only create the approved canonical parent, after the final checks below.
			writeFile: async (target: string, content: string) => {
				const first = checkWrite(live(), target);
				const root = realpathSync.native(ctx.cwd), name = relative(root, first);
				// The editor knows unsaved buffers by path: project-relative inside, absolute for a target outside the project.
				await shell.editor.requireSaved(within(root, first) ? [...new Set([name, live().targets.get(first)!])] : [first], name);
				if (!run.binding) throw new Error("No captured Work authority for this source effect.");
				const change = await shell.runtime(ctx.cwd).sourceEffect(run.binding, run.controller, async () => {
					const slice = live(), final = checkWrite(slice, target), before = slice.after.get(final) ?? slice.before.get(final);
					permissions.assertCall(id, tool, params, final, content);
					if (tool === "write") requireReadVersion(run, final, name);
					if (tool === "write") mkdirSync(resolve(final, ".."), { recursive: true });
					writeFileSync(final, content, "utf-8"); recordWrite(slice, final, content, permissions.reviewed(id));
					const digest = sha256(Buffer.from(content, "utf-8")); run.reads.set(final, digest);
					if (tool === "write") run.saw(final, digest, 1, content.split("\n").length);
					const path = projectReviewPath(root, final);
					return path && before !== undefined ? { path, before } : undefined;
				});
				// Release the source barrier before appending a display row to the captured Work.
				if (change) await shell.rememberFileChange(ctx.cwd, run, id, tool, change.path, change.before, content);
				shell.publishChanges(ctx.cwd, run);
			},
		};
	}
}
