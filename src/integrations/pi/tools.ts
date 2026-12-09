/** Every tool Pair provides or guards. Ordinary call failures do not end requests; a draft-addition attempt is deliberately single-use. */
import { constants, lstatSync, realpathSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { access, readFile } from "node:fs/promises";
import { relative } from "node:path";
import { Type } from "typebox";
import {
	createBashToolDefinition, createEditToolDefinition, createReadToolDefinition, createWriteToolDefinition, detectSupportedImageMimeTypeFromFile,
	type ExtensionAPI, type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { isProjectPath } from "../../../protocol/paths.ts";
import { answerText, askParameters, QUESTION_TITLE, UNCERTAINTY_GUIDANCE } from "./ask.ts";
import { appendBatch } from "../../app/plans/append.ts";
import { appendSchema } from "../../core/plans/append.ts";
import { sha256 } from "../../core/files/hash.ts";
import { appendHistory, nextStepsSchema, reportStatusSchema } from "../../core/work/history.ts";
import { addCards, checkPlanningReasoning, currentStep, expectRevision, findLesson, journeyFor, cardDraftSchema, lessonsOf, planPath, questionDraftSchema, questionStep, reasoningFor, reviseCard, reviseLesson, shuffled, stepDraftSchema, stepOfCard, teachLesson, teachStep, type Journey } from "../../core/learning/lesson.ts";
import { lessonDraftSchema, planLessons } from "../../core/learning/lesson-plan.ts";
import { conversationStepSchema, editLessonConversation } from "../../core/learning/lesson-conversation.ts";
import { addLessonQuestion } from "../../core/learning/lesson-question.ts";
import { supplyExample } from "../../core/learning/handoff.ts";
import { addLessonTry, assessLessonTry, implementLessonTries } from "../../core/learning/lesson-try.ts";
import { lessonHistoryId, lessonQuestionText } from "../../core/storage/lesson-history.ts";
import { beginCode, codeGuidance, guidanceVersion, linkCode, recordCode } from "../../core/learning/code.ts";
import { codeBaseline } from "../../core/files/changed.ts";
import { memoryProposalSchema } from "../../core/memory/evidence.ts";
import { recallLearningMemory, reviewLearningMemory } from "../../app/learning/memory.ts";
import { memoryQuerySchema } from "../../core/memory/recall.ts";
import { addCard, codeChunk, nextGroup, promptLabel, updateCard, type Card } from "../../core/work/cards.ts";
import { addTasks, approved, findTask, finishInitialOutline, questionInput, taskHash, taskText, taskTitleInput, writeTask } from "../../core/plans/plan.ts";
import * as store from "../../app/workspace.ts";
import { within } from "../../app/source-effects.ts";
import { landing } from "../../permissions/path/target.ts";
import { REPORT_GUIDANCE, reportLead, type Run } from "../../app/requests/run.ts";
import type { Shell } from "../../app/session.ts";

type Text = { content: { type: "text"; text: string }[]; details: Record<string, unknown>; terminate?: boolean };
const text = (value: string, extra: Partial<Text> = {}): Text => ({ content: [{ type: "text", text: value }], details: {}, ...extra });
/** The model wrote what was saved; it only needs what it may refer to next, never the whole path again. */
function saved_(action: string, journey: Journey, step?: Journey["steps"][number]): string {
	const n = step ? journey.steps.indexOf(step) + 1 : journey.position + 1;
	if (action === "plan") return `Saved the path:\n${journey.steps.map((item, i) => `${i + 1}. ${item.title} (${item.expectation})`).join("\n")}`;
	if (action === "question") return `Saved Lesson ${n}'s Question Step. The user answers it in Pair.`;
	if (action === "code") return `Linked Lesson ${n}'s Try Step. The user writes and saves the code, then chooses Check my changes.`;
	const named = (id: string) => ({ id, title: step?.cards?.find((card) => card.id === id)?.title ?? "(Question or Try Step)" });
	if (step?.lessons) return `Saved Lesson ${n}'s preserved passage owners and teaching Steps: ${JSON.stringify(step.lessons.map((lesson) => ({ id: lesson.id, title: lesson.title, cards: lesson.cards.map(named) })))}`;
	return `Saved Lesson ${n}'s teaching Steps: ${JSON.stringify((step?.cards ?? []).map(({ id, title }) => ({ id, title })))}`;
}

export function registerTools(pi: ExtensionAPI, shell: Shell, permissions: import("../../permissions/index.ts").Permissions) {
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

	// Bash, edit and write share one source lock per workspace, which refuses a call while another holds it.
	// Pi runs a model message's tool calls together by default; these run one at a time instead.
	const bash = createBashToolDefinition as unknown as Build;
	pi.registerTool({ ...bash(process.cwd()), executionMode: "sequential", async execute(id, params, signal, update, ctx) {
		if (!permissions.guards(id)) return bash(ctx.cwd).execute(id, params, signal, update, ctx);
		const approved = permissions.assertCall(id, "bash", params);
		// Some tool adapters supply null for an omitted optional timeout; Pi's Bash expects it absent.
		const input = params as Record<string, unknown>;
		const nativeParams = input.timeout === null ? (({ timeout: _timeout, ...rest }) => rest)(input) : params;
		const run = shell.runs.ownerOf(id), execute = () => bash(ctx.cwd).execute(id, nativeParams, signal ? AbortSignal.any([signal, approved]) : approved, update, ctx);
		return shell.commandEffect(ctx.cwd, run, async () => { permissions.assertCall(id, "bash", params); return execute(); });
	} });

	for (const [name, define] of [["edit", createEditToolDefinition], ["write", createWriteToolDefinition]] as const) {
		const build = define as unknown as Build;
		pi.registerTool({
			...build(process.cwd()),
			executionMode: "sequential",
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
		description: `${UNCERTAINTY_GUIDANCE} Open an explicit Pair question for a real user decision, not a question hidden in a reply. Ask 1–5 short questions with tab labels and 2–5 distinct options. Put the background needed to decide in each question's context, not in a separate message before opening the dialog; keep the question itself short. Set a recommended index only when you recommend an option; otherwise mark none. The user can also type an answer or skip. `
			+ "Wait for essential answers. On skip or cancel, explain the blocked action and wait; do not reopen it. Never ask what inspecting code can answer or re-ask settled decisions. An active Work learning request under either driver may use purpose: probe for ungraded initial reasoning probes, without recommended answers.",
		parameters: askParameters,
		executionMode: "sequential",
		async execute(id, raw, signal, _update, ctx): Promise<Text> {
			const run = permissions.requireRun(ctx.cwd, id, "pair_ask");
			// Probes have no recommendation, so their options are shown in a fresh random order.
			const params = raw.purpose === "probe" ? { ...raw, questions: raw.questions.map((question) => ({ ...question, options: shuffled(question.options) })) } : raw;
			if (params.purpose === "probe" && (!shell.canProbe(ctx.cwd, run) || params.questions.some((question) => question.recommended !== undefined))) throw new Error("Ungraded probes require this request's active Work learning scope and no recommended answers.");
			if (params.questions.some((question) => question.recommended !== undefined && question.recommended >= question.options.length)) throw new Error("A recommendation must name one of the offered options.");
			if (!ctx.hasUI) throw new Error("No interactive Pair question UI is available. Ask one clearly labelled Pair question in text and wait for the user's reply; do not claim a dialog appeared.");
			if (questionOpen) throw new Error("A Pair question is already open. Wait for its answer.");
			questionOpen = true;
			const cancelled = AbortSignal.any([run.controller.signal, ...(signal ? [signal] : [])]);
			try {
				await shell.remember(ctx.cwd, run, { id: `${run.historyId}:${id}:question`, kind: "question", who: "Model", ...(params.purpose === "probe" ? { probe: true as const } : {}),
					text: params.questions.map((q) => `${q.context ? `${q.context}\n\n` : ""}${q.question}\n${q.options.map((option) => `- ${option}`).join("\n")}`).join("\n\n") });
				const answers = await shell.ask(ctx, params.questions, cancelled, QUESTION_TITLE);
				cancelled.throwIfAborted();
				permissions.requireRun(ctx.cwd, id, "pair_ask");
				if (params.purpose === "probe" && !shell.canProbe(ctx.cwd, run)) throw new Error("The learning request changed; no probe answer was accepted.");
				const response = answerText(params.questions, answers), answerId = `${run.historyId}:${id}:answer`;
				await shell.remember(ctx.cwd, run, { id: answerId, kind: "answer", who: "You", ...(params.purpose === "probe" ? { probe: true as const } : {}),
					text: params.questions.map((q, i) => `${q.question}\n→ ${answers[i]?.answer ?? "Skipped (no decision)."}`).join("\n\n") });
				if (params.purpose === "probe" && answers.some(Boolean)) {
					// The request brief predates this answer. Return the saved history reference accepted by both planners.
					const work = shell.work(ctx.cwd, run.scope.workId, run.scope.contextId);
					if (!reasoningFor(work, run.scope.task).some(entry => entry.id === answerId)) throw new Error("The probe answer was not saved in this learning context.");
					return text(`${response}\n\nSaved reasoning for pair_lesson plan: evidence: ${JSON.stringify([answerId])}`, { details: { answers } });
				}
				return text(response, { details: { answers } });
			} catch (error) {
				if (cancelled.aborted) {
					shell.conversation.halt(id);
					throw new Error("The question was cancelled, so no answer was accepted. Wait for the user's next instruction.");
				}
				throw error;
			} finally { questionOpen = false; }
		},
	});

	// --- Work-local practice; never model submission or advancement ---
	registerPairTool({
		name: "pair_lesson", label: "Save learning",
		description: "Learning is Task → Lessons → Steps. For a fresh path, plan with basis, evidence ids and lessons: [{title}]. Pair creates untaught native Lessons; then teach the first Lesson in that same request with content. After explicit Next, teach only the captured current Lesson. Checked practice may be prepared incrementally but needs a Try or Question before Next; walkthroughs use evidence: [] and Read/Code teaching without mandatory checks. Replanning keeps current and visited Lessons intact and changes only the untaught future. Task chat stays on the Task, Lesson chat on that Lesson, and Step chat on that Step, even while the user browses or focuses the composer. With a native Lesson path, teach takes content: 1–6 direct Read {kind: read, title, body} or Code {kind: code, title, body, at: {path, start_line, end_line}} Steps, appended at the end of the captured owning Lesson without selecting them. Code must name a real source range; Read markdown is not source proof. question appends one independent Question Step to the captured current Lesson: optional title, and question {context? (background), text, distinct options: [{text, feedback}], correct (original index)}. Several Questions can belong to one Lesson; each gets one user attempt, with either outcome done and no advancement. Never replace a saved Question. In current Lesson chat (not Step chat), code appends an independent Try for exactly one file using an owned guidance card pinned on that target, a private expect checklist and a separate learner-facing example (worked code plus explanation). Split multi-file activities into separate Exercises. Criteria must be assessable from the saved target plus explicitly attached learner-reported output; native checks do not run commands or import chat. Do not demand a tool-verified run; distinguish what source shows from what the learner reports. Only an explicit Show me request for an older Try may supply its missing demonstration with action example, step and body. Only its captured Check my changes request may assess it; results settle against the captured saved source and never advance. revise takes step (a stable id) and title and/or body; in Step chat revise only that Step, and in Lesson chat a Read/Code Step of that Lesson. In Lesson chat revise with title only renames the Lesson. Checks stay as written. Do not use teach for a brief reply or repeat existing teaching: answer in chat, revise unclear material, and append only a new idea or code place. Never retarget a reply, replace checks, infer a pass or advance. The legacy saved-content interface remains: in an active Work learning request under either driver, save a Guided walkthrough or Guided practice path, teach its current step, or prepare its single-attempt question. For Guided walkthrough, use read expectations and evidence: []; ground the basis in the requested topic and actual code, without knowledge probes, quizzes or required exercises. Guided practice and requested assessed exercises still require actual saved user reasoning and answer/code steps, not unchecked reading. Teaching never authorizes implementation or proves learner achievement from model artifacts. For plan give basis, evidence ids and steps; only future material changes. For teach on the current step give a lesson: a short title, an optional prose body (markdown) and 0–6 cards, each a short title and a complete markdown body, with at {path, start_line, end_line} when it is about specific code; a lesson may be prose alone. Each teach with a title or body adds a lesson to the step; cards alone join its latest lesson. A card is one idea; questions and code checks are their own cards, so never put a question in a Read card. In a lesson's or a card's conversation (the request names it), teach takes only cards, added at the end of that lesson, and only for a new code place or a new idea; revise improves a card in place with a new title and/or body, and in a lesson's own conversation revise without a card improves the lesson's title or prose. For question give optional context, text, options with feedback, and the original correct option index; Pair assigns stable identities and shuffles once. Never reveal the key/feedback before submission, recommend an answer, submit for the user or advance. For a taught code step, pin a guidance card with pair_card where the user writes, then link it with action code, card (its id) and expect: your answer key, a short checklist of what passing code does (never shown to the user). Action assess (passed and feedback to the user) is only for code Pair captured: Check my changes, or the user's message on the code card. For an unsuccessful check only, optional nextSteps may add specific repair guidance beyond the app's retry instructions; otherwise omit them. Check completion saves its outcome, never advancement. Only the user's explicit Next moves to another lesson once every Try and Question is done. A wrong answer keeps its feedback and does not insert a review or change lesson order. Never advance. Only when request context explicitly enables memory, action remember with observation may propose compact evidence for user review/edit/rejection. Supply a real saved evidence id, concept, conceptual context, summary, kind and outcome; never private project material or assumed independence. Action recall with query {concept, context} reads at most six dated historical hypotheses matching both labels exactly and grounded in the captured local topic, once per request. It never grants evidence, progress or authority, and always requires current application rechecks. Global saves still require review.",
		parameters: Type.Object({
			action: Type.Union([Type.Literal("plan"), Type.Literal("teach"), Type.Literal("question"), Type.Literal("code"), Type.Literal("assess"), Type.Literal("example"), Type.Literal("remember"), Type.Literal("recall"), Type.Literal("revise")]),
			query: Type.Optional(memoryQuerySchema),
			observation: Type.Optional(memoryProposalSchema),
			basis: Type.Optional(Type.String({ minLength: 1, maxLength: 4000 })),
			evidence: Type.Optional(Type.Array(Type.String({ minLength: 1 }), { maxItems: 10, description: "plan: [] only for a reading-only Guided walkthrough; assessed paths require real saved user reasoning ids." })),
			lessons: Type.Optional(Type.Array(lessonDraftSchema, { minItems: 1, maxItems: 20, description: "plan: ordered Lesson titles. Pair assigns stable identities; future Lessons remain untaught." })),
			steps: Type.Optional(Type.Array(stepDraftSchema, { minItems: 1, maxItems: 20, description: "Legacy planning input; new paths use lessons." })),
			content: Type.Optional(Type.Array(conversationStepSchema, { minItems: 1, maxItems: 6 })),
			step: Type.Optional(Type.String({ minLength: 1, description: "revise: stable Read/Code Step id in this conversation's Lesson." })),
			cards: Type.Optional(Type.Array(cardDraftSchema, { minItems: 1, maxItems: 6, description: "Legacy saved-content teaching; native paths use content." })),
			card: Type.Optional(Type.String({ minLength: 1, description: "Preserved legacy teaching Step id for revise; native revisions use step. For code, the pinned guidance card where the user writes." })),
			title: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
			body: Type.Optional(Type.String({ minLength: 1, maxLength: 16000 })),
			question: Type.Optional(questionDraftSchema),
			passed: Type.Optional(Type.Boolean()),
			feedback: Type.Optional(Type.String({ minLength: 1, maxLength: 16000 })),
			nextSteps: Type.Optional(nextStepsSchema),
			example: Type.Optional(Type.String({ minLength: 1, maxLength: 16000, description: "Native code: a standalone worked example in markdown with a short explanation, not the private assessment checklist." })),
			expect: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 300 }), { minItems: 1, maxItems: 12, description: "code: criteria for the one pinned target, assessable from its saved source plus explicitly attached learner-reported output. No automatic command execution or chat import. Split multi-file activities into separate Exercises." })),
		}, { additionalProperties: false }), executionMode: "sequential",
		async execute(id, params, signal, _update, ctx): Promise<Text> {
			const run = permissions.requireRun(ctx.cwd, id, "pair_lesson"), subject = run.scope.subject, token = run.lesson && { ...run.lesson };
			if (!subject || !token || !shell.canTeach(ctx.cwd, run)) throw new Error("This request does not own an active Work learning step.");
			const planning = shell.work(ctx.cwd, subject, run.scope.contextId);
			if (run.examples || params.action === "example") {
				const { step, body } = params, path = planning.lessonPath, lesson = run.scope.lesson;
				if (params.action !== "example" || !step || !body || !run.examples?.includes(step) || !path || !lesson || token.pathId !== path.id || Object.keys(params).some(key => !["action", "step", "body"].includes(key))) throw new Error("Only Show me can request a missing worked example for its captured Try.");
				const next = supplyExample(path, { workId: subject, contextId: planning.origin!.contextId, pathId: path.id, revision: token.revision, lesson, step }, body);
				signal?.throwIfAborted(); await shell.saveWork(ctx.cwd, { ...planning, lessonPath: next }, subject, run);
				run.lesson = { ...token, revision: next.revision }; run.examples = run.examples.filter(id => id !== step);
				return text("Worked example saved. No check was submitted.", run.examples.length ? {} : { terminate: true });
			}
			if (params.action === "plan" && (planning.lessonPath || !journeyFor(planning, run.scope.task))) {
				if (run.codeCheck || run.scope.stepId || run.scope.card || run.scope.lesson || !params.basis || !params.evidence || !params.lessons && !params.steps || params.lessons && params.steps
					|| Object.keys(params).some((key) => !["action", "basis", "evidence", "lessons", "steps"].includes(key) && params[key as keyof typeof params] !== undefined)) throw new Error("Plan from Task/goal chat with basis, evidence and ordered lessons only.");
				const origin = planning.origin!, path = planning.lessonPath, key = `${run.historyId}:${id}:lesson`;
				if (planning.history?.some((entry) => entry.id === key)) throw new Error("This lesson operation was already saved.");
				if (path ? token.pathId !== path.id || token.revision !== path.revision : token.revision !== 0) throw new Error("The learning path changed before planning.");
				const historyIds: string[] = [];
				const evidence = params.evidence.map((id) => {
					const found = Object.values(origin.record.evidence).find((entry) => entry.contextId === origin.contextId && entry.workId === origin.record.id && (entry.id === id || entry.historyId === id) && entry.kind === "reasoning");
					if (!found) throw new Error("Base the path on genuine saved reasoning in this Work/context.");
					historyIds.push(found.historyId!); return found.id;
				});
				if ((path?.approach ?? origin.record.profile.learning.approach) === "checked" || evidence.length) checkPlanningReasoning(planning, run.scope.task, params.basis, historyIds);
				const next = planLessons(path, { workId: origin.record.id, contextId: origin.contextId, pathId: path?.id, revision: token.revision }, origin.record.profile.learning.approach, params.basis, evidence,
					params.lessons ?? params.steps!.map(({ title }) => ({ title })), { workId: origin.record.id, contextId: origin.contextId, evidence: origin.record.evidence, cards: origin.record.cards });
				signal?.throwIfAborted();
				await shell.saveWork(ctx.cwd, { ...appendHistory(planning, { id: key, channel: "learn", kind: "message", who: "Model", time: Date.now(), ...(run.scope.task ? { task: run.scope.task } : {}), text: `Learning path:\n${next.lessons.map((lesson, i) => `${i + 1}. ${lesson.title}`).join("\n")}` }), lessonPath: next }, subject, run);
				run.lesson = { native: true, ...(!path ? { planning: true as const } : {}), pathId: next.id, revision: next.revision, lesson: next.lessons[next.position]?.id };
				return text(`Saved native Lessons: ${JSON.stringify(next.lessons.map(({ id, title }) => ({ id, title })))}. Teach the current Lesson with content in this request; never advance for the user.`);
			}
			if (token.native) {
				if (run.codeCheck && params.action !== "assess") throw new Error("Check my changes only assesses its captured Try; it cannot prepare or advance teaching.");
				const allowed = params.action === "teach" ? ["content", "cards"] : params.action === "revise" ? ["step", "card", "title", "body"] : params.action === "question" ? ["question", "title"] : params.action === "code" ? ["card", "expect", "title", "example"] : params.action === "assess" ? ["passed", "feedback", ...(!params.passed ? ["nextSteps"] : [])] : [];
				if (!allowed.length || Object.keys(params).some((key) => key !== "action" && params[key as keyof typeof params] !== undefined && !allowed.includes(key))
					|| params.action === "teach" && (!params.content && !params.cards || !!params.content && !!params.cards)
					|| params.action === "question" && !params.question
					|| params.action === "code" && (!params.card || !params.expect || !!run.scope.stepId)
					|| params.action === "assess" && (typeof params.passed !== "boolean" || !params.feedback || !run.codeCheck?.native)
					|| params.action === "revise" && (!params.title && !params.body || params.step && params.card && params.step !== params.card)) throw new Error("Supply Read/Code teaching, an own-content revision, a Question, or saved Try guidance in the current Lesson chat. Only a captured Check my changes request can assess its Try.");
				signal?.throwIfAborted();
				const work = shell.work(ctx.cwd, subject, run.scope.contextId), path = work.lessonPath, lesson = run.scope.lesson ?? (token.planning ? token.lesson : undefined);
				if (!path || !work.origin || !lesson || token.pathId !== path.id || token.lesson !== lesson || run.lesson?.revision !== token.revision) throw new Error("Open the owning Lesson or Step chat before adding or revising its teaching.");
				const key = `${run.historyId}:${id}:lesson`;
				if (work.history?.some((entry) => entry.id === key)) throw new Error("This lesson operation was already saved.");
				const expected = { workId: path.workId, contextId: path.contextId, pathId: path.id, revision: token.revision, lesson, ...(run.scope.stepId ? { step: run.scope.stepId } : {}) };
				const links = { workId: work.origin.record.id, contextId: work.origin.contextId, evidence: work.origin.record.evidence, cards: work.origin.record.cards };
				let publicationGuard: (() => void) | undefined;
				if (params.action === "assess") {
					const check = run.codeCheck!, target = check.native!;
					if (target.pathId !== path.id || target.lesson !== lesson || target.step !== run.scope.stepId || guidanceVersion(codeGuidance(work, run.scope.task, check.card.id)) !== guidanceVersion(check.card)) throw new Error("The captured Try or its guidance changed.");
					publicationGuard = await shell.verifyLessonSource(ctx.cwd, check.snapshot, check.connection, check.source);
				}
				const next = params.action === "code" ? addLessonTry(path, expected, codeGuidance(work, run.scope.task, params.card!), params.expect!, await codeBaseline(ctx.cwd), params.title, links, params.example)
					: params.action === "assess" ? assessLessonTry(path, { ...expected, step: run.codeCheck!.native!.step, check: run.codeCheck!.native!.check }, run.codeCheck!.attempt, params.passed!, params.feedback!, params.nextSteps, links)
					: params.action === "question" ? addLessonQuestion(path, expected, params.question!, params.title, links)
					: editLessonConversation(path, expected, params.action === "teach"
						? { content: params.content ?? params.cards!.map((draft) => draft.at ? { kind: "code", ...draft, at: draft.at } : { kind: "read", ...draft }) }
						: { step: params.step ?? params.card, title: params.title, body: params.body }, links);
				if (permissions.requireRun(ctx.cwd, id, "pair_lesson") !== run || !shell.canTeach(ctx.cwd, run)) throw new Error("This lesson request has ended or changed.");
				const entry = { id: key, kind: "message" as const, who: "Model" as const, channel: "learn" as const, time: Date.now(), text: params.action === "question" ? "Added a Question Step." : params.action === "teach" ? "Added teaching Steps." : params.action === "code" ? "Added a Try Step." : "Revised teaching.", lesson, ...(run.scope.stepId ? { step: run.scope.stepId } : {}), ...(run.scope.task ? { task: run.scope.task } : {}) };
				let saved = params.action === "assess" ? work : appendHistory(work, entry);
				if (params.action === "question") {
					const step = next.lessons[next.position].steps.at(-1)!;
					if (step.kind !== "question") throw new Error("The Question was not prepared.");
					saved = appendHistory(saved, { id: lessonHistoryId(next.id, step.question.id, "question"), channel: "learn", kind: "question", who: "Model", time: Date.now(), lesson, step: step.id, check: step.question.id, text: lessonQuestionText(step.question) });
				}
				await shell.saveWork(ctx.cwd, { ...saved, lessonPath: next }, subject, run, false, publicationGuard);
				run.lesson = { ...token, revision: next.revision };
				if (params.action === "assess") return text("Saved. Pair settles this captured check; the user chooses Next separately.", { terminate: true });
				return text(`Saved in Lesson ${lesson}: ${JSON.stringify(next.lessons.find((part) => part.id === lesson)!.steps.map(({ id, title, kind }) => ({ id, title, kind })))}`);
			}
			// Code the user's message on the code card captured: the model may judge it once, which makes it a code check.
			const captured = run.capture && "snapshot" in run.capture && run.scope.card === run.capture.card.id ? run.capture : undefined;
			if (run.codeCheck && run.purpose === "feedback" && params.action !== "assess") throw new Error("Check my changes only assesses the saved code; it cannot prepare or advance a step.");
			if (params.action === "assess" && !run.codeCheck && !captured) throw new Error(run.capture && "why" in run.capture ? `There is no saved code to assess here: ${run.capture.why}` : "Only code Pair captured can be assessed: Check my changes, or the user's message on the code card.");
			const fields: string[] = { plan: ["basis", "evidence", "steps"], teach: [], question: ["question"], code: ["card", "expect"], assess: ["passed", "feedback"], remember: ["observation"], recall: ["query"], revise: [] }[params.action], optional = params.action === "revise" ? ["card", "title", "body"] : params.action === "teach" ? ["cards", "title", "body"] : params.action === "assess" && params.passed === false ? ["nextSteps"] : [];
			if (fields.some((key) => params[key as keyof typeof params] === undefined) || Object.keys(params).some((key) => key !== "action" && params[key as keyof typeof params] !== undefined && !fields.includes(key) && !optional.includes(key)) || params.action === "revise" && !params.title && !params.body || params.action === "teach" && !params.cards && !params.body) throw new Error("Supply only the required fields for the lesson action.");
			// What the user was looking at when they wrote: a card (its conversation, and its lesson for added cards), a lesson, or a step.
			const card = run.scope.card, lesson = run.scope.lesson, conversation = !!card || !!lesson || !!run.scope.stepId && !run.scope.write;
			if (conversation && !["teach", "revise", "remember", "recall", "assess"].includes(params.action)) throw new Error(card ? "A card conversation improves that card or adds a follow-up card; it cannot plan or ask a question." : "A lesson conversation improves that lesson or adds cards to it; it cannot plan or ask a question.");
			if (params.action === "teach" && conversation && (params.title || params.body || !params.cards)) throw new Error("In this conversation, teach adds only cards, at the end of its lesson; revise improves the lesson's title or prose.");
			if (params.action === "teach" && !conversation && run.scope.stepId && run.scope.stepId !== token.step) throw new Error("This conversation is about another step: answer in chat. New teaching goes to the current step only.");
			if (params.action === "revise" && !params.card && (!lesson || card)) throw new Error("Name the card to improve. Only a lesson's own conversation improves the lesson's title or prose.");
			signal?.throwIfAborted();
			if (params.action === "remember") return text(await reviewLearningMemory(shell, permissions, ctx, run, id, params.observation!, signal));
			if (params.action === "recall") return text(await recallLearningMemory(shell, permissions, ctx, run, id, params.query!, signal));
			return (async () => {
				if (permissions.requireRun(ctx.cwd, id, "pair_lesson") !== run || !shell.canTeach(ctx.cwd, run)) throw new Error("This lesson request has ended or changed.");
				signal?.throwIfAborted();
				let work = shell.work(ctx.cwd, subject), publicationGuard: (() => void) | undefined;
				const journey = expectRevision(work, run.scope.task, token.revision), destination = lesson ?? lessonsOf(journey?.steps.find((step) => step.id === run.scope.stepId)).at(-1)?.id, key = `${run.historyId}:${id}:lesson`;
				if (currentStep(journey)?.id !== token.step || run.lesson?.revision !== token.revision) throw new Error("The current lesson step changed; nothing was saved.");
				if (work.history?.some((entry) => entry.id === key)) throw new Error("This lesson operation was already saved.");
				if (params.action === "assess" && !run.codeCheck && captured) {
					// The captured code becomes this request's check; its settlement publishes the result like Check my changes.
					if (guidanceVersion(codeGuidance(work, run.scope.task, captured.card.id)) !== guidanceVersion(captured.card)) throw new Error("The code card changed since the user's message.");
					publicationGuard = await shell.verifyLessonSource(ctx.cwd, captured.snapshot, captured.connection);
					if (permissions.requireRun(ctx.cwd, id, "pair_lesson") !== run || run.controller.signal.aborted) throw new Error("This request ended.");
					// Saved on its own: a stored path moves one revision per save.
					await shell.saveWork(ctx.cwd, beginCode(shell.work(ctx.cwd, subject), run.scope.task, token.revision, token.step!, captured.snapshot, false), subject, run, false, publicationGuard);
					work = shell.work(ctx.cwd, subject);
					const checking = journeyFor(work, run.scope.task)!; token.revision = checking.revision; run.lesson = { revision: checking.revision, step: token.step };
					run.codeCheck = { attempt: currentStep(checking)!.code!.attempts.at(-1)!.id, card: captured.card, snapshot: captured.snapshot, connection: captured.connection };
					run.capture = undefined;
				} else if (run.codeCheck) {
					const check = run.codeCheck, guidance = codeGuidance(work, run.scope.task, check.card.id);
					if (guidanceVersion(guidance) !== guidanceVersion(check.card)) throw new Error("The guidance changed during this code check.");
					publicationGuard = await shell.verifyLessonSource(ctx.cwd, check.snapshot, check.connection, check.source);
					if (permissions.requireRun(ctx.cwd, id, "pair_lesson") !== run || run.controller.signal.aborted) throw new Error("This code check ended.");
					signal?.throwIfAborted();
					work = shell.work(ctx.cwd, subject);
					if (currentStep(expectRevision(work, run.scope.task, token.revision))?.id !== token.step || guidanceVersion(codeGuidance(work, run.scope.task, check.card.id)) !== guidanceVersion(check.card)) throw new Error("The code step or guidance changed while verifying its source.");
				}
				if (params.action === "revise" && params.card) {
					const owner = journey?.steps[stepOfCard(journey, params.card)], revised = owner?.cards?.find((item) => item.id === params.card);
					if (journey?.steps.some((step) => step.code?.card === params.card)) throw new Error("A code card stays as written. Answer in the conversation instead.");
					if (card ? params.card !== card && revised?.from !== card : lesson ? !findLesson(journey, lesson)?.lesson.cards.includes(params.card) : stepOfCard(journey, params.card) !== journey?.position)
						throw new Error(card ? "Revise the card this conversation is about, or a follow-up card it added." : lesson ? "Revise only cards of this conversation's lesson." : "Revise only cards of the current step.");
				}
				const change = { ...(params.title ? { title: params.title } : {}), ...(params.body ? { body: params.body } : {}) };
				const baseline = params.action === "code" ? await codeBaseline(ctx.cwd) : undefined;
				let next = params.action === "plan" ? planPath(work, run.scope.task, token.revision, params.basis!, params.evidence!, params.steps!)
					// Teaching a step adds a lesson (or cards to its latest); a conversation's cards arrive at the end of its own lesson.
					: params.action === "teach" ? conversation ? addCards(work, run.scope.task, token.revision, destination!, params.cards!, card)
						: params.title || params.body ? teachLesson(work, run.scope.task, token.revision, token.step!, { ...change, ...(params.cards ? { cards: params.cards } : {}) })
						: teachStep(work, run.scope.task, token.revision, token.step!, params.cards!)
					: params.action === "revise" ? params.card ? reviseCard(work, run.scope.task, token.revision, params.card, change) : reviseLesson(work, run.scope.task, token.revision, lesson!, change)
					: params.action === "question" ? questionStep(work, run.scope.task, token.revision, token.step!, params.question!, key)
					: params.action === "code" ? linkCode(work, run.scope.task, token.revision, token.step!, params.card!, params.expect, baseline?.start, baseline?.startTree)
					: recordCode(work, run.scope.task, token.revision, token.step!, run.codeCheck!.attempt, params.passed!, params.feedback!, params.nextSteps);
				const saved = journeyFor(next, run.scope.task)!, owner = card ? saved.steps[stepOfCard(saved, card)] : lesson ? findLesson(saved, lesson)?.step : currentStep(saved);
				const titles = (params.cards ?? []).map((item) => item.title.trim()).join(" · "), cards = `${params.cards?.length === 1 ? "card" : "cards"}: ${titles}`;
				// The conversation records that cards changed; the cards themselves hold the teaching. It stays in the conversation it was asked in.
				if (["plan", "teach", "code", "revise"].includes(params.action)) next = appendHistory(next, { id: key, time: Date.now(), channel: "learn", kind: "message", who: "Model", step: owner!.id, ...(run.scope.task ? { task: run.scope.task } : {}),
					...(params.action === "code" ? { workCard: params.card } : {}), ...(card ? { card } : lesson ? { lesson } : {}),
					text: params.action === "code" ? "Your code card is ready: write and save your changes, then choose Check my changes."
						: params.action === "teach" ? conversation ? `Added ${cards}` : params.title || params.body ? `New lesson: ${lessonsOf(owner).at(-1)!.title}${titles ? ` · ${titles}` : ""}` : `New ${cards}`
						: params.action === "revise" ? params.card ? `Updated card: ${owner!.cards!.find((item) => item.id === params.card)!.title}` : `Updated lesson: ${findLesson(saved, lesson!)!.lesson.title}`
						: `Learning path:\n${saved.steps.map((step, i) => `${i + 1}. ${step.title}`).join("\n")}` });
				await shell.saveWork(ctx.cwd, next, subject, run, false, publicationGuard);
				run.lesson = { revision: saved.revision, step: currentStep(saved)?.id };
				// The result ends the check: the feedback is shown on the card, so a chat summary would only repeat it.
				if (params.action === "assess") return text("Saved. Pair shows your feedback; the user chooses Next separately.", { terminate: true });
				// Likewise once the step is ready: its question saved, its code card linked, or the cards of a reading step Pair asked for.
				const ready = !conversation && (params.action === "question" || params.action === "code" || params.action === "teach" && !!run.scope.write && owner?.expectation === "read");
				return text(saved_(params.action, saved, owner), ready ? { terminate: true } : {});
			})();
		},
	});

	// --- the finished-task report ---
	registerPairTool({
		name: "pair_report",
		label: "Report finished work",
		description: `Hand back completed work or report a blocker. ${REPORT_GUIDANCE}`,
		parameters: Type.Object({
			status: reportStatusSchema,
			findings: Type.Optional(Type.String({ minLength: 1, maxLength: 32000, pattern: "\\S", description: "Required for reviewed only. The complete user-facing result, not a status update. Include concrete findings, or what you reviewed and why you found no issues." })),
			summary: Type.Optional(Type.String({ minLength: 1, maxLength: 1000, description: "For implemented or blocked: what changed, or the obstacle and next safe step." })),
			commitMessage: Type.Optional(Type.String({ minLength: 1, maxLength: 4000, description: "For implemented only. A ready-to-use git commit message for the completed task, with a concise subject and optional body. This does not create a commit." })),
			checks: Type.Optional(Type.String({ minLength: 1, maxLength: 1000, description: "For implemented or blocked: checks run and results, and checks not run with reasons. Distinguish results reported by the user." })),
			changes: Type.Optional(Type.Array(Type.Object({ path: Type.String(), why: Type.String({ minLength: 1, maxLength: 300 }) }, { additionalProperties: false }), { maxItems: 40, description: "Each changed file, with one line on why." })),
			nextSteps: Type.Optional(nextStepsSchema),
		}, { additionalProperties: false }),
		executionMode: "sequential",
		async execute(id, params, signal, _update, ctx): Promise<Text> {
			const run = permissions.requireRun(ctx.cwd, id, "pair_report");
			signal?.throwIfAborted();
			if (run.report) throw new Error("This request has already been reported.");
			const reviewed = params.status === "reviewed", findings = params.findings?.trim();
			if (reviewed) {
				if (!findings) throw new Error("Give the actual findings, or what you reviewed and that no issues were found, before handing back read-only work.");
				if (params.summary !== undefined || params.checks !== undefined || params.commitMessage !== undefined || params.changes !== undefined) throw new Error("For a read-only handback supply findings, not implementation fields.");
				if (run.slice?.after.size) throw new Error("This request changed files. Report the implementation instead.");
			} else {
				if (params.findings !== undefined || !params.summary?.trim() || !params.checks?.trim()) throw new Error("Implementation and blocker reports require summary and checks, not findings.");
			}
			const commitMessage = params.commitMessage?.trim();
			if (params.status === "implemented" && !commitMessage) throw new Error("A completed report requires a nonblank commitMessage.");
			if (params.status === "blocked" && params.commitMessage !== undefined) throw new Error("An incomplete report cannot include a commitMessage.");
			if (run.scope.subject && store.entryOf(ctx.cwd, run.scope.subject)?.onPlan && !run.scope.task) throw new Error("There is no approved task selected to report on.");
			if (run.implementsHandoff && params.status === "implemented" && !run.slice?.after.size) throw new Error("No source changes were recorded for this handoff. Report read-only findings instead; learning checks stay pending.");
			const changes = params.changes ?? [];
			if (changes.some((change) => !isProjectPath(change.path))) throw new Error("Report changed files by project-relative path.");
			if (params.status === "implemented" && !changes.length && !run.slice?.after.size) {
				// A handback may cover earlier edits in the same still-open interval, including after a restart.
				const batch = shell.reviewBatches(ctx.cwd, run.scope.workId, run.scope.contextId).at(-1);
				if (!batch || batch.reportId || !(batch.slices.length || batch.saved?.recorded.length || batch.saved?.files.length || batch.saved?.omittedFiles)) throw new Error("No file changes were recorded. For read-only work use reviewed with findings. For unrecorded edits, name the actual changed paths.");
			}
			const finish = async () => {
				if (permissions.requireRun(ctx.cwd, id, "pair_report") !== run) throw new Error("This report request has ended.");
				signal?.throwIfAborted();
				const report = { status: params.status, summary: reviewed ? "Findings delivered." : params.summary!, ...(reviewed ? {} : { checks: params.checks }), changes, ...(commitMessage ? { commitMessage } : {}), ...(params.nextSteps ? { nextSteps: params.nextSteps.map((line) => line.trim()) } : {}) };
				const outcome = [findings, reportLead(report.status), ...(commitMessage ? [`Commit message:\n${commitMessage}`] : [])].filter(Boolean).join("\n\n");
				const subject = run.scope.subject, channel = run.home.key;
				if (subject && (channel === "work" || channel === "learn")) {
					const work = shell.work(ctx.cwd, subject, run.scope.contextId);
					const row = { time: Date.now(), channel, kind: "message", who: "Model", ...(run.scope.task ? { task: run.scope.task } : {}), ...(run.scope.workCard ? { workCard: run.scope.workCard } : {}), ...(run.scope.lesson ? { lesson: run.scope.lesson } : {}), ...(run.scope.stepId ? { step: run.scope.stepId } : {}) } as const;
					// Publish the answer first and readiness second, in one owner-guarded transaction.
					const answered = findings ? appendHistory(work, { ...row, id: `${run.historyId}:${id}:findings`, text: findings }) : work;
					const next = appendHistory(answered, { ...row, id: `${run.historyId}:${id}:report`, report,
						text: reviewed ? report.summary : `${report.status === "blocked" ? "Blocked" : "Handed back"}: ${report.summary}\nChecks: ${report.checks}\n${outcome}` });
					const lessonPath = run.implementsStep && run.implementation?.kind === "exercises" && params.status === "implemented"
						? implementLessonTries(work.lessonPath!, run.implementation.targets, { workId: work.origin!.record.id, contextId: work.origin!.contextId, evidence: work.origin!.record.evidence, cards: work.origin!.record.cards }) : work.lessonPath;
					if (next !== work) await shell.saveWork(ctx.cwd, { ...next, ...(lessonPath ? { lessonPath } : {}), ...(run.implementsStep ? {} : { progress: { ...next.progress, [run.scope.task ?? store.WORK_TASK]: { started: true, outcome: params.status === "blocked" ? "interrupted" : "ready" } } }) }, subject, run);
				}
				run.report = report;
				run.close(); // Save the outcome under its originating scope before ending this request's writes.
				return text(outcome, { terminate: true, details: { report, ...(findings ? { findings } : {}) } });
			};
			return finish();
		},
	});

	// --- cards ---
	/** Baselines describe bytes actually read for this guidance; never invent one by reading newer code behind the model's back.
	 * A file that does not exist yet (where the user is asked to write) is observed as absent: null, so creating it counts as a change. */
	function baselines(cwd: string, run: Run, paths: string[]) {
		const result: Record<string, string | null> = Object.create(null);
		for (const path of paths) {
			const read = landing(cwd, path), known = read && run.reads.get(read);
			if (known) result[path] = known;
			else if (read && !lstatSync(read, { throwIfNoEntry: false })) result[path] = null;
		}
		return result;
	}
	registerPairTool({
		name: "pair_card",
		label: "Card",
		description: "Leave a card on code for the user, with its complete explanation, or revise one of your cards by its id. Write it to the user: \"you\" for them, \"I\" for yourself. Cards stay until the user dismisses them. Line numbers locate context and may move. "
			+ "Give files the guidance depends on besides the card's own file so a later check knows what to compare. Read the highlighted lines in this request (again after editing) so their actual code can be saved with the card.",
		parameters: Type.Object({
			id: Type.Optional(Type.String({ description: "An existing card's id, to revise it in place." })),
			path: Type.String({ description: "Project-relative path with / separators." }),
			start_line: Type.Integer({ minimum: 1 }),
			end_line: Type.Optional(Type.Integer({ minimum: 1, description: "Inclusive; defaults to start_line." })),
			text: Type.String({ minLength: 1, description: "Plain text, complete." }),
			kind: Type.Optional(Type.Union([Type.Literal("guidance"), Type.Literal("explain"), Type.Literal("change")], {
				description: "New cards only. guidance: asks the user to change code; explain: says what code does; change: says what you changed. Default: change if you may edit files in this request, else guidance." })),
			files: Type.Optional(Type.Array(Type.String(), { maxItems: 20, description: "Other project files this guidance depends on." })),
		}, { additionalProperties: false }),
		executionMode: "sequential",
		async execute(id, params, signal, _update, ctx): Promise<Text> {
			const run = permissions.requireRun(ctx.cwd, id, "pair_card");
			signal?.throwIfAborted();
			if (!run.scope.subject) throw new Error("Cards belong to an open work or lesson.");
			const end = params.end_line ?? params.start_line;
			if (!isProjectPath(params.path) || end < params.start_line) throw new Error("Cards need a project-relative path and inclusive line range.");
			const at = { path: params.path, start_line: params.start_line, end_line: end };
			const target = landing(ctx.cwd, at.path), known = target ? run.knownSource(target, at.start_line, at.end_line) : undefined;
			let bytes: Buffer | null = null;
			if (target && known) try { bytes = await readFile(target); } catch { /* A missing file must not fabricate a saved chunk. */ }
			const code = codeChunk(at, bytes, known);
			signal?.throwIfAborted();
			return (async () => {
			if (permissions.requireRun(ctx.cwd, id, "pair_card") !== run) throw new Error("This card request has ended.");
			signal?.throwIfAborted();
			const work = shell.work(ctx.cwd, run.scope.subject);
			const root = realpathSync.native(ctx.cwd);
			const files = [...new Set([params.path, ...(params.files ?? []), ...[...run.reads.keys()].filter((path) => within(root, path)).map((path) => relative(root, path).split("\\").join("/"))])];
			let cards = work.cards, card: Card;
			if ((run.scope.workCard || run.feedback) && !params.id) throw new Error("Update the existing card by id; do not create a duplicate for this reply or assessment.");
			if (params.id) {
				if (work.cards[params.id]?.task !== run.scope.task) throw new Error("Update only a card belonging to this request's task.");
				if (run.feedback && !run.feedback.cards.some((item) => item.id === params.id)) throw new Error("Update only a card in this feedback request.");
				if (run.scope.workCard && run.scope.workCard !== params.id) throw new Error(`This request is about card ${run.scope.workCard}; update that card.`);
				// The code card's guidance is what the user is writing to; a conversation answers in chat instead of moving it.
				if (run.scope.card === params.id) throw new Error("The code card stays as written. Answer in the conversation; Pair checks every file the user changed for this step.");
				cards = updateCard(cards, params.id, { text: params.text, path: params.path, start_line: params.start_line, end_line: end }, code);
				// Files newly named in a revision get no baseline: recording them now could hide changes the user already made, so they count as changed at every check.
				const revised = cards[params.id];
				card = cards[params.id] = { ...revised, files: [...new Set([...(revised.files ?? []), ...files])] };
			} else {
				const kind = params.kind ?? (permissions.refusal(ctx.cwd, "edit", run) ? "guidance" : "change");
				run.group ??= nextGroup(cards);
				({ cards, card } = addCard(cards, { kind, ...(run.scope.task ? { task: run.scope.task } : {}), group: run.group, prompt: promptLabel(run.text), path: params.path,
					start_line: params.start_line, end_line: end, text: params.text, code, files, ...(kind === "guidance" ? { baselines: baselines(ctx.cwd, run, files) } : {}) }));
				delete cards[card.id]; card = { ...card, id: randomUUID() }; cards[card.id] = card;
			}
			let next = { ...work, cards };
			if (!params.id && (run.home.key === "work" || run.home.key === "learn") && !work.history?.some((entry) => entry.kind === "card" && entry.workCard === card.id)) {
				next = appendHistory(next, { id: `${run.historyId}:card:${card.id}`, kind: "card", who: "Model", text: "", workCard: card.id,
					channel: run.home.key, time: Date.now(), ...(card.task ? { task: card.task } : {}), ...(run.scope.stepId ?? run.lesson?.step ? { step: run.scope.stepId ?? run.lesson?.step } : {}) });
			}
			const guard = run.feedback ? await shell.verifyLessonSource(ctx.cwd, run.feedback.snapshot, run.feedback.source.connection, run.feedback.source) : undefined;
			if (permissions.requireRun(ctx.cwd, id, "pair_card") !== run) throw new Error("This feedback request ended.");
			signal?.throwIfAborted();
			await shell.saveWork(ctx.cwd, next, run.scope.subject, run, false, guard);
			run.cardsUpdated.add(card.id);
			// Only a new card joins a Build interval; a revision stays where it was first made.
			if (!params.id) await shell.recordCard(ctx.cwd, run, card.id);
			return text(`Recorded card ${card.id} in ${run.home.key === "learn" ? "Learning" : "Work"}'s Cards.`, { details: { card, ...(params.id ? { code } : {}) } });
			})();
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
			const entry = run.scope.subject ? store.entryOf(ctx.cwd, run.scope.subject) : undefined;
			if (!entry || !entry.onPlan && (entry.kind !== "work" || !store.workRecord(ctx.cwd, entry.id).outline?.length)) throw new Error("There is no task source open.");
			const task = findTask(shell.load(ctx.cwd, entry.id), params.id);
			if (!task) throw new Error(`This task source has no task ${params.id}.`);
			return text(taskText(task));
		},
	});

	registerPairTool({
		name: "pair_read",
		label: "Read saved",
		description: "Read what Pair keeps on file when the brief's latest messages are not enough: older messages of this captured Task/Lesson/Step conversation (or another task, by task). With a native path, what step and id reads that stable Step with its public feedback and exact thread; omit id for the captured Lesson. Preserved legacy Steps and Build cards remain readable, including their pinned code and earlier versions. Changes nothing and grants no authority.",
		parameters: Type.Object({
			what: Type.Union([Type.Literal("messages"), Type.Literal("step"), Type.Literal("card")]),
			before: Type.Optional(Type.Integer({ minimum: 1, description: "messages: the message number to read back from; omit for the latest." })),
			step: Type.Optional(Type.Integer({ minimum: 1, maximum: 20, description: "Legacy step number, or native Lesson number when no stable Step id is supplied; omit for the captured subject." })),
			id: Type.Optional(Type.String({ minLength: 1, description: "step: a native Step id; card: a preserved legacy or Build card id." })),
			task: Type.Optional(Type.String({ pattern: "^[0-9]+$", description: "Another task of this Work's Plan or local outline; omit for this request's own." })),
			mode: Type.Optional(Type.Union([Type.Literal("work"), Type.Literal("learn")], { description: "messages in a Work: its Work or Learning conversation; omit for this request's own." })),
		}, { additionalProperties: false }),
		async execute(id, params, _signal, _update, ctx): Promise<Text> {
			permissions.requireRun(ctx.cwd, id, "pair_read");
			return text(shell.readSaved(ctx.cwd, shell.runs.ownerOf(id)!, params));
		},
	});

	registerPairTool({
		name: "pair_add_tasks",
		label: "Add tasks",
		description: "Add draft tasks only for an explicit Plan Add task action or addition request in a linked Work conversation. Supply names and, when ready, draft text, brief, research and unresolved questions; none is accepted by this request. Optionally place the entire batch before an existing task ID (before); omit for the end. Existing task definitions, their approvals and every Work's local completion never change. Pair asks before a shared or closed Plan commit. Does not select or start a task, edit existing tasks or change the goal.",
		parameters: appendSchema,
		executionMode: "sequential",
		async execute(id, params, signal, _update, ctx): Promise<Text> {
			const run = permissions.requireRun(ctx.cwd, id, "pair_add_tasks");
			if (run.scope.appendBefore !== undefined && (params.before ?? "") !== run.scope.appendBefore) throw new Error("Use the insertion position selected for this Add task request; make a new request to choose another.");
			const saved = await appendBatch(ctx, shell, run, params, signal, () => { permissions.assertCall(id, "pair_add_tasks", params); });
			return text(`Saved ${params.tasks.length} unaccepted draft${params.tasks.length === 1 ? "" : "s"}. Clarify and prepare their outlines and briefs on the Plan, then let the user Accept them. Existing tasks and every Work are unchanged; no task was selected or started.${saved.warnings.length ? ` Committed with warning: ${saved.warnings.join(" ")} Do not retry these additions.` : ""}`, { terminate: true, details: { committed: true, revision: saved.value.revision, warnings: saved.warnings } });
		},
	});

	registerPairTool({
		name: "pair_plan_reorder", label: "Reorder plan tasks",
		description: "Save a permutation of every existing task ID in the requested Plan sequence; does not rewrite task content, answers, approvals, Work history or context. Used Plans require an explicit Plan-level reorder request, never a task conversation. For additions and chosen insertion use pair_add_tasks instead.",
		parameters: Type.Object({ order: Type.Array(Type.String({ pattern: "^[0-9]+$" }), { minItems: 1 }) }, { additionalProperties: false }),
		executionMode: "sequential",
		async execute(id, params, signal, _update, ctx): Promise<Text> {
			const run = permissions.requireRun(ctx.cwd, id, "pair_plan_reorder"), subject = run.scope.subject;
			if (!subject || run.scope.task || run.home.key !== "plan" || store.entryOf(ctx.cwd, subject)?.kind !== "plan") throw new Error("Reordering belongs to the owning Plan's Plan-level request, never a task discussion or Work request.");
			const current = store.planRecord(ctx.cwd, subject);
			if (current.closed || current.initialOutline === "drafting") throw new Error("Reopen the Plan and finish its initial outline before changing task order.");
			if (current.usedAt && run.scope.step !== "reorder") throw new Error("A shared Plan can only be reordered from an explicit Plan-level reorder request. Ask the user to make that request on the Plan.");
			signal?.throwIfAborted();
			if (run.revision !== current.revision) throw new Error("The Plan changed since this reorder request began. Make a fresh explicit request.");
			const saved = await shell.reorderPlan(ctx, params.order, subject, current.revision, () => { signal?.throwIfAborted(); permissions.requireRun(ctx.cwd, id, "pair_plan_reorder"); });
			// A committed move is truthful even if an external cancellation arrives after publication.
			run.revision = saved.receipt.value.revision;
			if (run.binding?.planSnapshot) run.binding.planSnapshot.revision = saved.receipt.value.revision;
			return text(`Saved Plan order: ${saved.plan.tasks.map((task) => `${task.id} · ${task.name}`).join(" → ")}. Every linked Work sees this sequence; task contents and acceptance remain unchanged. Old Work requests cannot resume.${saved.warning ? ` Committed with warning: ${saved.warning} Do not retry automatically.` : ""}`);
		},
	});

	registerPairTool({
		name: "pair_plan_write",
		label: "Write plan",
		description: "Save a new Plan's goal/task names (kind tasks), or refine a task's outline, implementation brief, questions and research together (kind task, id). A used open Plan allows edits to existing task definitions and its goal without changing any Work's local completion, but not direct task additions/order changes; add drafts through the Plan's Add task action or a linked Work's guarded addition flow. During the initial outline, save text and brief for every task, then mark the set ready (kind ready alone). Drafts are not accepted; the user accepts in Pair after review, without a model turn. Answers belong to the user. If a request about one task would change another, or a Plan-wide request would revise an existing task draft, explain the impact in the impact field; Pair shows the exact proposed change and affected Works and asks before saving it. Never assume consent from a previous decision.",
		parameters: Type.Object({
			kind: Type.Union([Type.Literal("tasks"), Type.Literal("task"), Type.Literal("ready")]),
			goal: Type.Optional(Type.String()),
			names: Type.Optional(Type.Array(taskTitleInput, { minItems: 1 })),
			id: Type.Optional(Type.String({ pattern: "^[0-9]+$" })),
			name: Type.Optional(taskTitleInput),
			text: Type.Optional(Type.String()),
			questions: Type.Optional(Type.Array(questionInput)),
			research: Type.Optional(Type.String()),
			brief: Type.Optional(Type.String()),
			impact: Type.Optional(Type.String({ description: "For a change to another task or an existing draft from a Plan-wide request: why it is needed and how it affects that task. Pair asks for a decision before saving." })),
		}, { additionalProperties: false }),
		executionMode: "sequential",
		async execute(id, params, signal, _update, ctx): Promise<Text> {
			const run = permissions.requireRun(ctx.cwd, id, "pair_plan_write");
			const { task: focus, step } = run.scope;
			if (params.kind === "ready" && (step !== "outline" || focus || Object.keys(params).some((key) => key !== "kind"))) throw new Error("Only the initial outline can mark its completed task set ready; use kind ready alone.");
			if (params.kind === "tasks" && focus) throw new Error(`This request covers task ${focus} only; ask the user to open the plan to add tasks.`);
			if (!run.scope.subject || !store.entryOf(ctx.cwd, run.scope.subject)?.onPlan) throw new Error("There is no plan open.");
			const subject = run.scope.subject;
			const requireDraftPlan = () => {
				const entry = store.entryOf(ctx.cwd, subject);
				if (entry?.kind !== "plan" || !entry.open) throw new Error("Start this Plan and reopen it before editing definitions.");
			};
			requireDraftPlan();
			if (params.kind !== "task" && params.impact !== undefined) throw new Error("Impact is only for a proposed change to another task.");
			signal?.throwIfAborted();
			return (async () => {
				permissions.requireRun(ctx.cwd, id, "pair_plan_write");
				await shell.requireSavedPlan(subject);
				if (permissions.requireRun(ctx.cwd, id, "pair_plan_write") !== run) throw new Error("This plan request has ended.");
				signal?.throwIfAborted(); requireDraftPlan();
				const plan = shell.load(ctx.cwd, subject), shared = !!store.planRecord(ctx.cwd, subject).usedAt;
				const affected = () => Object.values(store.snapshot(ctx.cwd)?.works ?? {}).filter((work) => work.planId === subject).map((work) => `${work.title} (${work.status}, ${work.id})`);
				if (plan.revision !== run.revision) throw new Error("The plan changed since this request began. Nothing was saved; ask the user to send the request again.");
				if (plan.initialOutline === "drafting" && step !== "outline") throw new Error("The initial task set is not ready; continue outlining before task discussion or answers.");
				let next = plan, said = "";
				if (params.kind === "ready") { next = finishInitialOutline(plan); said = "Initial task set ready; task drafts can now be discussed and answered."; }
				else if (params.kind === "tasks") {
					if (shared && params.names?.length) throw new Error("Shared Plan task additions need an explicit guarded Add task request; existing task IDs and order cannot change here.");
					next = addTasks(plan, params.names ?? [], params.goal); said = shared ? "Saved the shared Plan goal." : "Saved the goal and task list.";
				}
				else {
					if (!params.id) throw new Error("kind task needs an id.");
					const read = run.planRead.get(params.id) ?? findTask(plan, params.id)?.text;
					const input = { name: params.name, text: params.text, questions: params.questions, research: params.research, brief: params.brief };
					next = writeTask(plan, params.id, input, read);
					const before = findTask(plan, params.id)!, after = findTask(next, params.id)!;
					// A Plan-wide request has no focused task to treat as "the first"; ask before revising any existing draft.
					// Newly added name-only tasks can still receive their first outline and brief in the same request.
					const existing = !!(before.text.trim() || before.brief?.trim() || before.research?.trim() || before.questions.length);
					// A shared Plan needs a new decision for each Plan-wide proposal, even when this run edited the task earlier.
					const other = step !== "outline" && (focus ? params.id !== focus : existing && (shared || !run.planWritten.has(params.id)));
					if (other) {
						if (!params.impact?.trim()) throw new Error(`Explain the impact on task ${params.id} before asking the user to change its saved draft.`);
						if (!ctx.hasUI) throw new Error("A decision about another task needs an interactive Pair question. Nothing was saved.");
						const context = `${params.impact.trim()}\n\n${shared ? `Affected linked Works (${affected().length}): ${affected().join("; ")}. Revised definitions appear immediately; running and queued Work requests on the old Plan state stop.\n\n` : ""}Task ${params.id} · ${before.name} (${approved(before) ? "accepted" : "not accepted"})\nBefore:\n${taskText(before)}\n\nProposed:\n${taskText(after)}\n\n${approved(before) && !approved(after) ? "Its acceptance would be invalidated." : `Only task ${params.id} would be changed by this write.`}`;
						const questions = [{ label: `Task ${params.id}`, question: `Apply this change to task ${params.id}?`, context, options: ["Apply this change", "Keep the task unchanged"] }];
						const cancelled = AbortSignal.any([run.controller.signal, ...(signal ? [signal] : [])]);
						const answers = await shell.ask(ctx, questions, cancelled, focus ? "Change another task?" : "Change saved task?");
						cancelled.throwIfAborted();
						if (permissions.requireRun(ctx.cwd, id, "pair_plan_write") !== run || shell.load(ctx.cwd, subject).revision !== plan.revision) throw new Error("The Plan changed while waiting for the other-task decision. Nothing was saved; request a fresh decision.");
						if (answers[0]?.answer !== "Apply this change" || answers[0]?.typed) return text(`Task ${params.id} was not changed; no decision to apply this proposal was recorded.`);
					}
					if (read !== undefined && !run.planRead.has(params.id)) run.planRead.set(params.id, read);
					run.planWritten.delete(params.id); shell.changed();
					said = `Saved task ${params.id} as a draft; review its outline and brief before Accept.`;
				}
				const saved = await store.savePlan(ctx.cwd, subject, next, plan.revision, () => { signal?.throwIfAborted(); permissions.requireRun(ctx.cwd, id, "pair_plan_write"); });
				run.revision = saved.receipt.value.revision;
				if (run.binding?.planSnapshot) {
					run.binding.planSnapshot.revision = saved.receipt.value.revision;
					if (run.binding.planSnapshot.taskId) run.binding.planSnapshot.taskHash = taskHash(saved.receipt.value.tasks.find((task) => task.id === run.binding!.planSnapshot!.taskId)!);
				}
				if (params.kind === "task" && params.id) run.planWritten.add(params.id);
				shell.changed();
				if (params.kind === "ready") run.close();
				return text(said + (shared && saved.receipt.value.revision !== plan.revision ? ` Revised definitions are visible to ${affected().length} linked Works: ${affected().join("; ")}. Stale Work requests have been stopped; unfinished changed tasks need Accept again.` : "") + (saved.warning ? ` ${saved.warning}` : ""), { terminate: params.kind === "ready" });
			})();
		},
	});
	return (enabled: boolean) => {
		for (const tool of optional) pi.registerTool({ ...tool, exposure: enabled ? tool.exposure ?? "direct" : "hidden" });
	};
}
