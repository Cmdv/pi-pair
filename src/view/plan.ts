/** Plan's list, task cards, and the task's text beside its conversation. */
import { approved, changedSinceApproval, findTask, modelText, openQuestions, paragraphs, type Task } from "../core/plan.ts";
import { SPIN, spread, wrap, safeText, W, type Status } from "./paint.ts";
import { Sheet, back, cards, chips, section, statusText } from "./shared.ts";
import { isOn, showsItem, type Ctx, type Nav } from "./state.ts";
import { placeList, redKey } from "./library.ts";
import { pane } from "./conversation.ts";

export function taskStatus(c: Ctx, task: Task): Status {
	const run = c.shell.runs.serving ?? c.shell.runs.pending[0], queued = c.shell.queue.items.filter((item) => item.task === task.id || item.home.key === `task:${task.id}`).length;
	if (run?.open && run.scope.task === task.id) return { glyph: SPIN[c.s.frame % 10], word: `${run.scope.step === "approve" ? "building task" : "working"}${queued ? ` · ⏳ ${queued} queued` : ""}`, tone: "warning" };
	if (queued) return { glyph: "⏳", word: `${queued} queued`, tone: "warning" };
	if (c.s.unread.has(`task:${task.id}`)) return { glyph: "●", word: "new reply", tone: "notice" };
	if (task.done) return { glyph: "✓", word: "done", tone: "success" };
	if (approved(task)) return { glyph: "◆", word: "approved · ready to work", tone: "success" };
	const count = openQuestions(task).length;
	return { glyph: "○", word: changedSinceApproval(task) ? "changed · approve again" : count ? `drafting · ${count} question${count === 1 ? "" : "s"}` : "drafting · nothing to answer", tone: "muted" };
}
export function planPage(c: Ctx, nav: Nav): Sheet {
	if (!showsItem(c)) return placeList(c, nav, "plan");
	const { p, s, w, shell, ctx } = c, plan = shell.load(ctx.cwd), sheet = new Sheet(), rw = Math.min(Math.max(26, Math.floor(w * 0.36)), w - 18), lw = w - rw - 2, left = { ...c, w: lw };
	const ready = plan.tasks.filter((task) => task.done || approved(task)).length;
	const heading = ` ${p.fg("muted", "Plans ›")} ${p.grad(plan.title, "text", "accent")}`, progress = `${p.fg("muted", `${ready} of ${plan.tasks.length} ready`)} ${p.meter(ready, plan.tasks.length, 10)}`;
	sheet.add([...(W(heading) + W(progress) + 2 <= lw ? [spread(heading, `${progress} `, lw)] : [heading, ...wrap(progress, lw - 2).map((line) => ` ${line}`)]),
		...wrap(p.fg("muted", safeText(plan.goal)), lw - 2).map((line) => ` ${line}`), "", section(c, "Tasks", "Enter opens a task")]);
	if (!plan.tasks.length) sheet.add([` ${p.fg("warning", shell.runs.serving?.open ? `${SPIN[s.frame % 10]} The model is outlining tasks from what you wrote.` : "No tasks yet. Talk about the plan in the prompt.")}`, ""]);
	cards(c, sheet, plan.tasks.map((task) => ({ id: `task:${task.id}`, title: `${task.id}  ${task.name}`, status: taskStatus(c, task), text: task.text,
		act: () => { s.task = task.id; nav.go("task"); } })), lw - 1);
	sheet.add([""]);
	const actions: Record<string, string> = { Close: "Close plan", Reopen: "Reopen plan", Delete: "Delete plan", "Show file": "Show plan file" };
	chips(left, sheet, [...(plan.closed ? [] : ["Add task", "Start work"]), plan.closed ? "Reopen" : "Close", "Delete", "Show file"], (label) => label === "Add task" ? nav.type("Add task", (text) => {
		shell.dispatch(ctx, `Add a task for this request, then draft its text and any open questions:\n${text}`, { key: "plan", label: `Plan · ${plan.title}`, place: "plan" }, "plan", { subject: shell.subject, step: "discuss" }, `Add task · ${text}`);
	}) : nav.work(actions[label] ?? label));
	sheet.side = pane(c, nav, "plan", rw); sheet.split = lw;
	return sheet;
}
/** A saved or currently waiting model question is the same box, opened by its red number or a click. */
function questionBox(c: Ctx, sheet: Sheet, q: { id: string; q: string }, w: number, key: string | undefined, open: () => void) {
	const id = `q:${q.id}`, lines = wrap(c.p.fg("text", safeText(q.q)), w - 4).map((line) => ` ${line}`);
	sheet.add(c.p.box([` ${key ? `${redKey(c, key)} ` : ""}${c.p.fg("warning", `${q.id} · the model asks`)}`, ...lines], w, lines.length + 3, { tone: isOn(c, id) ? "accent" : "borderMuted" }), id, open);
	if (key) sheet.rects.at(-1)!.key = key;
}
export function taskPage(c: Ctx, nav: Nav): Sheet {
	const { p, s, w, shell, ctx } = c, plan = shell.load(ctx.cwd), task = findTask(plan, s.task ?? ""), sheet = new Sheet();
	if (!task) { sheet.add([` ${p.fg("warning", "This task is no longer in the plan.")}`]); back(c, sheet, nav, [], () => {}); return sheet; }
	const rw = Math.min(Math.max(26, Math.floor(w * 0.42)), w - 18), lw = w - rw - 2, open = openQuestions(task);
	sheet.add([spread(` ${p.fg("muted", `${safeText(plan.title)} ›`)} ${p.grad(`${task.id}  ${task.name}`, "text", "accent")}`, `${statusText(c, taskStatus(c, task))} `, lw), "",
		...paragraphs(task.text).flatMap((para, i) => [...wrap(p.fg("text", safeText(para)), lw - 3).map((line) => `${task.added?.includes(i) ? p.fg("success", " ▌") : "  "}${line}`), ""])]);
	if (!task.text) sheet.add([` ${p.fg("dim", "No text yet: talk about the task in the prompt.")}`, ""]);
	const preparing = [shell.runs.serving, ...shell.runs.pending].some((run) => run?.open && run.scope.task === task.id && run.scope.step === "approve");
	const queuedApproval = shell.queue.items.some((item) => item.task === task.id && item.approval);
	if (preparing || queuedApproval) {
		const pos = s.frame % 14, at = pos < 7 ? pos : 14 - pos;
		sheet.add([section(c, "For the model", `${preparing ? SPIN[s.frame % 10] : "⏳"} ${preparing ? "building" : "queued"}`),
			...wrap(p.fg("muted", "Building the rest of this task from your answers, research and conversation."), lw - 4).map((line) => `   ${line}`),
			...(preparing ? [`   ${p.fg("borderMuted", "─".repeat(at))}${p.grad("━━━", "accent", "success")}${p.fg("borderMuted", "─".repeat(7 - at))}`] : []), ""]);
	} else if (modelText(task)) {
		const id = `brief:${task.id}`, expanded = s.open.has(id);
		sheet.add([` ${p.fg(isOn(c, id) ? "accent" : "muted", expanded ? "▾" : "▸")} ${p.bold(p.fg("accent", "For the model"))} ${p.fg("dim", "⇥ research & implementation")}`,
			...(expanded ? wrap(p.fg("muted", safeText(modelText(task))), lw - 4).map((line) => `   ${line}`) : []), ""], id, undefined, () => nav.toggle(id));
	}
	const labels = plan.closed ? ["Next task"] : [...(approved(task) || preparing || queuedApproval ? [] : open.length ? ["Answer"] : ["Approve"]), "Ask", "Next task"];
	back({ ...c, w: lw }, sheet, nav, labels, (label) => label === "Answer" ? nav.answer() : label === "Approve" ? nav.approve() : label === "Ask" ? nav.type(`Task ${task.id} · ${task.name}`, (text) => shell.dispatch(ctx, text, { key: `task:${task.id}`, label: `Task ${task.id} · ${task.name}`, place: "task" }, "plan", { subject: shell.subject, task: task.id, step: "discuss" }))
		: (() => { const next = plan.tasks[(plan.tasks.indexOf(task) + 1) % plan.tasks.length]; s.task = next.id; s.sel.task = undefined; delete s.scroll["task:main"]; delete s.scroll["task:side"]; })());
	const side = pane(c, nav, `task:${task.id}`, rw);
	const ask = s.ask?.home.key === `task:${task.id}` ? s.ask : undefined;
	if (open.length || ask) side.add(["", section(c, "For you", `${open.length + (ask?.questions.length ?? 0)} open`)]);
	let n = 0;
	open.forEach((q) => { const i = ++n; questionBox(c, side, q, rw, i < 10 ? String(i) : undefined, () => nav.answer([q.id])); });
	ask?.questions.forEach((q, i) => { const key = ++n; questionBox(c, side, { id: q.label, q: q.question }, rw, key < 10 ? String(key) : undefined, () => { ask.tab = i; nav.modal(ask); }); });
	side.bottom = true; sheet.side = side; sheet.split = lw;
	return sheet;
}
