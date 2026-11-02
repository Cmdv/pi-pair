/** Saved lesson navigation and questions beside the same durable dialogue/notes. */
import { canReadNext, currentStep, feedbackFor, journeyFor } from "../core/lesson.ts";
import { codeFeedback, guidanceVersion } from "../core/lesson-code.ts";
import { lessonDepth } from "../core/settings.ts";
import { Sheet, chips } from "./shared.ts";
import { safeText, wrap } from "./paint.ts";
import { pane } from "./conversation.ts";
import { placeList } from "./library.ts";
import { showsItem, type Ctx, type Nav } from "./state.ts";
export function learnPage(c: Ctx, nav: Nav): Sheet {
	if (!showsItem(c)) return placeList(c, nav, "learn");
	const sheet = new Sheet(), { shell, ctx } = c, work = shell.work(ctx.cwd), lesson = work.lesson;
	const task = shell.selectedTask(ctx.cwd), journey = journeyFor(work, task?.id), step = currentStep(journey);
	const active = shell.lessonOpen(ctx.cwd, shell.subject, task?.id), idle = ctx.isIdle() && !shell.runs.serving?.open && !shell.queue.length && !shell.runs.pending.length;
	if (lesson) {
		const depth = lessonDepth(work.settings);
		const lines = (text: string, tone: "text" | "muted" | "dim" = "text") => wrap(safeText(text), c.w - 2).map((line) => ` ${c.p.fg(tone, line)}`);
		sheet.add([` ${c.p.bold(c.p.fg("accent", "Learning goal"))}`, ...lines(lesson.goal),
			...lines(depth ? `${depth === "deep" ? "Deep" : "Lesson"} · ${work.settings.driver === "model" ? "Model drives" : "You drive"} · setup saved` : "Checked discussion paused. Enable structured learning in Options to resume.", "muted"),
			...(task ? lines(`Task ${task.id} · ${task.name}`, "muted") : []),
			...lines("Checks are evidence, not mastery. A passing code check waits for Next.", "dim"), ""]);
		if (!journey) sheet.add(lines("No path yet. Start with your current reasoning, then build a small learning path.", "muted"));
		else {
			sheet.add(lines(step ? `Step ${journey.position + 1} of ${journey.steps.length} · ${step.title}` : "Path reviewed · reading and question results are not a certificate of understanding."));
			if (step) sheet.add(lines(!step.content ? "Waiting for this step's teaching." : step.expectation === "read" && work.settings.learning === "deep" ? "This saved reading step is paused in Deep. Choose Lesson to continue reading." : step.expectation === "read" ? "Read and discuss, then choose Next when ready. Reading is not an assessment."
				: step.expectation === "code" ? !step.code || !work.notes[step.code.note] ? "Your code is expected. Discuss this step to prepare its guidance note." : step.code.attempts.at(-1)?.state === "passed" ? "Pass saved for the assessed source. Next rechecks the source and guidance; nothing advances automatically." : step.code.attempts.at(-1)?.state === "checking" ? idle ? "The previous check did not finish. Choose Check my changes to retry; no pass was restored." : "Checking your saved code…" : "Write and save your changes, then choose Check my changes." : !step.check ? "Your reasoning is expected. Discuss this step to prepare its application question."
				: step.check.attempt ? "Feedback saved. Read it, then choose Continue; the question cannot be retried." : "Answer the saved question when ready. Choices stay in the same order; one submission.", "muted"));
			const attempt = step?.code?.attempts.at(-1);
			if (attempt && attempt.state !== "checking") sheet.add(["", ...lines(codeFeedback(attempt)), ""]);
			if (step?.check?.attempt) sheet.add(["", ...lines(feedbackFor(step.check)), ""]);
			if (c.s.open.has("lesson:path")) sheet.add(["", ...lines(`Path · ${journey.basis}`, "muted"), ...journey.steps.flatMap((item, i) =>
				lines(`${i < journey.position ? item.check ? item.check.attempt?.correct ? "· answered correctly" : "· answered; repair needed" : item.code ? "· code checked" : "✓ read" : i === journey.position ? "→ current" : "· upcoming"} ${i + 1}. ${item.title} · ${item.expectation}`, "muted")), ""]);
		}
		sheet.add([""]);
	}
	const body = pane(c, nav, "learn", c.w), y = sheet.lines.length;
	sheet.add(body.lines); sheet.take(body, 0, y, c.w); sheet.bottom = true; sheet.chat = true;
	sheet.fixed = new Sheet();
	const discussion = journey ? "Discuss step" : "Start lesson", next = active && idle && work.settings.learning === "lesson" && canReadNext(journey);
	const question = active && idle && step?.check;
	const code = active && idle && step?.code && work.notes[step.code.note] && !work.notes[step.code.note].done ? step.code : undefined;
	const ready = code?.attempts.at(-1)?.state === "passed" && code.attempts.at(-1)!.guidance === guidanceVersion(work.notes[code.note]);
	const labels = ["Back", ...(active && idle && (!journey || step) ? [discussion] : []), ...(next || ready ? ["Next"] : []), ...(code && !ready ? ["Check my changes"] : []), ...(question ? [question.attempt ? "Continue" : "Answer question"] : []), ...(journey ? ["Path"] : []), ...(lesson && shell.entry(ctx.cwd)?.onPlan && idle ? ["Choose task"] : [])];
	chips(c, sheet.fixed, labels, (label) => {
		if (label === "Back") nav.back();
		else if (label === "Path") {
			nav.toggle("lesson:path"); c.s.scroll["learn:main"] = 0; c.s.scroll["learn:main:end"] = -1; c.s.reveal = false;
		} else if (label === "Check my changes" || label === "Next" && code) void shell.lessonCode(ctx, shell.lessonTarget(ctx.cwd, journey!.revision, step!.id, code!.note), label === "Next").catch(nav.error);
		else if (label === "Next") void shell.nextReading(ctx, journey!.revision, step!.id).catch(nav.error);
		else if (label === "Answer question" || label === "Continue") {
			const target = shell.lessonTarget(ctx.cwd, journey!.revision, step!.id, step!.check!.id);
			if (label === "Continue") void shell.continueLessonAnswer(ctx, target).catch(nav.error);
			else nav.modal({ kind: "grade", title: "Check your reasoning", question: step!.check!.text, options: step!.check!.options.map(({ id, text }) => ({ id, text })),
				submit: (choice) => { void shell.submitLessonAnswer(ctx, target, choice).catch(nav.error); } });
		}
		else if (label === "Choose task") nav.modal({ kind: "choice", title: "Choose lesson task", text: "Each task keeps its own path and dialogue.",
			options: shell.load(ctx.cwd).tasks.map((item) => [`${item.id}  ${item.name}`, () => {
				if (!ctx.isIdle() || shell.queue.length || shell.runs.pending.length) throw new Error("Finish or stop the current request before choosing another lesson task.");
				void shell.selectTask(ctx, item.id).then(() => { nav.close(); delete c.s.scroll["learn:main"]; delete c.s.scroll["learn:main:end"]; }).catch(nav.error);
			}]) });
		else shell.dispatch(ctx, journey ? "Continue the current saved lesson step without advancing or claiming a check pass." : "Begin the lesson from my current understanding. Use a few ungraded initial reasoning probes before saving a small path.",
			{ key: "learn", place: "learn", label: "Lesson" }, "guide", { subject: shell.subject, task: task?.id }, discussion);
	}, { plain: true, keys: { Back: ctx.isIdle() ? "esc" : "b", [discussion]: "s", Next: "e", Continue: "e", "Answer question": "q", "Check my changes": "v", Path: "t", "Choose task": "u" } });
	return sheet;
}
