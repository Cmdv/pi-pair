/** Where Pair keeps things, through one API for every place. Screens read the index and never scan directories:
 *   .pi/pi-pair/index.json             one entry per plan, per work without a plan and per lesson without a plan
 *   .pi/pi-pair/plans/<name>/          plan.json (the authority), plan.md (generated, never read back), work.json
 *   .pi/pi-pair/no-plan/work/<id>/      work.json
 *   .pi/pi-pair/no-plan/lessons/<id>/   work.json
 * Opening a plan or a work reads its details; they are kept in memory until their files change.
 * shortcut: the index is last-write-wins between two Pi processes on one project; add a lock file if that is ever seen. */
import { existsSync, readFileSync, rmSync, statSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { Type, type Static, type TSchema } from "typebox";
import { Value } from "typebox/value";
import { writeAtomic } from "./atomic.ts";
import { checkPlan, markdown, newPlan, nextTask, stateOf, workable, type Plan } from "./plan.ts";
import { defaultSettings, settingsSchema, type Settings } from "./settings.ts";
import { labelOf } from "./status.ts";
import { checkWork, emptyWork, type Work } from "./work.ts";

export type Kind = "plan" | "work" | "lesson";
/** New names stay short; the index still accepts older, longer saved names. */
export const MAX_WORK_TITLE = 40;
const entrySchema = Type.Object({
	/** plan:<name>, work:<uuid> or lesson:<uuid>. A plan keeps its id when work or a lesson starts on it. */
	id: Type.String({ pattern: "^(plan:[a-z0-9-]+|work:[a-f0-9-]{36}|lesson:[a-f0-9-]{36})$" }),
	/** What the row is: a plan with neither work nor a lesson yet is "plan"; a plan has one work or one lesson, never both. */
	kind: Type.Union([Type.Literal("plan"), Type.Literal("work"), Type.Literal("lesson")]),
	title: Type.String({ minLength: 1 }),
	/** A work can have its own name without renaming its plan. */
	workTitle: Type.Optional(Type.String({ minLength: 1, maxLength: 80 })),
	lessonTitle: Type.Optional(Type.String({ minLength: 1, maxLength: 80 })),
	onPlan: Type.Boolean(),
	open: Type.Boolean(),
	created: Type.String(),
	changed: Type.String(),
	/** Where it stands, as a list row says it: "task 3 of 5 · paused". */
	note: Type.String(),
	/** Pi session files that worked on it, the latest last. */
	sessions: Type.Array(Type.String()),
}, { additionalProperties: false });
export type Entry = Static<typeof entrySchema>;
export const displayTitle = (entry: Entry): string => entry.kind === "work" ? entry.workTitle ?? entry.title : entry.kind === "lesson" ? entry.lessonTitle ?? entry.title : entry.title;
const indexSchema = Type.Object({
	version: Type.Literal(1),
	/** The style new plans and work start with. */
	settings: settingsSchema,
	entries: Type.Array(entrySchema),
}, { additionalProperties: false });
export type Index = Static<typeof indexSchema>;

export const pairDir = (cwd: string) => join(cwd, ".pi", "pi-pair");
const indexFile = (cwd: string) => join(pairDir(cwd), "index.json");
export const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 64).replace(/-$/, "");
const nameOf = (id: string) => id.slice(id.indexOf(":") + 1);
export function dirOf(cwd: string, id: string) {
	if (!/^(plan:[a-z0-9]+(?:-[a-z0-9]+)*|work:[a-f0-9-]{36}|lesson:[a-f0-9-]{36})$/.test(id)) throw new Error("Invalid Pair subject id.");
	const kind = id.slice(0, id.indexOf(":"));
	return join(pairDir(cwd), ...(kind === "plan" ? ["plans"] : kind === "work" ? ["no-plan", "work"] : ["no-plan", "lessons"]), nameOf(id));
}
export const planFile = (cwd: string, id: string) => join(dirOf(cwd, id), "plan.json");
export const planMarkdown = (cwd: string, id: string) => join(dirOf(cwd, id), "plan.md");
export const workFileOf = (cwd: string, id: string) => join(dirOf(cwd, id), "work.json");

/** Parsed files, kept until the file changes on disk: a frame reads them without parsing them again. */
const cache = new Map<string, { stamp: string; value: unknown }>();
const stampOf = (file: string) => { const stat = statSync(file, { throwIfNoEntry: false }); return stat ? `${stat.mtimeMs}:${stat.ctimeMs}:${stat.ino}:${stat.size}` : undefined; };
function read<T>(file: string, check: (raw: unknown) => T): T | undefined {
	const stamp = stampOf(file);
	if (!stamp) { cache.delete(file); return undefined; }
	const hit = cache.get(file);
	if (hit?.stamp === stamp) return hit.value as T;
	let value: T;
	try { value = check(JSON.parse(readFileSync(file, "utf8"))); }
	catch (error) { throw new Error(`${file}: ${error instanceof SyntaxError ? `not valid JSON: ${error.message}` : (error as Error).message}`); }
	cache.set(file, { stamp, value });
	return value;
}
function write(file: string, value: unknown) {
	writeAtomic(file, `${JSON.stringify(value, null, 2)}\n`);
	cache.set(file, { stamp: stampOf(file)!, value });
}
const checked = <T>(schema: TSchema, what: string) => (raw: unknown): T => {
	if (!Value.Check(schema, raw)) { const [first] = Value.Errors(schema, raw); throw new Error(`${what} ${first?.instancePath || "/"} ${first?.message ?? "is invalid"}.`); }
	return raw as T;
};

export function readIndex(cwd: string): Index {
	const index = read(indexFile(cwd), checked<Index>(indexSchema, "Index")) ?? { version: 1, settings: defaultSettings(), entries: [] };
	if (new Set(index.entries.map((entry) => entry.id)).size !== index.entries.length || index.entries.some((entry) => entry.onPlan !== entry.id.startsWith("plan:"))) throw new Error("The index has duplicate or inconsistent subject ids.");
	return index;
}
const saveIndex = (cwd: string, index: Index) => write(indexFile(cwd), index);
/** Every entry, the latest change first. */
export const entries = (cwd: string) => [...readIndex(cwd).entries].sort((a, b) => b.changed.localeCompare(a.changed) || a.title.localeCompare(b.title));
export const entryOf = (cwd: string, id: string) => readIndex(cwd).entries.find((entry) => entry.id === id);
export function updateEntry(cwd: string, id: string, change: Partial<Omit<Entry, "id" | "created">>): Entry {
	const index = readIndex(cwd), at = index.entries.findIndex((entry) => entry.id === id);
	if (at < 0) throw new Error(`Pair has no ${id}.`);
	const next = checked<Entry>(entrySchema, "Entry")({ ...index.entries[at], ...change, changed: change.changed ?? new Date().toISOString() });
	saveIndex(cwd, { ...index, entries: index.entries.map((entry, i) => i === at ? next : entry) });
	return next;
}
/** A session worked on ID: its file goes last, so "its last session" is the latest one. */
export function addSession(cwd: string, id: string, file: string) {
	if (!existsSync(file)) return; // Pi persists a new session only after its first assistant message.
	const entry = entryOf(cwd, id);
	if (!entry || entry.sessions.at(-1) === file) return;
	updateEntry(cwd, id, { sessions: [...entry.sessions.filter((other) => other !== file), file], changed: entry.changed });
}
export const defaults = (cwd: string): Settings => readIndex(cwd).settings;
export const saveDefaults = (cwd: string, settings: Settings) => saveIndex(cwd, { ...readIndex(cwd), settings });

function addEntry(cwd: string, entry: Entry) {
	const index = readIndex(cwd);
	saveIndex(cwd, { ...index, entries: [...index.entries, checked<Entry>(entrySchema, "Entry")(entry)] });
	return entry;
}
/** A new plan: its goal as you wrote it, no tasks yet (the model outlines them). Names are unique among plans. */
export function createPlan(cwd: string, title: string, goal: string): Entry {
	if (!goal.trim()) throw new Error("Say what you want to work on.");
	const name = slug(title);
	if (!name) throw new Error(`"${title}" has no letters or digits to name a plan by.`);
	if (entryOf(cwd, `plan:${name}`) || existsSync(dirOf(cwd, `plan:${name}`))) throw new Error(`There is already a plan called ${title.trim()}.`);
	const id = `plan:${name}`, plan = checkPlan(newPlan(title, goal)), now = plan.created;
	try {
		write(planFile(cwd, id), plan);
		writeAtomic(planMarkdown(cwd, id), markdown(plan));
		write(workFileOf(cwd, id), emptyWork(defaults(cwd)));
		return addEntry(cwd, { id, kind: "plan", title: plan.title, onPlan: true, open: true, created: now, changed: now, note: noteFor("plan", plan), sessions: [] });
	} catch (error) { rmSync(dirOf(cwd, id), { recursive: true, force: true }); throw error; }
}
/** Work without a plan, named by what it is. */
export function createWork(cwd: string, title: string): Entry {
	const id = `work:${randomUUID()}`, now = new Date().toISOString();
	write(workFileOf(cwd, id), emptyWork(defaults(cwd)));
	return addEntry(cwd, { id, kind: "work", title: title.replace(/\s+/g, " ").trim().slice(0, MAX_WORK_TITLE) || "Work", onPlan: false, open: true, created: now, changed: now, note: "not started", sessions: [] });
}

/** Create a lesson without mutating its plan, or claiming a plan that already owns work/a lesson. */
export function createLesson(cwd: string, title: string, goal: string, settings: Settings, planId?: string): Entry {
	title = title.trim(); goal = goal.trim();
	if (!title || title.length > MAX_WORK_TITLE) throw new Error(`Give the lesson a name of up to ${MAX_WORK_TITLE} characters.`);
	if (!goal) throw new Error("Say what you want to learn.");
	if (settings.driver !== "user" || settings.learning !== "lesson" && settings.learning !== "deep") throw new Error("Lessons require You write and Lesson or Deep learning.");
	const parent = planId ? entryOf(cwd, planId) : undefined;
	if (planId && (!parent?.onPlan || !parent.open || parent.kind !== "plan")) throw new Error("That plan is no longer available for a lesson.");
	const plan = parent ? loadPlan(cwd, parent.id) : undefined;
	if (plan && (plan.closed || !workable(plan))) throw new Error("Approve every task in Plan before starting a lesson on it.");
	const id = parent?.id ?? `lesson:${randomUUID()}`, now = new Date().toISOString();
	const work = checkWork({ ...(parent ? loadWork(cwd, id) : emptyWork(settings)), settings, styleChosen: true, lesson: { goal, depth: settings.learning } });
	if (parent) {
		write(workFileOf(cwd, id), work);
		return updateEntry(cwd, id, { kind: "lesson", lessonTitle: title, note: noteFor("lesson", plan, work) });
	}
	try {
		write(workFileOf(cwd, id), work);
		return addEntry(cwd, { id, kind: "lesson", title, onPlan: false, open: true, created: now, changed: now, note: noteFor("lesson", undefined, work), sessions: [] });
	} catch (error) { rmSync(dirOf(cwd, id), { recursive: true, force: true }); throw error; }
}

export function loadPlan(cwd: string, id: string): Plan {
	const plan = read(planFile(cwd, id), checkPlan);
	if (!plan) throw new Error(`${planFile(cwd, id)} is missing.`);
	return plan;
}
/** Save PLAN over the revision the caller read. The revision advances here and nowhere else; the index follows.
 * shortcut: the revision is compared, not locked; use a lock file if two processes ever save in the same instant. */
export function savePlan(cwd: string, id: string, plan: Plan, expected: number): { plan: Plan; warning?: string } {
	if (loadPlan(cwd, id).revision !== expected) throw new Error("The plan changed while writing. Nothing was saved; try again.");
	const saved = checkPlan({ ...plan, revision: expected + 1 });
	write(planFile(cwd, id), saved);
	const warnings: string[] = [];
	try { writeAtomic(planMarkdown(cwd, id), markdown(saved)); } catch (error) { warnings.push(`plan.md could not be written: ${(error as Error).message}`); }
	try { refresh(cwd, id, saved); } catch (error) { warnings.push(`its index row could not be updated: ${(error as Error).message}`); }
	return { plan: saved, ...(warnings.length ? { warning: `The plan was saved, but ${warnings.join("; ")}` } : {}) };
}
export function loadWork(cwd: string, id: string): Work {
	const work = read(workFileOf(cwd, id), checkWork);
	if (!work) throw new Error(`${workFileOf(cwd, id)} is missing.`);
	return work;
}
/** shortcut: last write wins between processes; there is no revision here by design. */
export function saveWork(cwd: string, id: string, work: Work) {
	write(workFileOf(cwd, id), checkWork(structuredClone(work)));
	refresh(cwd, id);
}
/** The entry's row says where it stands now. */
function refresh(cwd: string, id: string, plan?: Plan) {
	const entry = entryOf(cwd, id);
	if (!entry) return;
	const work = read(workFileOf(cwd, id), checkWork);
	plan ??= entry.onPlan ? read(planFile(cwd, id), checkPlan) : undefined;
	updateEntry(cwd, id, { title: plan?.title ?? entry.title, note: noteFor(entry.kind, plan, work), ...(plan ? { open: !plan.closed } : {}) });
}
/** Remove an entry and its directory. Never touches project source. */
export function removeEntry(cwd: string, id: string) {
	const index = readIndex(cwd);
	rmSync(dirOf(cwd, id), { recursive: true, force: true });
	saveIndex(cwd, { ...index, entries: index.entries.filter((entry) => entry.id !== id) });
}

/** Where a row stands, in a few words. Live work ("working") is the view's to say; this is what lasts. */
export function noteFor(kind: Kind, plan?: Plan, work?: Work): string {
	if (kind === "lesson" && work?.lesson) return `${work.lesson.depth === "deep" ? "Deep" : "Lesson"} · ${work.history?.some((item) => item.channel === "learn") ? "discussion saved" : "setup saved"}`;
	const label = (key: string) => labelOf({ progress: work?.progress[key] ?? {}, completed: false, running: false });
	if (!plan) return label(WORK_TASK) ?? "not started";
	const n = plan.tasks.length, done = plan.tasks.filter((task) => task.done).length;
	if (!n) return "being outlined";
	if (plan.closed) return `${n} task${n === 1 ? "" : "s"} · ${done === n ? "all done" : `${done} done`}`;
	if (kind === "plan") {
		const drafted = plan.tasks.filter((task) => stateOf(task) !== "drafting").length;
		return workable(plan) ? `${n} tasks · ready to work` : drafted === n ? `${n} tasks · ready to discuss` : `drafting · ${drafted} of ${n} drafted`;
	}
	const task = nextTask(plan);
	if (!task) return `${done} of ${n} done`;
	return `task ${plan.tasks.indexOf(task) + 1} of ${n} · ${label(task.id) ?? "not started"}`;
}
/** Work without a plan keeps its progress under this key. */
export const WORK_TASK = "0";
