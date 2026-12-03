/** A single displayed target's named files. Observing saved bytes grants no check, pass or request authority. */
import { realpathSync, watch } from "node:fs";
import { within } from "../source-effects.ts";
import { basename, dirname, join } from "node:path";
import { sha256 } from "../../core/files/hash.ts";
import { projectFiles } from "../../core/files/project-files.ts";
import { isProjectPath } from "../../../protocol/paths.ts";

export type SavedChangeState = { changed: string[]; pending: boolean; error?: string };
type Baseline = Record<string, string | null | undefined>;
type Host = { read?: (root: string, path: string) => Promise<Buffer | null>; watch?: typeof watch; interval?: number };
export function savedChanges(changed: () => void, host: Host = {}) {
	let current: { key: string; state: SavedChangeState; stop: () => void } | undefined;
	let used = false;
	const clear = () => { const old = current; current = undefined; old?.stop(); };
	function observe(root: string, owner: string, baseline: Baseline): SavedChangeState {
		used = true;
		const entries = Object.entries(baseline).sort(([a], [b]) => a.localeCompare(b));
		if (!entries.length || entries.some(([path]) => !isProjectPath(path))) { clear(); return { changed: [], pending: false, error: "No comparable named source files." }; }
		// JSON preserves an unknown baseline separately from an assessed absent file.
		const key = JSON.stringify([root, owner, entries.map(([path, digest]) => [path, digest === undefined ? { unknown: true } : digest])]);
		if (current?.key === key) return current.state;
		clear();
		const closers: (() => void)[] = [];
		const target = current = { key, state: { changed: [], pending: true } as SavedChangeState, stop: () => { for (const close of closers) close(); } };
		let revision = 0, running = false, again = false;
		const read = host.read ?? ((cwd: string, path: string) => projectFiles(cwd).read(path));
		const refresh = async (event = true) => {
			if (current !== target) return;
			if (running) { if (event) { revision++; again = true; } return; }
			running = true;
			const ticket = ++revision;
			let state: SavedChangeState;
			try {
				const bytes = await Promise.all(entries.map(async ([path, digest]) => [path, (await read(root, path)), digest] as const));
				state = { changed: bytes.filter(([, data, digest]) => (data === null ? null : sha256(data)) !== digest).map(([path]) => path), pending: false };
			} catch { state = { changed: [], pending: false, error: "Saved files could not be compared." }; }
			running = false;
			if (current !== target) return;
			if (ticket === revision && JSON.stringify(target.state) !== JSON.stringify(state)) { target.state = state; changed(); }
			if (again) { again = false; void refresh(); }
		};
		// Parent watches survive rename-save. Filtering excludes unrelated saves, including editor temporary files.
		for (const folder of new Set(entries.map(([path]) => dirname(join(root, path))))) {
			const names = new Set(entries.filter(([path]) => dirname(join(root, path)) === folder).map(([path]) => basename(path)));
			try {
				const top = realpathSync(root), realFolder = realpathSync(folder);
				if (!within(top, realFolder)) continue;
				const watcher = (host.watch ?? watch)(realFolder, { persistent: false }, (_event, name) => { if (!name || names.has(String(name))) void refresh(); });
				watcher.on("error", () => { watcher.close(); }); closers.push(() => watcher.close());
			} catch { /* A named parent can be absent or replaced. The bounded named-file poll below recovers it. */ }
		}
		// Also recover missing/replaced directories and platforms that coalesce/drop rename events. Never walk the project.
		const timer = setInterval(() => { void refresh(false); }, host.interval ?? 500); timer.unref(); closers.push(() => clearInterval(timer));
		void refresh(); return target.state;
	}
	return { observe, clear, begin: () => { used = false; }, end: () => { if (!used) clear(); } };
}
