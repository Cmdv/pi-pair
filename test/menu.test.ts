import assert from "node:assert/strict";
import { test } from "node:test";
import { handBack, notices, taskActions, viewerActions } from "../src/core/menu.ts";
import type { TaskView } from "../src/core/plan.ts";
import type { Progress } from "../src/core/status.ts";

const task = (over: Partial<TaskView> = {}): TaskView => ({ id: "1", name: "First", outlined: true, hasBrief: true, openQuestions: 0, answered: 1, ready: true,
	approved: true, changedSinceApproval: false, goalChanged: false, completed: false, stage: "approved", ...over });
const work = (view: TaskView, state: Progress = {}, changes = false) => taskActions("work", view, { progress: state, changes });
const plan = (view: TaskView) => taskActions("plan", view, { progress: {}, changes: false });

test("Work puts the next step first, offers work only on an approved, unfinished task, and inspection once it is started", () => {
	assert.deepEqual(work(task()), ["start", "prompt", "complete", "plan"]); // Completion needs no report, but checking needs a start.
	assert.deepEqual(work(task(), { started: true, outcome: "paused" }, true), ["continue", "prompt", "view", "check", "complete", "plan"]);
	assert.deepEqual(work(task(), { started: true, outcome: "ready" }, true), ["review", "complete", "continue", "prompt", "check", "plan"]);
	// A brief changed since approval cannot be worked on; it is approved again in Plan. Checking and viewing stay.
	assert.deepEqual(work(task({ approved: false, changedSinceApproval: true }), { started: true }, true), ["plan", "check", "view"]);
	assert.deepEqual(work(task({ completed: true }), { started: true, outcome: "ready" }), ["reopen", "plan"]);
});

test("Plan goes one task at a time, the next step first: answer, prepare, approve; discussing is always explicit", () => {
	assert.deepEqual(plan(task({ outlined: false, hasBrief: false, ready: false, approved: false, answered: 0 })), ["discuss"]); // An empty task is passive.
	assert.deepEqual(plan(task({ hasBrief: false, ready: false, approved: false, openQuestions: 1, answered: 0 })), ["answer", "discuss"]);
	assert.deepEqual(plan(task({ hasBrief: false, ready: false, approved: false })), ["prepare", "discuss", "decisions"]);
	assert.deepEqual(plan(task({ approved: false })), ["approve", "discuss", "decisions"]);
	assert.deepEqual(plan(task()), ["discuss", "decisions"]);
});

test("hand-back: completion only after a finished report on a saved task, never at an interim checkpoint", () => {
	assert.deepEqual(handBack("ready", { task: true }), ["review", "complete", "prompt"]);
	assert.deepEqual(handBack("ready", { task: false }), ["review", "prompt"]);
	assert.deepEqual(handBack("checkpoint", { task: true }), ["view", "continue", "prompt"]);
	for (const end of ["aborted", "blocked", "idle"] as const) assert.deepEqual(handBack(end, { task: true }), [], end);
	assert.deepEqual(viewerActions("review", { task: false }), ["prompt", "close"]);
	assert.deepEqual(viewerActions("view", { task: true }), ["continue", "prompt", "close"]);
});

test("a changed brief or goal is said, and a completed task's changed brief points to Reopen", () => {
	assert.deepEqual(notices(task()), []);
	assert.match(notices(task({ approved: false, changedSinceApproval: true })).join(), /settle the brief again/);
	assert.match(notices(task({ completed: true, changedSinceApproval: true })).join(), /Reopen/);
	assert.match(notices(task({ goalChanged: true })).join(), /goal changed/);
});

test("terminal menu: indented text under a row is shown, wraps under its indent and is never selected", async () => {
	const { initTheme } = await import("@earendil-works/pi-coding-agent");
	initTheme(); // The key hints in the page's footer need Pi's theme.
	const { menu, INDENT } = await import("../src/menu.ts");
	const theme = { fg: (colour: string, text: string) => colour === "accent" ? `<${text}>` : text, bold: (text: string) => text } as any;
	const keys = { matches: (data: string, key: string) => key === "tui.select.confirm" && data === "\r", getKeys: () => ["escape"] } as any;
	const seen: string[][] = [];
	let chosen: string | undefined;
	const ui = { custom: (factory: any) => new Promise((resolve) => {
		const tui = { terminal: { rows: 40 }, requestRender() {} };
		const page = factory(tui, theme, keys, resolve);
		seen.push(page.render(30));
		page.handleInput("j"); // Down from the fold row skips the text and lands on the next option.
		page.handleInput("\r");
	}), select: async () => undefined } as any;
	const rows = [{ label: "▾ Brief", action: () => { chosen = "fold"; } }, { label: `${INDENT}**Outcome**` }, { label: `${INDENT}one two three four five six seven eight nine ten` },
		{ label: "Settle", action: () => { chosen = "settle"; return "done" as const; } }];
	await menu({ ui, mode: "tui" } as any, ["Pair", "Task"], () => rows, () => chosen !== "settle", undefined, undefined);
	assert.equal(chosen, "settle");
	assert.equal(seen.length, 1); // One Down from the fold row reached Settle: the text between was skipped.
	assert.ok(seen[0].some((line) => line === "      <Outcome>"), "a bold-only line is a heading: no asterisks, in the accent colour");
	const text = seen[0].filter((line) => line.includes("one") || line.includes("seven") || line.includes("ten"));
	assert.ok(text.length >= 2 && text.every((line) => line.startsWith("      ")), text.join("|")); // Wrapped lines keep the indent.
});

test("terminal menu: a toggle row says tab toggle in the hint and shows no marker; Tab runs its action and the page stays, Enter does nothing", async () => {
	const { initTheme } = await import("@earendil-works/pi-coding-agent");
	initTheme();
	const { menu, TOGGLE } = await import("../src/menu.ts");
	const theme = { fg: (_: string, text: string) => text, bold: (text: string) => text } as any;
	const keys = { matches: (data: string, key: string) => key === "tui.select.confirm" && data === "\r", getKeys: () => ["escape"] } as any;
	const seen: string[] = [];
	let value = "Model", closed = false, enterAnswered: boolean | undefined;
	const ui = { custom: (factory: any) => new Promise((resolve) => {
		let answered = false;
		const page = factory({ terminal: { rows: 40 }, requestRender() {} }, theme, keys, (answer: unknown) => { answered = true; resolve(answer); });
		seen.push(page.render(60).join("\n"));
		if (seen.length === 1) { page.handleInput("\r"); enterAnswered = answered; } // Enter is not a toggle: the page stays as it is.
		page.handleInput("\t");
		if (seen.length >= 3) closed = true, resolve(undefined);
	}), select: async () => undefined } as any;
	await menu({ ui, mode: "tui" } as any, ["Pair", "Style"], () => [{ label: `Who writes: ${value}${TOGGLE}`, action: () => { value = value === "Model" ? "User" : "Model"; } }],
		() => !closed, undefined, undefined);
	assert.equal(enterAnswered, false);
	assert.equal(seen.length, 3);
	assert.ok(seen.every((page) => /tab toggle/i.test(page.replace(/\x1b\[[0-9;]*m/g, "")) && !page.includes(TOGGLE)));
	assert.ok(seen[0].includes("Who writes: Model") && seen[1].includes("Who writes: User") && seen[2].includes("Who writes: Model"));
});
