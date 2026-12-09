/** On-demand local review. Never persisted as a Work interval or used as assessment/model input. */
import { execFile } from "node:child_process";
import { isUtf8 } from "node:buffer";
import { lstat, realpath } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { diffText, MAX_SIDE_BYTES, type DiffFile } from "../../protocol/diff.ts";
import { isProjectPath } from "../../protocol/paths.ts";
import { projectFiles } from "../core/files/project-files.ts";

const exec = promisify(execFile), LIMIT = 200, BUDGET = 8 * 1024 * 1024;
/** Conservative local privacy exclusions in addition to Git's ignore rules. No contents are read. */
const privatePath = (path: string) => path.split("/").some((part) => [".git", ".pi", ".ssh", ".aws", ".gnupg", ".netrc", ".npmrc", ".pypirc"].includes(part)
	|| /^\.env(?:\.|$)/i.test(part) && !/^\.env\.(?:example|sample|template)$/i.test(part) || /\.(?:pem|key|p12|pfx)$/i.test(part));
export type WorkingTreeReview = { files: DiffFile[]; comparison: string; compactComparison: string; notice: string };

export async function workingTreeReview(cwd: string): Promise<WorkingTreeReview> {
	const root = await realpath(cwd), deadline = Date.now() + 5000;
	const git = async (args: string[], input?: string) => {
		const timeout = Math.min(3000, deadline - Date.now());
		if (timeout <= 0) throw new Error("Working-tree capture time limit exceeded.");
		// No refresh locks, fsmonitor hooks, external diff drivers, textconv or checkout/index writes.
		if (input !== undefined) return new Promise<Buffer>((resolve, reject) => {
			const child = execFile("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", ...args], { cwd: root, encoding: "buffer", timeout, maxBuffer: 4 << 20 }, (error, out) => {
				if (error && (error as { code?: unknown }).code !== 1) reject(error); else resolve(out);
			});
			child.stdin?.on("error", reject); child.stdin?.end(input);
		});
		return (await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", ...args], { cwd: root, encoding: "buffer", timeout, maxBuffer: 4 << 20 })).stdout;
	};
	const names = (bytes: Buffer) => { if (!isUtf8(bytes)) throw new Error("Non-UTF-8 Git paths cannot be displayed safely."); return bytes.toString("utf8").split("\0").filter(Boolean); };
	const unavailable = (notice: string): WorkingTreeReview => ({ files: [], comparison: "Working tree review unavailable", compactComparison: "Review unavailable", notice });
	try { if ((await git(["rev-parse", "--is-inside-work-tree"])).toString().trim() !== "true") return unavailable("This folder is not a Git working tree. No files were scanned."); }
	catch { return unavailable("This folder is not an accessible Git working tree. No files were scanned."); }
	let head: string | undefined;
	try { head = (await git(["rev-parse", "--verify", "--quiet", "HEAD"])).toString().trim(); }
	catch (error) { if ((error as { code?: unknown }).code !== 1) return unavailable("Git HEAD could not be resolved safely. No complete working-tree review is available."); }
	const comparison = head ? `Current saved files vs HEAD ${head.slice(0, 12)}` : "No HEAD yet · empty tree vs saved files";
	try {
		const [tracked, other] = await Promise.all([
			head ? git(["diff", "--no-ext-diff", "--no-textconv", "--no-renames", "--name-only", "--relative", "-z", head, "--", "."])
				: git(["ls-files", "--cached", "-z", "--", "."]),
			git(["ls-files", "--others", "--exclude-standard", "-z", "--", "."]),
		]);
		const trackedPaths = new Set(names(tracked)), candidates = [...new Set([...trackedPaths, ...names(other)])];
		const safe = candidates.filter((path) => isProjectPath(path) && !privatePath(path));
		const ignored = safe.length ? new Set(names(await git(["check-ignore", "--no-index", "-z", "--stdin"], safe.join("\0") + "\0"))) : new Set<string>();
		const eligible = safe.filter((path) => !ignored.has(path)), paths = eligible.slice(0, LIMIT);
		const entries = new Map<string, { mode: string; id: string; size: number }>();
		const inHead = paths.filter((path) => trackedPaths.has(path));
		if (head && inHead.length) for (const entry of names(await git(["--literal-pathspecs", "ls-tree", "-z", "-l", head, "--", ...inHead]))) {
			const tab = entry.indexOf("\t"), [mode, , id, size] = entry.slice(0, tab).trim().split(/\s+/);
			entries.set(entry.slice(tab + 1), { mode, id, size: Number(size) });
		}
		let budget = BUDGET, timedOut = false;
		const files: DiffFile[] = [], source = projectFiles(root);
		for (const path of paths) {
			if (Date.now() >= deadline) { timedOut = true; break; }
			const tracked = trackedPaths.has(path), entry = entries.get(path);
			const why = tracked ? "Tracked change · current saved bytes, including staged and unstaged changes." : "Untracked file · not in HEAD or the index.";
			const omit = (reason: string) => files.push({ path, why, unavailable: reason });
			try {
				let info;
				try { info = await lstat(join(root, path)); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
				if (info && !info.isFile() || entry && !["100644", "100755"].includes(entry.mode)) { omit("Symbolic link, submodule or non-regular file; contents not read."); continue; }
				if (budget <= 0 || entry && entry.size > MAX_SIDE_BYTES || info && info.size > MAX_SIDE_BYTES) { omit("Text preview unavailable: size or review budget exceeded."); continue; }
				const beforeBytes = entry ? await git(["cat-file", "blob", entry.id]) : null;
				const afterBytes = await source.readSmall(path, MAX_SIDE_BYTES);
				if (afterBytes === undefined || [beforeBytes, afterBytes].some((bytes) => bytes && (!isUtf8(bytes) || bytes.includes(0)))) { omit("Binary, oversized or changing file; no text preview."); continue; }
				const before = beforeBytes?.toString("utf8") ?? null, after = afterBytes?.toString("utf8") ?? "";
				if (before !== null && !diffText(before) || !diffText(after)) { omit("Not lossless UTF-8 within the text preview limit."); continue; }
				const size = (beforeBytes?.length ?? 0) + (afterBytes?.length ?? 0);
				if (size > budget) { omit("Text preview unavailable: review budget exceeded."); budget = 0; continue; }
				budget -= size;
				if (before === after) { omit("Tracked metadata change; saved text is identical."); continue; }
				files.push({ path, before, after, why: `${why}${afterBytes === null ? " File deleted." : ""}` });
			} catch { omit("File cannot be read safely in this project; no text preview."); }
		}
		return { files, comparison, compactComparison: head ? "Files vs HEAD" : "Files vs empty tree", notice: ["Captured on demand; reopen to refresh. Includes pre-existing changes, not attributed to this Work. No files are sent to the model or to Exercises.",
			...(candidates.length !== eligible.length ? ["Ignored, private or unsafe paths omitted without reading their contents."] : []),
			...(eligible.length > LIMIT ? [`Only the first ${LIMIT} paths are shown.`] : []), ...(timedOut ? ["Capture time limit reached; this inventory is incomplete."] : []), ...(!files.length ? ["No visible changes against this baseline."] : [])].join(" ") };
	} catch { return { ...unavailable("Git inventory could not be captured within its read-only limits. No complete working-tree review is available."), comparison }; }
}
