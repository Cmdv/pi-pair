/** Every tool Pair provides or guards. A refused or failed call is that call's error and nothing more: it closes no request and blocks nothing else. */
import { constants, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { access, readFile } from "node:fs/promises";
import { relative, resolve } from "node:path";
import { Type } from "typebox";
import {
	createEditToolDefinition, createReadToolDefinition, createWriteToolDefinition, detectSupportedImageMimeTypeFromFile, withFileMutationQueue,
	type ExtensionAPI, type ExtensionContext, type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { isProjectPath } from "../protocol/paths.ts";
import { annotate, ask as askEditor } from "./adapter.ts";
import { answerText, askEach, askParameters, askTabs, QUESTION_TITLE, type Answers, type Question } from "./ask.ts";
import { sha256 } from "./core/hash.ts";
import { projectFiles } from "./core/fs.ts";
import { addNote, updateNote, type Note } from "./core/notes.ts";
import { addTasks, setTaskOrder, writeTask } from "./core/plan.ts";
import { readPlan, writePlan } from "./core/plan-store.ts";
import { checkWrite, landing, openSlice, recordWrite, targetParent, within } from "./effects.ts";
import { refusal, type Run } from "./run.ts";
import type { Shell } from "./shell.ts";
import { findTask, parseSpec } from "./tasks.ts";

type Text = { content: { type: "text"; text: string }[]; details: Record<string, unknown>; terminate?: boolean };
const text = (value: string, extra: Partial<Text> = {}): Text => ({ content: [{ type: "text", text: value }], details: {}, ...extra });
const terminalUI = (ctx: ExtensionContext) => ctx.mode === "tui" && typeof ctx.ui.custom === "function";

export function registerTools(pi: ExtensionAPI, shell: Shell) {
	/** The request this call belongs to, or why the call cannot run. Failing here fails only this call. */
	function allowed(ctx: ExtensionContext, id: string, tool: string): Run {
		const run = shell.runs.ownerOf(id);
		const why = refusal(run, tool, run ? shell.settings(ctx.cwd).driver : "model");
		if (why || !run) throw new Error(why ?? "This tool call does not belong to a Pair request.");
		return run;
	}

	// --- Pi's own read, edit and write: unchanged outside Pair, guarded inside it ---
	type Build = (cwd: string, options?: { operations?: unknown }) => ToolDefinition<any, any, any>;
	const readTool = createReadToolDefinition as unknown as Build;
	pi.registerTool({
		...readTool(process.cwd()),
		async execute(id, params, signal, update, ctx) {
			const run = shell.runs.ownerOf(id);
			if (!run) return readTool(ctx.cwd).execute(id, params, signal, update, ctx);
			const why = refusal(run, "read", shell.settings(ctx.cwd).driver);
			if (why) throw new Error(why);
			// The digest is of the exact bytes the model is given, so a later overwrite can tell whether the file moved on.
			return readTool(ctx.cwd, { operations: {
				readFile: async (path: string) => { const bytes = await readFile(path); run.reads.set(realpathSync.native(path), sha256(bytes)); return bytes; },
				access: (path: string) => access(path, constants.R_OK),
				detectImageMimeType: detectSupportedImageMimeTypeFromFile,
			} }).execute(id, params, signal, update, ctx);
		},
	});

	for (const [name, define] of [["edit", createEditToolDefinition], ["write", createWriteToolDefinition]] as const) {
		const build = define as unknown as Build;
		pi.registerTool({
			...build(process.cwd()),
			async execute(id, params, signal, update, ctx) {
				const run = shell.runs.ownerOf(id);
				if (!run && !shell.on) return build(ctx.cwd).execute(id, params, signal, update, ctx); // Ordinary Pi.
				const owner = allowed(ctx, id, name);
				return build(ctx.cwd, { operations: guardedOps(ctx, owner, name, (params as { path: string }).path, signal) }).execute(id, params, signal, update, ctx);
			},
		});
	}

	/** File operations for one edit or write call. Pi runs them after any approval, inside its queue for the file. */
	function guardedOps(ctx: ExtensionContext, run: Run, tool: "edit" | "write", path: string, signal?: AbortSignal) {
		const live = () => {
			if (signal?.aborted) throw new Error("Operation aborted.");
			const why = refusal(run, tool, shell.settings(ctx.cwd).driver);
			if (why) throw new Error(`${why} This edit was not saved.`);
			return run.slice ??= openSlice(ctx.cwd, []);
		};
		openSlice(ctx.cwd, [path], live()); // The baseline is the file as it is when this call starts.
		return {
			readFile: (target: string) => readFile(target),
			access: (target: string) => access(target, constants.R_OK | constants.W_OK),
			mkdir: async (dir: string) => {
				if (!targetParent(live(), dir)) throw new Error(`${relative(ctx.cwd, dir)} is not the target file's parent. This edit was not saved; check the file path.`);
			},
			writeFile: async (target: string, content: string) => {
				const first = checkWrite(live(), target);
				const root = realpathSync.native(ctx.cwd), name = relative(root, first);
				// The editor knows unsaved buffers by path: project-relative inside, absolute for a target outside the project.
				await shell.editor.requireSaved(within(root, first) ? [...new Set([name, live().targets.get(first)!])] : [first], name);
				const slice = live(); // Stopped, handed back or superseded while the editor answered.
				const final = checkWrite(slice, target); // Nothing is awaited from here to the write.
				// Replacing a file needs the version the model last read: a save made since is the user's work and is never overwritten.
				if (tool === "write" && existsSync(final) && run.reads.get(final) !== sha256(readFileSync(final))) {
					throw new Error(`${name} was not read in this request, or has changed since the model last read it. Read it again before replacing it. This edit was not saved.`);
				}
				if (tool === "write") mkdirSync(resolve(final, ".."), { recursive: true });
				writeFileSync(final, content, "utf-8");
				recordWrite(slice, final, content);
				run.reads.set(final, sha256(Buffer.from(content, "utf-8")));
			},
		};
	}

	// --- questions ---
	let questionOpen = false;
	async function askDeveloper(ctx: ExtensionContext, questions: Question[], signal: AbortSignal): Promise<Answers> {
		const editor = ctx.mode === "rpc" ? await shell.editor.connection : undefined;
		if (signal.aborted) return questions.map(() => null);
		const answers = editor?.capabilities.has("ask") ? await askEditor(editor.send, questions, AbortSignal.any([signal, editor.signal]), QUESTION_TITLE)
			: terminalUI(ctx) ? await askTabs(ctx.ui, questions, signal, QUESTION_TITLE)
			: await askEach(ctx.ui, questions, signal, QUESTION_TITLE);
		return signal.aborted ? questions.map(() => null) : answers;
	}
	pi.registerTool({
		name: "pair_ask",
		label: QUESTION_TITLE,
		description: "Open an explicit Pair question for a real user decision, not a question hidden in a reply. Ask 1–5 short questions with tab labels and 2–5 distinct options, the model's recommendation first; the user can also type an answer or skip. "
			+ "Wait for essential answers. On skip or cancel, explain the blocked action and wait; do not reopen it. Never ask what inspecting code can answer or re-ask settled decisions.",
		parameters: askParameters,
		executionMode: "sequential",
		async execute(id, params, signal, _update, ctx): Promise<Text> {
			const run = allowed(ctx, id, "pair_ask");
			if (!ctx.hasUI) throw new Error("No interactive Pair question UI is available. Ask one clearly labelled Pair question in text and wait for the user's reply; do not claim a dialog appeared.");
			if (questionOpen) throw new Error("A Pair question is already open. Wait for its answer.");
			questionOpen = true;
			const cancelled = AbortSignal.any([run.controller.signal, ...(signal ? [signal] : [])]);
			try {
				const answers = await askDeveloper(ctx, params.questions, cancelled);
				cancelled.throwIfAborted();
				return text(answerText(params.questions, answers), { details: { answers } });
			} catch (error) {
				if (cancelled.aborted) throw new Error("The question was cancelled, so no answer was accepted. Wait for the user's next instruction.");
				throw error;
			} finally { questionOpen = false; }
		},
	});

	// --- the finished-task report ---
	pi.registerTool({
		name: "pair_report",
		label: "Report finished work",
		description: "Report that the selected task's work is finished (or blocked), once. Not for interim pauses: stopping is enough. Include the checks actually run and their results, checks not run and why, and one line per changed file saying why. "
			+ "This never marks the task complete; the user does that.",
		parameters: Type.Object({
			status: Type.Union([Type.Literal("implemented"), Type.Literal("blocked")]),
			summary: Type.String({ minLength: 1, maxLength: 1000, description: "What was done, or the cause and next safe step if blocked." }),
			checks: Type.Optional(Type.String({ maxLength: 1000, description: "Tests added or updated, checks actually run with results, and checks not run with reasons. Say which results the user reported." })),
			changes: Type.Optional(Type.Array(Type.Object({ path: Type.String(), why: Type.String({ minLength: 1, maxLength: 300 }) }, { additionalProperties: false }), { maxItems: 40 })),
		}, { additionalProperties: false }),
		executionMode: "sequential",
		async execute(id, params, _signal, _update, ctx): Promise<Text> {
			const run = allowed(ctx, id, "pair_report");
			if (run.report) throw new Error("This request has already been reported.");
			if (shell.spec && !run.scope.task) throw new Error("There is no approved task selected to report on.");
			const changes = params.changes ?? [];
			if (changes.some((change) => !isProjectPath(change.path))) throw new Error("Report changed files by project-relative path.");
			run.report = { status: params.status, summary: params.summary, ...(params.checks ? { checks: params.checks } : {}), changes };
			run.close(); // Handing work back ends this request's writes, even for calls later in the same batch.
			return text(params.status === "implemented" ? "Recorded. Stop here: the user reviews the changes and decides whether the task is complete."
				: "Recorded as blocked. Stop here and explain what the user needs to do.", { terminate: true });
		},
	});

	// --- notes ---
	/** Digest of each file as the model was given it (or as it is now, for a file it did not read); null when the file does not exist. */
	async function baselines(cwd: string, run: Run, paths: string[]) {
		const files = projectFiles(cwd), result: Record<string, string | null> = {};
		for (const path of paths) {
			const read = landing(cwd, path);
			const known = read && run.reads.get(read);
			if (known) { result[path] = known; continue; }
			const bytes = await files.read(path);
			result[path] = bytes ? sha256(bytes) : null;
		}
		return result;
	}
	pi.registerTool({
		name: "pair_note",
		label: "Note",
		description: "Leave a note on code for the user, with its complete explanation, or revise one of your notes by its id. Notes stay until the user dismisses them. Line numbers locate context and may move. "
			+ "Give files the guidance depends on besides the note's own file so a later check knows what to compare.",
		parameters: Type.Object({
			id: Type.Optional(Type.String({ description: "An existing note's id, to revise it in place." })),
			path: Type.String({ description: "Project-relative path with / separators." }),
			start_line: Type.Integer({ minimum: 1 }),
			end_line: Type.Optional(Type.Integer({ minimum: 1, description: "Inclusive; defaults to start_line." })),
			note: Type.String({ minLength: 1, description: "Plain text, complete." }),
			files: Type.Optional(Type.Array(Type.String(), { maxItems: 20, description: "Other project files this guidance depends on." })),
		}, { additionalProperties: false }),
		executionMode: "sequential",
		async execute(id, params, signal, _update, ctx): Promise<Text> {
			const run = allowed(ctx, id, "pair_note");
			const work = shell.work(ctx.cwd), end = params.end_line ?? params.start_line;
			let notes = work.notes, note: Note;
			if (params.id) {
				if (run.scope.note && run.scope.note !== params.id) throw new Error(`This request is about note ${run.scope.note}; update that note.`);
				notes = updateNote(notes, params.id, { text: params.note, path: params.path, start_line: params.start_line, end_line: end });
				note = notes[params.id];
				if (run.purpose === "feedback") run.noteUpdated = note.id;
			} else {
				({ notes, note } = addNote(notes, { kind: "guidance", ...(run.scope.task ? { task: run.scope.task } : {}), path: params.path, start_line: params.start_line,
					end_line: end, text: params.note, baselines: await baselines(ctx.cwd, run, [...new Set([params.path, ...(params.files ?? [])])]) }));
			}
			shell.saveWork(ctx.cwd, { ...work, notes });
			const connected = await shell.editor.connection;
			if (!connected?.capabilities.has("annotate")) return text(`Recorded note ${note.id}. No editor is connected to show it; explain with path:line in text.`);
			try {
				await annotate(connected.send, { id: note.id, path: note.path, start_line: note.start_line, end_line: note.end_line, note: note.text, kind: "note" },
					AbortSignal.any([connected.signal, ...(signal ? [signal] : []), run.controller.signal]));
			} catch (error) { return text(`Recorded note ${note.id}, but the editor could not show it: ${(error as Error).message} Explain with path:line in text; do not claim it appeared.`); }
			return text(`Note ${note.id} is shown in the editor.`);
		},
	});

	// --- the plan ---
	const taskText = (cwd: string, id: string) => {
		const { plan } = readPlan(shell.file(cwd));
		const task = findTask(parseSpec(plan.content), id);
		if (!task) throw new Error(`The plan has no task ${id}.`);
		return plan.content.split("\n").slice(task.start, task.end).join("\n").trim();
	};
	pi.registerTool({
		name: "pair_read_task",
		label: "Read task",
		description: "Read one task's complete saved content when its summary is not enough. Changes nothing.",
		parameters: Type.Object({ id: Type.String({ pattern: "^[0-9]+$" }) }, { additionalProperties: false }),
		async execute(id, params, _signal, _update, ctx): Promise<Text> {
			allowed(ctx, id, "pair_read_task");
			if (!shell.spec) throw new Error("There is no spec open.");
			return text(taskText(ctx.cwd, params.id));
		},
	});

	const section = Type.Optional(Type.String());
	pi.registerTool({
		name: "pair_plan_write",
		label: "Write plan",
		description: "Save plan content: kind tasks (goal and/or new task names), kind task (id, optional name, sections Summary / Task / Questions), or kind order (every task id once). "
			+ "Questions are `- [ ] Q1: text` with optional `  - Options: a | b | c`. A ticked question is the user's decision and cannot be changed here. The first brief is written only when the user chose Prepare task brief. Only the user approves briefs.",
		parameters: Type.Object({
			kind: Type.Union([Type.Literal("tasks"), Type.Literal("task"), Type.Literal("order")]),
			goal: Type.Optional(Type.String()),
			names: Type.Optional(Type.Array(Type.String({ minLength: 1 }), { minItems: 1 })),
			id: Type.Optional(Type.String({ pattern: "^[0-9]+$" })),
			name: Type.Optional(Type.String({ minLength: 1 })),
			sections: Type.Optional(Type.Object({ Summary: section, Task: section, Questions: section }, { additionalProperties: false })),
			ids: Type.Optional(Type.Array(Type.String({ pattern: "^[0-9]+$" }), { minItems: 1, uniqueItems: true })),
		}, { additionalProperties: false }),
		executionMode: "sequential",
		async execute(id, params, signal, _update, ctx): Promise<Text> {
			const run = allowed(ctx, id, "pair_plan_write");
			const { task: focus, plan: step } = run.scope;
			if (params.kind === "tasks" && focus) throw new Error(`This request covers task ${focus} only; ask the user to open the plan to add tasks.`);
			if (params.kind === "task" && focus && params.id !== focus) throw new Error(`This request covers task ${focus} only; ask the user to open task ${params.id} to change it.`);
			if (params.kind === "order" && step !== "order") throw new Error("The order changes only when the user asks for a suggested order.");
			const file = shell.file(ctx.cwd);
			await shell.requireSavedSpec();
			signal?.throwIfAborted();
			return withFileMutationQueue(file, async () => {
				const { plan } = readPlan(file);
				if (plan.revision !== run.revision) throw new Error("The plan changed since this request began. Nothing was saved; ask the user to send the request again.");
				let next = plan, said = "";
				if (params.kind === "tasks") { next = addTasks(plan, { goal: params.goal, names: params.names }); said = "Saved the goal and task list."; }
				else if (params.kind === "order") { next = setTaskOrder(plan, params.ids ?? []); said = "Saved the suggested order."; }
				else {
					if (!params.id || !params.sections && params.name === undefined) throw new Error("kind task needs an id and a name or sections.");
					const written = writeTask(plan, params.id, { name: params.name, sections: params.sections ?? {} }, { createBrief: step === "prepare" && params.id === focus });
					next = written.plan;
					said = `Saved task ${params.id}.`
						+ (written.deferredBrief ? " The brief was not saved because questions are still open; settle them first." : "")
						+ (written.kept.length ? ` Recorded answers ${written.kept.join(", ")} were kept; your differing version was added as a new question or ignored.` : "");
				}
				const saved = writePlan(file, next, plan.revision);
				run.revision = saved.plan.revision;
				if (step === "prepare" || step === "order") run.close(); // Compile-only steps end once saved.
				return text(said + (saved.viewError ? ` ${saved.viewError}` : ""), { terminate: step === "prepare" || step === "order" });
			});
		},
	});
}
