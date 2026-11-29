/** Strict, fresh-format storage. Nothing here restores a request, queue, read proof or permission. */
import { randomUUID } from "node:crypto";
import { Type, type Static } from "typebox";
import { Value } from "typebox/value";
import { valid } from "./check.ts";
import { isProjectPath } from "../../../protocol/paths.ts";
import { historyEntrySchema, validHistoryChange } from "../work/history.ts";
import { sha256 } from "../files/hash.ts";
import { cardIds, checkJourney, feedbackFor, journeySchema, lessonsOf } from "../learning/lesson.ts";
import { codeFeedback } from "../learning/code.ts";
import { checkCard, cardSchema } from "../work/cards.ts";
import { approved, taskSchema, validPendingAnswers } from "../plans/plan.ts";
import { defaultProfile, profileSchema } from "../work/profile.ts";
import { checkReview, savedReviewSchema } from "../work/reviews.ts";
import { lessonPathSchema, type LessonPath, type LessonReadReceipt, checkLessonReadReceipt } from "../learning/lesson-model.ts";
import { checkLessonHistory, lessonHistoryId, nativeSubject } from "./lesson-history.ts";

const strict = { additionalProperties: false } as const;
export const uuidSchema = Type.String({ pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$" });
const integer = (minimum = 0) => Type.Integer({ minimum, maximum: Number.MAX_SAFE_INTEGER });
const text = Type.String({ minLength: 1 });
const digest = Type.String({ pattern: "^[a-f0-9]{64}$" });
const date = Type.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$" });
const taskId = Type.String({ pattern: "^[1-9][0-9]*$" });
const scope = { workId: uuidSchema, contextId: uuidSchema };
const refs = { pathId: Type.Optional(uuidSchema), lesson: Type.Optional(text), step: Type.Optional(text), check: Type.Optional(text), attempt: Type.Optional(text) };
const { task: _historyTask, ...historyPayload } = historyEntrySchema.properties;
export const scopedHistorySchema = Type.Object({ ...historyPayload, ...scope, ...refs, evidenceIds: Type.Optional(Type.Array(uuidSchema, { uniqueItems: true })) }, strict);
const { task: _cardTask, ...cardPayload } = cardSchema.properties;
export const scopedCardSchema = Type.Object({ ...cardPayload, id: uuidSchema, ...scope, pathId: refs.pathId, lesson: refs.lesson, step: refs.step }, strict);
export const scopedJourneySchema = Type.Object({ ...journeySchema.properties, id: uuidSchema, ...scope,
	/** Origin of this path, not the current profile: changing modes must not rewrite saved checks. */
	approach: Type.Union([Type.Literal("explain"), Type.Literal("checked")]), revision: integer(1),
	evidence: Type.Array(uuidSchema, { maxItems: 10, uniqueItems: true }), position: integer(),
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
/** Learn follows the shared learning path (with code targets when appropriate); Build delivers the task. */
export const focusSchema = Type.Union([Type.Literal("learn"), Type.Literal("build")]);
/** One proposal for the whole Work, made before any task starts. A draft grants nothing; accepting copies it into goals and contexts. */
export const routeSchema = Type.Object({ status: Type.Union([Type.Literal("draft"), Type.Literal("accepted"), Type.Literal("skipped")]),
	basis: Type.String(), goals: Type.Array(text, { maxItems: 6 }), targets: Type.Array(text, { maxItems: 6 }), planRevision: Type.Optional(integer(1)),
	tasks: Type.Array(Type.Object({ taskId, focus: focusSchema, targets: Type.Array(text, { maxItems: 6 }),
		/** Only new Work-local tasks need definitions. A route never rewrites a Plan. */
		name: Type.Optional(Type.String({ minLength: 1, maxLength: 160 })), text: Type.Optional(Type.String({ minLength: 1, maxLength: 16000 })),
	}, strict), { maxItems: 100 }),
}, strict);
export const contextSchema = Type.Object({ id: uuidSchema, binding: Type.Union([
	Type.Object({ kind: Type.Literal("work") }, strict),
	Type.Object({ kind: Type.Literal("plan-task"), planId: uuidSchema, taskId }, strict),
	Type.Object({ kind: Type.Literal("work-task"), taskId }, strict),
]), participates: Type.Boolean(), progress: Type.Union([Type.Literal("idle"), Type.Literal("active"), Type.Literal("interrupted"), Type.Literal("handed-back"), Type.Literal("finished")]),
	targets: Type.Array(text), focus: Type.Optional(focusSchema), path: Type.Optional(scopedJourneySchema),
	/** Native versioned learning. Exclusive with the retained legacy path; opening never converts either. */
	lessonPath: Type.Optional(lessonPathSchema),
}, strict);
export const planRecordSchema = Type.Object({ id: uuidSchema, revision: integer(), title: text, goal: Type.String(), created: date, changed: Type.Optional(date),
	closed: Type.Boolean(), usedAt: Type.Optional(date), nextTaskId: integer(1), tasks: Type.Array(taskSchema),
	/** Absent on pre-boundary Plans, which remain ready as before. */
	initialOutline: Type.Optional(Type.Union([Type.Literal("drafting"), Type.Literal("ready")])),
}, strict);
const fileFactSchema = Type.Object({ mtimeMs: Type.Number({ minimum: 0 }), size: integer() }, strict);
const sessionSchema = Type.Object({ sessionId: text, entryId: Type.Optional(text), contextId: uuidSchema }, strict);
export const workRecordSchema = Type.Object({ id: uuidSchema, revision: integer(), authorityEpoch: integer(), title: Type.String({ minLength: 1, maxLength: 40 }),
	intent: Type.Optional(text), created: date, changed: Type.Optional(date), status: Type.Union([Type.Literal("open"), Type.Literal("finished")]),
	planId: Type.Optional(uuidSchema), profile: profileSchema, learningGoals: Type.Array(goalSchema), selectedContextId: uuidSchema,
	/** User-completed task IDs in this Work only, independent of definitions and report outcomes. */
	completedTasks: Type.Optional(Type.Array(taskId, { uniqueItems: true })),
	contexts: Type.Record(uuidSchema, contextSchema), history: Type.Array(scopedHistorySchema), cards: Type.Record(uuidSchema, scopedCardSchema),
	evidence: Type.Record(uuidSchema, scopedEvidenceSchema), tracked: Type.Record(Type.String(), fileFactSchema), sessionProvenance: Type.Array(sessionSchema),
	route: Type.Optional(routeSchema),
	/** The standalone task source; accepted by the user, never a hidden Plan or canonical approval. */
	outline: Type.Optional(Type.Array(Type.Pick(taskSchema, ["id", "name", "text"]), { minItems: 1, maxItems: 100 })),
}, strict);
/** One saved message of a Plan's discussion: the whole Plan's (no task) or one task's. Kept beside the
 * Plan, not in it, so talking never changes the Plan's revision. */
export const planTalkSchema = Type.Object({ id: text, time: Type.Number({ minimum: 0 }), task: Type.Optional(taskId),
	who: Type.Union([Type.Literal("You"), Type.Literal("Model")]), text: Type.String(), action: Type.Optional(Type.Literal(true)),
	/** Not discussion: the latest outcome of drafting this task (or the outline) when it didn't finish, so Activity can still say so
	 * after a restart. A later "cleared" entry withdraws it. Display only: never a Run, a queue item or authority to retry. */
	notice: Type.Optional(Type.Object({ kind: Type.Union([Type.Literal("outline"), Type.Literal("draft")]),
		reason: Type.Union([Type.Literal("stopped"), Type.Literal("failed"), Type.Literal("unfinished"), Type.Literal("cleared")]),
		detail: Type.Optional(Type.String({ maxLength: 4000 })) }, strict)) }, strict);
export const workspaceSchema = Type.Object({ version: Type.Literal(1), id: uuidSchema, revision: integer(),
	defaults: Type.Object({ revision: integer(), profile: profileSchema }, strict), plans: Type.Record(uuidSchema, planRecordSchema), works: Type.Record(uuidSchema, workRecordSchema),
	talk: Type.Optional(Type.Record(uuidSchema, Type.Array(planTalkSchema))),
	/** Cards the user has read, per Work: ids of lesson cards and Work cards. Kept beside the Work, not in
	 * it, so reading never changes the Work's revision or stales its requests. */
	read: Type.Optional(Type.Record(uuidSchema, Type.Array(text))),
	/** Review evidence is separate from Work history and never enters model context or execution state. */
	reviews: Type.Optional(Type.Record(uuidSchema, Type.Array(savedReviewSchema))),
}, strict);
export type PlanTalk = Static<typeof planTalkSchema>;
export type Workspace = Static<typeof workspaceSchema>;
export type PlanRecord = Static<typeof planRecordSchema>;
export type WorkRecord = Static<typeof workRecordSchema>;
export type LocalContext = Static<typeof contextSchema>;
export type ScopedHistory = Static<typeof scopedHistorySchema>;
export type ScopedCard = Static<typeof scopedCardSchema>;
export type ScopedJourney = Static<typeof scopedJourneySchema>;
export type ScopedEvidence = Static<typeof scopedEvidenceSchema>;
export type Goal = Static<typeof goalSchema>;
export type Route = Static<typeof routeSchema>;
export type Focus = Static<typeof focusSchema>;

export class InvalidWorkspace extends Error {
	constructor(message: string) { super(`Invalid workspace: ${message}`); this.name = "InvalidWorkspace"; }
}
function requireValid(condition: unknown, message: string): asserts condition { if (!condition) throw new InvalidWorkspace(message); }
export class IncompatibleLearningWork extends InvalidWorkspace {
	constructor(workId: string, contextId: string) { super(`Work ${workId}, context ${contextId} has an incompatible learning format. Nothing was removed. Back up the workspace and recreate this test Work manually; see docs/saved-learning.md.`); this.name = "IncompatibleLearningWork"; }
}
export function checkContextLearningFormat(value: unknown, workId: string): void {
	if (!value || typeof value !== "object") return;
	const context = value as Record<string, unknown>, path = context.lessonPath;
	if (path !== undefined && (!path || typeof path !== "object" || !("version" in path) || path.version !== 2)
		|| context.path !== undefined && !valid(scopedJourneySchema, context.path)) throw new IncompatibleLearningWork(workId, String(context.id));
}
/** Shared identity/revision boundary; native learning is never flattened into a legacy journey. */
export const contextPath = (context: LocalContext | undefined) => context?.lessonPath ?? context?.path;
const READ_PREFIX = "lesson-v2:";
export const lessonReadKey = (receipt: LessonReadReceipt) => READ_PREFIX + JSON.stringify([receipt.contextId, receipt.pathId, receipt.lesson, receipt.step]);
export function readReceipt(work: WorkRecord, key: string): LessonReadReceipt | undefined {
	if (!key.startsWith(READ_PREFIX)) return;
	try {
		const [contextId, pathId, lesson, step] = JSON.parse(key.slice(READ_PREFIX.length));
		const path = work.contexts[contextId]?.lessonPath;
		if (!path) throw new Error();
		const receipt = checkLessonReadReceipt(path, { workId: work.id, contextId, pathId, lesson, step });
		if (lessonReadKey(receipt) !== key) throw new Error();
		return receipt;
	} catch { throw new InvalidWorkspace("read receipt belongs to another Work/context or a missing lesson step."); }
}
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
function reference(work: WorkRecord, value: { contextId: string; pathId?: string; lesson?: string; step?: string; check?: string; attempt?: string }) {
	const context = work.contexts[value.contextId];
	requireValid(context, "missing local context.");
	if (context.lessonPath) {
		if (value.pathId || value.lesson || value.step || value.check || value.attempt) try { nativeSubject(context, value); } catch (error) { throw new InvalidWorkspace((error as Error).message); }
		return;
	}
	requireValid(!value.attempt, "legacy history cannot reference a native attempt.");
	const path = context.path;
	requireValid(!value.pathId || path?.id === value.pathId, "orphaned path reference.");
	const step = value.step ? path?.steps.find((step) => step.id === value.step) : undefined;
	requireValid(!value.step || value.pathId && step, "orphaned step reference.");
	requireValid(!value.check || step && (step.check?.id === value.check || step.code?.attempts.some((attempt) => attempt.id === value.check)), "orphaned check reference.");
	return step;
}
function reasoning(entry: ScopedHistory) { return entry.channel === "learn" && entry.who === "You" && !entry.workCard && !entry.action && !!entry.text.trim() && (entry.kind === "message" || entry.kind === "answer" && answered(entry.text)); }
/** Validate one saved evidence record against its owning Work and history. */
export function checkEvidence(work: WorkRecord, evidence: ScopedEvidence) {
	const entry = work.history.find((entry) => entry.id === evidence.historyId);
	requireValid(entry && sameScope(evidence, entry), "evidence must resolve to its owning Work/context history.");
	const step = reference(work, evidence), context = work.contexts[evidence.contextId];
	requireValid(evidence.pathId === entry.pathId && evidence.lesson === entry.lesson && evidence.step === entry.step && evidence.check === entry.check && evidence.attempt === entry.attempt, "evidence path/step/check mismatch.");
	if (context.lessonPath && (evidence.kind === "question" || evidence.kind === "code")) {
		const subject = nativeSubject(context, evidence);
		const attempt = subject?.kind === "question" ? subject.question.attempt : subject?.kind === "try" ? subject.check.attempts.find((attempt) => attempt.id === evidence.attempt) : undefined;
		requireValid(attempt && evidence.attempt === attempt.id && entry.id === lessonHistoryId(context.lessonPath.id, attempt.id, evidence.kind === "question" ? "answer" : "result")
			&& evidence.outcome === (("correct" in attempt ? attempt.correct : attempt.state === "passed") ? "demonstrated" : "difficulty")
			&& (evidence.kind === "question" ? subject?.kind === "question" : subject?.kind === "try" && "state" in attempt && ["passed", "failed"].includes(attempt.state)), "lesson evidence must preserve a real submission or settled assessment.");
		if (evidence.kind === "question") requireValid(evidence.authorship === "user" || evidence.authorship === "unknown", "question answer has invalid authorship.");
		else {
			requireValid(evidence.authorship !== "mixed" || evidence.contribution?.trim(), "mixed code needs an identified learner contribution.");
			requireValid(!["model", "unknown"].includes(evidence.authorship) || evidence.assistance !== "independent", "model/unknown code cannot claim independent learner achievement.");
		}
		return;
	}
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
/** Validate a path against its owning Work, evidence, guidance and check history. */
export function checkPath(work: WorkRecord, context: LocalContext) {
	if (context.lessonPath) {
		requireValid(!context.path, "a context cannot own both native and legacy learning.");
		try { checkLessonHistory(work, context); } catch (error) { throw new InvalidWorkspace((error as Error).message); }
		return;
	}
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
			requireValid(entries.every((entry) => entry.channel === "learn" && !entry.workCard && !entry.probe) && question.length === 1 && question[0].text === `${check.text}\n${check.options.map((option) => `- ${option.text}`).join("\n")}`, "question history missing or inconsistent.");
			requireValid(check.attempt ? selected && answer?.who === "You" && answer.kind === "answer" && !answer.action && answer.text === `${check.text}\n→ ${selected.text}` && feedback?.who === "Model" && feedback.kind === "message" && !feedback.action && feedback.text === feedbackFor(check) && entries.indexOf(question[0]) < entries.indexOf(answer) && entries.indexOf(answer) < entries.indexOf(feedback) : !answer && !feedback && !continued, "question answer/feedback missing or inconsistent.");
			requireValid(check.continued ? continued?.who === "You" && continued.kind === "message" && continued.action && continued.text === "Continue after question feedback" && entries.indexOf(feedback!) < entries.indexOf(continued) : !continued, "question Continue missing or inconsistent.");
			requireValid(entries.length === 1 + (check.attempt ? 2 : 0) + (check.continued ? 1 : 0), "duplicate question evidence.");
		}
		if (!step.code) continue;
		const card = work.cards[step.code.card];
		requireValid(!card || card.contextId === context.id && card.kind === "guidance" && (!card.pathId || card.pathId === path.id && card.step === step.id), "code guidance owner mismatch.");
		for (const attempt of step.code.attempts) {
			requireValid(/^[a-f0-9]{64}$/.test(attempt.guidance), "invalid guidance fingerprint.");
			for (const [file, source] of Object.entries(attempt.snapshot)) requireValid(isProjectPath(file) && (source.text === null ? source.digest === null : sha256(source.text) === source.digest), "invalid saved source digest/path.");
			const entries = scoped.filter((entry) => entry.check === attempt.id);
			// A dismissed card may leave historical assessments, never a current Next grant.
			if (!card && !entries.length) continue;
			const checking = entries.find((entry) => entry.id === `${attempt.id}:checking`), result = entries.find((entry) => entry.id === `${attempt.id}:result`), next = entries.find((entry) => entry.id === `${attempt.id}:next`);
			requireValid(entries.every((entry) => entry.channel === "learn" && entry.workCard === step.code!.card) && checking?.kind === "message"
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
	if (value && typeof value === "object" && "works" in value && value.works && typeof value.works === "object")
		for (const [id, work] of Object.entries(value.works)) if (work && typeof work === "object" && "contexts" in work && work.contexts && typeof work.contexts === "object")
			for (const context of Object.values(work.contexts)) checkContextLearningFormat(context, id);
	if (!valid(workspaceSchema, value)) {
		const [error] = Value.Errors(workspaceSchema, value);
		throw new InvalidWorkspace(`${error?.instancePath || "/"} ${error?.message ?? "invalid envelope"}.`);
	}
	mapped(value.plans, "Plan"); mapped(value.works, "Work");
	const identities = new Set<string>([value.id]);
	const unique = (id: string) => { requireValid(!identities.has(id), `duplicate record identity ${id}.`); identities.add(id); };
	for (const plan of Object.values(value.plans)) {
		unique(plan.id); checkDate(plan.created); if (plan.changed) checkDate(plan.changed); if (plan.usedAt) checkDate(plan.usedAt);
		requireValid(plan.title.trim(), "Plan title is blank.");
		requireValid(plan.initialOutline !== "drafting" || !plan.usedAt && plan.tasks.every((task) => !task.approved && task.questions.every((question) => question.answer === undefined)), "unfinished initial outline cannot enter Work or approval.");
		requireValid(plan.initialOutline !== "ready" || plan.tasks.length > 0, "completed initial outline needs initial tasks.");
		const ids = new Set<string>();
		for (const task of plan.tasks) {
			const id = Number(task.id);
			requireValid(/^[1-9][0-9]*$/.test(task.id) && Number.isSafeInteger(id) && id < plan.nextTaskId && !ids.has(task.id), "invalid/duplicate task id or cursor."); ids.add(task.id);
			requireValid(new Set(task.questions.map((question) => question.id)).size === task.questions.length, "duplicate task question id.");
			requireValid(validPendingAnswers(task), "invalid answer submission state.");
			requireValid(!task.approved || /^[a-f0-9]{64}$/.test(task.approved), "invalid task approval hash.");
			requireValid(!approved(task) || task.text.trim() && task.brief?.trim() && task.questions.every((question) => question.answer?.trim()), "approved task needs its outline, brief and recorded answers.");
		}
	}
	for (const [planId, talk] of Object.entries(value.talk ?? {})) {
		requireValid(value.plans[planId], "Plan discussion belongs to a missing Plan.");
		requireValid(new Set(talk.map((entry) => entry.id)).size === talk.length, "duplicate Plan discussion id.");
	}
	for (const [workId, read] of Object.entries(value.read ?? {})) {
		requireValid(value.works[workId], "Read cards belong to a missing Work.");
		requireValid(new Set(read).size === read.length, "duplicate read card id.");
		for (const key of read) readReceipt(value.works[workId], key);
	}
	for (const [workId, reviews] of Object.entries(value.reviews ?? {})) {
		const work = value.works[workId];
		requireValid(work, "Reviews belong to a missing Work.");
		requireValid(new Set(reviews.map((review) => review.id)).size === reviews.length, "duplicate review id.");
		for (const review of reviews) {
			requireValid(work.contexts[review.contextId], "Review belongs to a missing context.");
			requireValid(!review.reportId || work.history.some((entry) => entry.contextId === review.contextId && entry.report && entry.id.startsWith(`${review.reportId}:`)), "Review handback belongs to another context or is missing.");
			try { checkReview(review); } catch (error) { throw new InvalidWorkspace((error as Error).message); }
		}
	}
	for (const work of Object.values(value.works)) {
		unique(work.id); checkDate(work.created); if (work.changed) checkDate(work.changed); mapped(work.contexts, "Context"); mapped(work.cards, "Card"); mapped(work.evidence, "Evidence");
		requireValid(work.title.trim() && (!work.intent || work.intent.trim()), "Work title/intent is blank.");
		requireValid(work.contexts[work.selectedContextId], "missing selected context.");
		requireValid(!work.planId || value.plans[work.planId]?.usedAt, "missing linked Plan or used latch.");
		if (work.outline) {
			requireValid(!work.planId && new Set(work.outline.map((task) => task.id)).size === work.outline.length, "invalid standalone task source.");
			for (const task of work.outline) requireValid(/^[1-9][0-9]*$/.test(task.id) && Number.isSafeInteger(Number(task.id)) && task.name.trim() && task.text.trim(), "invalid standalone task definition.");
		}
		const definitions = work.planId ? value.plans[work.planId].tasks : work.outline ?? [];
		requireValid((work.completedTasks ?? []).every((id) => definitions.some((task) => task.id === id)), "completed task must belong to this Work's task source.");
		const liveTasks = new Set<string>(); let general = 0;
		for (const context of Object.values(work.contexts)) {
			unique(context.id);
			if (context.binding.kind === "work") general++;
			else if (context.binding.kind === "plan-task") {
				const binding = context.binding;
				requireValid(binding.planId === work.planId && value.plans[binding.planId]?.tasks.some((task) => task.id === binding.taskId), "missing live Plan/task reference.");
				requireValid(!liveTasks.has(binding.taskId), "duplicate live task context."); liveTasks.add(binding.taskId);
			} else if (context.binding.kind === "work-task") {
				const binding = context.binding;
				requireValid(!work.planId && work.outline?.some((task) => task.id === binding.taskId), "missing Work-local task reference.");
				requireValid(!liveTasks.has(binding.taskId), "duplicate live task context."); liveTasks.add(binding.taskId);
			}
			const path = contextPath(context); if (path) unique(path.id);
		}
		requireValid(general === 1, "Work must have exactly one general context.");
		const histories = new Set<string>();
		for (const entry of work.history) {
			requireValid(!histories.has(entry.id), "duplicate history id."); histories.add(entry.id);
			requireValid(entry.workId === work.id, "history Work owner mismatch."); reference(work, entry);
			requireValid(validHistoryChange(entry), "invalid saved chat file change.");
			const card = entry.workCard ? work.cards[entry.workCard] : undefined;
			requireValid(entry.kind !== "card" || entry.workCard, "card history needs a card.");
			requireValid(!entry.workCard || card && sameScope(entry, card) && (!card.pathId || card.pathId === entry.pathId && card.step === entry.step && card.lesson === entry.lesson), "orphaned or incorrectly scoped history card.");
			requireValid(!entry.step || entry.channel === "learn", "step history must be in Learn.");
			const step = entry.step ? work.contexts[entry.contextId]?.path?.steps.find((item) => item.id === entry.step) : undefined;
			requireValid(!entry.card || !!step && cardIds(step).includes(entry.card), "orphaned lesson card history.");
			const native = work.contexts[entry.contextId].lessonPath;
			requireValid(!entry.lesson || !entry.card && (native ? native.lessons.some((lesson) => lesson.id === entry.lesson) : lessonsOf(step).some((lesson) => lesson.id === entry.lesson)), "orphaned lesson history.");
			for (const id of entry.evidenceIds ?? []) requireValid(work.evidence[id] && sameScope(entry, work.evidence[id]), "orphaned history evidence.");
		}
		for (const card of Object.values(work.cards)) {
			unique(card.id); requireValid(card.workId === work.id, "card Work owner mismatch."); reference(work, card);
			try { checkCard(card); } catch (error) { throw new InvalidWorkspace((error as Error).message); }
			for (const hash of Object.values(card.baselines ?? {})) requireValid(hash === null || /^[a-f0-9]{64}$/.test(hash), "invalid card baseline digest.");
		}
		for (const evidence of Object.values(work.evidence)) { unique(evidence.id); requireValid(evidence.workId === work.id, "evidence Work owner mismatch."); checkEvidence(work, evidence); }
		for (const context of Object.values(work.contexts)) checkPath(work, context);
		if (work.route) {
			requireValid(new Set(work.route.tasks.map((task) => task.taskId)).size === work.route.tasks.length, "invalid learning route.");
			if (!work.planId && work.route.status === "accepted") requireValid(work.route.tasks.every((task) => work.outline?.some((item) => item.id === task.taskId)), "accepted route needs its Work-local tasks.");
		}
		for (const goal of work.learningGoals) { unique(goal.id); for (const id of goal.evidenceIds) requireValid(work.evidence[id], "orphaned goal evidence."); }
		for (const file of Object.keys(work.tracked)) requireValid(isProjectPath(file), "tracked file must be project-relative.");
		for (const session of work.sessionProvenance) requireValid(work.contexts[session.contextId], "orphaned session provenance context.");
	}
	return value;
}

/** Shared Plan definitions never carry delivery completion, including previously saved flags. */
export function loadPlanRecord(value: unknown): unknown {
	if (value && typeof value === "object" && "tasks" in value && Array.isArray(value.tasks))
		for (const task of value.tasks) if (task && typeof task === "object" && "done" in task) delete task.done;
	return value;
}
/** Normalize saved Work-local fields without restoring execution or importing Plan completion. */
export function loadWorkRecord(value: unknown): unknown {
	if (!value || typeof value !== "object" || Array.isArray(value)) return value;
	const work = value as Record<string, unknown>;
	if (work.status === "paused") work.status = "open";
	if (Array.isArray(work.outline) && (work.completedTasks === undefined || Array.isArray(work.completedTasks))) {
		for (const task of work.outline) if (task && typeof task === "object" && "done" in task) {
			if (task.done === true) work.completedTasks = [...new Set([...(work.completedTasks as unknown[] | undefined ?? []), task.id])];
			delete task.done;
		}
	}
	return value;
}

/** Normalize v1 field renames before checking; the next save writes the new names.
 * Work's former closed status becomes finished; Plan closure is unchanged. */
function legacyWorkspaceFields(value: unknown): boolean {
	const record = (item: unknown): item is Record<string, unknown> => !!item && typeof item === "object" && !Array.isArray(item);
	let changed = false;
	const rename = (item: Record<string, unknown>, from: string, to: string) => { if (from in item && !(to in item)) { item[to] = item[from]; delete item[from]; changed = true; } };
	const plans = record(value) && record(value.plans) ? Object.values(value.plans) : [];
	for (const plan of plans) {
		if (record(plan) && Array.isArray(plan.tasks) && plan.tasks.some((task) => record(task) && "done" in task)) changed = true;
		loadPlanRecord(plan);
	}
	const works = record(value) && record(value.works) ? Object.values(value.works) : [];
	for (const work of works) {
		if (!record(work)) continue;
		const status = work.status, outlineDone = Array.isArray(work.outline) && work.outline.some((task) => record(task) && "done" in task);
		loadWorkRecord(work); if (status !== work.status || outlineDone) changed = true;
		if (work.status === "closed") { work.status = "finished"; changed = true; }
		rename(work, "notes", "cards");
		for (const entry of Array.isArray(work.history) ? work.history : []) {
			if (!record(entry)) continue;
			rename(entry, "note", "workCard");
			if (entry.kind === "note") { entry.kind = "card"; changed = true; }
		}
		for (const context of record(work.contexts) ? Object.values(work.contexts) : []) {
			const steps = record(context) && record(context.path) && Array.isArray(context.path.steps) ? context.path.steps : [];
			for (const step of steps) {
				if (!record(step)) continue;
				rename(step, "notes", "cards");
				if (record(step.code)) rename(step.code, "note", "card");
			}
		}
	}
	return changed;
}
/**
 * JSON.parse alone silently accepts duplicate map keys. Reject them before semantic validation.
 * Rows written by JSON.stringify re-serialize to the same text, and a text with a duplicate key
 * cannot (the parsed object keeps one copy), so canonical rows skip the character scan.
 */
export function parseUniqueJson(text: string): unknown {
	let value: unknown;
	try {
		value = JSON.parse(text);
		if (JSON.stringify(value) === text) return value;
		let position = 0;
		const whitespace = () => { while (position < text.length && /\s/.test(text[position])) position++; };
		const string = () => {
			const start = position++; let escaped = false;
			while (text[position] !== '"') { if (text[position] === "\\") { escaped = true; position++; } position++; }
			position++; return escaped ? JSON.parse(text.slice(start, position)) as string : text.slice(start + 1, position - 1);
		};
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
	return value;
}

/** The last text that passed every check. Validation depends only on the text, so the same saved bytes skip straight to a fresh parse. */
let checked: string | undefined, migrated: string | undefined;
export function parseWorkspace(text: string): Workspace {
	if (text === checked) return JSON.parse(migrated ?? text) as Workspace;
	const value = parseUniqueJson(text);
	const renamed = legacyWorkspaceFields(value), workspace = checkWorkspace(value); checked = text; migrated = renamed ? JSON.stringify(workspace) : undefined;
	return workspace;
}
