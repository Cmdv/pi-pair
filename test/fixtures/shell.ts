/** A real Pi session with Pair loaded, a scripted model, and a fake editor, in a temporary project that has an approved plan. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { createAgentSession, DefaultResourceLoader, SessionManager, SettingsManager, type ExtensionFactory, type ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import pair from "../../src/index.ts";
import { addTasks, answerQuestions, approveTask, newPlan, writeTask } from "../../src/core/plan.ts";
import { planFile, readPlan, workFile, writePlan } from "../../src/core/plan-store.ts";
import { emptyWork, readWork, writeWork } from "../../src/core/work.ts";
import { contractModel } from "./contract-model.ts";
import { OPTIONS } from "../../src/menu.ts";

export const call = (id: string, name: string, args: object = {}) => ({ type: "toolCall", id, name, arguments: args });
export const textOf = (message: any) => typeof message.content === "string" ? message.content : (message.content ?? []).map((part: any) => part.text ?? "").join("\n");

/** A plan whose tasks 1 and 2 have a settled decision and an approved brief; the rest of its tasks are not approved.
 * STYLE: its pairing style was already chosen, so work requests are not asked for it first. */
export function seedPlan(cwd: string, { approved = ["1", "2"], extra = [] as string[], style = true } = {}) {
	let plan = addTasks(newPlan("Flow"), { goal: "Do the flow.", names: ["First", "Second", ...extra] });
	for (const id of ["1", "2"]) {
		plan = writeTask(plan, id, { sections: { Summary: `Summary ${id}.`, Questions: "- [ ] Q1: Which way?\n  - Options: a | b" } }).plan;
		plan = answerQuestions(plan, id, { Q1: "a" });
		plan = writeTask(plan, id, { sections: { Task: `Brief ${id}.` } }, { createBrief: true }).plan;
		if (approved.includes(id)) plan = approveTask(plan, id);
	}
	const file = planFile(join(cwd, ".pi", "pi-pair", "specs"), "flow");
	writePlan(file, plan, "new");
	if (style) writeWork(workFile(file), { ...emptyWork(), styleChosen: true });
}

export async function harness(t: TestContext, { editor = false, pairOn = true, view = "work" as "work" | "plan", selection = "1", approved = ["1", "2"], style = true, extensions = [] as ExtensionFactory[] } = {}) {
	const cwd = mkdtempSync(join(tmpdir(), "pair-shell-"));
	const env = process.env.PI_PAIR_EDITOR;
	if (editor) process.env.PI_PAIR_EDITOR = "fixture editor"; else delete process.env.PI_PAIR_EDITOR;
	t.after(() => { if (env === undefined) delete process.env.PI_PAIR_EDITOR; else process.env.PI_PAIR_EDITOR = env; rmSync(cwd, { recursive: true, force: true }); });
	mkdirSync(join(cwd, ".pi", "pi-pair", "specs"), { recursive: true });
	seedPlan(cwd, { approved, style });
	const plan = join(cwd, ".pi", "pi-pair", "specs", "flow.state.json"), work = workFile(plan);
	const manager = SessionManager.inMemory(cwd);
	if (pairOn) manager.appendCustomEntry("pi-pair", { on: true, planName: "flow", selection, view });
	// script: one entry per model call. hang: block the next model call until Stop. gate: runs before each tool call.
	type Step = any[] | ((signal?: AbortSignal) => Promise<any[]>);
	// choices: what the user picks in each menu, in order (no match, or none left, closes it). inputs: what the user types into each input.
	const state = { script: [] as Step[], gate: async (_name: string, _input: any) => {}, dirty: false, annotations: [] as any[], contracts: [] as string[], tools: [] as string[][],
		results: new Map<string, any>(), removed: [] as any[], noteCounter: 0, editorText: undefined as string | undefined, choices: [] as (string | RegExp)[], inputs: [] as string[], menus: [] as { title: string; options: string[] }[], views: [] as [string, any][] };
	const notices: string[] = [], statuses: (string | undefined)[] = [], errors: unknown[] = [];
	const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, retry: { enabled: false } });
	const agentDir = join(cwd, "agent");
	const loader = new DefaultResourceLoader({ cwd, agentDir, settingsManager, noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true,
		agentsFilesOverride: () => ({ agentsFiles: [] }), extensionFactories: [...extensions, (pi) => {
			pair(pi);
			contractModel(pi, async (messages, signal, tools) => {
				state.tools.push(tools);
				const contract = messages.map(textOf).filter((text: string) => text.startsWith("Pair request ")).at(-1);
				if (contract) state.contracts.push(contract);
				const next = state.script.shift();
				return typeof next === "function" ? next(signal) : next ?? [{ type: "text", text: "Finished." }];
			});
			pi.on("tool_call", async (event) => { await state.gate(event.toolName, event.input); });
		}] });
	await loader.reload();
	const { session } = await createAgentSession({ cwd, agentDir, resourceLoader: loader, settingsManager, sessionManager: manager, thinkingLevel: "off" });
	t.after(() => session.dispose());
	await session.setModel(session.modelRuntime.getModels("pair-fixture").find((model) => model.id === "fixture")!);
	await session.bindExtensions({ mode: "rpc", onError: (error) => errors.push(error), uiContext: {
		setStatus(_key: string, value?: string) { statuses.push(value); }, setWidget() {}, notify(message: string) { notices.push(message); },
		setEditorText(text: string) { state.editorText = text; },
		select: async (title: string, options: string[]) => {
			state.menus.push({ title, options });
			const choice = state.choices.shift();
			if (choice === OPTIONS) return choice; // As the Emacs add-on asks for Options over the open menu.
			return choice === undefined ? undefined : options.find((option) => typeof choice === "string" ? option === choice : choice.test(option));
		},
		input: async (title: string, body?: string) => {
			if (title === "pi-pair:v2:handshake") return JSON.stringify({ version: 2, editor: "fixture", capabilities: ["buffer_state", "note_upsert", "note_status", "note_remove", "notes_show", "diff", "diff_close"] });
			if (title === "pi-pair:v2:diff" || title === "pi-pair:v2:diff_close") { state.views.push([title.slice(11), JSON.parse(body!)]); return JSON.stringify({ ok: true }); }
			if (title === "pi-pair:v2:buffer_state") return JSON.stringify({ ok: true, buffers: JSON.parse(body!).paths.map((path: string) => ({ path, open: true, modified: state.dirty })) });
			if (title === "pi-pair:v2:note_upsert") { const value = JSON.parse(body!); state.annotations.push({ ...value.note, note: value.note.text, plan: value.plan }); return JSON.stringify({ ok: true }); }
			if (title === "pi-pair:v2:note_remove") { state.removed.push(JSON.parse(body!)); return JSON.stringify({ ok: true }); }
			if (title === "pi-pair:v2:note_result") { const value = JSON.parse(body!); state.results.set(value.id, value.result); return JSON.stringify({ ok: true }); }
			if (title === "pi-pair:v2:notes_show") { state.views.push(["notes_show", JSON.parse(body!)]); return JSON.stringify({ ok: true }); }
			if (title === "pi-pair:v2:note_status") return JSON.stringify({ ok: true });
			return title.startsWith("pi-pair:v2:") ? undefined : state.inputs.shift();
		},
	} as unknown as ExtensionUIContext });
	writeFileSync(join(cwd, "a.txt"), "before\n");
	return {
		cwd, session, state, notices, statuses, errors, plan, work,
		/** One model call per entry: what the model does next. */
		say: async (text: string, ...script: Step[]) => { state.script = script; await session.prompt(text); await session.waitForIdle(); },
		result: (id: string) => session.messages.find((message: any) => message.role === "toolResult" && message.toolCallId === id) as any,
		read: (path: string) => readFileSync(join(cwd, path), "utf8"),
		write: (path: string, content: string) => writeFileSync(join(cwd, path), content),
		progress: (id = "1") => readWork(work).progress[id],
		settle: async (command: string) => { await session.prompt(command); await session.waitForIdle(); },
		/** Let a menu that opens after Pi settles (the hand-back) run, and any request it starts finish. */
		turn: async () => { for (let i = 0; i < 3; i++) { await new Promise((resolve) => setTimeout(resolve, 5)); await session.waitForIdle(); } },
		setSettings: (change: object) => { const current = readWork(work, undefined); writeWork(work, { ...current, settings: { ...current.settings, ...change } }); },
		/** A script step that holds its model call: until RELEASE (a queued message can arrive meanwhile) or until Stop. THEN is what it returns afterwards. */
		block(until: "release" | "abort", then: any[] = []) {
			let entered!: () => void, release!: () => void;
			const waiting = new Promise<void>((resolve) => { entered = resolve; });
			const released = new Promise<void>((resolve) => { release = resolve; });
			const step: Step = async (signal) => {
				entered();
				await (until === "abort" ? new Promise((resolve) => signal?.addEventListener("abort", resolve, { once: true })) : released);
				return then;
			};
			return { step, entered: waiting, release: () => release() };
		},
		async noteAction(args: object) {
			const id = String(++state.noteCounter);
			await session.prompt(`/pair --control note ${JSON.stringify({ id, args })}`);
			return state.results.get(id);
		},
		revision: () => readPlan(plan).plan.revision,
		/** The title line of each menu shown, in order. */
		titles: () => state.menus.map((menu) => menu.title.split("\n")[0]),
	};
}
