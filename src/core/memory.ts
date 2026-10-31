/** Optional user-wide observations. No lesson transcript, execution state or automatic writer lives here. */
import { createHash, randomUUID } from "node:crypto";
import { closeSync, constants, existsSync, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { isDeepStrictEqual } from "node:util";
import { dirname, isAbsolute, join, posix, resolve, win32 } from "node:path";
import { Type, type Static, type TSchema } from "typebox";
import { Value } from "typebox/value";

const text = (maxLength: number) => Type.String({ minLength: 1, maxLength });
const date = Type.String({ pattern: "^\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\d\\.\\d{3}Z$" });
const digest = Type.String({ pattern: "^[a-f0-9]{64}$" });
const uuid = Type.String({ pattern: "^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$" });
const fields = {
	concept: text(100), context: text(200), summary: text(600),
	kind: Type.Union([Type.Literal("self-report"), Type.Literal("reasoning"), Type.Literal("question"), Type.Literal("code")]),
	outcome: Type.Union([Type.Literal("reported"), Type.Literal("demonstrated"), Type.Literal("difficulty")]),
	assistance: Type.Union([Type.Literal("independent"), Type.Literal("assisted"), Type.Literal("unknown")]),
	observedAt: date,
	/** Opaque provenance only; local lesson details must not be copied into this record. */
	source: Type.Object({ lesson: digest, evidence: digest }, { additionalProperties: false }),
};
export const observationDraftSchema = Type.Object(fields, { additionalProperties: false });
export const observationSchema = Type.Object({ ...fields, id: uuid, recordedAt: date, correctedAt: Type.Optional(date), importedAt: Type.Optional(date) }, { additionalProperties: false });
export type ObservationDraft = Static<typeof observationDraftSchema>;
export type Observation = Static<typeof observationSchema>;
const revision = Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER });
const preferencesSchema = Type.Object({ version: Type.Literal(1), revision, enabled: Type.Boolean(), directory: Type.Optional(text(4096)) }, { additionalProperties: false });
const documentSchema = Type.Object({ version: Type.Literal(1), revision, observations: Type.Array(observationSchema, { maxItems: 1000 }) }, { additionalProperties: false });
const backupSchema = Type.Object({ version: Type.Literal(1), observations: Type.Array(observationSchema, { maxItems: 1000 }) }, { additionalProperties: false });
type Preferences = Static<typeof preferencesSchema>;
type Document = Static<typeof documentSchema>;
export type MemorySnapshot = Readonly<{ enabled: boolean; directory: string; custom: boolean; observations: Observation[]; preferences: string; data: string; revision: number }>;
export type MemoryGuard = () => boolean;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const key = (o: ObservationDraft) => JSON.stringify([o.source.lesson, o.source.evidence, o.concept.toLowerCase(), o.context.toLowerCase()]);
const MAX_BYTES = 1024 * 1024;

/** Platform policy, independent of the host running a path-resolution test. Relative environment paths are ignored. */
export function memoryDirectory(platform = process.platform, home = homedir(), env: NodeJS.ProcessEnv = process.env): string {
	if (platform === "win32") return win32.join(env.LOCALAPPDATA && win32.isAbsolute(env.LOCALAPPDATA) ? env.LOCALAPPDATA : win32.join(home, "AppData", "Local"), "pi-pair");
	if (platform === "darwin") return posix.join(home, ".config", "pi-pair");
	return posix.join(env.XDG_DATA_HOME && posix.isAbsolute(env.XDG_DATA_HOME) ? env.XDG_DATA_HOME : posix.join(home, ".local", "share"), "pi-pair");
}
function canonical(path: string): string {
	if (existsSync(path)) { if (lstatSync(path).isSymbolicLink()) throw new Error("Learning memory does not follow a selected directory symlink."); return realpathSync(path); }
	const parent = dirname(path);
	if (parent === path) return path;
	return join(canonical(parent), path.slice(parent.length).replace(/^[/\\]+/, ""));
}
function read(path: string): string | undefined {
	try {
		if (lstatSync(path).isSymbolicLink()) throw new Error("Learning memory does not follow file symlinks.");
		const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
		try {
			const stat = fstatSync(fd);
			if (!stat.isFile() || stat.size > MAX_BYTES || process.platform !== "win32" && (stat.mode & 0o077)) throw new Error("Learning memory needs a private regular file (0600), at most 1 MiB.");
			return new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(fd));
		} finally { closeSync(fd); }
	} catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined; throw error; }
}
function parse<T>(raw: string, schema: TSchema, label: string): T {
	let value: unknown;
	try { value = JSON.parse(raw); } catch { throw new Error(`Invalid ${label}; no data was changed.`); }
	if (!Value.Check(schema, value)) throw new Error(`Invalid ${label}; no data was changed.`);
	return value as T;
}
export function validateMemoryText(value: string): void {
	if (value !== value.trim() || /[\x00-\x1f\x7f]|```|https?:\/\/|file:\/\/|\/(?:Users|home|private|var)\/|[A-Za-z]:[\\/]|-----BEGIN|\b(?:sk-[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]+|ghp_[A-Za-z0-9]+)/.test(value)) throw new Error("Use compact conceptual observations, not code, paths, identifiers, URLs or secrets. Review privacy before saving.");
}
function compact(o: ObservationDraft) {
	for (const value of [o.concept, o.context, o.summary]) validateMemoryText(value);
	if (!Number.isFinite(Date.parse(o.observedAt)) || new Date(o.observedAt).toISOString() !== o.observedAt) throw new Error("Invalid observation date.");
	if ((o.kind === "self-report") !== (o.outcome === "reported")) throw new Error("Self-reported knowledge must remain reported, not demonstrated.");
}
export function validateObservationDraft(draft: ObservationDraft): void {
	if (!Value.Check(observationDraftSchema, draft)) throw new Error("Invalid proposed learning observation.");
	compact(draft);
}
function checkObservations(observations: Observation[]) {
	const ids = new Set<string>(), sources = new Set<string>();
	for (const o of observations) {
		compact(o);
		for (const at of [o.recordedAt, o.correctedAt, o.importedAt].filter((v): v is string => !!v)) if (!Number.isFinite(Date.parse(at)) || new Date(at).toISOString() !== at) throw new Error("Invalid observation date.");
		if (ids.has(o.id) || sources.has(key(o))) throw new Error("Duplicate observation identity or evidence.");
		ids.add(o.id); sources.add(key(o));
	}
}
function ensureDirectory(path: string) {
	mkdirSync(path, { recursive: true, mode: 0o700 });
	if (!lstatSync(path).isDirectory() || lstatSync(path).isSymbolicLink()) throw new Error("Learning memory needs a real directory.");
}
function privateWrite(path: string, value: unknown, exclusive = false) {
	const raw = JSON.stringify(value, null, 2) + "\n";
	if (Buffer.byteLength(raw) > MAX_BYTES) throw new Error("Learning memory exceeds its 1 MiB limit.");
	const tmp = exclusive ? path : `${path}.${randomUUID()}.tmp`;
	let fd: number | undefined, created = false, finished = false;
	try {
		fd = openSync(tmp, "wx", 0o600); created = true; writeFileSync(fd, raw); fsyncSync(fd); closeSync(fd); fd = undefined;
		if (!exclusive) renameSync(tmp, path);
		finished = true;
	} finally { if (fd !== undefined) closeSync(fd); if (created && (!exclusive || !finished) && existsSync(tmp)) unlinkSync(tmp); }
}
function locked<T>(paths: string[], action: () => T): T {
	const held: { path: string; fd: number }[] = [];
	try {
		for (const path of [...new Set(paths)].sort()) {
			ensureDirectory(dirname(path));
			try { held.push({ path, fd: openSync(path, "wx", 0o600) }); }
			catch (error) { if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new Error(`Learning memory is busy or has an interrupted lock: ${path}. Retry; only remove a stale lock after all Pair processes have stopped.`); throw error; }
		}
		return action();
	} finally { for (const { path, fd } of held.reverse()) { closeSync(fd); unlinkSync(path); } }
}

export class LearningMemory {
	readonly defaultDirectory: string;
	private readonly home: string;
	constructor(home = homedir(), platform = process.platform, env: NodeJS.ProcessEnv = process.env) { this.home = home; this.defaultDirectory = memoryDirectory(platform, home, env); }
	private get preferencesFile() { return join(canonical(this.defaultDirectory), "learning-preferences.json"); }
	private preferences(): { value?: Preferences; raw?: string } {
		const raw = read(this.preferencesFile);
		const value = raw === undefined ? undefined : parse<Preferences>(raw, preferencesSchema, "learning preferences");
		if (value?.directory && !isAbsolute(value.directory)) throw new Error("Invalid learning-memory directory in preferences; nothing was changed.");
		return { raw, value };
	}
	snapshot(): MemorySnapshot {
		const prefs = this.preferences(), directory = canonical(prefs.value?.directory ?? this.defaultDirectory), raw = read(join(directory, "learning-memory.json"));
		const doc = raw === undefined ? undefined : parse<Document>(raw, documentSchema, "learning memory");
		if (doc) checkObservations(doc.observations);
		return { enabled: prefs.value?.enabled ?? false, directory, custom: prefs.value?.directory !== undefined, observations: doc?.observations ?? [], preferences: prefs.raw === undefined ? "missing" : hash(prefs.raw), data: raw === undefined ? "missing" : hash(raw), revision: doc?.revision ?? 0 };
	}
	private current(expected: MemorySnapshot, guard: MemoryGuard): MemorySnapshot {
		if (!guard()) throw new Error("Learning memory action was cancelled; nothing was saved.");
		const now = this.snapshot();
		if (now.preferences !== expected.preferences || now.data !== expected.data || now.directory !== expected.directory) throw new Error("Learning memory changed. Reopen and review the action; nothing was saved.");
		return now;
	}
	/** Read-only consent/CAS check; never creates files or restores execution authority. */
	readEnabled(expected: MemorySnapshot, guard: MemoryGuard = () => true): MemorySnapshot {
		const now = this.current(expected, guard);
		if (!expected.enabled || !now.enabled) throw new Error("Enable learning memory before starting a new lesson request.");
		return now;
	}
	available(expected: MemorySnapshot): boolean { try { this.readEnabled(expected); return true; } catch { return false; } }
	private change(expected: MemorySnapshot, edit: (observations: Observation[]) => Observation[], guard: MemoryGuard): MemorySnapshot {
		this.current(expected, guard);
		return locked([this.preferencesFile + ".lock", join(expected.directory, "learning-memory.json.lock")], () => {
			const now = this.current(expected, guard), observations = edit(structuredClone(now.observations));
			checkObservations(observations);
			const doc: Document = { version: 1, revision: now.revision + 1, observations };
			if (!Value.Check(documentSchema, doc)) throw new Error("Invalid or full learning memory; no data was changed.");
			this.current(expected, guard); privateWrite(join(now.directory, "learning-memory.json"), doc);
			return this.snapshot();
		});
	}
	setEnabled(expected: MemorySnapshot, enabled: boolean, guard: MemoryGuard = () => true): MemorySnapshot {
		this.current(expected, guard);
		return locked([this.preferencesFile + ".lock", join(expected.directory, "learning-memory.json.lock")], () => {
			this.current(expected, guard); const prefs = this.preferences().value;
			this.savePreferences({ version: 1, revision: (prefs?.revision ?? 0) + 1, enabled, ...(prefs?.directory ? { directory: prefs.directory } : {}) });
			return this.snapshot();
		});
	}
	setDirectory(expected: MemorySnapshot, input: string, guard: MemoryGuard = () => true): MemorySnapshot {
		this.current(expected, guard);
		const path = input.trim(), expanded = path === "~" || path.startsWith("~/") || path.startsWith("~\\") ? join(this.home, path.slice(2)) : path;
		if (path && !isAbsolute(expanded)) throw new Error("Choose an absolute memory directory (or ~/...), not a project-relative path.");
		const directory = path ? canonical(resolve(expanded)) : undefined;
		// Validate without moving, importing or deleting either record. Switching disables use.
		if (directory && existsSync(directory) && !lstatSync(directory).isDirectory()) throw new Error("Learning memory needs a directory.");
		const raw = read(join(directory ?? canonical(this.defaultDirectory), "learning-memory.json"));
		if (raw !== undefined) checkObservations(parse<Document>(raw, documentSchema, "learning memory at the selected location").observations);
		return locked([this.preferencesFile + ".lock", join(directory ?? canonical(this.defaultDirectory), "learning-memory.json.lock")], () => {
			this.current(expected, guard); const prefs = this.preferences().value;
			const latest = read(join(directory ?? canonical(this.defaultDirectory), "learning-memory.json"));
			if (latest !== undefined) checkObservations(parse<Document>(latest, documentSchema, "learning memory at the selected location").observations);
			this.savePreferences({ version: 1, revision: (prefs?.revision ?? 0) + 1, enabled: false, ...(directory ? { directory } : {}) });
			return this.snapshot();
		});
	}
	private savePreferences(preferences: Preferences) {
		if (!Value.Check(preferencesSchema, preferences)) throw new Error("Invalid learning preferences; nothing was changed.");
		privateWrite(this.preferencesFile, preferences);
	}
	/** Call only after explicit review of this exact proposed observation. */
	approve(expected: MemorySnapshot, draft: ObservationDraft, guard: MemoryGuard = () => true): MemorySnapshot {
		validateObservationDraft(draft);
		return this.change(expected, (observations) => {
			if (!expected.enabled) throw new Error("Enable learning memory before saving observations.");
			const old = observations.find((o) => key(o) === key(draft));
			if (old) { const { id: _, recordedAt: __, correctedAt: ___, importedAt: ____, ...original } = old; if (!isDeepStrictEqual(original, draft)) throw new Error("This evidence already has a different observation; correct it explicitly instead."); }
			else observations.push({ ...draft, id: randomUUID(), recordedAt: new Date().toISOString() });
			return observations;
		}, guard);
	}
	correct(expected: MemorySnapshot, id: string, change: Partial<Pick<ObservationDraft, "concept" | "context" | "summary" | "assistance">>, guard: MemoryGuard = () => true): MemorySnapshot {
		if (!Object.keys(change).length || Object.keys(change).some((k) => !["concept", "context", "summary", "assistance"].includes(k))) throw new Error("Only conceptual text and assistance can be corrected; forget invalid evidence instead.");
		return this.change(expected, (observations) => {
			const old = observations.find((o) => o.id === id); if (!old) throw new Error("This observation no longer exists.");
			Object.assign(old, change, { correctedAt: new Date().toISOString() }); return observations;
		}, guard);
	}
	forget(expected: MemorySnapshot, topic?: string, guard: MemoryGuard = () => true): MemorySnapshot { return this.change(expected, (observations) => topic === undefined ? [] : observations.filter((o) => o.concept.toLowerCase() !== topic.toLowerCase()), guard); }
	forgetObservation(expected: MemorySnapshot, id: string, guard: MemoryGuard = () => true): MemorySnapshot { return this.change(expected, (observations) => observations.filter((o) => o.id !== id), guard); }
	readImport(path: string): Observation[] {
		const raw = read(resolve(path)); if (raw === undefined) throw new Error("The memory backup does not exist.");
		const observations = parse<Static<typeof backupSchema>>(raw, backupSchema, "learning-memory backup").observations;
		checkObservations(observations); return observations;
	}
	importReviewed(expected: MemorySnapshot, incoming: Observation[], guard: MemoryGuard = () => true): MemorySnapshot {
		if (!Value.Check(backupSchema, { version: 1, observations: incoming })) throw new Error("Invalid learning-memory import."); checkObservations(incoming);
		return this.change(expected, (observations) => {
			for (const o of incoming) {
				const old = observations.find((item) => item.id === o.id || key(item) === key(o));
				if (old) { const comparable = ({ id: _, recordedAt: __, importedAt: ___, ...rest }: Observation) => rest; if (!isDeepStrictEqual(comparable(old), comparable(o))) throw new Error("Import conflicts with existing observations; nothing was changed."); }
				else observations.push({ ...o, importedAt: new Date().toISOString() });
			}
			return observations;
		}, guard);
	}
	export(expected: MemorySnapshot, path: string, guard: MemoryGuard = () => true): void {
		this.current(expected, guard);
		if (!isAbsolute(path)) throw new Error("Choose an absolute backup file path.");
		const target = join(canonical(dirname(path)), path.slice(dirname(path).length).replace(/^[/\\]+/, ""));
		if ([this.preferencesFile, this.preferencesFile + ".lock", join(expected.directory, "learning-memory.json"), join(expected.directory, "learning-memory.json.lock")].some((reserved) => reserved.toLowerCase() === target.toLowerCase())) throw new Error("Choose a separate backup file, not a learning-memory data or lock file.");
		locked([this.preferencesFile + ".lock", join(expected.directory, "learning-memory.json.lock")], () => {
			const now = this.current(expected, guard);
			privateWrite(target, { version: 1, observations: now.observations }, true);
		});
	}
}
