/** Tasks show saved Lessons; goals enter Learning directly. Browsing is presentation,
 * separate from check submissions, lesson advancement and explicit task completion. */
import { checked, currentStep, journeyFor, lessonNeedsPreparation, taught, type Journey } from "../../../core/learning/lesson.ts";
import { guidanceVersion } from "../../../core/learning/code.ts";
import { retryWithOutput } from "../../../core/learning/saved-changes.ts";
import { tryNeedsCompletion } from "../../../core/learning/lesson-gate.ts";
import { savedChangesFor, savedTryChangesFor } from "../../components/saved-changes.ts";
import { centreFocused } from "../../components/workspace-layout.ts";
import { learningActive } from "../../../core/work/presentation.ts";
import { taskCompleted } from "../../../core/work/status.ts";
import { nextStepsAfter } from "../../../core/work/history.ts";
import { actualShell, isPresentation, presentWork } from "../../shell/presentation.ts";
import type { Sheet } from "../../components/sheet.ts";
import { safeText } from "../../theme/paint.ts";
import { lessonOf } from "./cards.ts";
import { lessonOverview, nativeLessonOf, overviewBody, type LessonSummary } from "./overview.ts";
import { readerContent, stepsRail } from "./reader.ts";
import { readingOf, readingQuestion } from "./steps.ts";
import { manageLesson, manageTask, reviewDeliverable } from "./manage.ts";
import { taskView, type Actions, type Content, type Mode, type Step } from "../../components/task-layout.ts";
import { canStartElsewhere, manage, workBusy } from "../work/page.ts";
import { foreignWork, ownsView, showsItem, subjectOf, type Ctx, type Nav } from "../../shell/state.ts";

export function learnPage(c: Ctx, nav: Nav): Sheet {
	if (!showsItem(c)) throw new Error("Choose a Work on Home first.");
	if (!ownsView(c)) c = presentWork(c);
	const { step, content } = lessonView(c, nav);
	return taskView(c, nav, "learn", step, taskFooter(c, nav, "learn"), content);
}
const WRITE = "Do it myself";
const REVIEW = "Return to task review";
const KEYS: Record<string, string> = { [REVIEW]: "n", "Open current exercise": "o", "Continue current lesson": "c", "Review deliverable": "v", Lessons: "l", "Start learning": "l", "Start lesson": "t", "Next lesson": "n", "Complete task": "c", "Choose answer": "enter", "Check my changes": "k", "Attach output": "o", "Approve step": "a", [WRITE]: "d" };

export function lessonView(c: Ctx, nav: Nav): { step: Step; content?: Content; continueGoal?: () => void } {
	const { shell, ctx, s } = c, { work, task, goal, journey, step, stepIndex, card } = lessonOf(c), def = shell.selectedTask(ctx.cwd);
	const can = !s.lessonSubmission && shell.lessonOpen(ctx.cwd, shell.subject, task) && ctx.isIdle() && !actualShell(shell).runs.serving?.open && !actualShell(shell).queue.length && !actualShell(shell).runs.pending.length;
	const current = currentStep(journey), record = work.origin!.record;
	const base = { title: "Learning", lines: [], keys: KEYS }, model = record.profile.driver === "model";
	const run = actualShell(shell).runs.serving, writing = run?.open && run.scope.workId === record.id && run.scope.contextId === work.origin!.contextId && run.home.key === "learn" && !!(run.scope.write || !journey || run.lesson && !run.scope.card && !run.scope.lesson && !taught(current));
	const native = nativeLessonOf(c);
	if (!learningActive(work)) {
		const enable = record.profile.learning.enabled ? LEARNING_ON : "Enable Work Learning";
		const paused: Step = { ...base, labels: [enable, "Back to Build"], keys: { [enable]: "e", "Back to Build": "b" },
			chatNote: "Learning is off. Saved Lessons are read-only.", disabled: record.status === "open" ? [] : [enable], act(label) {
				if (label === "Back to Build") return nav.go("work");
				if (enable === LEARNING_ON) return nav.work(LEARNING_ON);
				nav.profile({ ...record.profile, learning: { ...record.profile.learning, enabled: true } }, { kind: "work", workId: record.id, revision: record.revision });
			} };
		if (native.lesson || step) return { step: paused, content: readerContent(c, nav, "", true) };
		const overview = lessonOverview(work, task, shell.readCards(ctx.cwd));
		return { step: paused, content: { title: "Lessons · Read-only", chat: task ? "Task chat" : "Goal chat", body(left, sheet) {
			if (!overview.saved) { sheet.add([" Learning is off. No saved Lessons."]); return; }
			overviewBody(left, sheet, overview, def?.text ?? record.intent, row => nav.lesson(row.id, undefined, overview.native ? { native: true } : undefined));
		} } };
	}
	if (native.path && native.lesson) {
		const { path, lesson } = native, current = native.index === path.position, reading = readingOf(c), question = readingQuestion(reading);
		const target = { workId: path.workId, contextId: path.contextId, pathId: path.id, revision: path.revision, lesson: lesson.id };
		const tryStep = reading.selected?.saved?.kind === "try" ? reading.selected.saved : undefined, guide = tryStep && work.cards[tryStep.check.card];
		const approval = current && tryStep && tryNeedsCompletion(tryStep, guide) ? { ...target, step: tryStep.id, check: tryStep.check.id } : undefined;
		const changes = current && tryStep && !tryStep.approved && !tryStep.implemented && !tryStep.show && guide && !guide.done && guide.baselines ? savedTryChangesFor(c, guide, tryStep) : undefined;
		const output = tryStep && guide ? actualShell(shell).tryOutput({ ...target, step: tryStep.id, check: tryStep.check.id }, guide) : undefined;
		const retry = !!(tryStep && guide && output && retryWithOutput(guide, tryStep.check.attempts, output.text, output.snapshot));
		const checkable = tryStep?.check.attempts.at(-1)?.state !== "passed" && (changes?.active || retry);
		const preparing = lessonNeedsPreparation(path, lesson), writingThis = writing && run?.scope.lesson === lesson.id;
		const remaining = reading.summary?.remaining ?? 0;
		const nextReason = preparing ? writingThis ? "Pair is preparing this lesson…" : lesson.state === "untaught" ? "Choose Start lesson to prepare its Steps." : "Choose Start lesson to prepare an Exercise or Question." : remaining ? `${remaining} check${remaining === 1 ? "" : "s"} remaining.` : undefined;
		const nextLabel = task && native.index === path.lessons.length - 1 ? REVIEW : "Next lesson";
		const labels = [...(current ? [nextLabel, ...(preparing && !writingThis ? ["Start lesson"] : [])] : []), ...(current && question && !question.attempt ? ["Choose answer"] : []), ...(changes ? ["Check my changes", "Attach output"] : []), ...(approval ? ["Approve step"] : [])];
		return { step: { ...base, labels, ready: can && current ? preparing ? "Start lesson" : nextReason ? undefined : nextLabel : undefined, reasons: { [nextLabel]: nextReason, "Check my changes": changes?.reason ?? (checkable ? undefined : tryStep?.check.attempts.at(-1)?.state === "failed" ? "Save a target change or attach new output to retry." : changes?.hint) }, disabled: labels.filter((label) => !can && !canStartElsewhere(c) && label !== "Lessons" || label === "Check my changes" && (!checkable || !!changes?.reason || actualShell(shell).checking) || label === "Attach output" && (actualShell(shell).checking || tryStep?.check.attempts.at(-1)?.state === "passed") || label === "Approve step" && actualShell(shell).checking || label === nextLabel && !!nextReason), act(label) {
			if (label === "Lessons") return nav.lesson();
			if (label === "Complete task") return nav.work(label);
			if (label === "Choose answer") return nav.lessonChoice?.();
			if (isPresentation(shell)) return nav.learningAction?.(label);
			if (label === "Start lesson") { void shell.startNativeLesson(ctx, target).catch(nav.error); return; }
			if (label === "Approve step" && approval && tryStep) {
				const captured = shell.nativeTryTarget(ctx.cwd, approval);
				return nav.modal({ kind: "choice", title: "Approve this step?", text: safeText(tryStep.title),
					dialog: { kind: "confirm", positive: "Approve step", note: "Approval cannot be undone.", blocks: [{ text: "Use this when the requested change is no longer needed. Pair won't record a pass, change files, or advance the Lesson." }] },
					options: [["Cancel", () => {}], ["Approve step", () => shell.approveNativeTry(ctx, captured)]], selected: 0 });
			}
			if (label === "Attach output" && tryStep) {
				return nav.attachOutput?.(shell.nativeTryTarget(ctx.cwd, { ...target, step: tryStep.id, check: tryStep.check.id }));
			}
			if (label === "Check my changes" && checkable && tryStep) {
				const check = shell.nativeTryTarget(ctx.cwd, { ...target, step: tryStep.id, check: tryStep.check.id });
				void shell.checkNativeTry(ctx, check).catch(nav.error); return;
			}
			if (label === nextLabel) void (async () => {
				const from = s.lesson, generation = shell.generation;
				const next = await shell.nextLesson(ctx, shell.nextLessonTarget(ctx.cwd, target));
				if (shell.generation !== generation) return;
				if (!s.modal && s.place === "learn" && s.lesson === from && s.routes?.work?.workId === record.id && (!s.browseTask || s.browseTask.id === task)) {
					if (next.lesson) nav.lesson(next.lesson, next.step, { native: true, fresh: true });
					else if (!goal) nav.lesson();
				}
				if (next.lesson) await shell.startNativeLesson(ctx, { ...target, revision: path.revision + 1, lesson: next.lesson });
			})().catch(nav.error);
		} }, content: readerContent(c, nav, "") };
	}
	if (!step || !journey) {
		const overview = lessonOverview(work, task, shell.readCards(ctx.cwd));
		const enter = (row: LessonSummary) => { if (overview.rows.indexOf(row) <= overview.position) nav.lesson(row.id, undefined, overview.native ? { native: true } : undefined); };
		const incomplete = def && !taskCompleted(work, def.id);
		const resume = overview.resume, review = !!def && overview.ended;
		const labels = !overview.saved ? ["Start learning"] : review ? ["Review deliverable"] : resume ? [resume.label] : [];
		const ready = overview.saved ? labels[0] : incomplete && can && record.status === "open" && !foreignWork(c) ? "Start learning" : undefined;
		return { step: { ...base, labels, ready, disabled: labels.filter(label => label === "Start learning" && !can && !canStartElsewhere(c)), act(label) {
			if (resume && label === resume.label) nav.lesson(resume.lesson, resume.step, { ...(overview.native ? { native: true } : {}), resume: { workId: record.id, contextId: work.origin!.contextId, task, pathId: (work.lessonPath ?? record.contexts[work.origin!.contextId].path)!.id } });
			else if (label === "Review deliverable") reviewDeliverable(c, nav);
			else if (label === "Complete task") nav.work(label);
			else if (def) nav.work("Start learning");
			else if (isPresentation(shell)) nav.learningAction?.(label);
			else beginLearning(c);
		} }, content: { ...(def ? {} : { title: "Lessons" }), ...(review ? { sub: "Task review · Lessons finished" } : {}), ...(overview.rows.length ? { headingFocused: centreFocused(c) && s.sel.learn === "learning-brief" } : {}), chat: def ? "Task chat" : "Goal chat", learningThread: {}, ...(goal ? { listed: false, ...(!native.path ? { list: (into: Ctx, folded: boolean) => stepsRail(into, nav, folded) } : {}) } : {}),
			body(left, sheet) { const brief = review ? [def?.text, incomplete ? "Review the deliverable against the task brief. You can discuss it in Task chat before accepting it." : "You already marked this task completed. You can still review the deliverable."].filter(Boolean).join("\n\n") : def?.text || work.lesson?.goal || record.intent;
				overviewBody(left, sheet, overview, brief, enter); } } };
	}
	const isCurrent = current === step, last = step.code?.attempts.at(-1), guide = step.code && work.cards[step.code.card];
	const ready = taught(step) && (step.expectation !== "answer" || !!step.check) && (step.expectation !== "code" || !!step.code);
	const eligible = isCurrent && ready && (step.expectation === "read" && !checked(work) || !!step.check?.attempt || last?.state === "passed" && !!guide && last.guidance === guidanceVersion(guide));
	const summary = (completed: Journey) => nav.modal({ kind: "choice", reading: true, title: "Learning summary", text: `${work.lesson?.goal ?? record.title}\n\n${completed.steps.map((row, i) => `${i + 1}. ${row.title}`).join("\n")}\n\nThese steps are complete. Your Work stays open until you finish it.`, options: [["Close", () => {}]] });
	const advance = async () => {
		if (!eligible || !can) return;
		const from = s.lesson;
		const target = (id: string) => shell.lessonTarget(ctx.cwd, journey.revision, step.id, id);
		if (step.expectation === "read") await shell.nextReading(ctx, journey.revision, step.id);
		else if (step.check?.attempt) await shell.continueLessonAnswer(ctx, target(step.check.id));
		else if (step.code) await shell.lessonCode(ctx, target(step.code.card), true);
		if (!s.modal && s.place === "learn" && s.lesson === from && s.routes?.work?.workId === record.id && (!s.browseTask || s.browseTask.id === task)) {
			// Only this explicit action moves progress. Saved reviews retain their place in the sequence.
			const saved = journeyFor(shell.work(ctx.cwd, record.id), task), next = currentStep(saved);
			if (next) nav.lesson(next.id, undefined, { fresh: true }); else if (goal && saved) summary(saved); else nav.lesson();
		}
	};
	const labels: string[] = [];
	const nextLabel = task && stepIndex === journey.steps.length - 1 ? REVIEW : "Next lesson";
	if (isCurrent) labels.push(nextLabel);
	if (!ready && isCurrent && !writing) labels.push("Start lesson");
	if (isCurrent && card?.kind === "question" && !step.check?.attempt) labels.push("Choose answer");
	else if (isCurrent && card?.kind === "write" && guide && !guide.done) labels.push("Check my changes");
	if (model && isCurrent && step.expectation === "answer" && !step.check?.attempt && !card?.reference) labels.push(WRITE);
	const changes = labels.includes("Check my changes") && guide ? savedChangesFor(c, guide, step.code!.attempts, step.id, guide.path) : undefined;
	const reason = changes?.reason ?? (changes && !changes.active ? changes.hint : undefined);
	const disabled = labels.filter((label) => label !== "Lessons" && (!can || label === nextLabel && !eligible || label === "Check my changes" && !!reason));
	function act(label: string) {
		if (label === "Lessons") return nav.lesson();
		if (label === "Complete task") return nav.work(label);
		if (isPresentation(shell)) return nav.learningAction?.(label);
		if (label === nextLabel) void advance().catch(nav.error);
		else if (label === "Choose answer") nav.lessonChoice?.();
		else if (label === "Check my changes") void shell.lessonCode(ctx, shell.lessonTarget(ctx.cwd, journey!.revision, step!.id, step!.code!.card)).catch(nav.error);
		else if (label === "Start lesson") shell.continueTeaching(ctx, { subject: shell.subject!, task });
		else if (label === WRITE) shell.dispatch(ctx, "I'll write this one. Keep my profile as it is: turn this step into a code step with guidance pinned where I write, then I'll use Check my changes.", { key: "learn", place: "learn", label: `Step ${stepIndex + 1}`, stepId: step!.id }, "guide", { subject: shell.subject, task, stepId: step!.id }, WRITE);
	}
	const nextSteps = card?.kind === "write" && last?.state === "failed" ? nextStepsAfter(work, task, `${last.id}:result`, last.result?.nextSteps) : undefined;
	const nextReason = !ready ? writing ? "Pair is preparing this lesson…" : "Choose Start lesson to finish preparing this Lesson." : !eligible ? step.expectation === "read" ? "This checked Lesson needs an Exercise or Question before Next." : "1 check remaining." : undefined;
	return { ...(goal && eligible && can && !card ? { continueGoal: () => void advance().catch(nav.error) } : {}), step: { ...base, labels, disabled, ready: can && isCurrent ? ready ? eligible ? nextLabel : undefined : "Start lesson" : undefined, nextSteps, reasons: { [nextLabel]: nextReason, "Check my changes": reason }, act }, content: readerContent(c, nav, ready ? "" : writing && isCurrent ? "Pair is preparing this lesson…" : taught(step) ? `Start lesson will finish the ${step.expectation === "code" ? "code guidance" : "question"}.` : "This lesson has no teaching yet. Choose Start lesson to begin.") };
}

export const LEARNING_OFF = "Turn learning off for this task", LEARNING_ON = "Turn learning on for this task";
export function taskFooter(c: Ctx, nav: Nav, mode: Mode): Actions {
	const entry = subjectOf(c)!, task = mode === "learn" || c.s.workTask ? c.shell.selectedTask(c.ctx.cwd) : undefined;
	if (mode === "learn") {
		const open = readingOf(c), reader = !!open.lesson;
		if (!learningActive(open.work)) return { labels: reader ? ["Lessons"] : [], keys: { Lessons: "l" }, act: () => nav.lesson() };
		const labels = reader ? [...(!task ? ["Goal chat"] : []), "Manage lesson"] : [...(task ? ["Manage task", ...(entry.open ? [LEARNING_OFF] : [])] : []), "Manage Work"];
		return { labels, disabled: workBusy({ ...c, shell: actualShell(c.shell) }) ? [LEARNING_OFF] : [], keys: { [LEARNING_OFF]: "e", "Goal chat": "g", "Manage lesson": "m", "Manage task": "m", "Manage Work": "g" }, act(label) {
			if (label === LEARNING_OFF) nav.work(label); else if (label === "Goal chat") nav.lesson(); else if (label === "Manage lesson") manageLesson(c, nav); else if (label === "Manage task") manageTask(c, nav); else manage(c, nav);
		} };
	}
	const local = c.shell.work(c.ctx.cwd).origin, off = local && local.record.contexts[local.contextId].focus === "build";
	const toggle = task && entry.open && entry.profile?.learning.enabled ? [off ? LEARNING_ON : LEARNING_OFF] : [];
	const saved = local && (local.record.contexts[local.contextId].lessonPath || local.record.contexts[local.contextId].path);
	const labels = [...(entry.profile?.learning.enabled && !off ? ["Learning"] : saved ? ["Read Lessons"] : []), ...(task ? ["Task info"] : []), ...toggle, "Manage Work"];
	return { labels, keys: { "Read Lessons": "l", "Task info": "t", [LEARNING_OFF]: "e", [LEARNING_ON]: "e", "Manage Work": "m" }, disabled: workBusy({ ...c, shell: actualShell(c.shell) }) ? toggle : [], act(label) {
		if (label === "Task info" && task) nav.modal({ kind: "choice", helpTopic: "dialog:work-tasks", title: `Task info · ${task.id}`, text: `${safeText(task.name)}\n\n${safeText(task.text) || "No description yet."}`, reading: true, options: [["Close", () => {}]] });
		else if (label === "Learning" || label === "Read Lessons") nav.go("learn"); else if (label === "Manage Work") manage(c, nav); else nav.work(label);
	} };
}
export const learningStartPrompt = (approach: "checked" | "explain") => approach === "checked"
	? "Begin Guided practice using my Work goal and task brief. If the learning goal is unclear, ask what I want to learn. Use relevant ungraded probes if you need my reasoning. Once you have it, save a small lesson path and teach its first Lesson with a Try or Question in this request. Use my answers to shape the lesson rather than grading the probes in chat."
	: "Begin a Guided walkthrough using my Work goal and task brief. If the goal is unclear, ask what I want to learn. Otherwise save a short path and teach its first Lesson with Read/Code Steps, without a quiz.";
export function beginLearning(c: Pick<Ctx, "shell" | "ctx">, label = "Start learning") {
	const { shell, ctx } = c, work = shell.work(ctx.cwd), task = shell.selectedTask(ctx.cwd), journey = journeyFor(work, task?.id);
	shell.dispatch(ctx, work.lessonPath || journey ? "Continue the current saved Lesson without advancing or claiming a check pass." : learningStartPrompt(work.origin!.record.profile.learning.approach),
		{ key: "learn", place: "learn", label: task?.name ?? "Learning", overview: true }, "guide", { subject: shell.subject, task: task?.id }, label);
}
