/** Plan question and approval interactions, separate from overlay input and layout. */
import { approved, approveTask, findTask, initialOutlineReady, openQuestions, type Question } from "../../../core/plans/plan.ts";
import { subjectOf, type Ask } from "../../shell/state.ts";
import type { PageActionHost } from "../../shell/action-host.ts";

export function createPlanActions(host: PageActionHost) {
	const { shell, c, home, dispatch, askModal, redraw, failed } = host;
	/** Open a task's questions. Each pick saves to the Plan at once and stays editable, including answers Pair already folded;
	 * Submit answers tells Pair what was answered or changed since it last saw the task. */
	async function answer(ids?: string[], at?: "review") {
		const item = subjectOf(c());
		if (!host.state.task || !item?.open || item.kind !== "plan" || host.state.previewProject) return;
		const subject = item.id, plan = shell.load(host.ctx.cwd, subject), task = findTask(plan, host.state.task)!;
		if (!initialOutlineReady(plan)) return;
		const questions = task.questions.filter((q) => q.answer !== undefined || !ids || ids.includes(q.id));
		const round = `${subject}:${task.id}`, unsent = () => Object.keys(host.state.answered?.[round] ?? {});
		const open = questions.findIndex((q) => q.answer === undefined);
		if (!questions.length || open < 0 && !at && !unsent().length) return;
		let saving: Promise<unknown> = Promise.resolve();
		const asAnswer = (q: Question) => q.answer === undefined ? null : { answer: q.answer, typed: !q.options.includes(q.answer) };
		const recorded = questions.map(asAnswer);
		const save = (i: number, value: { answer: string; typed: boolean }) => {
			const q = questions[i];
			saving = saving.then(() => shell.answerPlan(host.ctx, task.id, { [q.id]: value.answer }, subject))
				.then(() => {
					// Remember what Pair last saw, so a change back to it leaves nothing to send.
					const sent = (host.state.answered ??= {})[round] ??= {};
					if (!(q.id in sent)) sent[q.id] = recorded[i]?.answer ?? null;
					if (sent[q.id] === value.answer) delete sent[q.id];
					if (!Object.keys(sent).length) delete host.state.answered![round];
					recorded[i] = value; redraw();
				})
				.catch((error) => { if (ask.answers[i] === value) ask.answers[i] = recorded[i]; failed(error); });
		};
		const ask: Ask = { kind: "ask", saved: true, title: "the model asks", home: home(), questions: questions.map((q) => ({ label: q.id, question: q.q, options: q.options })),
			tab: at === "review" || open < 0 ? questions.length : open, answers: [...recorded], recorded, save, unsent, done: async () => {
				await saving;
				const current = findTask(shell.load(host.ctx.cwd, subject), task.id)!;
				if (openQuestions(current).length) return;
				const sent = host.state.answered?.[round] ?? {};
				const items = current.questions.filter((q) => q.id in sent && q.answer !== undefined);
				if (!items.length) return;
				const added = items.filter((q) => sent[q.id] === null).length, changed = items.length - added;
				const head = [added ? `Answered ${added} question${added === 1 ? "" : "s"}` : "", changed ? `Changed ${changed} answer${changed === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · ");
				const label = [head, ...items.flatMap((q) => ["", `${q.id} ${q.q}`, `→ ${q.answer}${sent[q.id] === null ? "" : ` (was: ${sent[q.id]})`}`])].join("\n");
				dispatch(`${label}\n\n${changed ? "A changed answer replaces the earlier one. " : ""}Fold these answers into this task's text. Save only what changed and any remaining questions.`, { key: `task:${task.id}`, label: `Task ${task.id} · ${task.name}`, place: "task" }, "plan", { subject, task: task.id, step: "discuss" }, label);
			} };
		askModal(ask);
	}
	async function approve() {
		const item = subjectOf(c());
		if (!item?.open || item.kind !== "plan" || host.state.previewProject) return;
		const plan = shell.load(host.ctx.cwd, item.id), task = findTask(plan, host.state.task ?? "");
		if (!initialOutlineReady(plan) || plan.closed || !task || approved(task)) return;
		if ([shell.runs.serving, ...shell.runs.pending].some((run) => run?.open && run.scope.subject === item.id && run.scope.task === task.id)
			|| shell.queue.items.some((queued) => queued.task === task.id && queued.home.subject === item.id)) throw new Error("Wait for this task's draft to finish, then review it before Accept.");
		if (!task.text.trim() || !task.brief?.trim() || openQuestions(task).length) throw new Error("Save the outline and implementation brief and answer its questions before Accept.");
		await shell.changePlan(host.ctx, (current) => approveTask(current, task.id), item.id);
	}
	return { answer, approve };
}
