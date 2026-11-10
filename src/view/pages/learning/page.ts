/** Learning for a task: its path of steps, a step's cards, and one open card with its own conversation.
 * Buttons follow one order everywhere: what moves the step on first, then what acts on this card, then navigation. */
import { checked, currentStep, journeyFor, taught } from "../../../core/learning/lesson.ts";
import { guidanceVersion } from "../../../core/learning/code.ts";
import { approachLabel } from "../settings/profile.ts";
import { otherWork } from "../work/preview.ts";
import { type Sheet } from "../../components/sheet.ts";
import { safeText, wrap } from "../../theme/paint.ts";
import { placeList } from "../../components/library.ts";
import { cardBody, cardColumn, cardName, lessonOf, stepList } from "./cards.ts";
import { taskView, type Actions, type Content, type Mode, type Step } from "../../components/task-layout.ts";
import { manage } from "../work/page.ts";
import { ownsView, showsItem, subjectOf, type Ctx, type Nav } from "../../shell/state.ts";
export function learnPage(c: Ctx, nav: Nav): Sheet {
	if (!showsItem(c)) return placeList(c, nav, "work");
	if (!ownsView(c)) return otherWork(c, nav);
	const { step, content } = lessonView(c, nav);
	return taskView(c, nav, "learn", step, taskFooter(c, nav, "learn"), content);
}
const WRITE = "I'll write this one";
const KEYS: Record<string, string> = { "Start learning": "s", "Write this step": "s", "Open step": "e", "Next step": "e", "Submit answer": "s", "Check my changes": "m" };

/** The Now panel and the left lane for whatever Learning has open: the path, one step, or one card. */
export function lessonView(c: Ctx, nav: Nav): { step: Step; content?: Content } {
	const { shell, ctx, p, s } = c, { work, task, journey, step, stepIndex, cards, card } = lessonOf(c), lesson = work.lesson, profile = work.origin!.record.profile;
	const muted = (text: string) => p.fg("muted", safeText(text)), dim = (text: string) => p.fg("dim", safeText(text)), text = (value: string) => p.fg("text", safeText(value));
	if (!lesson) return { step: { title: "Now", lines: [muted("Learning is Off. Turn it On in this Work's Options when you want teaching or practice.")], labels: [], act: () => {} } };
	const model = profile.driver === "model", taskEntry = shell.selectedTask(ctx.cwd);
	const can = shell.lessonOpen(ctx.cwd, shell.subject, task) && ctx.isIdle() && !shell.runs.serving?.open && !shell.queue.length && !shell.runs.pending.length;
	const working = !ctx.isIdle() || !!shell.runs.serving?.open || shell.queue.length > 0;
	const current = currentStep(journey), position = journey?.position ?? 0, finish = taskEntry && !taskEntry.done ? ["Mark task complete"] : [];
	const open = (stepId?: string, cardId?: string) => nav.lesson(stepId, cardId);
	const writeStep = () => shell.continueTeaching(ctx, { subject: shell.subject!, task });
	const target = (question: string) => shell.lessonTarget(ctx.cwd, journey!.revision, step!.id, question);
	const mine = (on: typeof step) => model && can && !!on && on === current && on.expectation !== "code" && !on.check?.attempt ? [WRITE] : [];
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
		if (label === "Mark task complete") nav.work(label); else if (label === WRITE) handOver(); else if (label === "Write this step") writeStep(); else return false;
		return true;
	};

	// One step: its cards in a column, the open card, and that card's own conversation.
	if (step) {
		const isCurrent = step === current, done = stepIndex < position, lines: string[] = [];
		let labels: string[] = [];
		const i = card ? cards.indexOf(card) : -1, later = cards[i + 1];
		if (!taught(step) || isCurrent && step.expectation === "answer" && !step.check || isCurrent && step.expectation === "code" && !step.code) {
			// Cards saved but no question or code card means the writing request stopped part-way.
			lines.push(text(working ? "Pair is writing this step…" : taught(step) ? `Pair saved this step's cards but not ${step.expectation === "answer" ? "its question" : "the code you write"}. Write this step asks it to finish; ] shows what went wrong.` : "This step isn't written yet."));
			if (can && isCurrent) labels = ["Write this step"];
		} else if (card?.kind === "question") {
			if (!step.check!.attempt && isCurrent) {
				lines.push(text(s.lesson?.choice ? "Submit when you're sure. One attempt; the result finishes this step." : "Choose an answer, then Submit answer. One attempt."));
				labels = s.lesson?.choice && can ? ["Submit answer"] : [];
			} else {
				lines.push(text(step.check!.attempt?.correct ? "Right. Your answer is saved on this card. Esc goes back to the steps." : "Saved with its feedback. The next step comes back to this idea; Esc goes back to the steps."));
				// Pair moves on by itself once the answer is saved; Next step only finishes a step it left current.
				labels = isCurrent ? ["Next step"] : [];
			}
		} else if (card?.kind === "write") {
			const last = step.code!.attempts.at(-1), guide = work.cards[step.code!.card];
			const passed = last?.state === "passed" && !!guide && last.guidance === guidanceVersion(guide);
			if (passed || done) { lines.push(text("Check passed. This step is done.")); labels = isCurrent ? ["Next step"] : []; }
			else if (last?.state === "checking" && working) lines.push(text("Checking your saved code…"));
			else {
				// After a miss, the card's conversation is where to argue a result or ask for help; Pair checks the saved code with the reply.
				lines.push(text(last?.state === "failed" ? "Not yet. Change the code and Check my changes again, or reply if you think it is right." : "Write and save the code, then Check my changes. Ask if you are stuck."));
				if (can && isCurrent && guide && !guide.done) labels = ["Check my changes"];
			}
		} else if (card) {
			const rest = cards.find((item) => item.kind !== "read" && (item.state === "todo" || item.state === "failed"));
			lines.push(muted(card.from ? "Written from your question. Ask more about it." : later ? "Read it, then Next card. Ask about anything in it." : rest ? `Read it, then card ${rest.n}.` : "Ask about this card; Pair answers in its conversation and improves the card if it was unclear."));
			// A reading step is finished by Next step; a finished step needs nothing more (Esc returns to the steps).
			labels = !later && step.expectation === "read" && isCurrent && !checked(work) ? ["Next step"] : [];
		} else lines.push(text(done ? "Done. Its cards stay here as your record." : "This step has no cards yet."));
		labels.push(...mine(step).filter(() => card?.kind !== "write"));
		const kind = step.review ? "Try again" : step.expectation === "answer" ? model ? "Explain it back" : "Question" : step.expectation === "code" ? "You write" : "Read";
		const question = cards.find((item) => item.kind === "question"), write = cards.find((item) => item.kind === "write");
		// What still blocks the step, and where it sits in the path: ● done, ◆ this step, ○ later.
		const left = done ? "done" : question?.state === "todo" ? "1 question left" : write && write.state !== "done" ? "your code left" : "";
		const dots = journey!.steps.map((_, i) => i < position ? c.p.fg("success", "●") : i === stepIndex ? c.p.fg("accent", "◆") : c.p.fg("dim", "○")).join(" ");
		return {
			step: { title: "Now", lines, labels, keys: KEYS, act: (label) => {
				if (shared(label)) return;
				if (label === "Next step") void nextStep().catch(nav.error);
				else if (label === "Submit answer" && s.lesson?.choice) void shell.submitLessonAnswer(ctx, s.lesson.target ?? target(step.check!.id), s.lesson.choice).catch(nav.error);
				else if (label === "Check my changes") { nav.fold("talk", true); void shell.lessonCode(ctx, target(step.code!.card)).catch(nav.error); }
			} },
			content: { title: `Step ${stepIndex + 1} of ${journey!.steps.length} · ${step.title}`, sub: `${[kind, `${cards.length} ${cards.length === 1 ? "card" : "cards"}`, left].filter(Boolean).join(" · ")}`, meter: dots, card: card?.id ?? null,
				list: (into, sheet, folded) => cardColumn(into, nav, sheet, step, cards, card?.id, model, folded, done),
				body: (left, sheet) => {
					if (card) { sheet.add([` ${p.bold(p.fg("text", safeText(`${card.n}  ${card.kind === "question" ? cardName(card, model) : card.title}`)))}`, ""]); cardBody(left, sheet, card, cards, step, work, model); }
					else sheet.add(wrap(dim(working ? "Pair is writing this step's cards…" : "Its cards open here once Pair writes them."), left.w - 2).map((line) => ` ${line}`));
				} },
		};
	}
	// The path: how this task's learning goes, and the step that's next.
	const lines: string[] = [];
	let labels: string[] = [];
	if (!journey) {
		lines.push(text(working ? "Pair is working…" : profile.learning.approach === "checked" ? "Start learning asks a few questions about what you know, then saves a short path of steps." : "Start learning opens a discussion of this task; practice is on request."));
		if (can) labels = ["Start learning"];
	} else if (current) {
		const ready = taught(current) && (current.expectation !== "answer" || !!current.check) && (current.expectation !== "code" || !!current.code);
		lines.push(text(ready ? `Step ${position + 1} is ready: ${current.title}` : working ? `Pair is writing step ${position + 1}…` : taught(current) ? `Step ${position + 1} is only partly written.` : `Step ${position + 1} isn't written yet.`));
		labels = ready || working ? ["Open step"] : can ? ["Write this step"] : [];
	} else lines.push(text("Path complete. Checks are evidence, not mastery."));
	labels.push(...finish);
	return {
		step: { title: "Now", lines, labels, keys: KEYS, act: (label) => {
			if (shared(label)) return;
			if (label === "Start learning") beginLearning(c);
			else if (label === "Open step" && current) open(current.id);
		} },
		content: { sub: `Learning · ${profile.learning.enabled ? approachLabel(profile.learning.approach) : "Off · saved learning stays readable"} · ${model ? "Model drives" : "You drive"}`, card: null,
			body: (left, sheet) => {
				if (journey) stepList(left, nav, sheet, journey, work, model, [shell.runs.serving, ...shell.runs.pending].some((run) => run?.open && run.scope.write && run.scope.task === task));
				else sheet.add([` ${p.bold(p.fg("accent", "How learning works here"))}`, ...[
					"1. A few starting questions show what you already know.",
					"2. Pair saves a short path of steps for this task.",
					model ? "3. Each step is a few cards: Read and Code cards on what the model writes, then you explain it back." : "3. Each step is a few cards to read, Read and Code, then a Question or the code You write.",
					"4. Ask about any card; Pair answers there and improves the card.",
				].flatMap((line) => wrap(muted(line), left.w - 4).map((part) => `  ${part}`))]);
			} },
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
		? inside ? [...(before ? ["Previous card"] : []), ...(after ? ["Next card"] : []), ...(edit ? ["Edit file"] : []), "Back"] : ["Work mode", "Back"]
		: [...(learning ? ["Learn mode"] : []), ...(entry.onPlan ? ["Choose task", "View plan"] : ["Manage…"]), "Back"];
	return { labels, keys: { Back: ctx.isIdle() ? "esc" : "b", "Previous card": "<", "Next card": ">", "Edit file": "enter", "Work mode": "r", "Learn mode": "l", "Choose task": "t" },
		act: (label) => label === "Back" ? nav.back() : label === "Previous card" ? nav.lesson(lesson!.step!.id, before!.id) : label === "Next card" ? nav.lesson(lesson!.step!.id, after!.id)
			: label === "Edit file" ? void (edit && c.shell.editAt(edit).catch(nav.error))
			: label === "Work mode" ? nav.go("work") : label === "Learn mode" ? nav.go("learn") : label === "Manage…" ? manage(c, nav)
			: nav.work(label) };
}
/** Starts or resumes the task's learning conversation; only an explicit Start or step action sends it. */
export function beginLearning(c: Pick<Ctx, "shell" | "ctx">, label = "Start learning") {
	const { shell, ctx } = c, work = shell.work(ctx.cwd), task = shell.selectedTask(ctx.cwd), journey = journeyFor(work, task?.id);
	shell.dispatch(ctx, journey ? "Continue the current saved learning step without advancing or claiming a check pass." : work.origin!.record.profile.learning.approach === "checked" ? "Begin checked learning from my current reasoning. Use relevant ungraded probes before saving a small path; reuse the Work's intent, objectives and task brief." : "Discuss and explain what I ask about, with concrete examples. Practice is optional and on request; do not require probes or a path before answering.",
		{ key: "learn", place: "learn", label: "Learning" }, "guide", { subject: shell.subject, task: task?.id }, label);
}
