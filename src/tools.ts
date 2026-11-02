/** Every tool Pair provides or guards. A refused or failed call is that call's error and nothing more: it closes no request and blocks nothing else. */
import { constants, realpathSync } from "node:fs";
import { access, readFile } from "node:fs/promises";
import { relative } from "node:path";
import { Type } from "typebox";
import {
	createBashToolDefinition, createEditToolDefinition, createReadToolDefinition, createWriteToolDefinition, detectSupportedImageMimeTypeFromFile, withFileMutationQueue,
	type ExtensionAPI, type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { isProjectPath } from "../protocol/paths.ts";
import { answerText, askParameters, QUESTION_TITLE } from "./ask.ts";
import { sha256 } from "./core/hash.ts";
import { appendHistory } from "./core/history.ts";
import { currentStep, expectRevision, journeyFor, planPath, questionDraftSchema, questionStep, stepDraftSchema, teachStep, viewJourney } from "./core/lesson.ts";
import { codeGuidance, guidanceVersion, linkCode, recordCode } from "./core/lesson-code.ts";
import { memoryProposalSchema } from "./core/lesson-memory.ts";
import { recallLearningMemory, reviewLearningMemory } from "./lesson-memory.ts";
import { memoryQuerySchema } from "./core/memory-recall.ts";
import { addNote, codeChunk, nextGroup, promptLabel, updateNote, type Note } from "./core/notes.ts";
import { addTasks, appendTasks, approveTask, findTask, taskText, writeTask } from "./core/plan.ts";
import * as store from "./core/store.ts";
import { within } from "./effects.ts";
import { landing } from "./permissions/path/target.ts";
import type { Run } from "./run.ts";
import type { Shell } from "./shell.ts";

type Text = { content: { type: "text"; text: string }[]; details: Record<string, unknown>; terminate?: boolean };
const text = (value: string, extra: Partial<Text> = {}): Text => ({ content: [{ type: "text", text: value }], details: {}, ...extra });

export function registerTools(pi: ExtensionAPI, shell: Shell, permissions: import("./permissions/index.ts").Permissions) {
	const optional: ToolDefinition<any, any, any>[] = [];
	const registerPairTool: ExtensionAPI["registerTool"] = (tool) => {
		optional.push(tool);
		pi.registerTool({ ...tool, exposure: "hidden" });
	};

	// --- Pi's own tools, with final-input permission checks; Pair keeps its additional write safeguards. ---
	type Build = (cwd: string, options?: { operations?: unknown }) => ToolDefinition<any, any, any>;
	const readTool = createReadToolDefinition;
	pi.registerTool({
		...readTool(process.cwd()),
		async execute(id, params, signal, update, ctx) {
			if (!permissions.guards(id)) return readTool(ctx.cwd).execute(id, params, signal, update, ctx);
			permissions.assertCall(id, "read", params);
			const run = shell.runs.ownerOf(id);
			let observed: { path: string; bytes: Buffer } | undefined, image = false;
			const result = await readTool(ctx.cwd, { operations: {
				readFile: async (path: string) => { permissions.assertCall(id, "read", params, path); const bytes = await readFile(path); permissions.assertCall(id, "read", params, path); observed = { path: realpathSync.native(path), bytes }; return bytes; },
				access: (path: string) => { permissions.assertCall(id, "read", params, path); return access(path, constants.R_OK); },
				detectImageMimeType: async (path: string) => { const mime = await detectSupportedImageMimeTypeFromFile(path); image = !!mime; return mime; },
			} }).execute(id, params, signal, update, ctx);
			permissions.assertCall(id, "read", params);
			if (run && observed) {
				const { path, bytes } = observed, digest = sha256(bytes), start = params.offset ?? 1;
				run.reads.set(path, digest);
				if (!image && Number.isInteger(start) && start >= 1 && (params.limit === undefined || Number.isInteger(params.limit) && params.limit > 0)) {
					const count = result.details?.truncation?.outputLines ?? Math.min(params.limit ?? Infinity, bytes.toString("utf8").split("\n").length - start + 1);
					run.saw(path, digest, start, count);
				}
			}
			return result;
		},
	});

	const bash = createBashToolDefinition as unknown as Build;
	pi.registerTool({ ...bash(process.cwd()), async execute(id, params, signal, update, ctx) {
		if (!permissions.guards(id)) return bash(ctx.cwd).execute(id, params, signal, update, ctx);
		const approved = permissions.assertCall(id, "bash", params);
		return bash(ctx.cwd).execute(id, params, signal ? AbortSignal.any([signal, approved]) : approved, update, ctx);
	} });

	for (const [name, define] of [["edit", createEditToolDefinition], ["write", createWriteToolDefinition]] as const) {
		const build = define as unknown as Build;
		pi.registerTool({
			...build(process.cwd()),
			async execute(id, params, signal, update, ctx) {
				if (!permissions.guards(id)) return build(ctx.cwd).execute(id, params, signal, update, ctx);
				permissions.assertCall(id, name, params);
				return build(ctx.cwd, { operations: permissions.fileOperations(ctx, id, name, params, signal) }).execute(id, params, signal, update, ctx);
			},
		});
	}

	// --- questions ---
	let questionOpen = false;
	registerPairTool({
		name: "pair_ask",
		label: QUESTION_TITLE,
		description: "Open an explicit Pair question for a real user decision, not a question hidden in a reply. Ask 1–5 short questions with tab labels and 2–5 distinct options. Set a recommended index only when you recommend an option; otherwise mark none. The user can also type an answer or skip. "
			+ "Wait for essential answers. On skip or cancel, explain the blocked action and wait; do not reopen it. Never ask what inspecting code can answer or re-ask settled decisions. An active human-driven lesson may use purpose: probe for ungraded initial reasoning probes, without recommended answers.",
		parameters: askParameters,
		executionMode: "sequential",
		async execute(id, params, signal, _update, ctx): Promise<Text> {
			const run = permissions.requireRun(ctx.cwd, id, "pair_ask");
			if (params.purpose === "probe" && (!run.lesson || !shell.canTeach(ctx.cwd, run) || params.questions.some((question) => question.recommended !== undefined))) throw new Error("Ungraded probes require this request's active human-driven lesson and no recommended answers.");
			if (params.questions.some((question) => question.recommended !== undefined && question.recommended >= question.options.length)) throw new Error("A recommendation must name one of the offered options.");
			if (!ctx.hasUI) throw new Error("No interactive Pair question UI is available. Ask one clearly labelled Pair question in text and wait for the user's reply; do not claim a dialog appeared.");
			if (questionOpen) throw new Error("A Pair question is already open. Wait for its answer.");
			questionOpen = true;
			const cancelled = AbortSignal.any([run.controller.signal, ...(signal ? [signal] : [])]);
			try {
				await shell.remember(ctx.cwd, run, { id: `${run.historyId}:${id}:question`, kind: "question", who: "Model", ...(params.purpose === "probe" ? { probe: true as const } : {}),
					text: params.questions.map((q) => `${q.question}\n${q.options.map((option) => `- ${option}`).join("\n")}`).join("\n\n") });
				const answers = await shell.ask(ctx, params.questions, cancelled, QUESTION_TITLE);
				cancelled.throwIfAborted();
				permissions.requireRun(ctx.cwd, id, "pair_ask");
				if (params.purpose === "probe" && !shell.canTeach(ctx.cwd, run)) throw new Error("The lesson changed; no probe answer was accepted.");
				const response = answerText(params.questions, answers);
				await shell.remember(ctx.cwd, run, { id: `${run.historyId}:${id}:answer`, kind: "answer", who: "You", ...(params.purpose === "probe" ? { probe: true as const } : {}),
					text: params.questions.map((q, i) => `${q.question}\n→ ${answers[i]?.answer ?? "Skipped (no decision)."}`).join("\n\n") });
				return text(response, { details: { answers } });
			} catch (error) {
				if (cancelled.aborted) throw new Error("The question was cancelled, so no answer was accepted. Wait for the user's next instruction.");
				throw error;
			} finally { questionOpen = false; }
		},
	});

	// --- the human-driven lesson path/question; never model submission or advancement ---
	registerPairTool({
		name: "pair_lesson", label: "Save lesson step",
		description: "In an active human-driven Lesson/Deep only: plan from saved user reasoning, teach the current step, or prepare its single-attempt question. For plan give basis, evidence ids and steps; only future material changes. For teach give content. For question give text, options with feedback, and the original correct option index; Pair assigns stable identities and shuffles once. Never reveal the key/feedback before submission, recommend an answer, submit for the user or advance. For a taught code step, create a real guidance note then link it with action code and note. Only a UI-started code-check request may use action assess with passed and feedback; it remains provisional until that request finishes. Never advance. Only when request context explicitly enables memory, action remember with observation may propose compact evidence for user review/edit/rejection. Supply a real saved evidence id, concept, conceptual context, summary, kind and outcome; never private project material or assumed independence. Action recall with query {concept, context} reads at most six dated historical hypotheses matching both labels exactly and grounded in the captured local topic, once per request. It never grants evidence, progress or authority, and always requires current application rechecks. Global saves still require review.",
		parameters: Type.Object({
			action: Type.Union([Type.Literal("plan"), Type.Literal("teach"), Type.Literal("question"), Type.Literal("code"), Type.Literal("assess"), Type.Literal("remember"), Type.Literal("recall")]),
			query: Type.Optional(memoryQuerySchema),
			observation: Type.Optional(memoryProposalSchema),
			basis: Type.Optional(Type.String({ minLength: 1, maxLength: 4000 })),
			evidence: Type.Optional(Type.Array(Type.String({ minLength: 1 }), { minItems: 1, maxItems: 10 })),
			steps: Type.Optional(Type.Array(stepDraftSchema, { minItems: 1, maxItems: 20 })),
			content: Type.Optional(Type.String({ minLength: 1, maxLength: 16000 })),
			question: Type.Optional(questionDraftSchema),
			note: Type.Optional(Type.String({ minLength: 1 })),
			passed: Type.Optional(Type.Boolean()),
			feedback: Type.Optional(Type.String({ minLength: 1, maxLength: 16000 })),
		}, { additionalProperties: false }), executionMode: "sequential",
		async execute(id, params, signal, _update, ctx): Promise<Text> {
			const run = permissions.requireRun(ctx.cwd, id, "pair_lesson"), subject = run.scope.subject, token = run.lesson && { ...run.lesson };
			if (!subject || !token || !shell.canTeach(ctx.cwd, run)) throw new Error("This request does not own an active human-driven lesson step.");
			if (run.codeCheck ? params.action !== "assess" : params.action === "assess") throw new Error("Only the UI-started code check can assess its saved source; it cannot prepare or advance a step.");
			const fields = { plan: ["basis", "evidence", "steps"], teach: ["content"], question: ["question"], code: ["note"], assess: ["passed", "feedback"], remember: ["observation"], recall: ["query"] }[params.action];
			if (fields.some((key) => params[key as keyof typeof params] === undefined) || Object.keys(params).some((key) => key !== "action" && params[key as keyof typeof params] !== undefined && !fields.includes(key))) throw new Error("Supply only the required fields for the lesson action.");
			signal?.throwIfAborted();
			if (params.action === "remember") return text(await reviewLearningMemory(shell, permissions, ctx, run, id, params.observation!, signal));
			if (params.action === "recall") return text(await recallLearningMemory(shell, permissions, ctx, run, id, params.query!, signal));
			return withFileMutationQueue(store.workFileOf(ctx.cwd, subject), async () => {
				if (permissions.requireRun(ctx.cwd, id, "pair_lesson") !== run || !shell.canTeach(ctx.cwd, run)) throw new Error("This lesson request has ended or changed.");
				signal?.throwIfAborted();
				let work = shell.work(ctx.cwd, subject);
				const journey = expectRevision(work, run.scope.task, token.revision), key = `${run.historyId}:${id}:lesson`;
				if (currentStep(journey)?.id !== token.step || run.lesson?.revision !== token.revision) throw new Error("The current lesson step changed; nothing was saved.");
				if (work.history?.some((entry) => entry.id === key)) throw new Error("This lesson operation was already saved.");
				if (run.codeCheck) {
					const check = run.codeCheck, note = codeGuidance(work, run.scope.task, check.note.id);
					if (guidanceVersion(note) !== guidanceVersion(check.note)) throw new Error("The guidance changed during this code check.");
					await shell.verifyLessonSource(ctx.cwd, check.snapshot, check.connection);
					if (permissions.requireRun(ctx.cwd, id, "pair_lesson") !== run || run.controller.signal.aborted) throw new Error("This code check ended.");
					signal?.throwIfAborted();
					work = shell.work(ctx.cwd, subject);
					if (currentStep(expectRevision(work, run.scope.task, token.revision))?.id !== token.step || guidanceVersion(codeGuidance(work, run.scope.task, check.note.id)) !== guidanceVersion(check.note)) throw new Error("The code step or guidance changed while verifying its source.");
				}
				let next = params.action === "plan" ? planPath(work, run.scope.task, token.revision, params.basis!, params.evidence!, params.steps!)
					: params.action === "teach" ? teachStep(work, run.scope.task, token.revision, token.step!, params.content!)
					: params.action === "question" ? questionStep(work, run.scope.task, token.revision, token.step!, params.question!, key)
					: params.action === "code" ? linkCode(work, run.scope.task, token.revision, token.step!, params.note!)
					: recordCode(work, run.scope.task, token.revision, token.step!, run.codeCheck!.attempt, params.passed!, params.feedback!);
				const saved = journeyFor(next, run.scope.task)!;
				if (["plan", "teach", "code"].includes(params.action)) next = appendHistory(next, { id: key, time: Date.now(), channel: "learn", kind: "message", who: "Model", step: currentStep(saved)!.id, ...(run.scope.task ? { task: run.scope.task } : {}),
					...(params.action === "code" ? { note: params.note } : {}),
					text: params.action === "code" ? "Code step linked to its guidance note. Write and save your changes, then choose Check my changes." : params.action === "teach" ? params.content!.trim() : `Learning path: ${saved.basis}\n${saved.steps.map((step, i) => `${i + 1}. ${step.title} (${step.expectation})`).join("\n")}` });
				shell.saveWork(ctx.cwd, next, subject);
				run.lesson = { revision: saved.revision, step: currentStep(saved)?.id };
				return text(JSON.stringify({ saved: params.action, journey: viewJourney(saved) }));
			});
		},
	});

	// --- the finished-task report ---
	registerPairTool({
		name: "pair_report",
		label: "Report finished work",
		description: "Report whether the task/work implementation is complete (implemented) or incomplete (blocked). A completed report requires a ready-to-use commitMessage and makes explicit user acceptance available; it never marks the task done automatically. Not for interim pauses: stopping is enough.",
		parameters: Type.Object({
			status: Type.Union([Type.Literal("implemented"), Type.Literal("blocked")], { description: "implemented means the task implementation is complete and ready for user acceptance; blocked means incomplete." }),
			summary: Type.String({ minLength: 1, maxLength: 1000, description: "What was done, or the cause and next safe step if blocked." }),
			commitMessage: Type.Optional(Type.String({ minLength: 1, maxLength: 4000, description: "Required when implemented; omit when blocked. A ready-to-use git commit message for the completed task, with a concise subject and optional body. This does not create a commit." })),
			checks: Type.String({ minLength: 1, maxLength: 1000, description: "Tests added or updated, checks actually run with results, and checks not run with reasons. Say which results the user reported." }),
			changes: Type.Optional(Type.Array(Type.Object({ path: Type.String(), why: Type.String({ minLength: 1, maxLength: 300 }) }, { additionalProperties: false }), { maxItems: 40, description: "Each changed file, with one line on why." })),
		}, { additionalProperties: false }),
		executionMode: "sequential",
		async execute(id, params, signal, _update, ctx): Promise<Text> {
			const run = permissions.requireRun(ctx.cwd, id, "pair_report");
			signal?.throwIfAborted();
			if (run.report) throw new Error("This request has already been reported.");
			const commitMessage = params.commitMessage?.trim();
			if (params.status === "implemented" && !commitMessage) throw new Error("A completed report requires a nonblank commitMessage.");
			if (params.status === "blocked" && params.commitMessage !== undefined) throw new Error("An incomplete report cannot include a commitMessage.");
			if (run.scope.subject && store.entryOf(ctx.cwd, run.scope.subject)?.onPlan && !run.scope.task) throw new Error("There is no approved task selected to report on.");
			const changes = params.changes ?? [];
			if (changes.some((change) => !isProjectPath(change.path))) throw new Error("Report changed files by project-relative path.");
			const finish = () => {
				if (permissions.requireRun(ctx.cwd, id, "pair_report") !== run) throw new Error("This report request has ended.");
				signal?.throwIfAborted();
				const report = { status: params.status, summary: params.summary, checks: params.checks, changes, ...(commitMessage ? { commitMessage } : {}) };
				const completion = report.status === "implemented" ? "Task implementation: complete. Awaiting your acceptance." : "Task implementation: incomplete (blocked).";
				const outcome = `${completion}${commitMessage ? `\nCommit message:\n${commitMessage}` : ""}`;
				const subject = run.scope.subject, channel = run.home.key;
				if (subject && (channel === "work" || channel === "learn")) {
					const work = shell.work(ctx.cwd, subject);
					const next = appendHistory(work, { id: `${run.historyId}:${id}:report`, time: Date.now(), channel, kind: "message", who: "Model",
						text: `${report.status === "implemented" ? "Handed back" : "Blocked"}: ${report.summary}\nChecks: ${report.checks}\n${outcome}`, report,
						...(run.scope.task ? { task: run.scope.task } : {}), ...(run.scope.note ? { note: run.scope.note } : {}) });
					if (next !== work) shell.saveWork(ctx.cwd, next, subject);
				}
				run.report = report;
				run.close(); // Save the outcome under its originating scope before ending this request's writes.
				return text(`${outcome}\nRecorded for the user's review.`, { terminate: true, details: { report } });
			};
			return run.scope.subject ? withFileMutationQueue(store.workFileOf(ctx.cwd, run.scope.subject), async () => finish()) : finish();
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
	registerPairTool({
		name: "pair_note",
		label: "Note",
		description: "Leave a note on code for the user, with its complete explanation, or revise one of your notes by its id. Write it to the user: \"you\" for them, \"I\" for yourself. Notes stay until the user dismisses them. Line numbers locate context and may move. "
			+ "Give files the guidance depends on besides the note's own file so a later check knows what to compare. Read the highlighted lines in this request (again after editing) so their actual code can be saved with the note.",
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
			const run = permissions.requireRun(ctx.cwd, id, "pair_note");
			signal?.throwIfAborted();
			if (!run.scope.subject) throw new Error("Notes belong to an open work or lesson.");
			const end = params.end_line ?? params.start_line;
			if (!isProjectPath(params.path) || end < params.start_line) throw new Error("Notes need a project-relative path and inclusive line range.");
			const at = { path: params.path, start_line: params.start_line, end_line: end };
			const target = landing(ctx.cwd, at.path), known = target ? run.knownSource(target, at.start_line, at.end_line) : undefined;
			let bytes: Buffer | null = null;
			if (target && known) try { bytes = await readFile(target); } catch { /* A missing file must not fabricate a saved chunk. */ }
			const code = codeChunk(at, bytes, known);
			signal?.throwIfAborted();
			return withFileMutationQueue(store.workFileOf(ctx.cwd, run.scope.subject), async () => {
			if (permissions.requireRun(ctx.cwd, id, "pair_note") !== run) throw new Error("This note request has ended.");
			signal?.throwIfAborted();
			const work = shell.work(ctx.cwd, run.scope.subject);
			const root = realpathSync.native(ctx.cwd);
			const files = [...new Set([params.path, ...(params.files ?? []), ...[...run.reads.keys()].filter((path) => within(root, path)).map((path) => relative(root, path).split("\\").join("/"))])];
			let notes = work.notes, note: Note;
			if ((run.scope.note || run.feedback) && !params.id) throw new Error("Update the existing note by id; do not create a duplicate for this reply or assessment.");
			if (params.id) {
				if (work.notes[params.id]?.task !== run.scope.task) throw new Error("Update only a note belonging to this request's task.");
				if (run.feedback && !run.feedback.notes.some((note) => note.id === params.id)) throw new Error("Update only a note in this feedback request.");
				if (run.scope.note && run.scope.note !== params.id) throw new Error(`This request is about note ${run.scope.note}; update that note.`);
				notes = updateNote(notes, params.id, { text: params.note, path: params.path, start_line: params.start_line, end_line: end }, code);
				note = notes[params.id] = { ...notes[params.id], files: [...new Set([...(notes[params.id].files ?? []), ...files])] };
			} else {
				const kind = params.kind ?? (permissions.refusal(ctx.cwd, "edit", run) ? "guidance" : "change");
				run.group ??= nextGroup(notes);
				({ notes, note } = addNote(notes, { kind, ...(run.scope.task ? { task: run.scope.task } : {}), group: run.group, prompt: promptLabel(run.text), path: params.path,
					start_line: params.start_line, end_line: end, text: params.note, code, files, ...(kind === "guidance" ? { baselines: baselines(ctx.cwd, run, files) } : {}) }));
			}
			let next = { ...work, notes };
			if ((run.home.key === "work" || run.home.key === "learn") && !work.history?.some((entry) => entry.kind === "note" && entry.note === note.id)) {
				next = appendHistory(next, { id: `${run.historyId}:note:${note.id}`, kind: "note", who: "Model", text: "", note: note.id,
					channel: run.home.key, time: Date.now(), ...(note.task ? { task: note.task } : {}), ...(run.lesson?.step ? { step: run.lesson.step } : {}) });
			}
			shell.saveWork(ctx.cwd, next, run.scope.subject);
			run.notesUpdated.add(note.id);
			return text(`Recorded note ${note.id} in ${run.home.key === "learn" ? "Lesson" : "Work"}'s Notes.`, { details: { note, ...(params.id ? { code } : {}) } });
			});
		},
	});

	// --- the plan ---

	registerPairTool({
		name: "pair_read_task",
		label: "Read task",
		description: "Read one task's complete saved content when its summary is not enough. Changes nothing.",
		parameters: Type.Object({ id: Type.String({ pattern: "^[0-9]+$" }) }, { additionalProperties: false }),
		async execute(id, params, _signal, _update, ctx): Promise<Text> {
			permissions.requireRun(ctx.cwd, id, "pair_read_task");
			const run = shell.runs.ownerOf(id)!;
			if (!run.scope.subject || !store.entryOf(ctx.cwd, run.scope.subject)?.onPlan) throw new Error("There is no plan open.");
			const task = findTask(shell.load(ctx.cwd, run.scope.subject), params.id);
			if (!task) throw new Error(`The plan has no task ${params.id}.`);
			return text(taskText(task));
		},
	});


	registerPairTool({
		name: "pair_add_tasks",
		label: "Add tasks",
		description: "Append tasks to the plan already in Work, only when the user asks. Supply each new task's complete text and implementation brief (Done when, Start from, Checks), plus useful research if needed. New tasks are approved by this request; existing tasks, their approvals and completion never change. Does not select or start a new task. Not for editing tasks or changing the goal.",
		parameters: Type.Object({ tasks: Type.Array(Type.Object({
			name: Type.String({ minLength: 1 }), text: Type.String({ minLength: 1 }), brief: Type.String({ minLength: 1 }), research: Type.Optional(Type.String()),
		}, { additionalProperties: false }), { minItems: 1, maxItems: 20 }) }, { additionalProperties: false }),
		executionMode: "sequential",
		async execute(id, params, signal, _update, ctx): Promise<Text> {
			const run = permissions.requireRun(ctx.cwd, id, "pair_add_tasks"), subject = run.scope.subject;
			const requireWorkPlan = () => {
				const entry = subject && store.entryOf(ctx.cwd, subject);
				if (!entry || shell.subject !== subject || entry.kind !== "work" || !entry.onPlan) throw new Error("Appending tasks requires the plan attached to this Work request.");
			};
			requireWorkPlan();
			signal?.throwIfAborted();
			return withFileMutationQueue(shell.file(ctx.cwd, subject!), async () => {
				permissions.requireRun(ctx.cwd, id, "pair_add_tasks");
				await shell.requireSavedPlan(subject!);
				if (permissions.requireRun(ctx.cwd, id, "pair_add_tasks") !== run) throw new Error("This append request has ended.");
				signal?.throwIfAborted(); requireWorkPlan();
				const plan = shell.load(ctx.cwd, subject!);
				if (plan.revision !== run.revision) throw new Error("The plan changed since this request began. Nothing was saved; ask the user to send the request again.");
				const selected = shell.selectedTask(ctx.cwd)?.id;
				const next = appendTasks(plan, params.tasks), added = next.tasks.slice(plan.tasks.length);
				const saved = store.savePlan(ctx.cwd, subject!, next, plan.revision);
				if (shell.subject === subject && !shell.selection && selected) shell.selectTask(ctx, selected);
				run.revision = saved.plan.revision;
				const finished = run.purpose === "plan" && run.scope.step === "append";
				if (finished) run.close();
				shell.changed();
				return text(`Added approved tasks: ${added.map((task) => `${task.id}: ${task.name}`).join("; ")}. Existing tasks and the current selection are unchanged; no task was started.${saved.warning ? ` ${saved.warning}` : ""}`, { terminate: finished });
			});
		},
	});

	registerPairTool({
		name: "pair_plan_write",
		label: "Write plan",
		description: "Save the goal and/or new task names (kind tasks), or refine one task (kind task, id). A task is one text, paragraphs separated by a blank line, and its open questions. Save useful research separately: confirmed findings, file pointers and checks already done, so implementation reuses them. Saving non-empty task text makes its draft ready to discuss, not approved for implementation. Answers are saved by the user and cannot be changed here. Write a brief only when the user approves the task; that request allows the brief alone.",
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
			const run = permissions.requireRun(ctx.cwd, id, "pair_plan_write");
			const { task: focus, step } = run.scope;
			if (params.kind === "tasks" && focus) throw new Error(`This request covers task ${focus} only; ask the user to open the plan to add tasks.`);
			if (params.kind === "task" && focus && params.id !== focus) throw new Error(`This request covers task ${focus} only; ask the user to open task ${params.id} to change it.`);
			if (!run.scope.subject || !store.entryOf(ctx.cwd, run.scope.subject)?.onPlan) throw new Error("There is no plan open.");
			const subject = run.scope.subject, file = shell.file(ctx.cwd, subject);
			const requireDraftPlan = () => {
				if (store.entryOf(ctx.cwd, subject)?.kind !== "plan") throw new Error("This plan is in Work. Use pair_add_tasks to append new tasks; existing tasks cannot be rewritten.");
			};
			requireDraftPlan();
			if (step === "approve" && (params.kind !== "task" || params.text !== undefined || params.questions !== undefined || params.name !== undefined || params.research !== undefined || !params.brief?.trim())) throw new Error("Approval writes the brief only; the approved text and answers must stay as they are.");
			if (step !== "approve" && params.brief !== undefined) throw new Error("The brief is written when the user approves the task.");
			if (params.kind === "task" && params.id) { run.planWritten.delete(params.id); shell.changed(); }
			signal?.throwIfAborted();
			return withFileMutationQueue(file, async () => {
				permissions.requireRun(ctx.cwd, id, "pair_plan_write");
				await shell.requireSavedPlan(subject);
				if (permissions.requireRun(ctx.cwd, id, "pair_plan_write") !== run) throw new Error("This plan request has ended.");
				signal?.throwIfAborted(); requireDraftPlan();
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
				if (params.kind === "task" && params.id) run.planWritten.add(params.id);
				shell.changed();
				if (step === "approve") run.close();
				return text(said + (saved.warning ? ` ${saved.warning}` : ""), { terminate: step === "approve" });
			});
		},
	});
	return (enabled: boolean) => {
		for (const tool of optional) pi.registerTool({ ...tool, exposure: enabled ? tool.exposure ?? "direct" : "hidden" });
	};
}
