/** Plan's list, task cards, and the task's text beside its conversation. */
import { approved, changedSinceApproval, findTask, openQuestions, paragraphs, stateOf, workable, type Plan, type Task } from "../core/plan.ts";
import { entries } from "../core/runtime-store.ts";
import { SPIN, W, wave, spread, wrap, safeText, type Status } from "./paint.ts";
import { Sheet, back, cards, chips, section, statusText } from "./shared.ts";
import { isOn, ownsView, planOf, subjectOf, readOnlyPlan, showsItem, type Ctx, type Nav } from "./state.ts";
import { addItem, placeList, redKey } from "./library.ts";
import { pane } from "./conversation.ts";
import { workBusy } from "./work.ts";

/** Approval belongs to the Plan; delivery progress belongs to each independent Work. */
function approvalProgress(c: Ctx, plan: Plan, w: number): string[] {
	const count = plan.tasks.filter((task) => task.done || approved(task)).length;
	const label = c.p.fg("muted", `${count} of ${plan.tasks.length} approved`), meter = c.p.meter(count, plan.tasks.length, 10);
	return (W(label) + 11 <= w - 2 ? [`${label} ${meter}`] : [...wrap(label, w - 2), meter]).map((line) => ` ${line}`);
}
function planNotice(c: Ctx): string[] {
	const item = subjectOf(c)!;
	const notice = !item.open ? "Plan closed" : item.used ? "Read only · plan in use" : !ownsView(c) ? "Preview" : undefined;
	return notice ? wrap(c.p.fg("dim", notice), c.w - 2).map((line) => ` ${line}`) : [];
}

export function taskStatus(c: Ctx, task: Task): Status {
	const own = ownsView(c), run = own ? c.shell.runs.serving ?? c.shell.runs.pending[0] : undefined, queued = own ? c.shell.queue.items.filter((item) => item.task === task.id || item.home.key === `task:${task.id}`).length : 0;
	const drafting = stateOf(task) === "drafting", planning = run?.purpose === "plan";
	if (run?.open && run.scope.task === task.id && (!planning || !run.planWritten.has(task.id))) return {
		glyph: planning ? wave(c.s.frame) : SPIN[c.s.frame % 10], word: `${run.scope.step === "approve" ? "building brief" : drafting ? "drafting" : "working"}${queued ? ` · ⏳ ${queued} queued` : ""}`, tone: "warning" };
	if (drafting && run?.open && planning && run.scope.subject === c.shell.subject && (!run.scope.task || run.scope.task === task.id)) return { glyph: wave(c.s.frame), word: "drafting", tone: "warning" };
	if (queued) return { glyph: "⏳", word: `${queued} queued`, tone: "warning" };
	if (own && c.s.unread.has(`task:${task.id}`)) return { glyph: "●", word: "new reply", tone: "notice" };
	if (task.done || approved(task)) return { glyph: "✓", word: "task approved", tone: "success" };
	const count = openQuestions(task).length;
	if (changedSinceApproval(task)) return { glyph: "○", word: "changed · approve again", tone: "muted" };
	return drafting ? { glyph: "○", word: "waiting for draft", tone: "muted" }
		: { glyph: "○", word: `ready to discuss${count ? ` · ${count} question${count === 1 ? "" : "s"}` : ""}`, tone: "accent" };
}
export function planPage(c: Ctx, nav: Nav): Sheet {
	if (!showsItem(c)) return placeList(c, nav, "plan");
	const { p, s, w, shell, ctx } = c, entry = subjectOf(c)!, plan = planOf(c), sheet = new Sheet(), lw = ownsView(c) && w >= 80 ? w - Math.floor(w * 0.36) - 2 : w, left = { ...c, w: lw };
	const linked = entries(ctx.cwd).filter((item) => item.kind === "work" && item.planId === entry.id);
	const readOnly = readOnlyPlan(c);
	sheet.add([...approvalProgress(c, plan, lw), ...planNotice(left), "",
		...wrap(p.fg("muted", safeText(plan.goal)), lw - 2).map((line) => ` ${line}`), "", section(c, "Tasks", "Enter opens a task")]);
	if (!plan.tasks.length) sheet.add([` ${p.fg("warning", shell.runs.serving?.open ? `${wave(s.frame)} The model is outlining tasks from what you wrote.` : "No tasks yet. Talk about the plan in the prompt.")}`, ""]);
	cards(c, sheet, plan.tasks.map((task) => ({ id: `task:${task.id}`, title: `${task.id}  ${task.name}`, status: taskStatus(c, task), text: task.text,
		act: () => { s.task = task.id; if (s.routes?.plan) s.routes.plan.taskId = task.id; nav.go("task"); } })), lw - 1);
	sheet.add(["", section(left, "Linked work", String(linked.length))]);
	if (!linked.length) sheet.add([` ${p.fg("dim", "No linked work yet.")}`]);
	for (const item of linked) addItem(left, sheet, nav, item, lw, "plan");
	sheet.fixed = new Sheet();
	const busy = workBusy(c) || shell.checking, start = linked.length ? "Start another work item" : "Start work";
	const addTask = () => {
		const origin = shell.subject, generation = shell.generation, owner = shell.entry(ctx.cwd);
		const originBinding = entry.used && owner ? shell.runtime(ctx.cwd).capture({ owner: owner.kind === "work" ? { kind: "work", workId: owner.id } : { kind: "plan", planId: owner.id }, operation: "progress" }) : undefined;
		if (entry.used && plan.closed) ctx.ui.notify("Adding complete tasks will disclose and reopen only this Plan, not any Work or implementation scope.", "info");
		nav.type("Add task", (text) => {
			if (origin !== shell.subject || generation !== shell.generation) throw new Error("The originating session changed while preparing additions. Make a fresh explicit request.");
			if (originBinding) shell.runtime(ctx.cwd).validate(originBinding);
			if (entry.used) shell.dispatch(ctx, `Append only complete, approved additions for this explicit request. Preserve all existing Plan and Work state:\n${text}`, { key: "plan", label: `Plan · ${plan.title}`, place: "plan", subject: entry.id }, "plan", { subject: entry.id, planId: entry.id, step: "append", appendRevision: plan.revision }, `Add task · ${text}`);
			else shell.dispatch(ctx, `Add a task for this request, then draft its text and any open questions:\n${text}`, { key: "plan", label: `Plan · ${plan.title}`, place: "plan" }, "plan", { subject: shell.subject, step: "discuss" }, `Add task · ${text}`);
		});
	};
	const canAdd = !readOnly || entry.used && !!shell.entry(ctx.cwd);
	const more = () => {
		const options: [string, () => unknown][] = [["View plan file", () => nav.work("Show plan file")]];
		// Used-Plan additions retain their separate, explicit reopen disclosure.
		if (plan.closed && canAdd) options.push(["Add task", addTask]);
		if (!plan.closed && !busy) options.push(["Close plan", () => nav.work("Close plan")]);
		if (!linked.length && !busy) options.push(["Delete plan", () => nav.work("Delete plan")]);
		nav.modal({ kind: "choice", title: "Plan actions", text: "", options, keys: { "View plan file": "v", "Add task": "a", "Close plan": "e", "Delete plan": "d" } });
	};
	const labels = [
		...(!busy ? plan.closed ? ["Reopen plan"] : workable(plan) ? [start] : [] : []),
		...(!plan.closed && !entry.used && !ownsView(c) && !busy ? ["Edit plan"] : []),
		...(!plan.closed && canAdd ? ["Add task"] : []),
		"More…", "Back",
	];
	chips(left, sheet.fixed, labels, (label) => label === "Edit plan" ? nav.openItem(entry) : label === "Back" ? nav.back() : label === "More…" ? more() : label === "Add task" ? addTask() : nav.work(label),
		{ keys: { [start]: "s", "Edit plan": "e", "Add task": "a", "Reopen plan": "r", Back: "b", "More…": "m" }, plain: true, focusable: true });
	attachConversation(c, nav, sheet, "plan", lw);
	return sheet;
}
function attachConversation(c: Ctx, nav: Nav, sheet: Sheet, key: string, left: number) {
	if (!ownsView(c)) return;
	if (left < c.w) { sheet.side = pane(c, nav, key, c.w - left); sheet.split = left; }
	else { const body = pane(c, nav, key, c.w), y = sheet.lines.length; sheet.add(["", ...body.lines]); sheet.take(body, 0, y + 1, c.w); }
}
/** A saved or currently waiting model question is the same box, opened by its red number or a click. */
function questionBox(c: Ctx, sheet: Sheet, q: { id: string; q: string }, w: number, key: string | undefined, open: () => void) {
	const id = `q:${q.id}`, lines = wrap(c.p.fg("text", safeText(q.q)), w - 4).map((line) => ` ${line}`);
	sheet.add(c.p.box([` ${key ? `${redKey(c, key)} ` : ""}${c.p.fg("warning", `${q.id} · the model asks`)}`, ...lines], w, lines.length + 3, { tone: isOn(c, id) ? "focus" : "borderMuted" }), id, open);
	if (key) sheet.rects.at(-1)!.key = key;
}
export function taskPage(c: Ctx, nav: Nav): Sheet {
	const { p, s, w, shell, ctx } = c, plan = planOf(c), task = findTask(plan, s.task ?? ""), sheet = new Sheet();
	if (!task) { sheet.add([` ${p.fg("warning", "This task is no longer in the plan.")}`]); back(c, sheet, nav, [], () => {}); return sheet; }
	const lw = ownsView(c) && w >= 80 ? w - Math.floor(w * 0.42) - 2 : w, open = openQuestions(task), readOnly = readOnlyPlan(c) || !!task.done;
	const title = p.fg("text", safeText(task.name)), status = statusText(c, taskStatus(c, task));
	const heading = W(title) + W(status) + 3 <= lw ? [spread(` ${title}`, `${status} `, lw)] : [...wrap(title, lw - 2).map((line) => ` ${line}`), ` ${status}`];
	sheet.sticky = [...approvalProgress(c, plan, lw), ...planNotice({ ...c, w: lw }), "", ...heading, ""];
	const description = `description:${task.id}`, cursor = isOn(c, description) ? p.fg("focus", " ▌") : "  ";
	sheet.add(task.text ? paragraphs(task.text).flatMap((para, i) => [...wrap(p.fg("text", safeText(para)), lw - 3).map((line) => `${task.added?.includes(i) ? p.fg("success", " ▌") : cursor}${line}`), ""])
		: [`${cursor}${p.fg("dim", readOnly ? "No task text saved." : "No text yet: talk about the task in the prompt.")}`, ""], description);
	sheet.rects.at(-1)!.reading = true;
	const preparing = ownsView(c) && [shell.runs.serving, ...shell.runs.pending].some((run) => run?.open && run.scope.subject === subjectOf(c)?.id && run.scope.task === task.id && run.scope.step === "approve");
	const queuedApproval = ownsView(c) && shell.queue.items.some((item) => item.task === task.id && item.approval);
	if (readOnly && task.questions.length) sheet.add([section(c, "Questions & answers"), "",
		...task.questions.flatMap((q) => [...wrap(p.bold(p.fg("text", safeText(`${q.id} · ${q.q}`))), lw - 4).map((line) => `  ${line}`),
			...wrap(p.fg("muted", safeText(q.answer ?? "Not answered")), lw - 4).map((line) => `  ${line}`), ""])]);
	const next = plan.tasks.length > 1 ? ["Next task"] : [];
	const labels = readOnly || plan.closed ? next : approved(task) ? [...next, "Ask"] : [...(preparing || queuedApproval ? [] : open.length ? ["Answer"] : task.text.trim() ? ["Approve"] : []), "Ask", ...next];
	sheet.fixed = new Sheet();
	const references = ([["Research", task.research], ["Implementation brief", task.brief]] as const).filter(([, text]) => text?.trim());
	if (references.length) chips({ ...c, w: lw }, sheet.aboveFooter = new Sheet(), references.map(([title]) => title), (title) => {
		const text = references.find(([label]) => label === title)?.[1];
		if (text) nav.modal({ kind: "choice", title, text, reading: true, options: [["Close", () => {}]], keys: { Close: "esc" } });
	}, { id: "reference", keys: { Research: "r", "Implementation brief": "e" }, plain: true, bordered: true });
	back({ ...c, w: lw }, sheet.fixed, nav, labels, (label) => label === "Answer" ? nav.answer() : label === "Approve" ? nav.approve() : label === "Ask" ? nav.type(`Task ${task.id} · ${task.name}`, (text) => shell.dispatch(ctx, text, { key: `task:${task.id}`, label: `Task ${task.id} · ${task.name}`, place: "task" }, "plan", { subject: shell.subject, task: task.id, step: "discuss" }))
		: (() => { const next = plan.tasks[(plan.tasks.indexOf(task) + 1) % plan.tasks.length]; s.task = next.id; s.sel.task = undefined; delete s.scroll["task:main"]; delete s.scroll["task:side"]; delete s.scroll["task:side:fixed"]; })());
	const chatW = lw < w ? w - lw : w, side = pane(c, nav, `task:${task.id}`, chatW);
	const ask = s.ask?.home.key === `task:${task.id}` ? s.ask : undefined;
	if (!readOnly && (open.length || ask)) {
		const questions = side.fixed = new Sheet();
		questions.add([section(c, "For you", `${open.length + (ask?.questions.length ?? 0)} open`)]);
		let n = 0;
		open.forEach((q) => { const i = ++n; questionBox(c, questions, q, chatW, i < 10 ? String(i) : undefined, () => nav.answer([q.id])); });
		ask?.questions.forEach((q, i) => { const key = ++n; questionBox(c, questions, { id: q.label, q: q.question }, chatW, key < 10 ? String(key) : undefined, () => { ask.tab = i; nav.modal(ask); }); });
	}
	if (ownsView(c) && lw < w) { side.bottom = true; sheet.side = side; sheet.split = lw; }
	else if (ownsView(c)) { const y = sheet.lines.length; sheet.add(["", ...side.lines]); sheet.take(side, 0, y + 1, w); }
	return sheet;
}
