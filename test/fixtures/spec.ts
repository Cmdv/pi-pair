import { existsSync } from "node:fs";
import { emptyState, readState, renderSpec, stateFile, writeState, type State } from "../../src/state.ts";
import { parseSpec } from "../../src/tasks.ts";

/** Seed code-owned data, rather than editing the generated Markdown in tests. */
export function seedSpec(file: string, content: string, fields: Partial<State> = {}) {
	const before = existsSync(stateFile(file)) ? readState(stateFile(file)) : emptyState();
	const state: State = { ...before, content, tasks: Object.fromEntries(parseSpec(content).tasks.map((task) => [task.id, "finalised"])),
		orderChosen: true, ...fields };
	writeState(stateFile(file), state);
	renderSpec(file, state);
}
