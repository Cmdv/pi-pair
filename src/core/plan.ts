/** The plan: task content plus code-owned approval and completion. Pure functions; saving is plan-store.ts.
 * Approval is derived: a task is approved while its brief and recorded decisions still hash to what the user approved.
 * Completion is separate, so a changed brief never silently undoes it. Every operation touches one task at most. */
import { Type, type Static } from "typebox";
import { Value } from "typebox/value";
import {
	answeredQuestions, appendTasks, AUTHORING, findTask, parsePlan, questionItems, reorderTasks, REQUIRED, setGoal, setOrder, summaryOf, template, updateTask,
	type Item, type Problem, type Section, type ParsedPlan, type Task,
} from "../tasks.ts";
import { sha256 } from "./hash.ts";

const approval = Type.Object({ brief: Type.String(), goal: Type.String() }, { additionalProperties: false });
export const planSchema = Type.Object({
	version: Type.Literal(2),
	content: Type.String(),
	revision: Type.Integer({ minimum: 0 }),
	created: Type.String(),
	archived: Type.Optional(Type.Literal(true)),
	tasks: Type.Record(Type.String({ pattern: "^[0-9]+$" }), Type.Object({
		approved: Type.Optional(approval), // What the user approved: the brief and decisions, and the goal at the time.
		completed: Type.Optional(Type.Literal(true)),
	}, { additionalProperties: false })),
}, { additionalProperties: false });
export type Plan = Static<typeof planSchema>;

export function checkPlan(value: unknown): Plan {
	if (!Value.Check(planSchema, value)) {
		const [first] = Value.Errors(planSchema, value);
		throw new Error(`Plan ${first?.instancePath || "/"} ${first?.message ?? "is invalid"}.`);
	}
	return value;
}
export const newPlan = (title: string, created = new Date().toISOString()): Plan => ({ version: 2, content: template(title), revision: 0, created, tasks: {} });

const norm = (text = "") => text.replace(/\r\n/g, "\n").trim();
/** The task's name, brief and recorded decisions: what an approval covers. The Summary and the task's position are not part of it. */
export const briefHash = (task: Task) => sha256(JSON.stringify([task.name, norm(task.sections.Task?.text),
	task.questions.map((q) => [q.id, q.checked, q.text, Object.entries(q.fields).sort()])]));
export const goalHash = (plan: ParsedPlan) => sha256(norm(plan.goal));

export type TaskView = {
	id: string; name: string; outlined: boolean; hasBrief: boolean; openQuestions: number; answered: number;
	ready: boolean; // A brief exists and no question is open: it can be approved.
	approved: boolean;
	changedSinceApproval: boolean; // Approved once, but the brief or decisions differ now.
	goalChanged: boolean; // The goal differs from when this task was approved. A flag only; approval stands.
	completed: boolean;
	stage: "draft" | "prepared" | "approved" | "done";
};
export type PlanView = { title: string; goal: string; order: string; archived: boolean; tasks: TaskView[]; problems: Problem[] };

export function viewOf(plan: Plan): PlanView {
	const parsed = parsePlan(plan.content), goal = goalHash(parsed);
	const problems = [...parsed.problems];
	for (const id of Object.keys(plan.tasks)) if (!findTask(parsed, id)) problems.push({ message: `The plan records task ${id}, which is not in its content.` });
	const tasks = parsed.tasks.map((task): TaskView => {
		const record = plan.tasks[task.id] ?? {}, hash = briefHash(task);
		const hasBrief = REQUIRED.every((section) => !!task.sections[section]?.text);
		const openQuestions = task.questions.filter((q) => !q.checked).length;
		const ready = hasBrief && openQuestions === 0;
		const approved = ready && record.approved?.brief === hash;
		const completed = !!record.completed;
		return { id: task.id, name: task.name, outlined: !!summaryOf(task), hasBrief, openQuestions, answered: task.questions.length - openQuestions, ready, approved,
			changedSinceApproval: !!record.approved && record.approved.brief !== hash, goalChanged: !!record.approved && record.approved.goal !== goal,
			completed, stage: completed ? "done" : approved ? "approved" : ready ? "prepared" : "draft" };
	});
	return { title: parsed.title, goal: parsed.goal, order: parsed.order, archived: !!plan.archived, tasks, problems };
}

/** A task can be worked on once its brief is approved and until the user completes it. */
export const startable = (task: TaskView) => task.approved && !task.completed;

function parsedOf(plan: Plan): ParsedPlan {
	const parsed = parsePlan(plan.content);
	if (parsed.problems.length) throw new Error(parsed.problems.map((p) => `${p.line ? `Line ${p.line}: ` : ""}${p.message}`).join("\n"));
	return parsed;
}
function taskOf(plan: Plan, id: string): Task {
	const task = findTask(parsedOf(plan), id);
	if (!task) throw new Error(`The plan has no task ${id}.`);
	return task;
}
const viewOfTask = (plan: Plan, id: string) => viewOf(plan).tasks.find((task) => task.id === id)!;
const record = (plan: Plan, id: string, next: Plan["tasks"][string]): Plan => ({ ...plan, tasks: { ...plan.tasks, [id]: next } });
/** CONTENT must still parse, and each given section must read back as written: no structural headings smuggled in. */
function checked(plan: Plan, content: string, id: string, expected: Partial<Record<Section, string>>, name?: string): Plan {
	const parsed = parsePlan(content);
	if (parsed.problems.length) throw new Error(parsed.problems.map((p) => p.message).join("\n"));
	const task = findTask(parsed, id);
	if (!task || (name !== undefined && task.name !== name.trim()) || parsed.tasks.length !== parsedOf(plan).tasks.length
		|| Object.entries(expected).some(([section, value]) => norm(task.sections[section as Section]?.text) !== norm(value))) {
		throw new Error("A section cannot contain structural plan headings; use fenced examples instead.");
	}
	return { ...plan, content };
}

/** Questions as they appear in the Questions section. */
const renderQuestions = (items: Item[]) => items.flatMap((item) => [`- [${item.checked ? "x" : " "}] ${item.id}: ${item.text}`,
	...Object.entries(item.fields).map(([field, value]) => `  - ${field}: ${value}`)]).join("\n");
const questionsIn = (text: string): Item[] => {
	const plan = parsePlan(`## 1: x\n### Questions\n${text}\n`);
	if (plan.problems.length) throw new Error(plan.problems.map((p) => p.message).join("\n"));
	return plan.tasks[0].questions;
};
const sameItem = (a: Item, b: Item) => a.checked === b.checked && a.text === b.text && JSON.stringify(Object.entries(a.fields).sort()) === JSON.stringify(Object.entries(b.fields).sort());

/** The model's Questions text merged into the recorded ones. A ticked question is the user's decision and is never replaced, dropped
 * or renumbered: a model version that differs is kept as a new open question (unless it only restates an answered one) and reported in KEPT. */
function mergeQuestions(existing: Item[], raw: string): { items: Item[]; kept: string[] } {
	const incoming = questionsIn(questionItems(raw));
	const answered = existing.filter((item) => item.checked);
	const kept = incoming.filter((item) => answered.some((a) => a.id === item.id && !sameItem(a, item))).map((item) => item.id);
	let last = Math.max(0, ...[...existing, ...incoming].map((item) => Number(item.id.slice(1))));
	const items: Item[] = [], used = new Set<Item>();
	for (const item of existing) {
		if (item.checked) { items.push(item); continue; }
		const refreshed = incoming.find((next) => next.id === item.id);
		if (refreshed) { items.push(refreshed); used.add(refreshed); } // An open question the model no longer lists is withdrawn.
	}
	for (const item of incoming) {
		if (used.has(item)) continue;
		const clash = answered.find((a) => a.id === item.id);
		if (clash && sameItem(clash, item)) continue;
		if (answered.some((a) => norm(a.text).toLowerCase() === norm(item.text).toLowerCase())) continue;
		items.push(clash ? { ...item, id: `Q${++last}` } : item);
	}
	return { items, kept };
}

export type TaskWrite = { name?: string; sections: Partial<Record<"Summary" | "Task" | "Questions", string>> };
/** A model write to one task. The first brief needs CREATEBRIEF (the user chose Generate task brief); with open questions the brief waits. */
export function writeTask(plan: Plan, id: string, input: TaskWrite, { createBrief = false } = {}): { plan: Plan; kept: string[]; deferredBrief: boolean } {
	const task = taskOf(plan, id);
	if (Object.keys(input.sections).some((section) => !(AUTHORING as readonly string[]).includes(section))) throw new Error("Only Summary, Task and Questions can be written.");
	if (input.name === undefined && !Object.keys(input.sections).length) throw new Error("Send a name or at least one section.");
	const sections: Partial<Record<Section, string>> = { ...input.sections };
	let kept: string[] = [], openAfter = task.questions.some((item) => !item.checked);
	if (sections.Questions !== undefined) {
		const merged = mergeQuestions(task.questions, sections.Questions);
		sections.Questions = renderQuestions(merged.items);
		kept = merged.kept;
		openAfter = merged.items.some((item) => !item.checked);
	}
	let deferredBrief = false;
	if (sections.Task !== undefined) {
		if (!task.sections.Task?.text && !createBrief) throw new Error("The user must choose Generate task brief before the first brief is written. Until then only Summary and Questions can be saved.");
		if (openAfter) { delete sections.Task; deferredBrief = true; }
	}
	const content = updateTask(plan.content, id, { name: input.name, sections });
	return { plan: content === plan.content ? plan : checked(plan, content, id, sections, input.name), kept, deferredBrief };
}

/** Add the goal and/or task outlines. A goal change flags impact (see TaskView.goalChanged); it resets nothing. */
export function addTasks(plan: Plan, input: { goal?: string; names?: string[] }): Plan {
	if (input.goal === undefined && !input.names?.length) throw new Error("Send a goal, task names, or both.");
	if (!(input.goal ?? parsedOf(plan).goal).trim()) throw new Error("Record the goal with the task list.");
	let content = plan.content;
	if (input.goal !== undefined) content = setGoal(content, input.goal);
	if (input.names?.length) content = appendTasks(content, input.names, Object.keys(plan.tasks)).text;
	const parsed = parsePlan(content);
	if (parsed.problems.length || (input.goal !== undefined && norm(parsed.goal) !== norm(input.goal))) throw new Error("A goal or task name cannot contain structural plan headings.");
	return { ...plan, content };
}

/** Review decisions and answering open questions: the user's own words, saved by code without a model. */
export function answerQuestions(plan: Plan, id: string, answers: Record<string, string>): Plan {
	const task = taskOf(plan, id);
	const unknown = Object.keys(answers).filter((question) => !task.questions.some((item) => item.id === question));
	if (unknown.length) throw new Error(`Task ${id} has no question ${unknown.join(", ")}.`);
	const clean = Object.fromEntries(Object.entries(answers).map(([question, answer]) => [question, answer.replace(/\s+/g, " ").trim()]));
	if (Object.values(clean).some((answer) => !answer)) throw new Error("An answer cannot be blank.");
	const Questions = answeredQuestions(task, clean);
	return checked(plan, updateTask(plan.content, id, { sections: { Questions } }), id, { Questions });
}

/** Suggested order. Advice only: it changes no approval and gates nothing. */
export function setTaskOrder(plan: Plan, ids: string[]): Plan {
	const content = reorderTasks(plan.content, ids);
	const parsed = parsePlan(content);
	return { ...plan, content: setOrder(content, ids.map((id, i) => `${i + 1}. Task ${id}: ${findTask(parsed, id)!.name}`).join("\n")) };
}

export function approveTask(plan: Plan, id: string): Plan {
	const parsed = parsedOf(plan), task = findTask(parsed, id);
	if (!task) throw new Error(`The plan has no task ${id}.`);
	if (!viewOfTask(plan, id).ready) throw new Error(`Generate the brief for task ${id} and settle its open questions before approving it.`);
	return record(plan, id, { ...plan.tasks[id], approved: { brief: briefHash(task), goal: goalHash(parsed) } });
}
export function completeTask(plan: Plan, id: string): Plan {
	const task = viewOfTask(plan, id);
	if (!task) throw new Error(`The plan has no task ${id}.`);
	if (task.completed) throw new Error(`Task ${id} is already complete.`);
	if (!task.approved) throw new Error(`Approve the brief for task ${id} before marking it complete.`);
	return record(plan, id, { ...plan.tasks[id], completed: true });
}
/** Undo completion only. The brief's approval, decisions, notes and code are untouched, and a changed brief is not approved by reopening. */
export function reopenTask(plan: Plan, id: string): Plan {
	if (!plan.tasks[id]?.completed) throw new Error(`Task ${id} is not complete.`);
	const { completed: _completed, ...rest } = plan.tasks[id];
	return record(plan, id, rest);
}
export function setArchived(plan: Plan, archived: boolean): Plan {
	const { archived: _archived, ...rest } = plan;
	return archived ? { ...rest, archived: true } : rest;
}
