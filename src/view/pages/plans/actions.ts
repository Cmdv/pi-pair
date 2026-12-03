/** Plan question and approval interactions, separate from overlay input and layout. */
import { approved, approveTask, findTask, initialOutlineReady, openQuestions, type Question } from "../../../core/plans/plan.ts";
import { subjectOf, type Ask } from "../../shell/state.ts";
import type { PageActionHost } from "../../shell/action-host.ts";
import { planReview } from "./brief.ts";

export function createPlanActions(host: PageActionHost) {
	const { shell, c, home, dispatch, askModal, redraw, failed } = host;
	/** Open a task's questions. Each pick saves to the Plan at once and stays editable, including answers Pair already folded;
	 * Submit answers tells Pair what was answered or changed since it last saw the task. */
	function answer(ids?: string[], at?: "review", inline = false) {
		const item = subjectOf(c());
		if (!host.state.task || !item || item.kind !== "plan" || host.state.previewProject) return;
		const subject = item.id, plan = shell.load(host.ctx.cwd, subject), task = findTask(plan, host.state.task)!;
		if (!initialOutlineReady(plan) && !inline) return;
		const readOnly = !item.open || !initialOutlineReady(plan) || [shell.runs.serving, ...shell.runs.pending].some((run) => run?.open && run.scope.subject === subject && (!run.scope.task || run.scope.task === task.id));
		const questions = task.questions.filter((q) => q.answer !== undefined || !ids || ids.includes(q.id));
		const pending = () => findTask(shell.load(host.ctx.cwd, subject), task.id)?.pendingAnswers ?? {};
		const unsent = () => Object.keys(pending()), sent = (id: string) => pending()[id];
		const open = questions.findIndex((q) => q.answer === undefined);
		if (!questions.length || open < 0 && !at && !unsent().length) return;
		let saving: Promise<unknown> = Promise.resolve();
		const asAnswer = (q: Question) => q.answer === undefined ? null : { answer: q.answer, typed: !q.options.includes(q.answer) };
		const recorded = questions.map(asAnswer);
		const save = (i: number, value: { answer: string; typed: boolean }) => {
			const q = questions[i];
			saving = saving.then(() => {
				const current = findTask(shell.load(host.ctx.cwd, subject), task.id)?.questions.find((question) => question.id === q.id);
				if (!current || current.q !== q.q || JSON.stringify(current.options) !== JSON.stringify(q.options)) throw new Error("This question changed. Review its saved wording before answering again.");
				return shell.answerPlan(host.ctx, task.id, { [q.id]: value.answer }, subject);
			})
				.then(() => { recorded[i] = value; redraw(); })
				.catch((error) => { if (ask.answers[i] === value) ask.answers[i] = recorded[i]; failed(error); });
		};
		// A new Submit waits until Pi is idle; it never queues behind another request. Picks still save meanwhile.
		const blocked = () => !host.ctx.isIdle() || !!shell.runs.serving?.open || shell.runs.pending.some((run) => run.open) || shell.queue.length > 0 || shell.checking ? "Submit once Pi is idle" : undefined;
		// The index shows a question's short title; an older question without one shows its wording, clipped.
		const ask: Ask = { kind: "ask", saved: true, ...(inline ? { inline: true } : {}), ...(readOnly ? { reviewOnly: true } : {}), title: "the model asks", home: home(), blocked,
			questions: questions.map((q) => ({ id: q.id, label: q.title ?? q.q, question: q.q, options: q.options, ...(q.context ? { context: q.context } : {}), ...(q.recommended !== undefined && q.recommended < q.options.length ? { recommended: q.recommended } : {}) })),
			tab: at === "review" || open < 0 ? questions.length : open, answers: [...recorded], recorded, save, unsent, sent, done: async () => {
				await saving;
				// Rechecked when pressed, after any save settles: a busy Pi gets no request and no queued Submit.
				if (blocked()) { host.state.note = "Submit answers once Pi is idle; your answers are saved."; redraw(); return; }
				const current = findTask(shell.load(host.ctx.cwd, subject), task.id)!;
				if (openQuestions(current).length) return;
				const sent = current.pendingAnswers ?? {};
				const items = current.questions.filter((q) => q.id in sent && q.answer !== undefined);
				if (!items.length) return;
				const added = items.filter((q) => sent[q.id] === null).length, changed = items.length - added;
				const head = [added ? `Answered ${added} question${added === 1 ? "" : "s"}` : "", changed ? `Changed ${changed} answer${changed === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · ");
				const label = [head, ...items.flatMap((q) => ["", `${q.id} ${q.q}`, `→ ${q.answer}${sent[q.id] === null ? "" : ` (was: ${sent[q.id]})`}`])].join("\n");
				dispatch(`${label}\n\n${changed ? "A changed answer replaces the earlier one. " : ""}Fold these answers into this task's text. Save only what changed and any remaining questions.`, { key: `task:${task.id}`, label: `Task ${task.id} · ${task.name}`, place: "task" }, "plan", { subject, task: task.id, step: "discuss", submittedAnswers: Object.fromEntries(items.map((q) => [q.id, q.answer!])) }, label);
			} };
		if (inline) { ask.tab = Math.min(open < 0 ? 0 : open, questions.length - 1); return ask; }
		askModal(ask);
		return undefined;
	}
	async function approve() {
		const item = subjectOf(c());
		if (item?.kind !== "plan") return;
		if (host.state.previewProject) { host.state.note = "Accept is available after switching to this Plan's project."; redraw(); return; }
		const plan = shell.load(host.ctx.cwd, item.id), task = findTask(plan, host.state.task ?? "");
		if (!task || approved(task)) return;
		const { reason } = planReview(c(), plan, task);
		if (reason) { host.state.note = `Accept is available ${reason}.`; redraw(); return; }
		await shell.changePlan(host.ctx, (current) => approveTask(current, task.id), item.id);
	}
	return { answer, approve };
}
