/** A plan: its goal and its tasks. Pure functions; canonical saving is workspace-store.ts.
 * A task includes text and an implementation brief the model refines with you, open questions, your answers and
 * research retained from drafting. Acceptance is derived: its name, text, answers, research and brief hash to what
 * you accepted. Your answers are yours: a model write can refresh or withdraw an open question, never change an answered one. */
import { Type, type Static } from "typebox";
import { Value } from "typebox/value";
import { sha256 } from "../files/hash.ts";

/** Display only, never part of what you accept: a question's short index title, the background shown above it, and the option the
 * model recommends (only when it names one; never inferred from the order). Older questions have none of them. */
const display = {
	title: Type.Optional(Type.String({ minLength: 1, maxLength: 16, description: "A one-line title for the question list: a word or two, at most 16 characters." })),
	context: Type.Optional(Type.String({ minLength: 1, description: "Background needed to decide, shown above the question." })),
	recommended: Type.Optional(Type.Integer({ minimum: 0, description: "Index of the option you recommend, only when you recommend one." })),
};
const question = Type.Object({
	id: Type.String({ pattern: "^Q[0-9]+$" }),
	title: display.title,
	context: display.context,
	q: Type.String({ minLength: 1 }),
	options: Type.Array(Type.String({ minLength: 1 })),
	recommended: display.recommended,
	answer: Type.Optional(Type.String({ minLength: 1 })),
}, { additionalProperties: false });
/** An open question as the model writes it. */
export const questionInput = Type.Object({ title: display.title, context: display.context, q: Type.String({ minLength: 1 }), options: Type.Optional(Type.Array(Type.String({ minLength: 1 }))), recommended: display.recommended }, { additionalProperties: false });
export type QuestionInput = { title?: string; context?: string; q: string; options?: string[]; recommended?: number };
/** Constrain new labels, not the saved schema or the hash of a previously accepted task. */
export const MAX_TASK_TITLE = 14;
export const TASK_TITLE_GUIDANCE = `When choosing a task title, name its specific topic or outcome in at most ${MAX_TASK_TITLE} characters, including spaces. Use a complete label like “Stereo frames”, not a clipped phrase like “Understand the”. Put the detail in the task description.`;
export const taskTitleInput = Type.String({ minLength: 1, maxLength: MAX_TASK_TITLE, description: TASK_TITLE_GUIDANCE });
export function taskTitle(value: string, previous?: string): string {
	const name = value.replace(/\s+/g, " ").trim();
	if (!name) throw new Error("A task needs a name.");
	if (name !== previous && [...name].length > MAX_TASK_TITLE) throw new Error(`Use a task title of at most ${MAX_TASK_TITLE} characters; put the detail in the description.`);
	return name;
}
export const taskSchema = Type.Object({
	id: Type.String({ pattern: "^[0-9]+$" }),
	name: Type.String({ minLength: 1 }),
	/** Paragraphs, separated by a blank line. */
	text: Type.String(),
	/** The paragraphs new since the user last read the text, once a later request changed it: the task's page marks them. A first
	 * draft has none, however many saves it takes. */
	fresh: Type.Optional(Type.Array(Type.Integer({ minimum: 0 }))),
	/** Marks saved before first drafts went unmarked. Never shown; the task's next write or approval drops them. */
	added: Type.Optional(Type.Array(Type.Integer({ minimum: 0 }))),
	questions: Type.Array(question),
	/** User-only submission bookkeeping: question id → last submitted answer (null for a new answer). */
	pendingAnswers: Type.Optional(Type.Record(Type.String({ pattern: "^Q[0-9]+$" }), Type.Union([Type.String({ minLength: 1 }), Type.Null()]))),
	/** Findings worth reusing, saved while drafting rather than rediscovered at implementation. */
	research: Type.Optional(Type.String()),
	/** What the model needs to do the task (Done when, Start from, Checks), drafted alongside its text. */
	brief: Type.Optional(Type.String()),
	approved: Type.Optional(Type.String()),
}, { additionalProperties: false });
export const planSchema = Type.Object({
	version: Type.Literal(1),
	title: Type.String({ minLength: 1 }),
	goal: Type.String(),
	revision: Type.Integer({ minimum: 0 }),
	created: Type.String(),
	closed: Type.Optional(Type.Literal(true)),
	/** Missing on older Plans; they retain their existing draft/discussion controls. */
	initialOutline: Type.Optional(Type.Union([Type.Literal("drafting"), Type.Literal("ready")])),
	tasks: Type.Array(taskSchema),
}, { additionalProperties: false });
export type Plan = Static<typeof planSchema>;
export type Task = Static<typeof taskSchema>;
export type Question = Static<typeof question>;

export function checkPlan(value: unknown): Plan {
	if (!Value.Check(planSchema, value)) {
		const [first] = Value.Errors(planSchema, value);
		throw new Error(`Plan ${first?.instancePath || "/"} ${first?.message ?? "is invalid"}.`);
	}
	if (new Set(value.tasks.map((task) => task.id)).size !== value.tasks.length) throw new Error("Plan has two tasks with the same id.");
	if (value.tasks.some((task) => !validPendingAnswers(task))) throw new Error("Plan has invalid answer submission state.");
	return value;
}
export const newPlan = (title: string, goal: string, created = new Date().toISOString()): Plan =>
	({ version: 1, title: title.replace(/\s+/g, " ").trim(), goal: goal.trim(), revision: 0, created, tasks: [] });

const clean = (text: string) => text.replace(/\r\n/g, "\n").replace(/[ \t]+$/gm, "").trim();
export const paragraphs = (text: string) => clean(text).split(/\n\s*\n/).map((para) => para.trim()).filter(Boolean);
export const taskHash = (task: Task) => sha256(JSON.stringify([task.name, paragraphs(task.text), task.questions.map((q) => [q.id, q.q, q.answer ?? null]), clean(task.brief ?? ""), ...(task.research ? [clean(task.research)] : [])]));
const hashOf = taskHash;

export const initialOutlineReady = (plan: Pick<Plan, "initialOutline">) => plan.initialOutline !== "drafting";
/** The initial set is explicit, independent of individual task text and of a live model turn. */
export function finishInitialOutline(plan: Plan): Plan {
	if (initialOutlineReady(plan)) throw new Error("The initial task set is already ready.");
	if (!plan.tasks.length || plan.tasks.some((task) => !task.text.trim())) throw new Error("Save names and text for every initial task before marking the set ready.");
	return { ...plan, initialOutline: "ready" };
}
export const openQuestions = (task: Task) => task.questions.filter((q) => q.answer === undefined);
export const validPendingAnswers = (task: Task) => (!task.approved || !Object.keys(task.pendingAnswers ?? {}).length) && Object.entries(task.pendingAnswers ?? {}).every(([id, baseline]) => task.questions.some((q) => q.id === id && q.answer !== undefined && q.answer !== baseline));
export const approved = (task: Task) => !!task.approved && task.approved === hashOf(task) && !Object.keys(task.pendingAnswers ?? {}).length;
/** Approved once, but its text, answers, research or brief differ now: it needs approving again before work. */
export const changedSinceApproval = (task: Task) => !!task.approved && task.approved !== hashOf(task);
/** A saved draft is ready to discuss, not approved for implementation. Derive it from persisted text, not a live model turn. */
export type TaskState = "drafting" | "ready" | "accepted";
export const stateOf = (task: Task): TaskState => approved(task) ? "accepted" : task.text.trim() ? "ready" : "drafting";
/** Every task is accepted: the Plan can guide a new Work. Delivery is Work-local. */
export const workable = (plan: Pick<Plan, "initialOutline" | "tasks">) => initialOutlineReady(plan) && plan.tasks.length > 0 && plan.tasks.every(approved);
export const findTask = (plan: Pick<Plan, "tasks">, id: string) => plan.tasks.find((task) => task.id === id);
function taskOf(plan: Pick<Plan, "tasks">, id: string) {
	const task = findTask(plan, id);
	if (!task) throw new Error(`The plan has no task ${id}.`);
	return task;
}
const withTask = <P extends Pick<Plan, "tasks">>(plan: P, id: string, change: (task: Task) => Task): P => ({ ...plan, tasks: plan.tasks.map((task) => task.id === id ? change(task) : task) });

/** New tasks by name, in the order they should be done; with GOAL, the goal too. Ids are never reused. */
export function addTasks(plan: Plan, names: string[], goal?: string): Plan {
	if (goal === undefined && !names.length) throw new Error("Send a goal, task names, or both.");
	let next = Math.max(0, ...plan.tasks.map((task) => Number(task.id))) + 1;
	const added = names.map((name): Task => ({ id: String(next++), name: taskTitle(name), text: "", questions: [] }));
	return { ...plan, ...(goal !== undefined ? { goal: goal.trim() } : {}), tasks: [...plan.tasks, ...added] };
}

/** Save explicit additions as drafts, regardless of linked Work; only the user's later Accept approves them. */
export type AddedTask = { name: string; text?: string; brief?: string; research?: string; questions?: QuestionInput[] };
export function appendTasks(plan: Plan, tasks: AddedTask[]): Plan {
	if (!tasks.length) throw new Error("Add at least one task.");
	if (tasks.some((task) => !task.name.trim())) throw new Error("Each added task needs a name.");
	let next = addTasks(plan, tasks.map((task) => task.name));
	for (const [i, input] of tasks.entries()) {
		const id = next.tasks[plan.tasks.length + i].id;
		if (input.text !== undefined || input.brief !== undefined || input.research !== undefined || input.questions !== undefined)
			next = writeTask(next, id, { text: input.text, brief: input.brief, research: input.research, questions: input.questions });
	}
	return setClosed(next, false);
}

export type TaskWrite = { name?: string; text?: string; questions?: QuestionInput[]; research?: string; brief?: string };
/** A model write to one task. QUESTIONS are the ones still open, as the model sees them now: an open question it no longer lists is
 * withdrawn, one it repeats keeps its id, one that restates an answer is dropped. Answered questions are never touched. READ is the
 * text the user last had in front of them (by default the saved text): paragraphs new since then are marked, and nothing when it
 * was empty, since a first draft is all new. */
export function writeTask(plan: Plan, id: string, input: TaskWrite, read?: string): Plan {
	const task = taskOf(plan, id);
	if (input.name === undefined && input.text === undefined && input.questions === undefined && input.research === undefined && input.brief === undefined) throw new Error("Send a name, text, questions, research or a brief.");
	const { added: _, ...rest } = task;
	let next: Task = rest;
	if (input.name !== undefined) next.name = taskTitle(input.name, task.name);
	if (input.text !== undefined) {
		const before = new Set(paragraphs(read ?? task.text)), after = paragraphs(input.text);
		next.text = after.join("\n\n");
		next.fresh = before.size ? after.flatMap((para, i) => before.has(para) ? [] : [i]) : [];
	}
	if (input.questions !== undefined) {
		const same = (a: string, b: string) => clean(a).toLowerCase() === clean(b).toLowerCase();
		const answered = task.questions.filter((q) => q.answer !== undefined);
		let last = Math.max(0, ...task.questions.map((q) => Number(q.id.slice(1))));
		const open: Question[] = [];
		for (const item of input.questions) {
			if (!item.q?.trim() || answered.some((q) => same(q.q, item.q)) || open.some((q) => same(q.q, item.q))) continue;
			const kept = task.questions.find((q) => q.answer === undefined && same(q.q, item.q)), options = (item.options ?? []).map(clean).filter(Boolean);
			if (item.recommended !== undefined && (!Number.isInteger(item.recommended) || item.recommended < 0 || item.recommended >= options.length)) throw new Error("A recommendation must name one of the question's options.");
			const title = clean(item.title ?? "").replace(/\s+/g, " "), context = clean(item.context ?? "");
			if (title.length > 16) throw new Error(`A question title is at most 16 characters: "${title}".`);
			open.push({ id: kept?.id ?? `Q${++last}`, ...(title ? { title } : {}), ...(context ? { context } : {}), q: clean(item.q), options, ...(item.recommended !== undefined ? { recommended: item.recommended } : {}) });
		}
		next.questions = [...answered, ...open];
	}
	if (input.research !== undefined) next.research = clean(input.research);
	if (!next.research) delete next.research;
	if (input.brief !== undefined) next.brief = clean(input.brief);
	if (!next.brief) delete next.brief;
	if (!next.fresh?.length) delete next.fresh;
	return withTask(plan, id, () => next);
}

/** Your answers, saved by code: the model folds them into the text afterwards. */
export function answerQuestions<P extends Pick<Plan, "tasks">>(plan: P, id: string, answers: Readonly<Record<string, string>>): P {
	const task = taskOf(plan, id);
	const unknown = Object.keys(answers).filter((qid) => !task.questions.some((q) => q.id === qid));
	if (unknown.length) throw new Error(`Task ${id} has no question ${unknown.join(", ")}.`);
	if (Object.values(answers).some((answer) => !answer.trim())) throw new Error("An answer cannot be blank.");
	return withTask(plan, id, (t) => {
		const next = { ...t, questions: t.questions.map((q) => answers[q.id] === undefined ? q : { ...q, answer: answers[q.id].replace(/\s+/g, " ").trim() }) };
		// A deliberate answer edit needs a deliberate Accept again, even if later changed back.
		if (next.questions.some((q, i) => q.answer !== t.questions[i].answer)) delete next.approved;
		return next;
	});
}

/** Save the user's pick and its submission baseline together; no session-local map can lose the pending cue. */
export function recordAnswers<P extends Pick<Plan, "tasks">>(plan: P, id: string, answers: Readonly<Record<string, string>>): P {
	const before = taskOf(plan, id), next = answerQuestions(plan, id, answers);
	return withTask(next, id, (task) => {
		const pending = { ...before.pendingAnswers };
		for (const q of task.questions) {
			if (q.answer === before.questions.find((old) => old.id === q.id)?.answer) continue;
			if (!(q.id in pending)) pending[q.id] = before.questions.find((old) => old.id === q.id)?.answer ?? null;
			if (pending[q.id] === q.answer) delete pending[q.id];
		}
		const result = { ...task }; delete result.pendingAnswers;
		if (Object.keys(pending).length) result.pendingAnswers = pending;
		return result;
	});
}

/** A delivered Submit acknowledges only its captured answers. A newer pick stays pending against that submission. */
export function submitAnswers<P extends Pick<Plan, "tasks">>(plan: P, id: string, answers: Readonly<Record<string, string>>): P {
	const task = taskOf(plan, id);
	for (const [qid, answer] of Object.entries(answers)) {
		if (!task.questions.some((q) => q.id === qid && q.answer !== undefined) || !answer.trim()) throw new Error(`Task ${id} has no saved answer for ${qid}.`);
	}
	return withTask(plan, id, (task) => {
		const pending = { ...task.pendingAnswers };
		for (const [qid, answer] of Object.entries(answers)) {
			if (task.questions.find((q) => q.id === qid)!.answer === answer) delete pending[qid];
			else pending[qid] = answer;
		}
		const result = { ...task }; delete result.pendingAnswers;
		if (Object.keys(pending).length) result.pendingAnswers = pending;
		return result;
	});
}

export function approveTask(plan: Plan, id: string): Plan {
	const task = taskOf(plan, id);
	if (openQuestions(task).length) throw new Error(`Task ${id} still has open questions: answer them before accepting it.`);
	if (Object.keys(task.pendingAnswers ?? {}).length) throw new Error(`Task ${id} has answers not submitted yet. Submit answers before accepting it.`);
	if (!task.text.trim()) throw new Error(`Task ${id} has no outline yet: draft it before accepting the task.`);
	if (!task.brief?.trim()) throw new Error(`Task ${id} has no implementation brief yet: draft it before accepting the task.`);
	// Approved text has been read and agreed: nothing in it is new any more.
	return withTask(plan, id, (t) => { const { added: _, fresh: __, ...rest } = t; return { ...rest, approved: hashOf(t) }; });
}
export function setClosed(plan: Plan, closed: boolean): Plan {
	const { closed: _closed, ...rest } = plan;
	return closed ? { ...rest, closed: true } : rest;
}

export const modelText = (task: Task): string => [task.research ? `Research:\n${task.research}` : "", task.brief ? `Implementation brief:\n${task.brief}` : ""].filter(Boolean).join("\n\n");

/** The task as the model reads it (pair_read_task, and its request's context). */
export function taskText(task: Task): string {
	const answered = task.questions.filter((q) => q.answer !== undefined), open = openQuestions(task);
	return [`Task ${task.id}: ${task.name}`, task.text || "(no text yet)",
		...(answered.length ? [`Answered:\n${answered.map((q) => `- ${q.id}: ${q.q} → ${q.answer}`).join("\n")}`] : []),
		...(open.length ? [`Open questions:\n${open.map((q) => `- ${q.id}: ${q.q}${q.options.length ? ` (options: ${q.options.join(" | ")})` : ""}`).join("\n")}`] : []),
		...(modelText(task) ? [modelText(task)] : [])].join("\n\n");
}
/** plan.md: the plan to read in an editor. Generated on every save, never read back. */
export function markdown(plan: Plan): string {
	const tasks = plan.tasks.map((task) => [`## ${task.id}. ${task.name} (${stateOf(task)})`, "", task.text || "_No text yet._",
		...task.questions.map((q) => `- ${q.answer === undefined ? "[ ]" : "[x]"} ${q.id}: ${q.q}${q.answer === undefined ? "" : ` → ${q.answer}`}`),
		...(task.research ? ["", "### Research", "", task.research] : []),
		...(task.brief ? ["", "### Implementation brief", "", task.brief] : [])].join("\n"));
	return [`<!-- Generated by pi-pair from plan.json; edits here are not read. -->`, "", `# ${plan.title}${plan.closed ? " (closed)" : ""}`, "", plan.goal, "", ...tasks.map((t) => `${t}\n`)].join("\n");
}
