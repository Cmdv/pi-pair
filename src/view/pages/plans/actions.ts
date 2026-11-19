/** Plan question and approval interactions, separate from overlay input and layout. */
import { answerQuestions, approved, approveTask, findTask, initialOutlineReady, openQuestions } from "../../../core/plans/plan.ts";
import { ownsView, type Ask } from "../../shell/state.ts";
import type { PageActionHost } from "../../shell/action-host.ts";

export function createPlanActions(host: PageActionHost) {
	const { shell, c, home, dispatch, askModal, redraw, failed } = host;
	async function answer(ids?: string[]) {
		if (!ownsView(c()) || !host.state.task || !shell.subject || shell.entry(host.ctx.cwd)?.kind !== "plan") return;
		const subject = shell.subject, plan = shell.load(host.ctx.cwd), task = findTask(plan, host.state.task)!;
		if (!initialOutlineReady(plan) || task.done) return;
		const questions = task.questions.filter((q) => q.answer !== undefined || !ids || ids.includes(q.id));
		const pending = questions.filter((q) => q.answer === undefined), round = `${subject}:${task.id}`;
		if (!pending.length) return;
		// Each pick is saved at once, in order; previously recorded answers stay visible for review.
		let saving: Promise<unknown> = Promise.resolve();
		const recorded = questions.map((q) => q.answer === undefined ? null : { answer: q.answer, typed: false });
		const save = (i: number, value: { answer: string }) => {
			const q = questions[i];
			saving = saving.then(() => shell.changePlan(host.ctx, (plan) => answerQuestions(plan, task.id, { [q.id]: value.answer }), subject))
				.then(() => { recorded[i] = { answer: value.answer, typed: false }; (host.state.answered ??= {})[round] = [...new Set([...(host.state.answered[round] ?? []), q.id])]; redraw(); })
				.catch((error) => { if (ask.answers[i] === value) ask.answers[i] = null; failed(error); });
		};
		const ask: Ask = { kind: "ask", saved: true, title: "the model asks", home: home(), questions: questions.map((q) => ({ label: q.id, question: q.q, options: q.options })), tab: questions.findIndex((q) => q.answer === undefined), answers: [...recorded], recorded, save, done: async () => {
			await saving;
			const current = findTask(shell.load(host.ctx.cwd, subject), task.id)!;
			if (openQuestions(current).length) return;
			const done = new Set([...host.state.answered?.[round] ?? [], ...pending.map((q) => q.id)]); delete host.state.answered?.[round];
			const record = current.questions.filter((q) => done.has(q.id) && q.answer !== undefined);
			const label = [`Answered ${record.length} question${record.length === 1 ? "" : "s"}`, ...record.flatMap((q) => ["", `${q.id} ${q.q}`, `→ ${q.answer}`])].join("\n");
			dispatch(`${label}\n\nFold these answers into this task's text. Save only what changed and any remaining questions.`, { key: `task:${task.id}`, label: `Task ${task.id} · ${task.name}`, place: "task" }, "plan", { subject, task: task.id, step: "discuss" }, label);
		} };
		askModal(ask);
	}
	async function approve() {
		if (!ownsView(c()) || shell.entry(host.ctx.cwd)?.kind !== "plan") return;
		const plan = shell.load(host.ctx.cwd), task = findTask(plan, host.state.task ?? "");
		if (!initialOutlineReady(plan) || plan.closed || task?.done || !task || approved(task)) return;
		if ([shell.runs.serving, ...shell.runs.pending].some((run) => run?.open && run.scope.subject === shell.subject && run.scope.task === task.id)
			|| shell.queue.items.some((item) => item.task === task.id)) throw new Error("Wait for this task's draft to finish, then review it before Accept.");
		if (!task.text.trim() || !task.brief?.trim() || openQuestions(task).length) throw new Error("Save the outline and implementation brief and answer its questions before Accept.");
		await shell.changePlan(host.ctx, (current) => approveTask(current, task.id));
	}
	return { answer, approve };
}
