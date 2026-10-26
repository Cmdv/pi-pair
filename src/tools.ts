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
import { answerText, askParameters, QUESTION_TITLE } from "./ask.ts";
import { sha256 } from "./core/hash.ts";
import { addNote, nextGroup, promptLabel, updateNote, type Note } from "./core/notes.ts";
import { addTasks, approveTask, findTask, taskText, writeTask } from "./core/plan.ts";
import * as store from "./core/store.ts";
import { checkWrite, landing, openSlice, recordWrite, targetParent, within } from "./effects.ts";
import { refusal, type Run } from "./run.ts";
import type { Shell } from "./shell.ts";

type Text = { content: { type: "text"; text: string }[]; details: Record<string, unknown>; terminate?: boolean };
const text = (value: string, extra: Partial<Text> = {}): Text => ({ content: [{ type: "text", text: value }], details: {}, ...extra });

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
	pi.registerTool({
		name: "pair_ask",
		label: QUESTION_TITLE,
		description: "Open an explicit Pair question for a real user decision, not a question hidden in a reply. Ask 1–5 short questions with tab labels and 2–5 distinct options. Set a recommended index only when you recommend an option; otherwise mark none. The user can also type an answer or skip. "
			+ "Wait for essential answers. On skip or cancel, explain the blocked action and wait; do not reopen it. Never ask what inspecting code can answer or re-ask settled decisions.",
		parameters: askParameters,
		executionMode: "sequential",
		async execute(id, params, signal, _update, ctx): Promise<Text> {
			const run = allowed(ctx, id, "pair_ask");
			if (params.questions.some((question) => question.recommended !== undefined && question.recommended >= question.options.length)) throw new Error("A recommendation must name one of the offered options.");
			if (!ctx.hasUI) throw new Error("No interactive Pair question UI is available. Ask one clearly labelled Pair question in text and wait for the user's reply; do not claim a dialog appeared.");
			if (questionOpen) throw new Error("A Pair question is already open. Wait for its answer.");
			questionOpen = true;
			const cancelled = AbortSignal.any([run.controller.signal, ...(signal ? [signal] : [])]);
			try {
				const answers = await shell.ask(ctx, params.questions, cancelled, QUESTION_TITLE);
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
		description: "Report that the work is finished, or blocked. Not for interim pauses: stopping is enough.",
		parameters: Type.Object({
			status: Type.Union([Type.Literal("implemented"), Type.Literal("blocked")]),
			summary: Type.String({ minLength: 1, maxLength: 1000, description: "What was done, or the cause and next safe step if blocked." }),
			checks: Type.String({ minLength: 1, maxLength: 1000, description: "Tests added or updated, checks actually run with results, and checks not run with reasons. Say which results the user reported." }),
			changes: Type.Optional(Type.Array(Type.Object({ path: Type.String(), why: Type.String({ minLength: 1, maxLength: 300 }) }, { additionalProperties: false }), { maxItems: 40, description: "Each changed file, with one line on why." })),
		}, { additionalProperties: false }),
		executionMode: "sequential",
		async execute(id, params, signal, _update, ctx): Promise<Text> {
			const run = allowed(ctx, id, "pair_report");
			signal?.throwIfAborted();
			if (run.report) throw new Error("This request has already been reported.");
			if (run.scope.subject && store.entryOf(ctx.cwd, run.scope.subject)?.onPlan && !run.scope.task) throw new Error("There is no approved task selected to report on.");
			const changes = params.changes ?? [];
			if (changes.some((change) => !isProjectPath(change.path))) throw new Error("Report changed files by project-relative path.");
			run.report = { status: params.status, summary: params.summary, checks: params.checks, changes };
			run.close(); // Handing work back ends this request's writes, even for calls later in the same batch.
			return text(params.status === "implemented" ? "Recorded for the user's review." : "Recorded as blocked.", { terminate: true, details: { report: run.report } });
		},
	});

	// --- notes ---
	/** Baselines describe bytes actually read for this guidance; never invent one by reading newer code behind the model's back. */
	function baselines(cwd: string, run: Run, paths: string[]) {
		const result: Record<string, string> = Object.create(null);
		for (const path of paths) {
			const read = landing(cwd, path), known = read && run.reads.get(read);
			if (known) result[path] = known;
		}
		return result;
	}
	pi.registerTool({
		name: "pair_note",
		label: "Note",
		description: "Leave a note on code for the user, with its complete explanation, or revise one of your notes by its id. Write it to the user: \"you\" for them, \"I\" for yourself. Notes stay until the user dismisses them. Line numbers locate context and may move. "
			+ "Give files the guidance depends on besides the note's own file so a later check knows what to compare.",
		parameters: Type.Object({
			id: Type.Optional(Type.String({ description: "An existing note's id, to revise it in place." })),
			path: Type.String({ description: "Project-relative path with / separators." }),
			start_line: Type.Integer({ minimum: 1 }),
			end_line: Type.Optional(Type.Integer({ minimum: 1, description: "Inclusive; defaults to start_line." })),
			note: Type.String({ minLength: 1, description: "Plain text, complete." }),
			kind: Type.Optional(Type.Union([Type.Literal("guidance"), Type.Literal("explain"), Type.Literal("change")], {
				description: "New notes only. guidance: asks the user to change code; explain: says what code does; change: says what you changed. Default: change if you may edit files in this request, else guidance." })),
			files: Type.Optional(Type.Array(Type.String(), { maxItems: 20, description: "Other project files this guidance depends on." })),
		}, { additionalProperties: false }),
		executionMode: "sequential",
		async execute(id, params, signal, _update, ctx): Promise<Text> {
			const run = allowed(ctx, id, "pair_note");
			signal?.throwIfAborted();
			if (!run.scope.subject) throw new Error("Notes belong to an open work or lesson.");
			const work = shell.work(ctx.cwd, run.scope.subject), end = params.end_line ?? params.start_line;
			const root = realpathSync.native(ctx.cwd);
			const files = [...new Set([params.path, ...(params.files ?? []), ...[...run.reads.keys()].filter((path) => within(root, path)).map((path) => relative(root, path).split("\\").join("/"))])];
			let notes = work.notes, note: Note;
			if ((run.scope.note || run.feedback) && !params.id) throw new Error("Update the existing note by id; do not create a duplicate for this reply or assessment.");
			if (params.id) {
				if (run.feedback && !run.feedback.notes.some((note) => note.id === params.id)) throw new Error("Update only a note in this feedback request.");
				if (run.scope.note && run.scope.note !== params.id) throw new Error(`This request is about note ${run.scope.note}; update that note.`);
				notes = updateNote(notes, params.id, { text: params.note, path: params.path, start_line: params.start_line, end_line: end });
				note = notes[params.id] = { ...notes[params.id], files: [...new Set([...(notes[params.id].files ?? []), ...files])] };
			} else {
				const kind = params.kind ?? (refusal(run, "edit", shell.settings(ctx.cwd).driver) ? "guidance" : "change");
				run.group ??= nextGroup(notes);
				({ notes, note } = addNote(notes, { kind, ...(run.scope.task ? { task: run.scope.task } : {}), group: run.group, prompt: promptLabel(run.text), path: params.path,
					start_line: params.start_line, end_line: end, text: params.note, files, ...(kind === "guidance" ? { baselines: baselines(ctx.cwd, run, files) } : {}) }));
			}
			shell.saveWork(ctx.cwd, { ...work, notes }, run.scope.subject);
			run.notesUpdated.add(note.id);
			return text(`Recorded note ${note.id} in Work's Notes.`, { details: { note } });
		},
	});

	// --- the plan ---

	pi.registerTool({
		name: "pair_read_task",
		label: "Read task",
		description: "Read one task's complete saved content when its summary is not enough. Changes nothing.",
		parameters: Type.Object({ id: Type.String({ pattern: "^[0-9]+$" }) }, { additionalProperties: false }),
		async execute(id, params, _signal, _update, ctx): Promise<Text> {
			allowed(ctx, id, "pair_read_task");
			const run = shell.runs.ownerOf(id)!;
			if (!run.scope.subject || !store.entryOf(ctx.cwd, run.scope.subject)?.onPlan) throw new Error("There is no plan open.");
			const task = findTask(shell.load(ctx.cwd, run.scope.subject), params.id);
			if (!task) throw new Error(`The plan has no task ${params.id}.`);
			return text(taskText(task));
		},
	});


	pi.registerTool({
		name: "pair_plan_write",
		label: "Write plan",
		description: "Save the goal and/or new task names (kind tasks), or refine one task (kind task, id). A task is one text, paragraphs separated by a blank line, and its open questions. Save useful research separately: confirmed findings, file pointers and checks already done, so implementation reuses them. Answers are saved by the user and cannot be changed here. Write a brief only when the user approves the task; that request allows the brief alone.",
		parameters: Type.Object({
			kind: Type.Union([Type.Literal("tasks"), Type.Literal("task")]),
			goal: Type.Optional(Type.String()),
			names: Type.Optional(Type.Array(Type.String({ minLength: 1 }), { minItems: 1 })),
			id: Type.Optional(Type.String({ pattern: "^[0-9]+$" })),
			name: Type.Optional(Type.String({ minLength: 1 })),
			text: Type.Optional(Type.String()),
			questions: Type.Optional(Type.Array(Type.Object({ q: Type.String({ minLength: 1 }), options: Type.Optional(Type.Array(Type.String({ minLength: 1 }))) }, { additionalProperties: false }))),
			research: Type.Optional(Type.String()),
			brief: Type.Optional(Type.String()),
		}, { additionalProperties: false }),
		executionMode: "sequential",
		async execute(id, params, signal, _update, ctx): Promise<Text> {
			const run = allowed(ctx, id, "pair_plan_write");
			const { task: focus, step } = run.scope;
			if (params.kind === "tasks" && focus) throw new Error(`This request covers task ${focus} only; ask the user to open the plan to add tasks.`);
			if (params.kind === "task" && focus && params.id !== focus) throw new Error(`This request covers task ${focus} only; ask the user to open task ${params.id} to change it.`);
			if (!run.scope.subject || !store.entryOf(ctx.cwd, run.scope.subject)?.onPlan) throw new Error("There is no plan open.");
			const subject = run.scope.subject, file = shell.file(ctx.cwd, subject);
			if (step === "approve" && (params.kind !== "task" || params.text !== undefined || params.questions !== undefined || params.name !== undefined || params.research !== undefined || !params.brief?.trim())) throw new Error("Approval writes the brief only; the approved text and answers must stay as they are.");
			if (step !== "approve" && params.brief !== undefined) throw new Error("The brief is written when the user approves the task.");
			await shell.requireSavedPlan(subject);
			signal?.throwIfAborted();
			return withFileMutationQueue(file, async () => {
				const plan = shell.load(ctx.cwd, subject);
				if (plan.revision !== run.revision) throw new Error("The plan changed since this request began. Nothing was saved; ask the user to send the request again.");
				let next = plan, said = "";
				if (params.kind === "tasks") { next = addTasks(plan, params.names ?? [], params.goal); said = "Saved the goal and task list."; }
				else {
					if (!params.id) throw new Error("kind task needs an id.");
					next = writeTask(plan, params.id, { name: params.name, text: params.text, questions: params.questions, research: params.research, brief: params.brief });
					if (step === "approve") next = approveTask(next, params.id);
					said = `Saved task ${params.id}${step === "approve" ? "; approved and ready to work" : ""}.`;
				}
				const saved = store.savePlan(ctx.cwd, subject, next, plan.revision);
				run.revision = saved.plan.revision;
				shell.changed();
				if (step === "approve") run.close();
				return text(said + (saved.warning ? ` ${saved.warning}` : ""), { terminate: step === "approve" });
			});
		},
	});
}
