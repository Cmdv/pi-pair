/** Advisory facts for returning to a plan: has a tracked file moved on since Pair last looked? Metadata only (mtime and size),
 * so it can miss a change or flag a harmless one, and it never says who changed what. */
export type Seen = { mtimeMs: number; size: number };
export type FileReport = { changed: string[]; missing: string[]; unsaved: string[]; unverified: string[]; unsavedUnknown?: true };
export type TrackedAccess = {
	stat(path: string): Promise<Seen | null>; // null: absent; throws when unreadable
	modified?(paths: string[]): Promise<Record<string, boolean>>; // throws when editor state cannot be verified
};

export async function compareTracked(recorded: Record<string, Seen>, io: TrackedAccess): Promise<FileReport> {
	const report: FileReport = { changed: [], missing: [], unsaved: [], unverified: [] };
	for (const [path, before] of Object.entries(recorded)) {
		try {
			const now = await io.stat(path);
			if (!now) report.missing.push(path);
			else if (now.mtimeMs !== before.mtimeMs || now.size !== before.size) report.changed.push(path);
		} catch { report.unverified.push(path); } // Unreadable is not "unchanged".
	}
	const paths = Object.keys(recorded);
	if (io.modified && paths.length) {
		try { const state = await io.modified(paths); report.unsaved = paths.filter((path) => state[path] === true); }
		catch { report.unsavedUnknown = true; }
	}
	return report;
}
export async function record(paths: string[], io: Pick<TrackedAccess, "stat">): Promise<Record<string, Seen>> {
	const seen: Record<string, Seen> = {};
	for (const path of paths) { const now = await io.stat(path); if (now) seen[path] = now; }
	return seen;
}

/** What the user is told on return, and the model with the next request: plain facts, no authorship or meaning. */
export const factsOf = (report: FileReport): string[] => [
	report.changed.length ? `changed: ${report.changed.join(", ")}` : "",
	report.missing.length ? `missing: ${report.missing.join(", ")}` : "",
	report.unsaved.length ? `unsaved changes in the editor: ${report.unsaved.join(", ")}` : "",
	report.unverified.length ? `could not be checked: ${report.unverified.join(", ")}` : "",
	report.unsavedUnknown ? "whether the editor holds unsaved changes could not be checked" : "",
].filter(Boolean);
