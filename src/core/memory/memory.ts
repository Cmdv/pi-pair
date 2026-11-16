/** Reviewed user-wide observations in the global database; project fields are provenance, not ownership. */
import { randomUUID } from "node:crypto";
import { closeSync, constants, existsSync, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { Type, type Static, type TSchema } from "typebox";
import { Value } from "typebox/value";
import { openGlobalWorkspaceReader, openGlobalWorkspaceWriter } from "../storage/global/connection.ts";
import { globalWorkspaceLocation } from "../storage/global/location.ts";
import { listGlobalProjects } from "../storage/global/catalog.ts";
import { WorkspaceWriterLease } from "../storage/lease.ts";

const text = (maxLength: number) => Type.String({ minLength: 1, maxLength });
const date = Type.String({ pattern: "^\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\d\\.\\d{3}Z$" });
const digest = Type.String({ pattern: "^[a-f0-9]{64}$" });
const uuid = Type.String({ pattern: "^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$" });
const projectIdSchema = Type.String({ minLength: 1, maxLength: 200, pattern: "^[a-zA-Z0-9_-]+$" });
const projectSchema = Type.Object({ id: projectIdSchema, name: text(200) }, { additionalProperties: false });
export type MemoryProject = Static<typeof projectSchema>;
const linkSchema = Type.Object({ originId: projectIdSchema, project: projectSchema }, { additionalProperties: false });
const linkChangeSchema = Type.Object({ originId: projectIdSchema, project: Type.Union([projectSchema, Type.Null()]) }, { additionalProperties: false });
export type MemoryProjectLink = Static<typeof linkSchema>;
export type MemoryProjectLinkChange = Static<typeof linkChangeSchema>;
export type MemoryImportOptions = { links?: MemoryProjectLinkChange[]; cwd?: string };
const fields = {
	concept: text(100), context: text(200), summary: text(600),
	kind: Type.Union([Type.Literal("self-report"), Type.Literal("reasoning"), Type.Literal("question"), Type.Literal("code")]),
	outcome: Type.Union([Type.Literal("reported"), Type.Literal("demonstrated"), Type.Literal("difficulty")]),
	assistance: Type.Union([Type.Literal("independent"), Type.Literal("assisted"), Type.Literal("unknown")]),
	observedAt: date,
	/** A captured display name and stable project identity, never the absolute project path. */
	project: Type.Optional(projectSchema),
	/** Opaque evidence provenance; no local lesson details. */
	source: Type.Object({ lesson: digest, evidence: digest }, { additionalProperties: false }),
};
export const observationDraftSchema = Type.Object(fields, { additionalProperties: false });
export const observationSchema = Type.Object({ ...fields, id: uuid, recordedAt: date, correctedAt: Type.Optional(date), importedAt: Type.Optional(date) }, { additionalProperties: false });
export type ObservationDraft = Static<typeof observationDraftSchema>;
export type Observation = Static<typeof observationSchema>;
const observationsSchema = Type.Array(observationSchema, { maxItems: 1000 });
const backupSchema = Type.Object({ version: Type.Literal(1), observations: observationsSchema }, { additionalProperties: false });
export type MemorySnapshot = Readonly<{ enabled: boolean; database: string; observations: Observation[]; projectLinks: MemoryProjectLink[]; preferences: string; data: string; revision: number }>;
export type MemoryImportItem = { observation: Observation; status: "new" | "duplicate" | "conflict"; existing: Observation[] };
export type MemoryImportPreview = { items: MemoryImportItem[]; newCount: number; duplicateCount: number; conflictCount: number; issues: string[] };
export type MemoryGuard = () => boolean;
const key = (o: ObservationDraft) => JSON.stringify([o.project?.id ?? null, o.source.lesson, o.source.evidence, o.concept.toLowerCase(), o.context.toLowerCase()]);
const MAX_BYTES = 1024 * 1024;

function canonical(path: string): string {
	if (existsSync(path)) { if (lstatSync(path).isSymbolicLink()) throw new Error("Learning memory does not follow a selected directory symlink."); return realpathSync(path); }
	const parent = dirname(path);
	if (parent === path) return path;
	return join(canonical(parent), basename(path));
}
/** JSON is only a portable, explicitly reviewed import/export format. */
function readBackup(path: string): string | undefined {
	try {
		if (lstatSync(path).isSymbolicLink()) throw new Error("Learning memory does not follow file symlinks.");
		const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
		try {
			const stat = fstatSync(fd);
			if (!stat.isFile() || stat.nlink !== 1 || stat.size > MAX_BYTES || process.platform !== "win32" && (stat.mode & 0o077)) throw new Error("Learning memory needs a private regular file (0600), at most 1 MiB.");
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
function checkProject(project: MemoryProject) {
	if (!Value.Check(projectSchema, project)) throw new Error("Invalid memory project.");
	validateMemoryText(project.name);
	if (/[\\/]/.test(project.name)) throw new Error("Use a project name, not a project path.");
}
function compact(o: ObservationDraft) {
	for (const value of [o.concept, o.context, o.summary]) validateMemoryText(value);
	if (o.project) checkProject(o.project);
	if (!Number.isFinite(Date.parse(o.observedAt)) || new Date(o.observedAt).toISOString() !== o.observedAt) throw new Error("Invalid observation date.");
	if ((o.kind === "self-report") !== (o.outcome === "reported")) throw new Error("Self-reported knowledge must remain reported, not demonstrated.");
}
export function validateObservationDraft(draft: ObservationDraft): void {
	if (!Value.Check(observationDraftSchema, draft)) throw new Error("Invalid proposed learning observation.");
	compact(draft);
}
function checkObservations(observations: Observation[]) {
	if (!Value.Check(observationsSchema, observations) || Buffer.byteLength(JSON.stringify({ version: 1, observations }, null, 2) + "\n") > MAX_BYTES) throw new Error("Invalid or full learning memory; no data was changed.");
	const ids = new Set<string>(), sources = new Set<string>();
	for (const o of observations) {
		compact(o);
		for (const at of [o.recordedAt, o.correctedAt, o.importedAt].filter((v): v is string => !!v)) if (!Number.isFinite(Date.parse(at)) || new Date(at).toISOString() !== at) throw new Error("Invalid observation date.");
		if (ids.has(o.id) || sources.has(key(o))) throw new Error("Duplicate observation identity or evidence.");
		ids.add(o.id); sources.add(key(o));
	}
}

/** Links add local relevance without rewriting origin or following transitive/name matches. */
export function memoryMatchesProject(observation: Observation, project: MemoryProject, links: readonly MemoryProjectLink[] = []): boolean {
	return !!observation.project && (observation.project.id === project.id || links.some((link) => link.originId === observation.project!.id && link.project.id === project.id));
}
export function memoryExportObservations(snapshot: MemorySnapshot, project?: MemoryProject): Observation[] {
	return structuredClone(project ? snapshot.observations.filter((o) => memoryMatchesProject(o, project, snapshot.projectLinks)) : snapshot.observations);
}
function checkLinks(links: MemoryProjectLink[], observations: Observation[]) {
	if (!Value.Check(Type.Array(linkSchema, { maxItems: 1000 }), links)) throw new Error("Invalid memory project links.");
	const origins = new Set(observations.flatMap((o) => o.project ? [o.project.id] : [])), seen = new Set<string>();
	for (const link of links) {
		checkProject(link.project);
		if (!origins.has(link.originId) || seen.has(link.originId) || link.originId === link.project.id) throw new Error("Invalid memory project link origin.");
		seen.add(link.originId);
	}
}
function analyzeImport(snapshot: MemorySnapshot, incoming: Observation[]): MemoryImportPreview {
	checkObservations(incoming);
	const comparable = ({ id: _, recordedAt: __, importedAt: ___, ...rest }: Observation) => rest;
	const items: MemoryImportItem[] = incoming.map((observation) => {
		// Check both identities: a crossed ID/evidence collision must not be mistaken for a duplicate.
		const existing = snapshot.observations.filter((o) => o.id === observation.id || key(o) === key(observation));
		const status = !existing.length ? "new" : existing.every((o) => isDeepStrictEqual(comparable(o), comparable(observation))) ? "duplicate" : "conflict";
		return { observation, status, existing };
	});
	const added = items.filter((item) => item.status === "new"), issues: string[] = [];
	try { checkObservations([...snapshot.observations, ...added.map(({ observation }) => ({ ...observation, importedAt: new Date().toISOString() }))]); }
	catch (error) { issues.push(error instanceof Error ? error.message : String(error)); }
	return { items, newCount: added.length, duplicateCount: items.filter((item) => item.status === "duplicate").length, conflictCount: items.filter((item) => item.status === "conflict").length, issues };
}

export class LearningMemory {
	readonly agentDirectory: string;
	readonly database: string;
	constructor(agentDirectory = getAgentDir()) {
		this.agentDirectory = canonical(resolve(agentDirectory));
		this.database = join(this.agentDirectory, "pi-pair", "workspace.sqlite");
	}
	/** Resolve the same project as Work storage; neither registers a project nor creates storage. */
	project(cwd: string): MemoryProject {
		const location = globalWorkspaceLocation(cwd, this.agentDirectory);
		return { id: location.projectId, name: basename(location.project.root) };
	}
	/** Registered local projects plus the current root, even before it owns any Work. */
	localProjects(cwd?: string): MemoryProject[] {
		const reader = openGlobalWorkspaceReader(this.agentDirectory);
		let projects: MemoryProject[] = [];
		try { if (reader) projects = reader.snapshot(listGlobalProjects).map((p) => ({ id: p.id, name: basename(p.root) })); }
		finally { reader?.close(); }
		if (cwd) { const current = this.project(cwd); if (!projects.some((p) => p.id === current.id)) projects.push(current); }
		return projects;
	}
	private read(db?: DatabaseSync): MemorySnapshot {
		const settings = db?.prepare("SELECT * FROM learning_memory_settings WHERE id = 1").get();
		const observations = (db?.prepare("SELECT * FROM learning_observations ORDER BY recorded_at, id").all() ?? []).map((row) => ({
			id: row.id, concept: row.concept, context: row.context, summary: row.summary, kind: row.kind, outcome: row.outcome, assistance: row.assistance,
			observedAt: row.observed_at, recordedAt: row.recorded_at,
			...(row.corrected_at !== null ? { correctedAt: row.corrected_at } : {}), ...(row.imported_at !== null ? { importedAt: row.imported_at } : {}),
			...(row.project_id !== null ? { project: { id: row.project_id, name: row.project_name } } : {}),
			source: { lesson: row.source_lesson, evidence: row.source_evidence },
		})) as Observation[];
		const projectLinks = (db?.prepare("SELECT * FROM learning_project_links ORDER BY origin_project_id").all() ?? []).map((row) => ({ originId: row.origin_project_id, project: { id: row.local_project_id, name: row.local_project_name } })) as MemoryProjectLink[];
		checkObservations(observations); checkLinks(projectLinks, observations);
		return { enabled: settings ? settings.enabled === 1 : true, database: this.database, observations, projectLinks, preferences: String(settings?.preferences_revision ?? "missing"), data: String(settings?.data_revision ?? "missing"), revision: Number(settings?.revision ?? 0) };
	}
	snapshot(): MemorySnapshot {
		const reader = openGlobalWorkspaceReader(this.agentDirectory);
		if (!reader) return this.read();
		try { return reader.snapshot((db) => this.read(db)); } finally { reader.close(); }
	}
	private current(expected: MemorySnapshot, guard: MemoryGuard, db?: DatabaseSync): MemorySnapshot {
		if (!guard()) throw new Error("Learning memory action was cancelled; nothing was saved.");
		const now = db ? this.read(db) : this.snapshot();
		if (now.preferences !== expected.preferences || now.data !== expected.data || now.database !== expected.database) throw new Error("Learning memory changed. Reopen and review the action; nothing was saved.");
		return now;
	}
	/** Read-only consent/CAS check; never creates storage or restores execution authority. */
	readEnabled(expected: MemorySnapshot, guard: MemoryGuard = () => true): MemorySnapshot {
		const now = this.current(expected, guard);
		if (!expected.enabled || !now.enabled) throw new Error("Enable learning memory before starting a new lesson request.");
		return now;
	}
	available(expected: MemorySnapshot): boolean { try { this.readEnabled(expected); return true; } catch { return false; } }
	private async change(expected: MemorySnapshot, edit: (now: MemorySnapshot) => MemorySnapshot, guard: MemoryGuard): Promise<MemorySnapshot> {
		this.current(expected, guard);
		const dir = dirname(this.database), owner = new WorkspaceWriterLease(dir, (create) => {
			for (const path of [this.agentDirectory, dir]) {
				if (!existsSync(path)) { if (!create) return false; mkdirSync(path, { recursive: true, mode: 0o700 }); }
				const stat = lstatSync(path);
				if (!stat.isDirectory() || stat.isSymbolicLink() || realpathSync(path) !== path) throw new Error(`Unsafe workspace directory: ${path}`);
			}
			return true;
		});
		owner.acquire();
		try {
			const lease = owner.assert();
			const result = lease.queue.then(() => {
				this.current(expected, guard);
				// Schema initialization may create an empty DB. Request/CAS checks resume once it is readable.
				let ready = false;
				const writer = openGlobalWorkspaceWriter(this.agentDirectory, () => { owner.assert(); if (ready) this.current(expected, guard); }, () => { owner.assert(); });
				ready = true;
				try {
					writer.read((db) => db.exec("PRAGMA secure_delete = ON"));
					return writer.write((db) => {
						const now = this.current(expected, guard, db), changed = edit(structuredClone(now));
						// Forgetting the last observation from an origin also forgets its local association.
						const origins = new Set(changed.observations.flatMap((o) => o.project ? [o.project.id] : []));
						const next = { ...changed, projectLinks: changed.projectLinks.filter((link) => origins.has(link.originId)) };
						checkObservations(next.observations); checkLinks(next.projectLinks, next.observations);
						if (!Number.isSafeInteger(next.revision)) throw new Error("Learning memory revision limit reached.");
						db.prepare(`INSERT INTO learning_memory_settings VALUES (1, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET
							enabled=excluded.enabled, preferences_revision=excluded.preferences_revision, data_revision=excluded.data_revision, revision=excluded.revision`)
							.run(Number(next.enabled), next.preferences, next.data, next.revision);
						if (next.data !== now.data) {
							db.exec("DELETE FROM learning_observations");
							const insert = db.prepare(`INSERT INTO learning_observations (id, evidence_key, project_id, project_name, concept, context, summary, kind, outcome, assistance, observed_at, recorded_at, corrected_at, imported_at, source_lesson, source_evidence) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
							for (const o of next.observations) insert.run(o.id, key(o), o.project?.id ?? null, o.project?.name ?? null, o.concept, o.context, o.summary, o.kind, o.outcome, o.assistance, o.observedAt, o.recordedAt, o.correctedAt ?? null, o.importedAt ?? null, o.source.lesson, o.source.evidence);
							db.exec("DELETE FROM learning_project_links");
							const link = db.prepare("INSERT INTO learning_project_links VALUES (?, ?, ?)");
							for (const { originId, project } of next.projectLinks) link.run(originId, project.id, project.name);
						}
						return this.read(db);
					}).value;
				} finally { writer.close(); }
			});
			lease.queue = result.then(() => undefined, () => undefined);
			return await result;
		} finally { await owner.release(); }
	}
	private changeObservations(expected: MemorySnapshot, edit: (observations: Observation[]) => Observation[], guard: MemoryGuard): Promise<MemorySnapshot> {
		return this.change(expected, (now) => ({ ...now, observations: edit(now.observations), data: randomUUID(), revision: now.revision + 1 }), guard);
	}
	setEnabled(expected: MemorySnapshot, enabled: boolean, guard: MemoryGuard = () => true): Promise<MemorySnapshot> {
		return this.change(expected, (now) => {
			if (typeof enabled !== "boolean") throw new Error("Invalid learning preferences; nothing was changed.");
			return { ...now, enabled, preferences: randomUUID() };
		}, guard);
	}
	/** Call only after explicit review of this exact proposed observation, including its project name. */
	approve(expected: MemorySnapshot, draft: ObservationDraft, guard: MemoryGuard = () => true): Promise<MemorySnapshot> {
		validateObservationDraft(draft);
		const reviewed = structuredClone(draft);
		return this.changeObservations(expected, (observations) => {
			if (!expected.enabled) throw new Error("Enable learning memory before saving observations.");
			const old = observations.find((o) => key(o) === key(reviewed));
			if (old) { const { id: _, recordedAt: __, correctedAt: ___, importedAt: ____, ...original } = old; if (!isDeepStrictEqual(original, reviewed)) throw new Error("This evidence already has a different observation; correct it explicitly instead."); }
			else observations.push({ ...reviewed, id: randomUUID(), recordedAt: new Date().toISOString() });
			return observations;
		}, guard);
	}
	correct(expected: MemorySnapshot, id: string, change: Partial<Pick<ObservationDraft, "concept" | "context" | "summary" | "assistance">>, guard: MemoryGuard = () => true): Promise<MemorySnapshot> {
		if (!Object.keys(change).length || Object.keys(change).some((k) => !["concept", "context", "summary", "assistance"].includes(k))) throw new Error("Only conceptual text and assistance can be corrected; forget invalid evidence instead.");
		const reviewed = structuredClone(change);
		return this.changeObservations(expected, (observations) => {
			const old = observations.find((o) => o.id === id); if (!old) throw new Error("This observation no longer exists.");
			Object.assign(old, reviewed, { correctedAt: new Date().toISOString() }); return observations;
		}, guard);
	}
	forget(expected: MemorySnapshot, topic?: string, guard: MemoryGuard = () => true): Promise<MemorySnapshot> { return this.changeObservations(expected, (observations) => topic === undefined ? [] : observations.filter((o) => o.concept.toLowerCase() !== topic.toLowerCase()), guard); }
	forgetObservation(expected: MemorySnapshot, id: string, guard: MemoryGuard = () => true): Promise<MemorySnapshot> { return this.changeObservations(expected, (observations) => observations.filter((o) => o.id !== id), guard); }
	readImport(path: string): Observation[] {
		if (!isAbsolute(path)) throw new Error("Choose an absolute backup file path.");
		const raw = readBackup(path); if (raw === undefined) throw new Error("The memory backup does not exist.");
		const observations = parse<Static<typeof backupSchema>>(raw, backupSchema, "learning-memory backup").observations;
		checkObservations(observations); return observations;
	}
	previewImport(expected: MemorySnapshot, incoming: Observation[], guard: MemoryGuard = () => true): MemoryImportPreview {
		return structuredClone(analyzeImport(this.current(expected, guard), incoming));
	}
	private applyLinks(now: MemorySnapshot, changes: MemoryProjectLinkChange[], origins: Set<string>, cwd?: string): MemoryProjectLink[] {
		if (!Value.Check(Type.Array(linkChangeSchema, { maxItems: 1000 }), changes)) throw new Error("Invalid memory project link choices.");
		const links = new Map(now.projectLinks.map((link) => [link.originId, link])), seen = new Set<string>();
		const local = changes.some((link) => link.project) ? this.localProjects(cwd) : [];
		for (const change of changes) {
			if (!origins.has(change.originId) || seen.has(change.originId)) throw new Error("Choose a project origin present in the reviewed observations.");
			seen.add(change.originId);
			if (change.project) {
				checkProject(change.project);
				if (change.project.id === change.originId || !local.some((p) => isDeepStrictEqual(p, change.project))) throw new Error("The chosen local project changed or is unavailable; review the project link again.");
				links.set(change.originId, { originId: change.originId, project: change.project });
			} else links.delete(change.originId);
		}
		return [...links.values()];
	}
	/** Links and observations commit together; incoming provenance and local preferences are never overwritten. */
	importReviewed(expected: MemorySnapshot, incoming: Observation[], guard: MemoryGuard = () => true, options: MemoryImportOptions = {}): Promise<MemorySnapshot> {
		checkObservations(incoming);
		const reviewed = structuredClone(incoming), choices = structuredClone(options);
		return this.change(expected, (now) => {
			const preview = analyzeImport(now, reviewed);
			if (preview.conflictCount) throw new Error("Import conflicts with existing observations; nothing was changed.");
			if (preview.issues.length) throw new Error(preview.issues.join("\n"));
			const importedAt = new Date().toISOString(), origins = new Set(reviewed.flatMap((o) => o.project ? [o.project.id] : []));
			const projectLinks = this.applyLinks(now, choices.links ?? [], origins, choices.cwd);
			return { ...now, projectLinks, observations: [...now.observations, ...preview.items.filter((item) => item.status === "new").map(({ observation }) => ({ ...observation, importedAt }))], data: randomUUID(), revision: now.revision + 1 };
		}, guard);
	}
	/** Explicitly correct/remove a local association without altering any observation's origin. */
	linkProject(expected: MemorySnapshot, change: MemoryProjectLinkChange, cwd: string, guard: MemoryGuard = () => true): Promise<MemorySnapshot> {
		const reviewed = structuredClone(change);
		return this.change(expected, (now) => ({ ...now, projectLinks: this.applyLinks(now, [reviewed], new Set(now.observations.flatMap((o) => o.project ? [o.project.id] : [])), cwd), data: randomUUID(), revision: now.revision + 1 }), guard);
	}
	export(expected: MemorySnapshot, path: string, guard: MemoryGuard = () => true, project?: MemoryProject): void {
		const now = this.current(expected, guard);
		if (!isAbsolute(path)) throw new Error("Choose an absolute backup file path.");
		const target = join(canonical(dirname(path)), basename(path));
		if ([this.database, this.database + "-journal", this.database + "-wal", this.database + "-shm", join(dirname(this.database), "writer.lock")].some((reserved) => reserved.toLowerCase() === target.toLowerCase())) throw new Error("Choose a separate backup file, not a database or lock file.");
		// Portable files contain original observations only, never local links or consent/preferences.
		const raw = JSON.stringify({ version: 1, observations: memoryExportObservations(now, project) }, null, 2) + "\n";
		let fd: number | undefined, created = false, finished = false;
		try {
			fd = openSync(target, "wx", 0o600); created = true; writeFileSync(fd, raw); fsyncSync(fd); finished = true;
		} finally { if (fd !== undefined) closeSync(fd); if (created && !finished) unlinkSync(target); }
	}
}
