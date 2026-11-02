/** Saved lesson navigation and questions beside the same durable dialogue/notes. */
import { canReadNext, checked, currentStep, feedbackFor, journeyFor } from "../core/lesson.ts";
import { codeFeedback, guidanceVersion } from "../core/lesson-code.ts";
import { approachLabel } from "./profile.ts";
import { workRecord } from "../core/runtime-store.ts";
import { previewWork, workHeading, workPanels } from "./work-preview.ts";
import { Sheet, chips } from "./shared.ts";
import { safeText, wrap } from "./paint.ts";
import { pane } from "./conversation.ts";
import { placeList } from "./library.ts";
import { ownsView, showsItem, type Ctx, type Nav } from "./state.ts";
export function learnPage(c: Ctx, nav: Nav): Sheet {
	if (!showsItem(c)) return placeList(c, nav, "work");
	if (!ownsView(c)) return previewWork(c, nav);
	const sheet = new Sheet(), { shell, ctx } = c, work = shell.work(ctx.cwd), lesson = work.lesson;
	const task = shell.selectedTask(ctx.cwd), journey = journeyFor(work, task?.id), step = currentStep(journey);
	const active = shell.lessonOpen(ctx.cwd, shell.subject, task?.id), idle = ctx.isIdle() && !shell.runs.serving?.open && !shell.queue.length && !shell.runs.pending.length;
	workHeading(c, sheet, nav);
	if (!lesson) sheet.add(wrap(c.p.fg("muted", "Learning is Off. Turn it On in this Work's Options when you want teaching or practice."), c.w - 2).map((line) => ` ${line}`));
	if (lesson) {
		const profile = work.origin!.record.profile;
		const lines = (text: string, tone: "text" | "muted" | "dim" = "text") => wrap(safeText(text), c.w - 2).map((line) => ` ${c.p.fg(tone, line)}`);
		sheet.add([` ${c.p.bold(c.p.fg("accent", "Learning goal"))}`, ...lines(lesson.goal),
			...lines(`Learning: ${profile.learning.enabled ? approachLabel(profile.learning.approach) : "Off · saved learning stays readable"} · ${profile.driver === "model" ? "Model drives" : "You drive"}`, "muted"),
			...(task ? lines(`Task ${task.id} · ${task.name}`, "muted") : []),
			...lines("Checks are evidence, not mastery. A passing code check waits for Next.", "dim"), ""]);
		if (!journey) sheet.add(lines("No path yet. Start with your current reasoning, then build a small learning path.", "muted"));
		else {
			sheet.add(lines(step ? `Step ${journey.position + 1} of ${journey.steps.length} · ${step.title}` : "Path reviewed · reading and question results are not a certificate of understanding."));
			if (step) sheet.add(lines(!step.content ? "Waiting for this step's teaching." : step.expectation === "read" && checked(work) ? "This saved reading step is paused for checked practice; its history is preserved." : step.expectation === "read" ? "Read and discuss, then choose Next when ready. Reading is not an assessment."
				: step.expectation === "code" ? !step.code || !work.notes[step.code.note] ? "Discuss this code application to prepare source-bound guidance. Implementation is a separate request; no source is required for conceptual steps." : step.code.attempts.at(-1)?.state === "passed" ? "Pass saved for the assessed source. Next rechecks the source and guidance; nothing advances automatically." : step.code.attempts.at(-1)?.state === "checking" ? idle ? "The previous check did not finish. Choose Check my changes to retry; no pass was restored." : "Checking your saved code…" : "Write and save your changes, then choose Check my changes." : !step.check ? "Your reasoning is expected. Discuss this step to prepare its application question."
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
	sheet.fixed = new Sheet(); workPanels(c, sheet.fixed, nav);
	const discussion = journey ? "Discuss step" : work.origin!.record.profile.learning.approach === "checked" ? "Begin checked learning" : "Discuss and practise", next = active && idle && !checked(work) && canReadNext(journey);
	const question = active && idle && step?.check;
	const code = active && idle && step?.code && work.notes[step.code.note] && !work.notes[step.code.note].done ? step.code : undefined;
	const ready = code?.attempts.at(-1)?.state === "passed" && code.attempts.at(-1)!.guidance === guidanceVersion(work.notes[code.note]);
	const labels = ["Back", ...(active && idle && (!journey || step) ? [discussion] : []), ...(next || ready ? ["Next"] : []), ...(code && !ready ? ["Check my changes", "Identify contribution and check"] : []), ...(question ? [question.attempt ? "Continue" : "Answer question"] : []), ...(journey ? ["Path"] : []), ...(lesson && shell.entry(ctx.cwd)?.onPlan && idle ? ["Choose task"] : [])];
	chips(c, sheet.fixed, labels, (label) => {
		if (label === "Back") nav.back();
		else if (label === "Path") {
			nav.toggle("lesson:path"); c.s.scroll["learn:main"] = 0; c.s.scroll["learn:main:end"] = -1; c.s.reveal = false;
		} else if (label === "Check my changes" || label === "Identify contribution and check" || label === "Next" && code) void shell.lessonCode(ctx, shell.lessonTarget(ctx.cwd, journey!.revision, step!.id, code!.note), label === "Next", undefined, label === "Identify contribution and check").catch(nav.error);
		else if (label === "Next") void shell.nextReading(ctx, journey!.revision, step!.id).catch(nav.error);
		else if (label === "Answer question" || label === "Continue") {
			const target = shell.lessonTarget(ctx.cwd, journey!.revision, step!.id, step!.check!.id);
			if (label === "Continue") void shell.continueLessonAnswer(ctx, target).catch(nav.error);
			else nav.modal({ kind: "grade", title: "Check your reasoning", question: step!.check!.text, options: step!.check!.options.map(({ id, text }) => ({ id, text })),
				submit: (choice) => { void shell.submitLessonAnswer(ctx, target, choice).catch(nav.error); } });
		}
		else if (label === "Choose task") nav.modal({ kind: "choice", title: "Choose learning context", text: "Each task keeps its own path and dialogue.",
			options: shell.load(ctx.cwd).tasks.map((item) => [`${item.id}  ${item.name}`, () => {
				if (!ctx.isIdle() || shell.queue.length || shell.runs.pending.length) throw new Error("Finish or stop the current request before choosing another learning context.");
				void shell.selectTask(ctx, item.id).then(() => { const record = workRecord(ctx.cwd, shell.subject!); (c.s.routes ??= {}).work = { kind: "work", workId: record.id, contextId: record.selectedContextId, panel: "learning" }; nav.close(); delete c.s.scroll["learn:main"]; delete c.s.scroll["learn:main:end"]; }).catch(nav.error);
			}]) });
		else shell.dispatch(ctx, journey ? "Continue the current saved learning step without advancing or claiming a check pass." : work.origin!.record.profile.learning.approach === "checked" ? "Begin checked learning from my current reasoning. Use relevant ungraded probes before saving a small path; reuse the Work's intent, objectives and task brief." : "Discuss and explain what I ask about, with concrete examples. Practice is optional and on request; do not require probes or a path before answering.",
			{ key: "learn", place: "learn", label: "Learn" }, "guide", { subject: shell.subject, task: task?.id }, discussion);
	}, { plain: true, keys: { Back: ctx.isIdle() ? "esc" : "b", [discussion]: "s", Next: "e", Continue: "e", "Answer question": "q", "Check my changes": "v", Path: "t", "Choose task": "u" } });
	return sheet;
}
