/** Learning for a task: its path of steps, a step's cards, and one open card with its own conversation.
 * Buttons follow one order everywhere: what moves the step on first, then what acts on this card, then navigation. */
import { checked, currentStep, journeyFor, taught } from "../core/lesson.ts";
import { guidanceVersion } from "../core/lesson-code.ts";
import { approachLabel } from "./profile.ts";
import { previewWork } from "./work-preview.ts";
import { type Sheet } from "./shared.ts";
import { safeText, wrap } from "./paint.ts";
import { placeList } from "./library.ts";
import { cardBody, cardList, lessonOf, stepList } from "./lesson-cards.ts";
import { conversationShown, taskView, type Actions, type Content, type Mode, type Step } from "./task-page.ts";
import { manage } from "./work.ts";
import { ownsView, showsItem, subjectOf, type Ctx, type Nav } from "./state.ts";
export function learnPage(c: Ctx, nav: Nav): Sheet {
	if (!showsItem(c)) return placeList(c, nav, "work");
	if (!ownsView(c)) return previewWork(c, nav);
	const { step, content } = lessonView(c, nav);
	return taskView(c, nav, "learn", step, taskFooter(c, nav, "learn"), content);
}
const WRITE = "I'll write this one";
const KEYS: Record<string, string> = { "Start learning": "s", "Write this step": "s", "Open step": "e", "Next step": "e", "Answer question": "e", "Explain it back": "e",
	"Write the code": "e", "Submit answer": "s", "Check my changes": "m", "Edit file": "d" };

/** The Now panel and the left lane for whatever Learning has open: the path, one step, or one card. */
export function lessonView(c: Ctx, nav: Nav): { step: Step; content?: Content } {
	const { shell, ctx, p, s } = c, { work, task, journey, step, stepIndex, cards, card } = lessonOf(c), lesson = work.lesson, profile = work.origin!.record.profile;
	const muted = (text: string) => p.fg("muted", safeText(text)), dim = (text: string) => p.fg("dim", safeText(text)), text = (value: string) => p.fg("text", safeText(value));
	if (!lesson) return { step: { title: "Now", lines: [muted("Learning is Off. Turn it On in this Work's Options when you want teaching or practice.")], labels: [], act: () => {} } };
	const model = profile.driver === "model", taskEntry = shell.selectedTask(ctx.cwd), entry = subjectOf(c)!;
	const can = shell.lessonOpen(ctx.cwd, shell.subject, task) && ctx.isIdle() && !shell.runs.serving?.open && !shell.queue.length && !shell.runs.pending.length;
	const working = !ctx.isIdle() || !!shell.runs.serving?.open || shell.queue.length > 0;
	const current = currentStep(journey), position = journey?.position ?? 0, finish = taskEntry && !taskEntry.done && entry.open ? ["Mark task complete"] : [];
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
			else if (step.code && last?.state === "passed") await shell.lessonCode(ctx, target(step.code.note), true);
		}
		const after = journeyFor(shell.work(ctx.cwd), task); open(after?.steps[stepIndex + 1]?.id);
	};
	const shared = (label: string) => {
		if (label === "Mark task complete") nav.work(label); else if (label === WRITE) handOver(); else if (label === "Write this step") writeStep(); else return false;
		return true;
	};

	// One card: its text, what it asks of you, and its own conversation.
	if (step && card) {
		const i = cards.indexOf(card), later = cards[i + 1], isCurrent = step === current, done = stepIndex < position, lines: string[] = [];
		let labels: string[] = [];
		if (card.kind === "question") {
			if (!step.check!.attempt && isCurrent) {
				lines.push(text(s.lesson?.choice ? "Submit when you're sure. One attempt; the result finishes this step." : "Choose an answer above, then Submit answer. One attempt."));
				labels = [...(s.lesson?.choice && can ? ["Submit answer"] : []), ...mine(step)];
			} else {
				lines.push(text(step.check!.attempt?.correct ? "Right. Your answer is saved on this card." : "Saved with its feedback. The next step comes back to this idea."));
				labels = isCurrent || journey!.steps[stepIndex + 1] ? ["Next step"] : [];
			}
		} else if (card.kind === "write") {
			const last = step.code!.attempts.at(-1), guide = work.notes[step.code!.note];
			const passed = last?.state === "passed" && !!guide && last.guidance === guidanceVersion(guide);
			if (passed || done) { lines.push(text("Check passed. This step is done.")); labels = journey!.steps[stepIndex + 1] || isCurrent ? ["Next step"] : []; }
			else if (last?.state === "checking" && working) lines.push(text("Checking your saved code…"));
			else {
				// After a miss, the conversation below is where to argue a result or ask for help; Pair checks the saved code with the reply.
				lines.push(text(last?.state === "failed" ? "Not yet. Change the code and Check my changes again, or reply below if you think it is right." : "Write and save the code, then Check my changes. Ask below if you are stuck."));
				labels = can && isCurrent && guide && !guide.done ? ["Check my changes", "Edit file"] : ["Edit file"];
			}
		} else {
			lines.push(muted(card.from ? "Written from your question. Ask more below." : later ? "Read it, ask about it below, then Next card." : "Ask about this card below; Pair improves it in place."));
			labels = [...(!later && (done || step.expectation === "read" && isCurrent && !checked(work)) ? ["Next step"] : []), ...(card.at ? ["Edit file"] : [])];
		}
		return {
			step: { title: "Now", lines, labels, keys: KEYS, act: (label) => {
				if (shared(label)) return;
				if (label === "Next step") void nextStep().catch(nav.error);
				else if (label === "Edit file" && card.at) void shell.editAt(card.at).catch(nav.error);
				else if (label === "Submit answer" && s.lesson?.choice) void shell.submitLessonAnswer(ctx, s.lesson.target ?? target(step.check!.id), s.lesson.choice).catch(nav.error);
				else if (label === "Check my changes") { s.learnChat = true; void shell.lessonCode(ctx, target(step.code!.note)).catch(nav.error); }
			} },
			content: { title: `Card ${card.n} of ${cards.length} · ${card.kind === "question" ? model ? "Explain it back" : "Question" : card.title}`, sub: `Step ${stepIndex + 1} of ${journey!.steps.length} · ${step.title}`, card: card.id, chat: `About card ${card.n}`,
				body: (left, sheet) => cardBody(left, sheet, card, cards, step, work, model) },
		};
	}
	// One step: its cards in reading order.
	if (step) {
		const isCurrent = step === current, done = stepIndex < position, lines: string[] = [], last = step.code?.attempts.at(-1);
		let labels: string[] = [];
		const question = cards.find((item) => item.kind === "question"), write = cards.find((item) => item.kind === "write");
		if (!taught(step) || isCurrent && step.expectation === "answer" && !step.check || isCurrent && step.expectation === "code" && !step.code) {
			// Notes saved but no question or code card means the writing request stopped part-way.
			lines.push(text(working ? "Pair is writing this step…" : taught(step) ? `Pair saved this step's notes but not ${step.expectation === "answer" ? "its question" : "the code you write"}. Write this step asks it to finish; the conversation says what went wrong.` : "This step isn't written yet."));
			if (can && isCurrent) labels = ["Write this step"];
		} else if (done) {
			// The footer's Next step moves on from a finished step, so Now only reports.
			lines.push(text(question?.state === "missed" ? "Done. You missed its question; the next step reviews it." : "Done. Its cards stay here as your record."));
		} else if (step.expectation === "read") {
			lines.push(text(checked(work) ? "This reading step is paused for checked practice." : "Read the cards and ask about any of them, then Next step."));
			if (!checked(work)) labels = ["Next step"];
		} else if (step.check) {
			lines.push(text(step.check.attempt ? "Answer saved." : `Read the notes, then ${model ? "explain it back" : "answer"} on card ${question!.n}.`));
			labels = step.check.attempt ? ["Next step"] : [model ? "Explain it back" : "Answer question"];
		} else if (step.code) {
			lines.push(text(last?.state === "passed" ? "Check passed." : `Read the notes, then write the code from card ${write!.n}.`));
			labels = last?.state === "passed" ? ["Next step"] : ["Write the code"];
		}
		labels.push(...mine(step));
		const kind = step.review ? "Try again" : step.expectation === "answer" ? model ? "Explain it back" : "Question" : step.expectation === "code" ? "You write" : "Read";
		// What still blocks the step, and where it sits in the path: ● done, ◆ this step, ○ later.
		const left = done ? "done" : question?.state === "todo" ? "1 question left" : write && write.state !== "done" ? "your code left" : "";
		const dots = journey!.steps.map((_, i) => i < position ? "●" : i === stepIndex ? "◆" : "○").join(" ");
		return {
			step: { title: "Now", lines, labels, keys: KEYS, act: (label) => {
				if (shared(label)) return;
				if (label === "Next step") void nextStep().catch(nav.error);
				else if (label === "Answer question" || label === "Explain it back") open(step.id, question!.id);
				else if (label === "Write the code") open(step.id, write!.id);
			} },
			content: { title: `Step ${stepIndex + 1} of ${journey!.steps.length} · ${step.title}`, sub: `${[kind, `${cards.length} ${cards.length === 1 ? "card" : "cards"}`, left].filter(Boolean).join(" · ")}   ${dots}`, card: null,
				body: (left, sheet) => cardList(left, nav, sheet, step, cards, model) },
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
				if (journey) stepList(left, nav, sheet, journey, work, model);
				else sheet.add([` ${p.bold(p.fg("accent", "How learning works here"))}`, ...[
					"1. A few starting questions show what you already know.",
					"2. Pair saves a short path of steps for this task.",
					model ? "3. Each step is a few cards: notes on the code the model writes, then you explain it back." : "3. Each step is a few cards: notes to read, then a question or code you write.",
					"4. Ask about any card; Pair answers there and improves the card.",
				].flatMap((line) => wrap(muted(line), left.w - 4).map((part) => `  ${part}`))]);
			} },
	};
}
/** Leaving, switching where prompts go, and moving between tasks. */
export function taskFooter(c: Ctx, nav: Nav, mode: Mode): Actions {
	const { ctx, s } = c, entry = subjectOf(c)!, learning = !!entry.profile?.learning.enabled;
	// Every Learning page can show or hide the conversation; the choice then holds on every Learning page.
	const lesson = mode === "learn" && entry.profile ? lessonOf(c) : undefined, toggles = mode === "learn", shown = conversationShown(c, !!lesson?.card);
	const chat = shown ? "Hide conversation" : "Show conversation";
	// A card steps to the cards either side of it, and a step to the steps either side that are open (done or current).
	const near = <T,>(list: T[], at: number, open = list.length) => [at > 0 ? list[at - 1] : undefined, at >= 0 && at + 1 < open ? list[at + 1] : undefined] as const;
	const [before, after] = lesson?.card ? near(lesson.cards, lesson.cards.indexOf(lesson.card)) : [];
	const [stepBefore, stepAfter] = lesson?.step && !lesson.card && lesson.journey ? near(lesson.journey.steps, lesson.stepIndex, lesson.journey.position + 1) : [];
	const moves = [...(before ? ["Previous card"] : []), ...(after ? ["Next card"] : []), ...(stepBefore ? ["Previous step"] : []), ...(stepAfter ? ["Next step"] : [])];
	// Inside a step or card the footer only moves through the lesson; the task's Steps page keeps Work mode, where the model implements.
	const inside = !!lesson?.step, labels = mode === "learn"
		? [...moves, ...(inside ? [] : ["Work mode"]), ...(toggles ? [chat] : []), "Back"]
		: [...(learning ? ["Learn mode"] : []), ...(entry.onPlan ? ["Choose task", "View plan"] : ["Manage…"]), "Back"];
	return { labels, ...(after ? { main: "Next card" } : {}), keys: { Back: ctx.isIdle() ? "esc" : "b", "Previous card": "<", "Next card": ">", "Previous step": "<", "Next step": ">", "Work mode": "r", "Learn mode": "l", "Choose task": "t", [chat]: "v" },
		act: (label) => label === "Back" ? nav.back() : label === "Previous card" ? nav.lesson(lesson!.step!.id, before!.id) : label === "Next card" ? nav.lesson(lesson!.step!.id, after!.id)
			: label === "Previous step" ? nav.lesson(stepBefore!.id) : label === "Next step" ? nav.lesson(stepAfter!.id)
			: label === "Work mode" ? nav.go("work") : label === "Learn mode" ? nav.go("learn") : label === "Manage…" ? manage(c, nav)
			: label === chat ? void (s.learnChat = !shown) : nav.work(label) };
}
/** Starts or resumes the task's learning conversation; only an explicit Start or step action sends it. */
export function beginLearning(c: Pick<Ctx, "shell" | "ctx">, label = "Start learning") {
	const { shell, ctx } = c, work = shell.work(ctx.cwd), task = shell.selectedTask(ctx.cwd), journey = journeyFor(work, task?.id);
	shell.dispatch(ctx, journey ? "Continue the current saved learning step without advancing or claiming a check pass." : work.origin!.record.profile.learning.approach === "checked" ? "Begin checked learning from my current reasoning. Use relevant ungraded probes before saving a small path; reuse the Work's intent, objectives and task brief." : "Discuss and explain what I ask about, with concrete examples. Practice is optional and on request; do not require probes or a path before answering.",
		{ key: "learn", place: "learn", label: "Learning" }, "guide", { subject: shell.subject, task: task?.id }, label);
}
