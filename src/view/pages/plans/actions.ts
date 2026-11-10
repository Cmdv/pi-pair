/** Plan question and approval interactions, separate from overlay input and layout. */
import { answerQuestions, findTask, openQuestions } from "../../../core/plans/plan.ts";
import { ownsView, type Ask } from "../../shell/state.ts";
import type { PageActionHost } from "../../shell/action-host.ts";

export function createPlanActions(host: PageActionHost) {
	const { shell, c, home, dispatch, askModal, redraw, failed } = host;
	async function answer(ids?: string[]) {
		if (!ownsView(c()) || !host.state.task || !shell.subject || shell.entry(host.ctx.cwd)?.kind !== "plan") return;
		const subject = shell.subject, task = findTask(shell.load(host.ctx.cwd), host.state.task)!;
		if (task.done) return;
		const questions = openQuestions(task).filter((q) => !ids || ids.includes(q.id)), round = `${subject}:${task.id}`;
		if (!questions.length) return;
		// Each pick is saved at once, in order; stopping keeps them. Nothing goes to Pair until the task has no open question left.
		let saving: Promise<unknown> = Promise.resolve();
		const save = (i: number, value: { answer: string }) => {
			const q = questions[i];
			saving = saving.then(() => shell.changePlan(host.ctx, (plan) => answerQuestions(plan, task.id, { [q.id]: value.answer }), subject))
				.then(() => { (host.state.answered ??= {})[round] = [...new Set([...(host.state.answered[round] ?? []), q.id])]; redraw(); })
				.catch((error) => { if (ask.answers[i] === value) ask.answers[i] = null; failed(error); });
		};
		const ask: Ask = { kind: "ask", title: "the model asks", home: home(), questions: questions.map((q) => ({ label: q.id, question: q.q, options: q.options })), tab: 0, answers: questions.map(() => null), save, done: async () => {
			await saving;
			const current = findTask(shell.load(host.ctx.cwd, subject), task.id)!;
			if (openQuestions(current).length) return;
			const done = new Set([...host.state.answered?.[round] ?? [], ...questions.map((q) => q.id)]); delete host.state.answered?.[round];
			const record = current.questions.filter((q) => done.has(q.id) && q.answer !== undefined);
			const label = [`Answered ${record.length} question${record.length === 1 ? "" : "s"}`, ...record.flatMap((q) => ["", `${q.id} ${q.q}`, `→ ${q.answer}`])].join("\n");
			dispatch(`${label}\n\nFold these answers into this task's text. Save only what changed and any remaining questions.`, { key: `task:${task.id}`, label: `Task ${task.id} · ${task.name}`, place: "task" }, "plan", { subject, task: task.id, step: "discuss" }, label);
		} };
		askModal(ask);
	}
	function approve() {
		if (!ownsView(c()) || shell.entry(host.ctx.cwd)?.kind !== "plan") return;
		const task = findTask(shell.load(host.ctx.cwd), host.state.task ?? "");
		if (task?.done) return;
		if (!task || openQuestions(task).length || !task.text.trim()) throw new Error("Draft the task and answer its questions before approving it.");
		host.state.open.delete(`brief:${task.id}`);
		dispatch("The user approved the task's text. Build its implementation brief from the recorded answers, saved research and conversation; preserve useful findings so implementation does not repeat the research.", home(), "plan", { subject: shell.subject, task: task.id, step: "approve", approvalRevision: shell.load(host.ctx.cwd).revision }, "Approved · write the brief");
	}
	return { answer, approve };
}
