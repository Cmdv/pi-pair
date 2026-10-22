/** Code owns spec writes, stage transitions and stale-action checks. */
import { Type, type Static } from "typebox";
import { Value } from "typebox/value";
import { appendTasks, AUTHORING, findTask, parseSpec, questionItems, reorderTasks, SECTIONS, setGoal, setOrder, updateTask } from "./tasks.ts";
import { readState, renderSpec, stateFile, status, writeState, type State } from "./state.ts";

const id = Type.String({ pattern: "^[0-9]+$" });
const name = Type.String({ pattern: "^[^\\r\\n]+$", minLength: 1 });
const sections = Type.Object(Object.fromEntries(AUTHORING.map((section) => [section, Type.Optional(Type.String())])), {
	additionalProperties: false, minProperties: 1,
	description: "Summary: 2–3 lines. Task: one concise implementation brief (outcome, constraints, verification and useful pointers), first written by Prepare task brief; later updates patch only this brief. Questions: - [ ] Q1: text with optional indented - Options: a | b | c.",
});
const normalized = (text = "") => text.replace(/\r\n/g, "\n").trim();
export const writeSchema = Type.Union([
	Type.Object({ kind: Type.Literal("tasks"), goal: Type.Optional(Type.String()), names: Type.Optional(Type.Array(name, { minItems: 1 })) }, { additionalProperties: false }),
	Type.Object({ kind: Type.Literal("task"), id, name: Type.Optional(name), sections }, { additionalProperties: false }),
	Type.Object({ kind: Type.Literal("order"), ids: Type.Array(id, { minItems: 1, uniqueItems: true }) }, { additionalProperties: false }),
]);
export type SpecWrite = Static<typeof writeSchema>;
export const writeParameters = Type.Object({
	kind: Type.Union([Type.Literal("tasks"), Type.Literal("task"), Type.Literal("order")]),
	ids: Type.Optional(Type.Array(id, { minItems: 1, uniqueItems: true, description: "order only: every existing task ID, once each, in suggested implementation order" })),
	goal: Type.Optional(Type.String()),
	names: Type.Optional(Type.Array(name, { minItems: 1 })),
	id: Type.Optional(id),
	name: Type.Optional(name),
	sections: Type.Optional(sections),
}, { additionalProperties: false });
export type WriteParameters = Static<typeof writeParameters>;

export function loadSpec(file: string) {
	const state = readState(stateFile(file));
	const text = state.content;
	const parsed = parseSpec(text);
	const view = status(parsed, state);
	if (view.problems.length) throw new Error(`${file}:\n${view.problems.map((p) => `${p.line ? `Line ${p.line}: ` : ""}${p.message}`).join("\n")}`);
	return { text, parsed, state, view };
}
export type Snapshot = ReturnType<typeof loadSpec>;
export type Prepared = { text: string; state: State; summary: string; ids: string[] };

/** Scope permission never authorises skipping a stage, even for another task. */
export function validateWrite(before: Snapshot, input: unknown, finalise?: string, ordering = false): asserts input is SpecWrite {
	if (!Value.Check(writeSchema, input)) throw new Error("Invalid payload. kind tasks takes goal and/or names; kind task takes id, sections (Summary, Task, Questions) and an optional name; kind order takes ids. Send no other fields.");
	if (ordering && input.kind !== "order") throw new Error("Only task order can change while suggesting the implementation order.");
	if (finalise && (input.kind !== "task" || input.id !== finalise)) throw new Error(`Brief preparation can update only task ${finalise}; use discussion for related-task changes.`);
	if (input.kind === "task" && input.sections.Task !== undefined && input.id !== finalise && !findTask(before.parsed, input.id)?.sections.Task?.text) {
		throw new Error("The user must choose Prepare task brief before creating a brief. Until then only Summary and Questions can be written; existing briefs can be patched.");
	}
}

export function apply(before: Snapshot, input: unknown, finalise?: string, ordering = false): Prepared {
	validateWrite(before, input, finalise, ordering);
	if (input.kind === "order") return orderSpec(before, input.ids);
	const change = input.kind === "task" && input.sections.Questions !== undefined
		? { ...input, sections: { ...input.sections, Questions: questionItems(input.sections.Questions) } } : input;
	let text = before.text;
	const state = structuredClone(before.state);
	let summary: string;
	let ids: string[] = [];
	if (change.kind === "tasks") {
		if (change.goal === undefined && !change.names) throw new Error("Send a goal, names, or both.");
		if (!(change.goal ?? before.parsed.goal).trim()) throw new Error("Record the goal with the task list.");
		if (change.goal !== undefined) text = setGoal(text, change.goal);
		const added = change.names ? appendTasks(text, change.names, Object.keys(state.tasks)) : { text, ids: [] };
		text = added.text;
		ids = added.ids;
		for (const id of ids) state.tasks[id] = "draft";
		const parts = [...(ids.length ? [`task${ids.length === 1 ? "" : "s"} ${ids.join(", ")}`] : []), ...(change.goal === undefined ? [] : ["the goal"])];
		summary = parts.join(" and ");
	} else {
		if (!findTask(before.parsed, change.id)) throw new Error(`No task ${change.id} in this spec. The contract lists the tasks there are.`);
		text = updateTask(text, change.id, change);
		summary = `task ${change.id}`;
	}
	const parsed = parseSpec(text);
	if (parsed.problems.length) throw new Error(parsed.problems.map((p) => p.message).join("\n"));
	if (change.kind === "task") {
		let task = findTask(parsed, change.id)!;
		if (parsed.tasks.length !== before.parsed.tasks.length || task.name !== (change.name?.trim() ?? findTask(before.parsed, change.id)!.name)
			|| Object.entries(change.sections).some(([section, value]) => normalized(task.sections[section as typeof SECTIONS[number]]?.text) !== normalized(value))) {
			throw new Error("A section cannot contain structural spec headings; use fenced examples instead.");
		}
		if (change.sections.Task !== undefined && task.questions.some((q) => !q.checked)) {
			const { Task: _deferred, ...outline } = change.sections;
			text = updateTask(before.text, change.id, { name: change.name, sections: outline });
			task = findTask(parseSpec(text), change.id)!;
			summary = `questions for task ${change.id}; its brief was not changed`;
		}
		if (change.id === finalise && !task.sections.Task?.text && task.questions.every((q) => q.checked)) throw new Error("Brief preparation needs a Task brief or new questions. No changes were saved.");
		const original = findTask(before.parsed, change.id)!;
		const changed = task.name !== original.name || AUTHORING.some((section) => normalized(original.sections[section]?.text) !== normalized(task.sections[section]?.text));
		if (changed || change.id === finalise) state.tasks[change.id] = task.sections.Task?.text && task.questions.every((q) => q.checked) ? "finalised" : "draft";
		if (!changed) text = before.text;
	} else if (change.goal !== undefined && normalized(parsed.goal) !== normalized(change.goal)) {
		throw new Error("A goal cannot contain structural spec headings.");
	}
	if (parsed.goal !== before.parsed.goal) for (const task of parsed.tasks) state.tasks[task.id] = "draft";
	else if (change.kind === "tasks" && !ids.length) text = before.text;
	if (text !== before.text) {
		state.specAgreed = false;
		state.orderChosen = false;
		text = setOrder(text, "");
	}
	state.content = text;
	return { text, state, summary, ids };
}

export function orderSpec(before: Snapshot, ids: string[]): Prepared {
	if (!before.view.orderable) throw new Error("Approve every task before changing the task order.");
	const text = setOrder(reorderTasks(before.text, ids), ids.map((id, i) => `${i + 1}. Task ${id}: ${findTask(before.parsed, id)!.name}`).join("\n"));
	return { text, state: { ...before.state, content: text, orderChosen: true, specAgreed: false }, summary: "the order", ids: [] };
}

/** No model-supplied hashes: delayed actions compare the code-owned revision. */
export function save(file: string, before: Snapshot, prepared: Prepared, saveState = writeState) {
	if (readState(stateFile(file)).revision !== before.state.revision) {
		throw new Error("The spec or its settings changed while writing. This update was not saved. Choose the action again.");
	}
	saveState(stateFile(file), prepared.state);
	try { renderSpec(file, prepared.state); }
	catch (error) { throw new Error(`Spec data was saved, but its Markdown view could not be updated: ${(error as Error).message}`); }
}
