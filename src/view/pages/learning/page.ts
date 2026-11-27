/** Learning for a task: its steps, an open card, and a shared conversation for each step.
 * Buttons follow one order everywhere: what moves the step on first, then what acts on this card, then navigation. */
import { checked, currentStep, journeyFor, taught } from "../../../core/learning/lesson.ts";
import { guidanceVersion } from "../../../core/learning/code.ts";
import { taskCompleted } from "../../../core/work/status.ts";
import { nextStepsAfter } from "../../../core/work/history.ts";
import { approachLabel } from "../settings/profile.ts";
import { actualShell, isPresentation, presentWork } from "../../shell/presentation.ts";
import { type Sheet } from "../../components/sheet.ts";
import { safeText, wrap } from "../../theme/paint.ts";
import { cardBody, cardColumn, cardName, lessonOf, stepList } from "./cards.ts";
import { taskView, type Actions, type Content, type Mode, type Step } from "../../components/task-layout.ts";
import { canStartElsewhere, learningControls, manage } from "../work/page.ts";
import { ownsView, showsItem, subjectOf, type Ctx, type Nav } from "../../shell/state.ts";
export function learnPage(c: Ctx, nav: Nav): Sheet {
	if (!showsItem(c)) throw new Error("Choose a Work on Home first.");
	if (!ownsView(c)) c = presentWork(c);
	const { step, content } = lessonView(c, nav);
	return taskView(c, nav, "learn", step, taskFooter(c, nav, "learn"), content);
}
const WRITE = "Do it myself";
const KEYS: Record<string, string> = { "Start learning": "s", "Write this step": "s", "Open step": "s", "Next step": "n", "Complete task": "c", "Choose answer": "c", "Check my changes": "c", [WRITE]: "d" };

/** App-written Next guidance, footer actions and the path, step or open card. */
export function lessonView(c: Ctx, nav: Nav): { step: Step; content?: Content } {
	const { shell, ctx, p, s } = c, { work, task, journey, step, stepIndex, cards, card } = lessonOf(c), lesson = work.lesson, profile = work.origin!.record.profile;
	const muted = (text: string) => p.fg("muted", safeText(text)), dim = (text: string) => p.fg("dim", safeText(text)), text = (value: string) => p.fg("text", safeText(value));
	if (!lesson) return { step: { title: "Learning", lines: [muted("Turn Learning On in this Work's Options when you want teaching or practice.")], labels: [], act: () => {} } };
	const model = profile.driver === "model", practice = checked(work), taskEntry = shell.selectedTask(ctx.cwd);
	const can = !s.lessonSubmission && shell.lessonOpen(ctx.cwd, shell.subject, task) && ctx.isIdle() && !shell.runs.serving?.open && !shell.queue.length && !shell.runs.pending.length;
	const live = shell.runs.serving;
	const working = !!live?.open && live.scope.workId === work.origin?.record.id && live.scope.contextId === work.origin?.contextId && live.home.key === "learn";
	const current = currentStep(journey), position = journey?.position ?? 0, finish = taskEntry && !taskCompleted(work, taskEntry.id) ? ["Complete task"] : [];
	const open = (stepId?: string, cardId?: string) => nav.lesson(stepId, cardId);
	const writeStep = () => shell.continueTeaching(ctx, { subject: shell.subject!, task });
	const target = (question: string) => shell.lessonTarget(ctx.cwd, journey!.revision, step!.id, question);
	const mine = (on: typeof step) => model && !!on && on === current && on.expectation === "answer" && !on.check?.attempt ? [WRITE] : [];
	const handOver = () => shell.dispatch(ctx, "I'll write this one. Keep my profile as it is: turn what this step teaches into a code step I write myself, with guidance pinned where the code goes, then I'll use Check my changes.",
		{ key: "learn", place: "learn", label: "Learning" }, "guide", { subject: shell.subject, task }, WRITE);
	/** Finishes the open step when it is the current one (reading, a saved answer or a passed check), then opens the next step. */
	const nextStep = async () => {
		if (step && step === current) {
			const last = step.code?.attempts.at(-1);
			if (step.expectation === "read") await shell.nextReading(ctx, journey!.revision, step.id);
			else if (step.check?.attempt) await shell.continueLessonAnswer(ctx, target(step.check.id));
			else if (step.code && last?.state === "passed") await shell.lessonCode(ctx, target(step.code.card), true);
		}
		const after = journeyFor(shell.work(ctx.cwd), task); open(after?.steps[stepIndex + 1]?.id);
	};
	const shared = (label: string) => {
		if (label === "Complete task") nav.work(label); else if (label === WRITE) handOver(); else if (label === "Write this step") writeStep(); else return false;
		return true;
	};

	// One step: its cards in a column, the open card, and the step's shared conversation.
	if (step) {
		const isCurrent = step === current, done = stepIndex < position, lines: string[] = [];
		let labels: string[] = [], nextSteps: readonly string[] | undefined;
		const i = card ? cards.indexOf(card) : -1, later = cards[i + 1];
		if (!taught(step) || isCurrent && step.expectation === "answer" && !step.check || isCurrent && step.expectation === "code" && !step.code) {
			// Cards saved but no question or code card means the writing request stopped part-way.
			lines.push(text(working ? "Pair is writing this step…" : `Teach step will ${taught(step) ? "finish its question or code guidance" : "get its cards"}.`));
			if (isCurrent) labels = ["Write this step"];
		} else if (card?.kind === "question") {
			if (!step.check!.attempt && isCurrent) {
				lines.push(text("Choose one answer. The result stays on this card."));
				labels = ["Choose answer"];
			} else {
				const next = journey!.steps[stepIndex + 1];
				lines.push(text(isCurrent ? "Read the feedback, then choose Next step." : next
					? `Read the feedback, then choose Next step${next.review ? " for a review with a fresh question on this idea" : `: ${next.title}`}.`
					: "Your answer is saved. Back to steps shows the completed steps."));
				// Saving advances the path, not the reader. Keep a visible route onward from the feedback.
				labels = isCurrent || next ? ["Next step"] : [];
			}
		} else if (card?.kind === "write") {
			const last = step.code!.attempts.at(-1), guide = work.cards[step.code!.card];
			const passed = last?.state === "passed" && !!guide && last.guidance === guidanceVersion(guide);
			if (passed || done) { lines.push(text(isCurrent ? "Choose Next step to continue." : "Revisit the guidance, or choose Back to steps.")); labels = isCurrent ? ["Next step"] : []; }
			else if (last?.state === "checking" && working) { lines.push(text("Checking your saved code…")); if (isCurrent && guide && !guide.done) labels = ["Check my changes"]; }
			else {
				// After a miss, the card's conversation is where to argue a result or ask for help; Pair checks the saved code with the reply.
				lines.push(text(last?.state === "failed" ? "Change the code and Check my changes again, or reply if you think it is right." : "Write and save the code, then Check my changes. Ask if you are stuck."));
				if (last?.state === "failed" && isCurrent && guide && !guide.done) nextSteps = nextStepsAfter(work, task, `${last.id}:result`, last.result?.nextSteps);
				if (isCurrent && guide && !guide.done) labels = ["Check my changes"];
			}
		} else if (card) {
			const rest = cards.find((item) => item.kind !== "read" && (item.state === "todo" || item.state === "failed"));
			lines.push(muted(card.from ? "Read this follow-up card, or ask more about it." : later ? "Read it, then Next card. Ask about anything in it." : rest ? `Read it, then card ${rest.n}.` : "Ask about this card; Pair answers in its conversation and improves the card if it was unclear."));
			// A reading step is finished by Next step; a finished step needs nothing more (Esc returns to the steps).
			labels = !later && step.expectation === "read" && isCurrent ? ["Next step"] : [];
		} else lines.push(text(done ? "Revisit this step's cards, or choose Back to steps." : "Teach step will get its cards."));
		const advance = labels.includes("Next step") || done && !!journey!.steps[stepIndex + 1];
		labels = ["Next step", ...labels.filter((label) => label !== "Next step"), ...mine(step).filter(() => card?.kind !== "write")];
		const checkReason = step.code ? actualShell(shell).editor.unavailable("buffer_state") : undefined;
		const kind = step.review ? "Try again" : step.expectation === "answer" ? model ? "Explain it back" : "Question" : step.expectation === "code" ? "You write" : "Read";
		const question = cards.find((item) => item.kind === "question"), write = cards.find((item) => item.kind === "write");
		// What still blocks the step, and where it sits in the path: ● done, ◆ this step, ○ later.
		const left = done ? "done" : question?.state === "todo" ? "1 question left" : write && write.state !== "done" ? "your code left" : "";
		const dots = journey!.steps.map((_, i) => i < position ? c.p.fg("success", "●") : i === stepIndex ? c.p.fg("accent", "◆") : c.p.fg("dim", "○")).join(" ");
		return {
			step: { title: "Learning", lines, nextSteps, labels, disabled: labels.filter((label) => label === "Next step" ? !advance || !done && !can : !can || label === "Check my changes" && !!checkReason), reasons: { "Check my changes": checkReason }, keys: KEYS, act: (label) => {
				// Reading an already-saved next step needs neither idle execution nor Work activation.
				if (label === "Next step" && done) return open(journey!.steps[stepIndex + 1]?.id);
				if (isPresentation(shell)) return nav.learningAction?.(label);
				if (shared(label)) return;
				if (label === "Next step") void nextStep().catch(nav.error);
				else if (label === "Choose answer") nav.lessonChoice?.();
				else if (label === "Check my changes") { nav.fold("talk", true); void shell.lessonCode(ctx, target(step.code!.card)).catch(nav.error); }
			} },
			content: { title: `Step ${stepIndex + 1} of ${journey!.steps.length} · ${step.title}`, sub: `${[kind, `${cards.length} ${cards.length === 1 ? "card" : "cards"}`, `${Math.min(position, journey!.steps.length)} of ${journey!.steps.length} done`, left].filter(Boolean).join(" · ")}`, meter: dots, card: card?.id ?? null, thread: cards.map((card) => card.id),
				list: (into, sheet, folded) => cardColumn(into, nav, sheet, step, cards, card?.id, model, folded, done),
				body: (left, sheet) => {
					if (card) {
						const start = sheet.lines.length;
						sheet.add([`  ${p.bold(p.fg("pageHeading", safeText(`${card.n}  ${card.kind === "question" ? cardName(card, model) : card.title}`)))}`, ""]);
						cardBody(left, sheet, card, cards, step, work, model, nav);
						if (card.kind !== "question" || step.check?.attempt) sheet.rects.push({ id: `learn:card:${card.id}`, x: 0, y: start, w: left.w, h: sheet.lines.length - start, region: "page", reading: true, focusGutter: true, current: true });
					}
					else sheet.add(wrap(dim(working ? "Pair is writing this step's cards…" : "Its cards open here once Pair writes them."), left.w - 2).map((line) => ` ${line}`));
				} },
		};
	}
	// The path: how this task's learning goes, and the step that's next.
	const lines: string[] = [];
	let labels: string[] = [];
	if (!journey) {
		if (!working) lines.push(text(practice ? "Start learning uses your reasoning to build short practice steps with questions and feedback." : "Start learning creates walkthrough cards for your topic, without quizzes or required exercises."));
		labels = ["Start learning"];
	} else if (current) {
		const ready = taught(current) && (current.expectation !== "answer" || !!current.check) && (current.expectation !== "code" || !!current.code);
		lines.push(text(ready ? `Show step opens ${current.title}.` : working ? `Pair is writing step ${position + 1}…` : `Teach step will ${taught(current) ? "finish" : "get"} step ${position + 1}'s cards.`));
		labels = ready || working ? ["Open step"] : ["Write this step"];
	} else lines.push(text(`Revisit any step and its ${practice ? "answers and feedback" : "cards"}${finish.length ? ", or choose Complete task if you are ready" : ""}.`));
	labels.push(...finish);
	return {
		step: { title: "Learning", lines, labels, disabled: labels.filter((label) => label !== "Open step" && !(label === "Start learning" && canStartElsewhere(c)) && !can), keys: KEYS, act: (label) => {
			if (isPresentation(shell) && label === "Complete task") return nav.work(label);
			if (isPresentation(shell) && label !== "Open step") return nav.learningAction?.(label);
			if (shared(label)) return;
			if (label === "Start learning") beginLearning(c);
			else if (label === "Open step" && current) open(current.id);
		} },
		// Until the first path exists, keep the task workspace and its chat available.
		content: journey ? { sub: `Learning · ${profile.learning.enabled ? approachLabel(practice ? "checked" : "explain") : "Off · saved learning stays readable"} · ${model ? "Model drives" : "You drive"}`, card: null,
			body: (left, sheet) => stepList(left, nav, sheet, journey, work, model, [shell.runs.serving, ...shell.runs.pending].some((run) => run?.open && run.scope.write && run.scope.task === task)) } : undefined,
	};
}
/** Leaving, switching where prompts go, and moving between tasks. */
export function taskFooter(c: Ctx, nav: Nav, mode: Mode): Actions {
	const { ctx } = c, entry = subjectOf(c)!, learning = !!entry.profile?.learning.enabled;
	const lesson = mode === "learn" && entry.profile ? lessonOf(c) : undefined, inside = !!lesson?.step;
	// A step's page steps to the cards either side of the open one.
	const at = lesson?.card ? lesson.cards.indexOf(lesson.card) : -1, before = at > 0 ? lesson!.cards[at - 1] : undefined, after = at >= 0 ? lesson!.cards[at + 1] : undefined;
	// Inside a step the footer moves through its cards and opens the open card's code (Enter on that card does the same);
	// the task's Steps page keeps Work mode, where the model implements.
	const edit = lesson?.card?.at;
	const labels = mode === "learn"
		? inside ? [...(before ? ["Previous card"] : []), "Next card", "Edit file"] : [...learningControls(c), "Manage Work"]
		: [...(learning ? ["Learning"] : []), ...learningControls(c), "Manage Work"];
	// Use the browsed task definition, not the running request's owner. This is a reader, not a switch to Plan.
	const task = !inside && c.s.workTask ? c.shell.selectedTask(ctx.cwd) : undefined;
	if (task) labels.splice(labels.indexOf("Manage Work"), 0, "Task info");
	const busy = !ctx.isIdle() || !!c.shell.runs.serving?.open || c.shell.runs.pending.some((run) => run.open) || c.shell.queue.length > 0;
	const disabled = [...(inside && !edit ? ["Edit file"] : []), ...(inside && !after ? ["Next card"] : []), ...(busy ? ["Edit learning"] : [])];
	return { labels, disabled, ...(inside ? { reserve: ["Next step", ...(lesson!.step!.expectation === "answer" ? ["Choose answer", ...(entry.profile?.driver === "model" ? [WRITE] : [])] : lesson!.step!.expectation === "code" ? ["Check my changes"] : []), "Previous card", "Next card", "Edit file"] } : {}), keys: { "Task info": "t", "Edit learning": "e", "Previous card": "<", "Next card": ">", "Edit file": "enter", "Manage Work": "m" },
		act: (label) => label === "Previous card" ? nav.lesson(lesson!.step!.id, before!.id) : label === "Next card" ? nav.lesson(lesson!.step!.id, after!.id)
			: label === "Edit file" ? void (edit && c.shell.editAt(edit).catch(nav.error))
			: label === "Task info" && task ? nav.modal({ kind: "choice", title: `Task info · ${task.id}`, text: `${safeText(task.name)}\n\n${safeText(task.text) || "No description yet."}`, reading: true, options: [["Close", () => {}]] })
			: label === "Learning" ? nav.go("learn") : label === "Manage Work" ? manage(c, nav)
			: nav.work(label) };
}
/** Starts or resumes the task's learning conversation; only an explicit Start or step action sends it. */
export function beginLearning(c: Pick<Ctx, "shell" | "ctx">, label = "Start learning") {
	const { shell, ctx } = c, work = shell.work(ctx.cwd), task = shell.selectedTask(ctx.cwd), journey = journeyFor(work, task?.id);
	shell.dispatch(ctx, journey ? "Continue the current saved learning step without advancing or claiming a check pass." : work.origin!.record.profile.learning.approach === "checked" ? "Begin Guided practice from my current reasoning. Use relevant ungraded probes before saving a small path; reuse the Work's intent, objectives and task brief." : "Begin a Guided walkthrough of my requested topic using the Work's intent, objectives and task brief. For a substantial walkthrough, save a short path with read expectations and evidence: [], then teach the current step with small explanation cards. Include code snippets and source highlights where useful. Do not ask knowledge probes or require quizzes, exercises or explaining it back. If the topic is unclear, clarify it without testing my knowledge.",
		{ key: "learn", place: "learn", label: "Learning" }, "guide", { subject: shell.subject, task: task?.id }, label);
}
