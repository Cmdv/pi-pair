/** Saved teaching, navigation and single-attempt question evidence; never a mastery score. */
import { randomInt, randomUUID } from "node:crypto";
import { Type, type Static } from "typebox";
import { Value } from "typebox/value";
import { appendHistory, nextStepsSchema } from "../work/history.ts";
import { lessonDepth } from "../work/profile.ts";
import type { Work } from "../work/work.ts";
import { checkLessonPath, type LessonPath, type LessonPathLinks } from "./lesson-model.ts";
export * from "./lesson-model.ts";

export const MAX_LESSONS = 8;
export const stepDraftSchema = Type.Object({
	title: Type.String({ minLength: 1, maxLength: 120 }),
	expectation: Type.Union([Type.Literal("read"), Type.Literal("code"), Type.Literal("answer")]),
}, { additionalProperties: false });
export const questionDraftSchema = Type.Object({
	text: Type.String({ minLength: 1, maxLength: 2000 }),
	options: Type.Array(Type.Object({ text: Type.String({ minLength: 1, maxLength: 500 }), feedback: Type.String({ minLength: 1, maxLength: 2000 }) }, { additionalProperties: false }), { minItems: 2, maxItems: 5 }),
	correct: Type.Integer({ minimum: 0, maximum: 4 }),
}, { additionalProperties: false });
const checkSchema = Type.Object({
	id: Type.String({ minLength: 1 }), text: questionDraftSchema.properties.text,
	options: Type.Array(Type.Object({ id: Type.String({ minLength: 1 }), ...questionDraftSchema.properties.options.items.properties }, { additionalProperties: false }), { minItems: 2, maxItems: 5 }),
	correct: Type.String({ minLength: 1 }),
	attempt: Type.Optional(Type.Object({ choice: Type.String({ minLength: 1 }), correct: Type.Boolean() }, { additionalProperties: false })),
	continued: Type.Optional(Type.Literal(true)),
}, { additionalProperties: false });
const sourceSchema = Type.Record(Type.String(), Type.Object({ digest: Type.Union([Type.String(), Type.Null()]), text: Type.Union([Type.String(), Type.Null()]) }, { additionalProperties: false }));
export const codeSchema = Type.Object({ card: Type.String({ minLength: 1 }), attempts: Type.Array(Type.Object({
	id: Type.String({ minLength: 1 }), guidance: Type.String(), snapshot: sourceSchema,
	state: Type.Union([Type.Literal("checking"), Type.Literal("failed"), Type.Literal("passed"), Type.Literal("cancelled")]),
	result: Type.Optional(Type.Object({ passed: Type.Boolean(), feedback: Type.String({ minLength: 1, maxLength: 16000 }), nextSteps: Type.Optional(nextStepsSchema) }, { additionalProperties: false })),
}, { additionalProperties: false })), continued: Type.Optional(Type.Literal(true)),
	/** The answer key: what passing code does. Check my changes compares against it; the user never sees it. */
	expect: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 300 }), { minItems: 1, maxItems: 12 })),
	/** Files already changed when the step was written, by digest, so a check can tell which files the user changed since. */
	start: Type.Optional(Type.Record(Type.String(), Type.Union([Type.String(), Type.Null()]))),
}, { additionalProperties: false });
/** A Read card: one short card of teaching, optionally pointing at code. The model improves it in place; only the result is kept. */
export const cardDraftSchema = Type.Object({
	title: Type.String({ minLength: 1, maxLength: 120 }),
	body: Type.String({ minLength: 1, maxLength: 16000 }),
	at: Type.Optional(Type.Object({ path: Type.String({ minLength: 1 }), start_line: Type.Integer({ minimum: 1 }), end_line: Type.Integer({ minimum: 1 }) }, { additionalProperties: false })),
}, { additionalProperties: false });
const lessonCardSchema = Type.Object({ ...cardDraftSchema.properties, id: Type.String({ minLength: 1 }),
	/** The card whose conversation asked for this card (a Read card, question or code guidance id in the same step). */
	from: Type.Optional(Type.String({ minLength: 1 })), edited: Type.Optional(Type.Literal(true)) }, { additionalProperties: false });
/** One passage of a step's teaching: a title, optional prose and the cards that belong to it, by id. A step's first lesson has the
 * step's own id. Lessons are saved once a step's can't be read from its cards alone (prose, a second lesson, cards that arrived
 * later); a step taught before then reads as one lesson of all its cards, in their original order. */
const lessonSchema = Type.Object({
	id: Type.String({ minLength: 1 }),
	title: Type.String({ minLength: 1, maxLength: 120 }),
	/** The lesson's prose (markdown). A lesson may teach with prose alone. */
	body: Type.Optional(Type.String({ minLength: 1, maxLength: 16000 })),
	/** Its cards in reading order: Read cards, the step's question or code card, then cards added later. */
	cards: Type.Array(Type.String({ minLength: 1 }), { maxItems: 14 }),
	/** Cards added in reply to this lesson or one of its cards once it was taught, in the order they arrived. */
	arrived: Type.Optional(Type.Array(Type.String({ minLength: 1 }), { minItems: 1, maxItems: 12 })),
}, { additionalProperties: false });
const stepSchema = Type.Object({ ...stepDraftSchema.properties, id: Type.String({ minLength: 1 }),
	/** Pair added this step to ask again about an idea the previous step's question missed. */
	review: Type.Optional(Type.Literal(true)),
	cards: Type.Optional(Type.Array(lessonCardSchema, { minItems: 1, maxItems: 12 })), check: Type.Optional(checkSchema), code: Type.Optional(codeSchema),
	lessons: Type.Optional(Type.Array(lessonSchema, { minItems: 1, maxItems: MAX_LESSONS })) }, { additionalProperties: false });
export type CardDraft = Static<typeof cardDraftSchema>;
export type LessonCard = Static<typeof lessonCardSchema>;
export type Lesson = Static<typeof lessonSchema>;
export type QuestionDraft = Static<typeof questionDraftSchema>;
export type Check = Static<typeof checkSchema>;
export const journeySchema = Type.Object({
	revision: Type.Integer({ minimum: 1 }),
	basis: Type.String({ minLength: 1, maxLength: 4000 }),
	evidence: Type.Array(Type.String({ minLength: 1 }), { maxItems: 10 }),
	steps: Type.Array(stepSchema, { minItems: 1, maxItems: 20 }),
	position: Type.Integer({ minimum: 0 }),
}, { additionalProperties: false });
export type Journey = Static<typeof journeySchema>;
export type StepDraft = Static<typeof stepDraftSchema>;
export type Step = Journey["steps"][number];
/** Decode either format without upgrading or saving it. Legacy callers retain their exact journey shape. */
export function decodeLearningPath(value: unknown, links: LessonPathLinks): Journey | LessonPath {
	if (Value.Check(journeySchema, value)) { checkJourney(value); return value; }
	return checkLessonPath(value, links);
}
/** A step is taught once it has a lesson: cards, or prose alone. */
export const taught = (step?: Step) => !!step?.cards?.length || !!step?.lessons?.length;
/** A step's cards in their original reading order: its Read cards, its question, the code you write, then cards its conversations asked for. */
const original = (step: Step) => [...(step.cards ?? []).filter((card) => !card.from).map((card) => card.id), ...(step.check ? [step.check.id] : []), ...(step.code ? [step.code.card] : []), ...(step.cards ?? []).filter((card) => card.from).map((card) => card.id)];
/** A step's lessons: the saved ones, or for a step taught before lessons were saved, one lesson of all its cards in their original
 * order. Never prose, a title of its own or arrivals it didn't have; the same on every reading. */
export const lessonsOf = (step?: Step): Lesson[] => !step ? [] : step.lessons ?? (step.cards?.length ? [{ id: step.id, title: step.title, cards: original(step) }] : []);
/** A step's cards in reading order, lesson by lesson. */
export const cardIds = (step: Step) => step.lessons ? step.lessons.flatMap((lesson) => lesson.cards) : original(step);
export const stepOfCard = (journey: Journey | undefined, card: string) => journey?.steps.findIndex((step) => cardIds(step).includes(card)) ?? -1;
export const lessonOfCard = (step: Step | undefined, card: string) => lessonsOf(step).find((lesson) => lesson.cards.includes(card));
/** A lesson by its stable id, with its step. */
export function findLesson(journey: Journey | undefined, id: string): { index: number; step: Step; lesson: Lesson } | undefined {
	for (const [index, step] of (journey?.steps ?? []).entries()) { const lesson = lessonsOf(step).find((item) => item.id === id); if (lesson) return { index, step, lesson }; }
}
/** Saved lessons account for every card of their step exactly once, teach something and keep a card's follow-ups beside it. */
function validLessons(step: Step): boolean {
	if (!step.lessons) return true;
	const members = step.lessons.flatMap((lesson) => lesson.cards), all = original(step), reads = new Set((step.cards ?? []).map((card) => card.id));
	return new Set(members).size === members.length && members.length === all.length && all.every((id) => members.includes(id))
		&& step.lessons.every((lesson) => !!lesson.title.trim() && (lesson.body === undefined || !!lesson.body.trim()) && (lesson.cards.length > 0 || lesson.body !== undefined)
			&& new Set(lesson.arrived ?? []).size === (lesson.arrived?.length ?? 0) && (lesson.arrived ?? []).every((id) => lesson.cards.includes(id) && reads.has(id)))
		&& (step.cards ?? []).every((card) => !card.from || lessonOfCard(step, card.from) === lessonOfCard(step, card.id));
}
export const journeyFor = (work: Work, task?: string): Journey | undefined => work.lesson?.paths?.[task ?? "0"];
export const currentStep = (journey?: Journey) => journey?.steps[journey.position];
export const canReadNext = (journey?: Journey) => taught(currentStep(journey)) && currentStep(journey)?.expectation === "read";
/** A saved practice path retains its checks when the current preference becomes a walkthrough. */
export const checked = (work: Work) => !!lessonDepth(work.settings) || work.lesson?.depth === "deep";

export function checkJourney(journey: Journey) {
	if (!Value.Check(journeySchema, journey)) throw new Error("Invalid lesson path data.");
	if (!journey.evidence.length && journey.steps.some((step) => step.expectation !== "read")) throw new Error("Assessed steps need saved user reasoning.");
	const checks = journey.steps.flatMap((step) => step.check ? [step.check.id] : []), cards = journey.steps.flatMap((step) => step.cards?.map((card) => card.id) ?? []);
	if (new Set(cards).size !== cards.length || journey.steps.some((step) => step.cards?.some((card) => !card.title.trim() || !card.body.trim() || card.at && card.at.end_line < card.at.start_line || card.from && (card.from === card.id || !cardIds(step).includes(card.from))))) throw new Error("Invalid lesson cards.");
	const lessons = journey.steps.flatMap((step) => step.lessons?.map((lesson) => lesson.id) ?? []);
	if (new Set(lessons).size !== lessons.length || journey.steps.some((step, i) => step.lessons && (i > journey.position || !validLessons(step)))) throw new Error("Invalid lessons.");
	if (!journey.basis.trim() || new Set(journey.evidence).size !== journey.evidence.length || journey.position > journey.steps.length || new Set(journey.steps.map((step) => step.id)).size !== journey.steps.length || new Set(checks).size !== checks.length
		|| journey.steps.some((step, i) => !step.title.trim() || step.cards !== undefined && i > journey.position
			|| step.check && (!taught(step) || step.expectation !== "answer" || i > journey.position || !step.check.text.trim()
				|| new Set(step.check.options.map((option) => option.id)).size !== step.check.options.length
				|| new Set(step.check.options.map((option) => option.text.trim())).size !== step.check.options.length
				|| step.check.options.some((option) => !option.text.trim() || !option.feedback.trim())
				|| !step.check.options.some((option) => option.id === step.check!.correct)
				|| step.check.attempt && (!step.check.options.some((option) => option.id === step.check!.attempt!.choice) || step.check.attempt.correct !== (step.check.attempt.choice === step.check.correct))
				|| step.check.continued && (!step.check.attempt || i >= journey.position))
			|| step.code && (!taught(step) || step.expectation !== "code" || i > journey.position || new Set(step.code.attempts.map((attempt) => attempt.id)).size !== step.code.attempts.length
				|| step.code.attempts.some((attempt, index) => !Object.keys(attempt.snapshot).length || attempt.state === "checking" && index !== step.code!.attempts.length - 1
					|| ["passed", "failed"].includes(attempt.state) && (!attempt.result || attempt.result.passed !== (attempt.state === "passed")))
				|| step.code.continued && (i >= journey.position || step.code.attempts.at(-1)?.state !== "passed"))
			|| i < journey.position && (!taught(step) || !(step.expectation === "read" || step.expectation === "answer" && step.check?.continued || step.expectation === "code" && step.code?.continued)))) throw new Error("Invalid lesson path or reading position.");
}
export const feedbackFor = (check: Check) => check.attempt ? `${check.attempt.correct ? "Correct." : "Not correct."} ${check.options.find((option) => option.id === check.attempt!.choice)!.feedback}\nAnswer: ${check.options.find((option) => option.id === check.correct)!.text}` : "";
/** No answer keys or per-choice feedback in displayed context/tool results before submission. */
/** Compact for the model: it wrote these cards and has them in its own conversation. Full cards only for the steps in `full`
 * (default: the current one); others keep titles. Code steps keep their key and each check's outcome, never the saved source. */
export function viewJourney(journey?: Journey, full: number[] = journey ? [journey.position] : []) {
	return journey && { ...journey, steps: journey.steps.map(({ check, ...whole }, i) => {
		const step = { ...whole, ...(whole.cards && !full.includes(i) ? { cards: whole.cards.map(({ id, title }) => ({ id, title })) } : {}),
			...(whole.lessons && !full.includes(i) ? { lessons: whole.lessons.map(({ body: _body, ...lesson }) => lesson) } : {}),
			...(whole.code ? { code: { card: whole.code.card, ...(whole.code.expect ? { expect: whole.code.expect } : {}), checks: whole.code.attempts.map((attempt) => ({ state: attempt.state, ...(attempt.result ? { feedback: attempt.result.feedback } : {}) })) } } : {}) };
		if (!check) return step;
		const { correct, options, attempt, ...question } = check;
		return { ...step, check: { ...question, options: options.map(({ id, text }) => ({ id, text })), ...(attempt ? { correct, attempt: { ...attempt, feedback: feedbackFor(check) } } : {}) } };
	}) };
}
export function save(work: Work, task: string | undefined, journey: Journey): Work {
	if (!work.lesson || work.settings.learning === "off") throw new Error("Turn Learning On in this Work before saving learning.");
	checkJourney(journey);
	return { ...work, lesson: { ...work.lesson, paths: { ...work.lesson.paths, [task ?? "0"]: journey } } };
}
const answered = (text: string) => text.split("\n").some((line) => line.startsWith("→ ") && line !== "→ Skipped (no decision).");
/** Candidates, not certified reasoning: the teacher must interpret what the user actually demonstrated. */
export const reasoningFor = (work: Work, task?: string) => (work.history ?? []).filter((entry) => entry.channel === "learn" && entry.task === task
	&& !entry.workCard && !entry.action && entry.who === "You" && entry.text.trim() && (entry.kind === "message" || entry.kind === "answer" && answered(entry.text)));
function observed(work: Work, task: string | undefined, basis: string, evidence: string[]) {
	const candidates = reasoningFor(work, task), history = work.history ?? [];
	const skipped = history.findLastIndex((entry) => entry.channel === "learn" && entry.task === task && entry.probe && entry.kind === "answer" && !answered(entry.text));
	if (skipped >= 0 && !history.slice(skipped + 1).some((entry) => evidence.includes(entry.id) && candidates.includes(entry))) throw new Error("The initial probe was skipped. Wait for new user reasoning before planning.");
	if (!basis.trim() || !evidence.length || evidence.some((id) => !candidates.some((entry) => entry.id === id)))
		throw new Error("Base the path on the user's saved Learn reasoning in this task, not an invented assessment.");
}
export function expectRevision(work: Work, task: string | undefined, revision: number): Journey | undefined {
	const current = journeyFor(work, task);
	if ((current?.revision ?? 0) !== revision) throw new Error("The lesson step changed. Read its current state before trying again.");
	return current;
}
/** Adapt only the unvisited future. Already visited and currently taught material keeps its identity and teaching. */
export function planPath(work: Work, task: string | undefined, revision: number, basis: string, evidence: string[], drafts: StepDraft[]): Work {
	const current = expectRevision(work, task, revision);
	if (!drafts.length || drafts.some((step) => !Value.Check(stepDraftSchema, step) || !step.title.trim())) throw new Error("Give the path at least one concrete step.");
	const kept = current ? current.steps.slice(0, Math.min(current.steps.length, current.position + 1)) : [];
	const walkthrough = !checked(work) && [...kept, ...drafts].every((step) => step.expectation === "read");
	if (!walkthrough || evidence.length) observed(work, task, basis, evidence);
	if (checked(work) && drafts.some((step) => step.expectation === "read")) throw new Error("Checked practice needs an answer or code check, not unchecked reading.");
	// A task the accepted route says the user writes is learnt by writing it: its path has code steps and ends with one.
	const origin = (work as Work & { origin?: { record: { contexts: Record<string, { focus?: string; targets: string[] }> }; contextId: string } }).origin, local = origin?.record.contexts[origin.contextId];
	if (!walkthrough && local?.focus === "learn" && local.targets.length && work.settings.driver === "user" && drafts.at(-1)!.expectation !== "code")
		throw new Error(`The route has the user write ${local.targets.join(", ")}. Slice that into code steps with guidance, and end the path with a code step.`);
	if (current && !currentStep(current)) throw new Error("This path has ended; do not append more steps to completed reading.");
	if (kept.length + drafts.length > 20) throw new Error("Keep the path to at most 20 steps.");
	return save(work, task, { revision: revision + 1, basis: basis.trim(), evidence: [...new Set(evidence)], position: current?.position ?? 0,
		steps: [...kept, ...drafts.map((step) => ({ ...step, title: step.title.trim(), id: randomUUID() }))] });
}
/** New Read cards for a step, checked and given fresh ids. */
function drafted(owner: Step, drafts: readonly CardDraft[], from?: string): LessonCard[] {
	if (!drafts.length || drafts.some((card) => !Value.Check(cardDraftSchema, card) || !card.title.trim() || !card.body.trim() || card.at && card.at.end_line < card.at.start_line)) throw new Error("Give each card a title and a body; a code location needs start_line ≤ end_line.");
	if ((owner.cards?.length ?? 0) + drafts.length > 12) throw new Error("Keep a step to at most 12 cards. Improve an existing card instead of adding another.");
	return drafts.map((card) => ({ ...card, title: card.title.trim(), body: card.body.trim(), id: randomUUID(), ...(from ? { from } : {}) }));
}
/** The step's lessons to change: saved ones, or an older step's one lesson saved as it reads. */
const lessonsToChange = (step: Step): Lesson[] => structuredClone(lessonsOf(step));
function replaceStep(work: Work, task: string | undefined, journey: Journey, revision: number, step: Step): Work {
	return save(work, task, { ...journey, revision: revision + 1, steps: journey.steps.map((item) => item.id === step.id ? step : item) });
}
/** A card that joins a step outside teaching (its question or code card) belongs with the lesson that taught it: the latest. */
export function withMember(step: Step, id: string): Step {
	if (!step.lessons || step.lessons.some((lesson) => lesson.cards.includes(id))) return step;
	return { ...step, lessons: step.lessons.map((lesson, i, all) => i === all.length - 1 ? { ...lesson, cards: [...lesson.cards, id] } : lesson) };
}
/** Cards for the current step, at the end of its latest lesson; or (with from) cards a card's conversation asked for, at the end of
 * that card's lesson. */
export function teachStep(work: Work, task: string | undefined, revision: number, step: string, drafts: CardDraft[], from?: string): Work {
	if (from) {
		const journey = journeyFor(work, task), lesson = lessonOfCard(journey?.steps[stepOfCard(journey, from)], from);
		if (!lesson) { expectRevision(work, task, revision); throw new Error("Add follow-up cards only to a card of this path."); }
		return addCards(work, task, revision, lesson.id, drafts, from);
	}
	const journey = expectRevision(work, task, revision), owner = currentStep(journey);
	if (!journey || !owner || owner.id !== step) throw new Error("Teach only this request's current lesson step.");
	const added = drafted(owner, drafts), lessons = owner.lessons?.map((lesson, i, all) => i === all.length - 1 ? { ...lesson, cards: [...lesson.cards, ...added.map((card) => card.id)] } : lesson);
	return replaceStep(work, task, journey, revision, { ...owner, cards: [...owner.cards ?? [], ...added], ...(lessons ? { lessons } : {}) });
}
/** New teaching for the current step: a lesson of prose and/or cards after its others. The step's first lesson has the step's own id. */
export function teachLesson(work: Work, task: string | undefined, revision: number, step: string, draft: { title?: string; body?: string; cards?: CardDraft[] }): Work {
	const journey = expectRevision(work, task, revision), owner = currentStep(journey);
	if (!journey || !owner || owner.id !== step) throw new Error("Teach only this request's current lesson step.");
	const title = (draft.title ?? owner.title).trim(), body = draft.body?.trim();
	if (!title || title.length > 120 || draft.body !== undefined && !body || body && body.length > 16000 || !body && !draft.cards?.length) throw new Error("Give a lesson a short title, and prose or at least one card.");
	const added = draft.cards?.length ? drafted(owner, draft.cards) : [], lessons = lessonsToChange(owner);
	if (lessons.length >= MAX_LESSONS) throw new Error(`Keep a step to at most ${MAX_LESSONS} lessons. Improve an existing lesson instead.`);
	lessons.push({ id: lessons.length ? randomUUID() : owner.id, title, ...(body ? { body } : {}), cards: added.map((card) => card.id) });
	const cards = [...owner.cards ?? [], ...added];
	return replaceStep(work, task, journey, revision, { ...owner, ...(cards.length ? { cards } : {}), lessons });
}
/** Cards a lesson's conversation, or one of its cards' (from), asked for: at the end of that lesson, as arrivals it counts as new
 * until they are read. Earlier lessons may receive them too; never another task's or a lesson this path doesn't have. */
export function addCards(work: Work, task: string | undefined, revision: number, lesson: string, drafts: CardDraft[], from?: string): Work {
	const journey = expectRevision(work, task, revision), found = findLesson(journey, lesson);
	if (!journey || !found || found.index > journey.position) throw new Error("This conversation's lesson is not in this path; nothing was saved.");
	if (from && !found.lesson.cards.includes(from)) throw new Error("Add follow-up cards only to a card of this lesson.");
	const added = drafted(found.step, drafts, from), ids = added.map((card) => card.id);
	const lessons = lessonsToChange(found.step).map((item) => item.id === lesson ? { ...item, cards: [...item.cards, ...ids], arrived: [...item.arrived ?? [], ...ids] } : item);
	return replaceStep(work, task, journey, revision, { ...found.step, cards: [...found.step.cards ?? [], ...added], lessons });
}
/** A lesson's title or prose improved in place; its cards, their order and its arrivals stay. */
export function reviseLesson(work: Work, task: string | undefined, revision: number, lesson: string, change: { title?: string; body?: string }): Work {
	const journey = expectRevision(work, task, revision), found = findLesson(journey, lesson);
	if (!journey || !found) throw new Error("This conversation's lesson is not in this path; nothing was saved.");
	const title = change.title?.trim(), body = change.body?.trim(), next = { ...found.lesson, ...(title ? { title } : {}), ...(body ? { body } : {}) };
	if (next.title === found.lesson.title && next.body === found.lesson.body || next.title.length > 120 || (next.body?.length ?? 0) > 16000) throw new Error("Give the lesson a changed title or prose.");
	return replaceStep(work, task, journey, revision, { ...found.step, lessons: lessonsToChange(found.step).map((item) => item.id === lesson ? next : item) });
}
/** The model improves a card in place when its conversation shows it was unclear; the learner sees the result, not the drafts. */
export function reviseCard(work: Work, task: string | undefined, revision: number, card: string, change: Partial<Pick<CardDraft, "title" | "body">>): Work {
	const journey = expectRevision(work, task, revision), index = stepOfCard(journey, card), owner = journey?.steps[index], target = owner?.cards?.find((target) => target.id === card);
	if (!journey || !owner || !target) throw new Error("Only a Read card can be revised; questions and code checks keep their saved evidence.");
	const next = { ...target, ...(change.title?.trim() ? { title: change.title.trim() } : {}), ...(change.body?.trim() ? { body: change.body.trim() } : {}), edited: true as const };
	if (!Value.Check(lessonCardSchema, next) || next.title === target.title && next.body === target.body) throw new Error("Give the card a changed title or body.");
	return save(work, task, { ...journey, revision: revision + 1, steps: journey.steps.map((item) => item.id === owner.id ? { ...item, cards: item.cards!.map((value) => value.id === card ? next : value) } : item) });
}
/** Reading navigation never marks code, answers, cards, plan tasks or understanding as passed. */
export function readNext(work: Work, task: string | undefined, revision: number): Work {
	const journey = expectRevision(work, task, revision);
	if (!journey || !canReadNext(journey) || checked(work)) throw new Error("This step still needs teaching, an answer or a code check; Next is not available.");
	return save(work, task, { ...journey, revision: revision + 1, position: journey.position + 1 });
}

/** Fisher–Yates over crypto randomness, so a model's habitual "correct answer first" never shows through. */
export function shuffled<T>(items: readonly T[]): T[] {
	const out = [...items];
	for (let i = out.length - 1; i > 0; i--) { const j = randomInt(i + 1); [out[i], out[j]] = [out[j], out[i]]; }
	return out;
}

/** The model may prepare a question, never choose or grade on the user's behalf. */
export function questionStep(work: Work, task: string | undefined, revision: number, step: string, draft: QuestionDraft, historyId?: string): Work {
	const journey = expectRevision(work, task, revision), current = currentStep(journey);
	if (!journey || !current || current.id !== step || current.expectation !== "answer" || !taught(current) || current.check) throw new Error("Save one question for the current taught answer step only.");
	if (!Value.Check(questionDraftSchema, draft) || !draft.text.trim() || draft.correct >= draft.options.length || draft.options.some((option) => !option.text.trim() || !option.feedback.trim()) || new Set(draft.options.map((option) => option.text.trim())).size !== draft.options.length) throw new Error("Give distinct choices, a valid correct option and feedback for every choice; no recommendations.");
	const ided = draft.options.map((option) => ({ ...option, id: randomUUID() })), correct = ided[draft.correct].id, options = shuffled(ided);
	const check: Check = { id: randomUUID(), text: draft.text.trim(), options, correct };
	const next = save(work, task, { ...journey, revision: revision + 1, steps: journey.steps.map((item) => item.id === step ? withMember({ ...item, check }, check.id) : item) });
	return appendHistory(next, { id: historyId ?? `${check.id}:question`, time: Date.now(), channel: "learn", task, step, check: check.id, kind: "question", who: "Model", text: `${check.text}\n${options.map((option) => `- ${option.text}`).join("\n")}` });
}
export function submitAnswer(work: Work, task: string | undefined, revision: number, step: string, question: string, choice: string): Work {
	const journey = expectRevision(work, task, revision), current = currentStep(journey), check = current?.check;
	if (!journey || current?.id !== step || !check || check.id !== question || check.attempt) throw new Error("This question changed or its single attempt was already submitted.");
	const selected = check.options.find((option) => option.id === choice);
	if (!selected) throw new Error("Choose one of this question's saved options.");
	const assessed: Check = { ...check, attempt: { choice, correct: choice === check.correct } };
	let next = save(work, task, { ...journey, revision: revision + 1, steps: journey.steps.map((item) => item.id === step ? { ...item, check: assessed } : item) });
	next = appendHistory(next, { id: `${check.id}:answer`, time: Date.now(), channel: "learn", task, step, check: check.id, kind: "answer", who: "You", text: `${check.text}\n→ ${selected.text}` });
	return appendHistory(next, { id: `${check.id}:feedback`, time: Date.now(), channel: "learn", task, step, check: check.id, kind: "message", who: "Model", text: feedbackFor(assessed) });
}
/** Feedback stays on the question card. A missed question is followed by another one on the same idea once this step is done. */
export function continueAnswer(work: Work, task: string | undefined, revision: number, step: string, question: string): Work {
	const journey = expectRevision(work, task, revision), current = currentStep(journey), check = current?.check;
	if (!journey || current?.id !== step || !check || !check.attempt || check.continued) throw new Error("Submit once and read the feedback before Continue.");
	const again = !check.attempt.correct && !current.review && journey.steps.length < 20
		? [{ id: randomUUID(), title: `Try again: ${current.title}`.slice(0, 120), expectation: "answer" as const, review: true as const }] : [];
	const steps = journey.steps.map((item) => item.id === step ? { ...item, check: { ...check, continued: true as const } } : item);
	const next = save(work, task, { ...journey, revision: revision + 1, position: journey.position + 1, steps: [...steps.slice(0, journey.position + 1), ...again, ...steps.slice(journey.position + 1)] });
	return appendHistory(next, { id: `${check.id}:continue`, time: Date.now(), channel: "learn", task, step, check: check.id, kind: "message", who: "You", action: true, text: "Continue after question feedback" });
}
/** One submission: the feedback is saved on the card and the path moves on, so the next step's cards can be written. */
export function answerAndContinue(work: Work, task: string | undefined, revision: number, step: string, question: string, choice: string): Work {
	// One saved revision for both, as the store accepts exactly one revision step per save.
	const next = continueAnswer(submitAnswer(work, task, revision, step, question, choice), task, revision + 1, step, question);
	return save(next, task, { ...journeyFor(next, task)!, revision: revision + 1 });
}
