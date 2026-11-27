/** Goal Steps and task Steps share a reader. Navigation is presentation; only the explicit
 * actions below can submit an answer, verify code, continue a reading or complete a task. */
import { checked, currentStep, journeyFor, taught, type Journey } from "../../../core/learning/lesson.ts";
import { guidanceVersion } from "../../../core/learning/code.ts";
import { taskCompleted } from "../../../core/work/status.ts";
import { nextStepsAfter } from "../../../core/work/history.ts";
import { actualShell, isPresentation, presentWork } from "../../shell/presentation.ts";
import type { Sheet } from "../../components/sheet.ts";
import { fitTo, safeText, wrap } from "../../theme/paint.ts";
import { paletteFor } from "../../theme/palette.ts";
import { lessonOf } from "./cards.ts";
import { readerContent, stepsRail } from "./reader.ts";
import { taskView, workTaskRows, type Actions, type Content, type Mode, type Step } from "../../components/task-layout.ts";
import { canStartElsewhere, learningControls, manage } from "../work/page.ts";
import { ownsView, showsItem, subjectOf, type Ctx, type Nav } from "../../shell/state.ts";

export function learnPage(c: Ctx, nav: Nav): Sheet {
	if (!showsItem(c)) throw new Error("Choose a Work on Home first.");
	if (!ownsView(c)) c = presentWork(c);
	const { step, content } = lessonView(c, nav);
	return taskView(c, nav, "learn", step, taskFooter(c, nav, "learn"), content);
}
const WRITE = "Do it myself";
const KEYS: Record<string, string> = { "Start learning": "s", "Write this step": "t", Steps: "s", "Step info": "s", "Next step": "n", References: "r", "Complete task": "c", "Choose answer": "c", "Check my changes": "c", [WRITE]: "d" };

export function lessonView(c: Ctx, nav: Nav): { step: Step; content?: Content; continueGoal?: () => void } {
	const { shell, ctx, s } = c, open = lessonOf(c), { work, task, goal, journey, step, stepIndex, card } = open, def = shell.selectedTask(ctx.cwd);
	const can = !s.lessonSubmission && shell.lessonOpen(ctx.cwd, shell.subject, task) && ctx.isIdle() && !actualShell(shell).runs.serving?.open && !actualShell(shell).queue.length && !actualShell(shell).runs.pending.length;
	const current = currentStep(journey), position = journey?.position ?? 0, record = work.origin!.record;
	const base = { title: "Learning", lines: [], keys: KEYS }, model = record.profile.driver === "model";
	const run = actualShell(shell).runs.serving, writing = run?.open && run.scope.workId === record.id && run.scope.contextId === work.origin!.contextId && run.home.key === "learn" && !!(run.scope.write || !journey || run.lesson && !run.scope.card && !run.scope.lesson && !taught(current));
	if (!step || !journey) {
		const rows = journey?.steps ?? [], hi = rows.find((item) => s.sel.learn === `lstep:${item.id}`) ?? rows.find((item) => item.id === s.stepRow) ?? current ?? rows[0];
		const labels = [...(journey ? ["Steps"] : ["Start learning"]), ...(def && !taskCompleted(work, def.id) ? ["Complete task"] : [])];
		return { step: { ...base, labels, disabled: labels.filter((label) => label === "Steps" ? !hi || rows.indexOf(hi) > position : !can && !(label === "Start learning" && canStartElsewhere(c))), act(label) {
			if (label === "Steps") { if (hi && rows.indexOf(hi) <= position) nav.lesson(hi.id); }
			else if (label === "Complete task") nav.work(label);
			else if (def) nav.work("Start learning");
			else if (isPresentation(shell)) nav.learningAction?.(label);
			else beginLearning(c);
		} }, content: { title: def?.name ?? "Steps", chat: def ? "Task chat" : "Goal chat", learningThread: {}, ...(goal ? { list: (into: Ctx, folded: boolean) => stepsRail(into, nav, open, folded) } : {}),
			body(left, sheet) {
				const { p, w } = left, brief = def?.text || work.lesson?.goal || record.intent;
				if (brief) sheet.add([...wrap(p.fg("text", safeText(brief)), w - 2).map((line) => ` ${line}`), ""]);
				if (!journey) { sheet.add(wrap(p.fg("muted", "Start learning on the page bar, or write about what you want to learn."), w - 2).map((line) => ` ${line}`)); return; }
				sheet.add([` ${p.bold(p.fg("pageHeading", "Steps"))}  ${p.fg("muted", `${position} of ${rows.length} done`)}`, ""]);
				for (const [i, row] of rows.entries()) {
					const selected = row === hi, state = i < position ? "Read" : i === position ? writing ? "Writing…" : "Current" : "Later", id = `lstep:${row.id}`;
					const tone = i < position ? "taskGreen" : i === position ? "pageAccent" : "dim";
					const line = `${s.sel.learn === id && !s.chatFocus ? p.fg("controlFocus", "▌") : " "}${p.fg(tone, i < position ? "✓" : i === position ? "◆" : "○")} ${fitTo(`${i + 1}  ${safeText(row.title)}`, w - 13)} ${p.fg(tone, state)}`;
					sheet.add([selected && p.active ? p.surface(line, w, paletteFor(c.t).focus) : line], id, () => { s.stepRow = row.id; if (i <= position) nav.lesson(row.id); });
					sheet.rects.at(-1)!.current = selected;
				}
			} } };
	}
	const isCurrent = current === step, last = step.code?.attempts.at(-1), guide = step.code && work.cards[step.code.card];
	const ready = taught(step) && (step.expectation !== "answer" || !!step.check) && (step.expectation !== "code" || !!step.code);
	const eligible = isCurrent && ready && (step.expectation === "read" && !checked(work) || !!step.check?.attempt || last?.state === "passed" && !!guide && last.guidance === guidanceVersion(guide));
	const final = stepIndex + 1 === journey.steps.length, summary = (completed: Journey) => nav.modal({ kind: "choice", reading: true, title: "Learning summary", text: `${work.lesson?.goal ?? record.title}\n\n${completed.steps.map((row, i) => `${i + 1}. ${row.title}`).join("\n")}\n\nThese steps are complete. Your Work stays open until you finish it.`, options: [["Close", () => {}]] });
	const advance = async () => {
		if (!eligible || !can) return;
		const from = s.lesson;
		const target = (id: string) => shell.lessonTarget(ctx.cwd, journey.revision, step.id, id);
		if (step.expectation === "read") await shell.nextReading(ctx, journey.revision, step.id);
		else if (step.check?.attempt) await shell.continueLessonAnswer(ctx, target(step.check.id));
		else if (step.code) await shell.lessonCode(ctx, target(step.code.card), true);
		if (!s.modal && s.place === "learn" && s.lesson === from && s.routes?.work?.workId === record.id && (!s.browseTask || s.browseTask.id === task)) {
			// Continuing an older submitted answer can insert a review, including after the former last step.
			const saved = journeyFor(shell.work(ctx.cwd, record.id), task), next = currentStep(saved);
			if (next) nav.lesson(next.id); else if (goal && saved) summary(saved); else nav.lesson();
		}
	};
	const info = () => {
		const action = final ? "View summary" : `Continue to step ${stepIndex + 2}`;
		const options: [string, () => unknown][] = [["Close", () => {}]];
		if (eligible && can) options.push([step.check?.attempt && !step.check.attempt.correct && !step.review && journey.steps.length < 20 ? "Continue after feedback" : action, () => nav.learningAction?.("Continue goal")]); else if (final && !current) options.push([action, () => summary(journey)]);
		options.push(["Goal chat", () => nav.lesson()]);
		nav.modal({ kind: "choice", title: "Step info", reading: true, text: `Step ${stepIndex + 1}/${journey.steps.length} · ${safeText(step.title)}\n\nWork: ${safeText(record.title)}\n${open.passage ? `Lesson ${open.passages.indexOf(open.passage) + 1}/${open.passages.length} · ${safeText(open.passage.title)}\n` : ""}\n${position} of ${journey.steps.length} steps complete.`, options });
	};
	const labels: string[] = [];
	if (!card) {
		if (goal) labels.push("Step info"); else if (isCurrent) labels.push("Next step");
		if (!ready && isCurrent) labels.push("Write this step");
		if (open.refs.length) labels.push("References");
	} else if (isCurrent && card.kind === "question" && !step.check?.attempt) labels.push("Choose answer");
	else if (isCurrent && card.kind === "write" && guide && !guide.done && last?.state !== "passed") labels.push("Check my changes");
	if (model && isCurrent && step.expectation === "answer" && !step.check?.attempt && !card?.reference) labels.push(WRITE);
	const reason = labels.includes("Check my changes") ? actualShell(shell).editor.unavailable("buffer_state") : undefined;
	const disabled = labels.filter((label) => !["Step info", "References"].includes(label) && (!can || label === "Next step" && !eligible || label === "Check my changes" && !!reason));
	function act(label: string) {
		if (label === "Step info") return info();
		if (label === "References") return nav.lesson(step!.id, undefined, { collection: "references", lesson: open.passage?.id });
		if (isPresentation(shell)) return nav.learningAction?.(label);
		if (label === "Next step") void advance().catch(nav.error);
		else if (label === "Choose answer") nav.lessonChoice?.();
		else if (label === "Check my changes") void shell.lessonCode(ctx, shell.lessonTarget(ctx.cwd, journey!.revision, step!.id, step!.code!.card)).catch(nav.error);
		else if (label === "Write this step") shell.continueTeaching(ctx, { subject: shell.subject!, task });
		else if (label === WRITE) shell.dispatch(ctx, "I'll write this one. Keep my profile as it is: turn this step into a code step with guidance pinned where I write, then I'll use Check my changes.", { key: "learn", place: "learn", label: `Step ${stepIndex + 1}`, stepId: step!.id }, "guide", { subject: shell.subject, task, stepId: step!.id }, WRITE);
	}
	const nextSteps = card?.kind === "write" && last?.state === "failed" ? nextStepsAfter(work, task, `${last.id}:result`, last.result?.nextSteps) : undefined;
	const chatNote = card?.kind === "write" && last?.state === "failed" ? "Make the change and check again, or reply if you think it is right." : card?.kind === "question" && step.check?.attempt ? `Read the feedback on this card. ${current ? `Return to Steps for ${current.review ? "the review" : "the next step"}.` : "Your path is complete."}` : undefined;
	return { ...(goal && eligible && can && !card ? { continueGoal: () => void advance().catch(nav.error) } : {}), step: { ...base, labels, disabled, nextSteps, chatNote, reasons: { "Check my changes": reason }, act }, content: readerContent(c, nav, open, ready ? "" : writing && isCurrent ? "Pair is writing this step…" : taught(step) ? `Teach step will finish the ${step.expectation === "code" ? "code guidance" : "question"}.` : "This step has no teaching yet. Choose Teach step to begin.") };
}

export function taskFooter(c: Ctx, nav: Nav, mode: Mode): Actions {
	const entry = subjectOf(c)!, open = mode === "learn" ? lessonOf(c) : undefined, task = c.s.workTask ? c.shell.selectedTask(c.ctx.cwd) : undefined;
	const edit = open?.card?.at, labels = open?.collection ? edit ? ["Edit file"] : [] : open?.step ? ["Manage Work"] : [...(mode === "work" && entry.profile?.learning.enabled ? ["Learning"] : []), ...learningControls(c), ...(task ? ["Task info"] : []), "Manage Work"];
	// A task reader replaces the Tasks rail with Steps (or card titles). Switch siblings
	// without backing out of the selected lesson, so the task bookmark keeps that exact place.
	if (open?.step && task && c.shell.load(c.ctx.cwd).tasks.length > 1) labels.push("Tasks");
	return { labels, keys: { "Task info": "t", ...(open?.step && taught(open.step) ? { Tasks: "t" } : {}), "Edit learning": "e", "Edit file": "enter", "Manage Work": "m" }, disabled: !c.ctx.isIdle() || actualShell(c.shell).runs.serving?.open ? ["Edit learning"] : [], act(label) {
		if (label === "Tasks") nav.modal({ kind: "choice", title: "Tasks", text: "", options: workTaskRows(c, nav).filter((row) => row.id.startsWith("work-task:")).map((row) => [row.name, row.act]) });
		else if (label === "Edit file" && edit) void c.shell.editAt(edit).catch(nav.error);
		else if (label === "Task info" && task) nav.modal({ kind: "choice", title: `Task info · ${task.id}`, text: `${safeText(task.name)}\n\n${safeText(task.text) || "No description yet."}`, reading: true, options: [["Close", () => {}]] });
		else if (label === "Learning") nav.go("learn"); else if (label === "Manage Work") manage(c, nav); else nav.work(label);
	} };
}
/** Start is explicit even when a reviewed standalone route needs no tasks. */
export function beginLearning(c: Pick<Ctx, "shell" | "ctx">, label = "Start learning") {
	const { shell, ctx } = c, work = shell.work(ctx.cwd), task = shell.selectedTask(ctx.cwd), journey = journeyFor(work, task?.id);
	shell.dispatch(ctx, journey ? "Continue the current saved learning step without advancing or claiming a check pass." : work.origin!.record.profile.learning.approach === "checked" ? "Begin Guided practice from my current reasoning. Use relevant ungraded probes before saving a small path; reuse the Work's intent, objectives and task brief." : "Begin a Guided walkthrough of my requested topic using the Work's intent, objectives and task brief. Save a short reading path and teach its current step with lesson prose. Include cards for examples or code where useful. If the topic is unclear, clarify it without testing my knowledge.",
		{ key: "learn", place: "learn", label: task?.name ?? "Learning", overview: true }, "guide", { subject: shell.subject, task: task?.id }, label);
}
