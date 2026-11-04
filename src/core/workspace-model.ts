/** Strict, fresh-format storage. Nothing here restores a request, queue, read proof or permission. */
import { randomUUID } from "node:crypto";
import { Type, type Static } from "typebox";
import { Value } from "typebox/value";
import { isProjectPath } from "../../protocol/paths.ts";
import { historyEntrySchema } from "./history.ts";
import { sha256 } from "./hash.ts";
import { cardIds, checkJourney, feedbackFor, journeySchema } from "./lesson.ts";
import { codeFeedback } from "./lesson-code.ts";
import { checkNote, noteSchema } from "./notes.ts";
import { approved, taskSchema } from "./plan.ts";
import { defaultProfile, profileSchema } from "./settings.ts";

const strict = { additionalProperties: false } as const;
export const uuidSchema = Type.String({ pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$" });
const integer = (minimum = 0) => Type.Integer({ minimum, maximum: Number.MAX_SAFE_INTEGER });
const text = Type.String({ minLength: 1 });
const digest = Type.String({ pattern: "^[a-f0-9]{64}$" });
const date = Type.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$" });
const taskId = Type.String({ pattern: "^[1-9][0-9]*$" });
const scope = { workId: uuidSchema, contextId: uuidSchema };
const refs = { pathId: Type.Optional(uuidSchema), step: Type.Optional(text), check: Type.Optional(text) };
const { task: _historyTask, ...historyPayload } = historyEntrySchema.properties;
export const scopedHistorySchema = Type.Object({ ...historyPayload, ...scope, ...refs, evidenceIds: Type.Optional(Type.Array(uuidSchema, { uniqueItems: true })) }, strict);
const { task: _noteTask, ...notePayload } = noteSchema.properties;
export const scopedNoteSchema = Type.Object({ ...notePayload, id: uuidSchema, ...scope, pathId: refs.pathId, step: refs.step }, strict);
export const scopedJourneySchema = Type.Object({ ...journeySchema.properties, id: uuidSchema, ...scope,
	/** Origin of this path, not the current profile: changing modes must not rewrite saved checks. */
	approach: Type.Union([Type.Literal("explain"), Type.Literal("checked")]), revision: integer(1),
	evidence: Type.Array(uuidSchema, { minItems: 1, maxItems: 10, uniqueItems: true }), position: integer(),
}, strict);
export const scopedEvidenceSchema = Type.Object({ id: uuidSchema, ...scope, ...refs, historyId: text,
	kind: Type.Union([Type.Literal("self-report"), Type.Literal("reasoning"), Type.Literal("question"), Type.Literal("code"), Type.Literal("delivery")]),
	outcome: Type.Union([Type.Literal("reported"), Type.Literal("demonstrated"), Type.Literal("difficulty"), Type.Literal("implemented"), Type.Literal("blocked")]),
	authorship: Type.Union([Type.Literal("user"), Type.Literal("model"), Type.Literal("mixed"), Type.Literal("unknown")]),
	assistance: Type.Union([Type.Literal("independent"), Type.Literal("assisted"), Type.Literal("unknown")]),
	contribution: Type.Optional(text),
}, strict);
export const goalSchema = Type.Object({ id: uuidSchema, text, origin: Type.Union([Type.Literal("explicit"), Type.Literal("suggested")]),
	status: Type.Union([Type.Literal("active"), Type.Literal("finished")]), evidenceIds: Type.Array(uuidSchema, { uniqueItems: true }),
}, strict);
/** Learn: the user learns by writing this task's listed pieces. Build: the task is delivered without a learning path. */
export const focusSchema = Type.Union([Type.Literal("learn"), Type.Literal("build")]);
/** One proposal for the whole Work, made before any task starts. A draft grants nothing; accepting copies it into goals and contexts. */
export const routeSchema = Type.Object({ status: Type.Union([Type.Literal("draft"), Type.Literal("accepted"), Type.Literal("skipped")]),
	basis: Type.String(), goals: Type.Array(text, { maxItems: 6 }), targets: Type.Array(text, { maxItems: 6 }), planRevision: Type.Optional(integer(1)),
	tasks: Type.Array(Type.Object({ taskId, focus: focusSchema, targets: Type.Array(text, { maxItems: 6 }) }, strict), { maxItems: 100 }),
}, strict);
export const contextSchema = Type.Object({ id: uuidSchema, binding: Type.Union([
	Type.Object({ kind: Type.Literal("work") }, strict),
	Type.Object({ kind: Type.Literal("plan-task"), planId: uuidSchema, taskId }, strict),
	Type.Object({ kind: Type.Literal("historical-task"), formerPlanId: uuidSchema, taskId, planTitle: text, taskTitle: text, taskHash: digest }, strict),
]), participates: Type.Boolean(), progress: Type.Union([Type.Literal("idle"), Type.Literal("active"), Type.Literal("handed-back"), Type.Literal("finished")]),
	targets: Type.Array(text), focus: Type.Optional(focusSchema), path: Type.Optional(scopedJourneySchema),
}, strict);
export const planRecordSchema = Type.Object({ id: uuidSchema, revision: integer(), title: text, goal: Type.String(), created: date,
	closed: Type.Boolean(), usedAt: Type.Optional(date), nextTaskId: integer(1), tasks: Type.Array(taskSchema),
}, strict);
const fileFactSchema = Type.Object({ mtimeMs: Type.Number({ minimum: 0 }), size: integer() }, strict);
const sessionSchema = Type.Object({ sessionId: text, entryId: Type.Optional(text), contextId: uuidSchema }, strict);
export const workRecordSchema = Type.Object({ id: uuidSchema, revision: integer(), authorityEpoch: integer(), title: Type.String({ minLength: 1, maxLength: 40 }),
	intent: Type.Optional(text), created: date, status: Type.Union([Type.Literal("open"), Type.Literal("paused"), Type.Literal("finished"), Type.Literal("closed")]),
	planId: Type.Optional(uuidSchema), profile: profileSchema, learningGoals: Type.Array(goalSchema), selectedContextId: uuidSchema,
	contexts: Type.Record(uuidSchema, contextSchema), history: Type.Array(scopedHistorySchema), notes: Type.Record(uuidSchema, scopedNoteSchema),
	evidence: Type.Record(uuidSchema, scopedEvidenceSchema), tracked: Type.Record(Type.String(), fileFactSchema), sessionProvenance: Type.Array(sessionSchema),
	route: Type.Optional(routeSchema),
}, strict);
export const workspaceSchema = Type.Object({ version: Type.Literal(1), id: uuidSchema, revision: integer(),
	defaults: Type.Object({ revision: integer(), profile: profileSchema }, strict), plans: Type.Record(uuidSchema, planRecordSchema), works: Type.Record(uuidSchema, workRecordSchema),
}, strict);
export type Workspace = Static<typeof workspaceSchema>;
export type PlanRecord = Static<typeof planRecordSchema>;
export type WorkRecord = Static<typeof workRecordSchema>;
export type LocalContext = Static<typeof contextSchema>;
export type ScopedHistory = Static<typeof scopedHistorySchema>;
export type ScopedNote = Static<typeof scopedNoteSchema>;
export type ScopedJourney = Static<typeof scopedJourneySchema>;
export type ScopedEvidence = Static<typeof scopedEvidenceSchema>;
export type Goal = Static<typeof goalSchema>;
export type Route = Static<typeof routeSchema>;
export type Focus = Static<typeof focusSchema>;

export class InvalidWorkspace extends Error {
	constructor(message: string) { super(`Invalid workspace: ${message}`); this.name = "InvalidWorkspace"; }
}
function requireValid(condition: unknown, message: string): asserts condition { if (!condition) throw new InvalidWorkspace(message); }
export function nextRevision(value: number): number {
	if (!Number.isSafeInteger(value) || value < 0 || value === Number.MAX_SAFE_INTEGER) throw new InvalidWorkspace("revision/cursor exhausted.");
	return value + 1;
}
export const emptyWorkspace = (): Workspace => ({ version: 1, id: randomUUID(), revision: 0, defaults: { revision: 0, profile: defaultProfile() }, plans: {}, works: {} });
/** No inferred learner independence, including when the artifact was produced by the model. */
export const localEvidence = (input: Omit<ScopedEvidence, "id" | "authorship" | "assistance"> & Partial<Pick<ScopedEvidence, "id" | "authorship" | "assistance">>): ScopedEvidence =>
	({ ...input, id: input.id ?? randomUUID(), authorship: input.authorship ?? "unknown", assistance: input.assistance ?? "unknown" });
export const fingerprint = (value: unknown) => sha256(JSON.stringify(value));
const sameScope = (a: { workId: string; contextId: string }, b: { workId: string; contextId: string }) => a.workId === b.workId && a.contextId === b.contextId;
const answered = (value: string) => value.split("\n").some((line) => line.startsWith("→ ") && line !== "→ Skipped (no decision).");
function checkDate(value: string) { requireValid(Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value, "invalid UTC timestamp."); }
function mapped<T extends { id: string }>(records: Record<string, T>, label: string) {
	for (const [id, record] of Object.entries(records)) requireValid(record.id === id, `${label} map key does not match id ${id}.`);
}
function reference(work: WorkRecord, value: { contextId: string; pathId?: string; step?: string; check?: string }) {
	const context = work.contexts[value.contextId];
	requireValid(context, "missing local context.");
	const path = context.path;
	requireValid(!value.pathId || path?.id === value.pathId, "orphaned path reference.");
	const step = value.step ? path?.steps.find((step) => step.id === value.step) : undefined;
	requireValid(!value.step || value.pathId && step, "orphaned step reference.");
	requireValid(!value.check || step && (step.check?.id === value.check || step.code?.attempts.some((attempt) => attempt.id === value.check)), "orphaned check reference.");
	return step;
}
function reasoning(entry: ScopedHistory) { return entry.channel === "learn" && entry.who === "You" && !entry.note && !entry.action && !!entry.text.trim() && (entry.kind === "message" || entry.kind === "answer" && answered(entry.text)); }
function checkEvidence(work: WorkRecord, evidence: ScopedEvidence) {
	const entry = work.history.find((entry) => entry.id === evidence.historyId);
	requireValid(entry && sameScope(evidence, entry), "evidence must resolve to its owning Work/context history.");
	const step = reference(work, evidence);
	requireValid(evidence.pathId === entry.pathId && evidence.step === entry.step && evidence.check === entry.check, "evidence path/step/check mismatch.");
	if (evidence.kind === "reasoning" || evidence.kind === "self-report") {
		requireValid(reasoning(entry) && !entry.check && (evidence.kind !== "self-report" || evidence.outcome === "reported") && ["reported", "demonstrated", "difficulty"].includes(evidence.outcome), "not genuine saved user reasoning.");
		requireValid(evidence.authorship === "user" || evidence.authorship === "unknown", "reasoning is not model artifact authorship.");
	} else if (evidence.kind === "question") {
		const check = step?.check;
		requireValid(check?.attempt && entry.id === `${check.id}:answer` && evidence.check === check.id && evidence.outcome === (check.attempt.correct ? "demonstrated" : "difficulty"), "question evidence must preserve the real attempt/outcome.");
		requireValid(evidence.authorship === "user" || evidence.authorship === "unknown", "question answer has invalid authorship.");
	} else if (evidence.kind === "code") {
		const attempt = step?.code?.attempts.find((attempt) => attempt.id === evidence.check);
		requireValid(attempt && ["passed", "failed"].includes(attempt.state) && entry.id === `${attempt.id}:result` && evidence.outcome === (attempt.state === "passed" ? "demonstrated" : "difficulty"), "code evidence needs a settled assessment and actual outcome.");
		requireValid(evidence.authorship !== "mixed" || evidence.contribution?.trim(), "mixed code needs an identified learner contribution.");
		requireValid(!["model", "unknown"].includes(evidence.authorship) || evidence.assistance !== "independent", "model/unknown code cannot claim independent learner achievement.");
	} else requireValid(entry.who === "Model" && entry.report && evidence.outcome === entry.report.status, "delivery evidence needs an actual handback report.");
}
function checkPath(work: WorkRecord, context: LocalContext) {
	const path = context.path; if (!path) return;
	requireValid(path.workId === work.id && path.contextId === context.id, "path owner mismatch.");
	const { id: _id, workId: _work, contextId: _context, approach, ...journey } = path;
	try { checkJourney(journey); } catch (error) { throw new InvalidWorkspace((error as Error).message); }
	requireValid(approach !== "checked" || path.steps.every((step) => step.expectation !== "read"), "checked paths cannot use unchecked reading steps.");
	for (const id of path.evidence) {
		const evidence = work.evidence[id];
		requireValid(evidence && evidence.contextId === context.id && ["reasoning", "question"].includes(evidence.kind), "path basis must be local user reasoning, not delivery or another Work's evidence.");
	}
	const allChecks = path.steps.flatMap((step) => [...(step.check ? [step.check.id] : []), ...step.code?.attempts.map((attempt) => attempt.id) ?? []]);
	requireValid(new Set(allChecks).size === allChecks.length, "duplicate path check id.");
	for (const step of path.steps) {
		const scoped = work.history.filter((entry) => entry.contextId === context.id && entry.pathId === path.id && entry.step === step.id);
		if (step.check) {
			const check = step.check, entries = scoped.filter((entry) => entry.check === check.id);
			const question = entries.filter((entry) => entry.kind === "question" && entry.who === "Model" && !entry.action);
			const answer = entries.find((entry) => entry.id === `${check.id}:answer`), feedback = entries.find((entry) => entry.id === `${check.id}:feedback`), continued = entries.find((entry) => entry.id === `${check.id}:continue`);
			const selected = check.options.find((option) => option.id === check.attempt?.choice);
			requireValid(entries.every((entry) => entry.channel === "learn" && !entry.note && !entry.probe) && question.length === 1 && question[0].text === `${check.text}\n${check.options.map((option) => `- ${option.text}`).join("\n")}`, "question history missing or inconsistent.");
			requireValid(check.attempt ? selected && answer?.who === "You" && answer.kind === "answer" && !answer.action && answer.text === `${check.text}\n→ ${selected.text}` && feedback?.who === "Model" && feedback.kind === "message" && !feedback.action && feedback.text === feedbackFor(check) && entries.indexOf(question[0]) < entries.indexOf(answer) && entries.indexOf(answer) < entries.indexOf(feedback) : !answer && !feedback && !continued, "question answer/feedback missing or inconsistent.");
			requireValid(check.continued ? continued?.who === "You" && continued.kind === "message" && continued.action && continued.text === "Continue after question feedback" && entries.indexOf(feedback!) < entries.indexOf(continued) : !continued, "question Continue missing or inconsistent.");
			requireValid(entries.length === 1 + (check.attempt ? 2 : 0) + (check.continued ? 1 : 0), "duplicate question evidence.");
		}
		if (!step.code) continue;
		const note = work.notes[step.code.note];
		requireValid(!note || note.contextId === context.id && note.kind === "guidance" && (!note.pathId || note.pathId === path.id && note.step === step.id), "code guidance owner mismatch.");
		for (const attempt of step.code.attempts) {
			requireValid(/^[a-f0-9]{64}$/.test(attempt.guidance), "invalid guidance fingerprint.");
			for (const [file, source] of Object.entries(attempt.snapshot)) requireValid(isProjectPath(file) && (source.text === null ? source.digest === null : sha256(source.text) === source.digest), "invalid saved source digest/path.");
			const entries = scoped.filter((entry) => entry.check === attempt.id);
			// A dismissed note may leave historical assessments, never a current Next grant.
			if (!note && !entries.length) continue;
			const checking = entries.find((entry) => entry.id === `${attempt.id}:checking`), result = entries.find((entry) => entry.id === `${attempt.id}:result`), next = entries.find((entry) => entry.id === `${attempt.id}:next`);
			requireValid(entries.every((entry) => entry.channel === "learn" && entry.note === step.code!.note) && checking?.kind === "message"
				// Check my changes, or the model judging code captured with the user's message on the card.
				&& (checking.who === "You" && checking.action && checking.text === "Check my saved code changes" || checking.who === "Model" && !checking.action && checking.text === "Checking your saved changes."), "code checking history missing or inconsistent.");
			requireValid(attempt.state === "checking" ? !result : result?.who === "Model" && result.kind === "message" && !result.action && result.text === codeFeedback(attempt) && entries.indexOf(checking) < entries.indexOf(result), "code result history missing or inconsistent.");
			const continued = step.code.continued && attempt === step.code.attempts.at(-1);
			requireValid(continued ? next?.who === "You" && next.action && next.text === "Next after the code check" && entries.indexOf(result!) < entries.indexOf(next) : !next, "code Next history missing or inconsistent.");
			requireValid(entries.length === 1 + Number(attempt.state !== "checking") + Number(!!continued), "duplicate code evidence.");
		}
	}
}
export function checkWorkspace(value: unknown): Workspace {
	if (!Value.Check(workspaceSchema, value)) {
		const [error] = Value.Errors(workspaceSchema, value);
		throw new InvalidWorkspace(`${error?.instancePath || "/"} ${error?.message ?? "invalid envelope"}.`);
	}
	mapped(value.plans, "Plan"); mapped(value.works, "Work");
	const identities = new Set<string>([value.id]);
	const unique = (id: string) => { requireValid(!identities.has(id), `duplicate record identity ${id}.`); identities.add(id); };
	for (const plan of Object.values(value.plans)) {
		unique(plan.id); checkDate(plan.created); if (plan.usedAt) checkDate(plan.usedAt);
		requireValid(plan.title.trim(), "Plan title is blank.");
		const ids = new Set<string>();
		for (const task of plan.tasks) {
			const id = Number(task.id);
			requireValid(/^[1-9][0-9]*$/.test(task.id) && Number.isSafeInteger(id) && id < plan.nextTaskId && !ids.has(task.id), "invalid/duplicate task id or cursor."); ids.add(task.id);
			requireValid(new Set(task.questions.map((question) => question.id)).size === task.questions.length, "duplicate task question id.");
			requireValid(!task.approved || /^[a-f0-9]{64}$/.test(task.approved), "invalid task approval hash.");
			requireValid(!approved(task) || task.brief?.trim() && task.questions.every((question) => question.answer?.trim()), "approved task needs its brief and recorded answers.");
			requireValid(!task.done || approved(task), "accepted task must retain a valid approval.");
		}
	}
	for (const work of Object.values(value.works)) {
		unique(work.id); checkDate(work.created); mapped(work.contexts, "Context"); mapped(work.notes, "Note"); mapped(work.evidence, "Evidence");
		requireValid(work.title.trim() && (!work.intent || work.intent.trim()), "Work title/intent is blank.");
		requireValid(work.contexts[work.selectedContextId], "missing selected context.");
		requireValid(!work.planId || value.plans[work.planId]?.usedAt, "missing linked Plan or used latch.");
		const liveTasks = new Set<string>(); let general = 0;
		for (const context of Object.values(work.contexts)) {
			unique(context.id);
			if (context.binding.kind === "work") general++;
			else if (context.binding.kind === "plan-task") {
				const binding = context.binding;
				requireValid(binding.planId === work.planId && value.plans[binding.planId]?.tasks.some((task) => task.id === binding.taskId), "missing live Plan/task reference.");
				requireValid(!liveTasks.has(binding.taskId), "duplicate live task context."); liveTasks.add(binding.taskId);
			} else requireValid(!context.participates, "historical context cannot participate.");
			if (context.path) unique(context.path.id);
		}
		requireValid(general === 1, "Work must have exactly one general context.");
		const histories = new Set<string>();
		for (const entry of work.history) {
			requireValid(!histories.has(entry.id), "duplicate history id."); histories.add(entry.id);
			requireValid(entry.workId === work.id, "history Work owner mismatch."); reference(work, entry);
			const note = entry.note ? work.notes[entry.note] : undefined;
			requireValid(entry.kind !== "note" || entry.note, "note history needs a note.");
			requireValid(!entry.note || note && sameScope(entry, note) && (!note.pathId || note.pathId === entry.pathId && note.step === entry.step), "orphaned or incorrectly scoped history note.");
			requireValid(!entry.step || entry.channel === "learn", "step history must be in Learn.");
			requireValid(!entry.card || !!entry.step && cardIds(work.contexts[entry.contextId]?.path?.steps.find((step) => step.id === entry.step) ?? { id: "", title: "", expectation: "read" }).includes(entry.card), "orphaned lesson card history.");
			for (const id of entry.evidenceIds ?? []) requireValid(work.evidence[id] && sameScope(entry, work.evidence[id]), "orphaned history evidence.");
		}
		for (const note of Object.values(work.notes)) {
			unique(note.id); requireValid(note.workId === work.id, "note Work owner mismatch."); reference(work, note);
			try { checkNote(note); } catch (error) { throw new InvalidWorkspace((error as Error).message); }
			for (const hash of Object.values(note.baselines ?? {})) requireValid(hash === null || /^[a-f0-9]{64}$/.test(hash), "invalid note baseline digest.");
		}
		for (const evidence of Object.values(work.evidence)) { unique(evidence.id); requireValid(evidence.workId === work.id, "evidence Work owner mismatch."); checkEvidence(work, evidence); }
		for (const context of Object.values(work.contexts)) checkPath(work, context);
		if (work.route) requireValid(new Set(work.route.tasks.map((task) => task.taskId)).size === work.route.tasks.length && (!work.route.tasks.length || !!work.planId), "invalid learning route.");
		for (const goal of work.learningGoals) { unique(goal.id); for (const id of goal.evidenceIds) requireValid(work.evidence[id], "orphaned goal evidence."); }
		for (const file of Object.keys(work.tracked)) requireValid(isProjectPath(file), "tracked file must be project-relative.");
		for (const session of work.sessionProvenance) requireValid(work.contexts[session.contextId], "orphaned session provenance context.");
	}
	return value;
}

/** JSON.parse alone silently accepts duplicate map keys. Reject them before semantic validation. */
/** The last text that passed every check. Validation depends only on the text, so the same saved bytes skip straight to a fresh parse. */
let checked: string | undefined;
export function parseWorkspace(text: string): Workspace {
	if (text === checked) return JSON.parse(text) as Workspace;
	let value: unknown;
	try {
		value = JSON.parse(text);
		let position = 0;
		const whitespace = () => { while (/\s/.test(text[position] ?? "") && position < text.length) position++; };
		const string = () => { const start = position++; while (text[position] !== '"') { if (text[position] === "\\") position++; position++; } position++; return JSON.parse(text.slice(start, position)) as string; };
		const scan = (): void => {
			whitespace();
			if (text[position] === '"') { string(); return; }
			if (text[position] === "{") {
				position++; whitespace(); const keys = new Set<string>();
				while (text[position] !== "}") {
					const key = string(); if (keys.has(key)) throw new Error(`duplicate JSON key ${key}`); keys.add(key);
					whitespace(); position++; scan(); whitespace(); if (text[position] !== ",") break; position++; whitespace();
				} position++; return;
			}
			if (text[position] === "[") { position++; whitespace(); while (text[position] !== "]") { scan(); whitespace(); if (text[position] !== ",") break; position++; } position++; return; }
			while (position < text.length && !/[\s,}\]]/.test(text[position])) position++;
		};
		scan();
	} catch (error) { throw new InvalidWorkspace(`unreadable JSON: ${(error as Error).message}`); }
	const workspace = checkWorkspace(value); checked = text;
	return workspace;
}
