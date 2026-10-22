/** Authoritative spec data. Markdown is a generated view, not an editing surface. */
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { Type, type Static } from "typebox";
import { Value } from "typebox/value";
import { REQUIRED, summaryOf, template, type Problem, type Section, type Spec } from "./tasks.ts";

const testingSchema = Type.Object({
	tests: Type.Union([Type.Literal("asked"), Type.Literal("with"), Type.Literal("first")]), // New tests: only when asked, with each change, or before it.
	running: Type.Union([Type.Literal("never"), Type.Literal("handback"), Type.Literal("each")]), // Existing tests: never unless asked, once when work is handed back, or after every change.
}, { additionalProperties: false });
export type Testing = Static<typeof testingSchema>;
/** Specs saved before testing had two parts hold one of these names. */
const LEGACY_TESTING: Record<string, Testing> = {
	on_request: { tests: "asked", running: "never" },
	run_existing: { tests: "asked", running: "handback" },
	alongside: { tests: "with", running: "handback" },
	test_first: { tests: "first", running: "each" },
};
/** The saved profile is never a grant to the model. */
const profileSchema = Type.Object({
	driver: Type.Union([Type.Literal("human"), Type.Literal("model")]),
	assistance: Type.Union([Type.Literal("hints"), Type.Literal("examples"), Type.Literal("solution")]),
	checkpoint: Type.Union([Type.Literal("each_step"), Type.Literal("after_slice")]),
	learning: Type.Optional(Type.Union([Type.Literal("off"), Type.Literal("on")])),
	testing: Type.Union([testingSchema, ...Object.keys(LEGACY_TESTING).map((name) => Type.Literal(name))]),
}, { additionalProperties: false });
type Saved = Static<typeof profileSchema>;
export type Profile = Omit<Saved, "testing"> & { testing: Testing };
const stage = Type.Union([Type.Literal("draft"), Type.Literal("finalised"), Type.Literal("agreed"), Type.Literal("done")]);
export type Stage = Static<typeof stage>;
/** Keep saved stage IDs stable; user-facing language distinguishes preparation from approval. */
export const stageLabel = (stage: Stage) => ({ draft: "draft", finalised: "ready for review", agreed: "approved", done: "done" })[stage];
export const stateSchema = Type.Object({
	content: Type.String(),
	revision: Type.Integer({ minimum: 0 }),
	tasks: Type.Record(Type.String({ pattern: "^[0-9]+$" }), stage),
	orderChosen: Type.Boolean(),
	specAgreed: Type.Boolean(),
	profile: Type.Optional(profileSchema),
	created: Type.String(),
	done: Type.Optional(Type.Boolean()),
}, { additionalProperties: false });
export type State = Omit<Static<typeof stateSchema>, "profile"> & { profile?: Profile };
export const emptyState = (created = new Date().toISOString(), content = template("Spec")): State =>
	({ content, revision: 0, tasks: {}, orderChosen: false, specAgreed: false, created });
export const stateFile = (specFile: string) => `${specFile.replace(/\.md$/, "")}.state.json`;

export function parseState(json: string): State {
	let value: unknown;
	try { value = JSON.parse(json); }
	catch (error) { throw new Error(`State is not valid JSON: ${(error as Error).message}`); }
	if (!Value.Check(stateSchema, value)) {
		const [first] = Value.Errors(stateSchema, value);
		throw new Error(`State ${first?.instancePath || "/"} ${first?.message ?? "is invalid"}.`);
	}
	const state = value as Static<typeof stateSchema>;
	return state.profile ? { ...state, profile: current(state.profile) } : (state as State);
}

const current = (profile: Saved): Profile => ({ ...profile, testing: typeof profile.testing === "string" ? LEGACY_TESTING[profile.testing] : profile.testing });
/** A profile from anywhere untrusted, such as the session's remembered one; old test names read as flags. */
export const readProfile = (value: unknown): Profile | undefined => Value.Check(profileSchema, value) ? current(value) : undefined;

export type TaskStatus = {
	id: string;
	name: string;
	stage: Stage;
	outlined: boolean;
	finalised: boolean;
	agreed: boolean;
	completed: boolean;
	openQuestions: number;
	openEdges: number;
	missing: Section[];
	populated: boolean;
};
export type Status = {
	tasks: TaskStatus[];
	total: number;
	agreed: number;
	completed: number;
	orderable: boolean;
	/** All tasks approved: startup can request the order and profile before granting implementation. */
	approvable: boolean;
	ready: boolean;
	problems: Problem[];
};

export function status(spec: Spec, state: State): Status {
	const problems = [...spec.problems];
	const ids = new Set(spec.tasks.map((task) => task.id));
	for (const id of Object.keys(state.tasks)) {
		if (!ids.has(id)) problems.push({ message: `The state records ${id}, which is not in the spec.` });
	}
	const tasks = spec.tasks.map((task): TaskStatus => {
		const stage = state.tasks[task.id] ?? "draft";
		const missing = REQUIRED.filter((section) => !task.sections[section]?.text);
		const openQuestions = task.questions.filter((item) => !item.checked).length;
		const finalised = stage !== "draft" && missing.length === 0 && openQuestions === 0;
		const agreed = finalised && (stage === "agreed" || stage === "done");
		return { id: task.id, name: task.name, stage, outlined: !!summaryOf(task), finalised, agreed,
			completed: agreed && stage === "done", openQuestions, openEdges: task.edges.filter((item) => !item.checked).length,
			missing, populated: missing.length === 0 };
	});
	const agreed = tasks.filter((task) => task.agreed).length;
	const orderable = tasks.length > 0 && agreed === tasks.length && problems.length === 0;
	const approvable = orderable;
	return { tasks, total: tasks.length, agreed, completed: tasks.filter((task) => task.completed).length,
		orderable, approvable, ready: approvable && state.orderChosen && state.specAgreed, problems };
}

export function readState(file: string): State {
	try { return parseState(readFileSync(file, "utf8")); }
	catch (error) { throw new Error(`${file}: ${(error as Error).message}`); }
}

export const GENERATED = "<!-- Generated by pi-pair. Edit through task discussions and menus, not this file. -->\n\n";
export function renderSpec(file: string, state: State): void {
	writeAtomic(file, GENERATED + state.content);
}

/** All code-owned mutations advance the revision, including agreement and profile changes. */
export function writeState(file: string, state: State): void {
	const next = { ...state, revision: state.revision + 1 };
	parseState(JSON.stringify(next));
	writeAtomic(file, `${JSON.stringify(next, null, 2)}\n`);
}

export function writeAtomic(file: string, text: string): void {
	mkdirSync(dirname(file), { recursive: true });
	const temporary = `${file}.${randomUUID()}.tmp`;
	try {
		writeFileSync(temporary, text, { flag: "wx" });
		renameSync(temporary, file);
	} finally { rmSync(temporary, { force: true }); }
}
