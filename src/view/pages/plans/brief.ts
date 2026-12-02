/** The Plan task's brief controls and read-only Markdown reader. No model request or owner change. */
import { getMarkdownTheme } from "@earendil-works/pi-coding-agent";
import { Key, Markdown, matchesKey } from "@earendil-works/pi-tui";
import { approved, findTask, initialOutlineReady, openQuestions, paragraphs, type Plan, type Task } from "../../../core/plans/plan.ts";
import { planActivity } from "../../conversation/activity.ts";
import { chips, Sheet } from "../../components/sheet.ts";
import { dialogRow } from "../../components/dialog.ts";
import { modalBox } from "../../components/modal-frame.ts";
import { planOf, subjectOf, type Ctx, type Modal, type Nav } from "../../shell/state.ts";
import { scrollTo } from "../../shell/navigation.ts";
import { safeText, SPIN, W, wrap } from "../../theme/paint.ts";

type BriefReader = Extract<Modal, { kind: "plan-brief" }>;
/** Recomputed for both the displayed controls and a deliberate Accept, never used as write authority. */
export function planReview(c: Ctx, plan: Plan, task: Task) {
	const item = subjectOf(c), runs = [c.shell.runs.serving, ...c.shell.runs.pending];
	const forTask = (run: (typeof runs)[number]) => run?.open && run.scope.subject === item?.id && (run.scope.task === task.id || run.scope.step === "outline" && !initialOutlineReady(plan));
	const writing = !!forTask(c.shell.runs.serving), busy = runs.some(forTask) || c.shell.queue.items.some((queued) => queued.home.subject === item?.id && queued.task === task.id);
	const brief = !!task.brief?.trim(), failed = !brief && !busy && !!planActivity(c).error;
	const open = openQuestions(task).length, pending = Object.keys(task.pendingAnswers ?? {}).length;
	const reason = c.s.previewProject ? "after switching to this Plan's project" : !item?.open || plan.closed ? "once the Plan is reopened"
		: !initialOutlineReady(plan) || !task.text.trim() ? "once the task is drafted" : busy ? "once the brief is written"
		: failed ? "once Try again saves the brief" : open ? `once ${open} question${open === 1 ? " is" : "s are"} answered and submitted`
		: pending ? `once you submit ${pending} answer${pending === 1 ? "" : "s"}` : !brief ? "once the brief is written" : undefined;
	return { writing, busy, brief, failed, reason, canView: brief || writing };
}
function sections(text: string): number {
	return (text.match(/^#{1,6}\s+\S|^\*\*[^*\n]+(?:\*\*:|:\*\*)/gm) ?? []).length || paragraphs(text).length;
}
export function briefBlock(c: Ctx, nav: Nav, sheet: Sheet, plan: Plan, task: Task): void {
	const { p, w } = c, state = planReview(c, plan, task), accepted = approved(task);
	const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`, label = (text: string) => p.bold(p.fg("muted", text));
	const research = `   ${label("Research")}${p.fg("dim", ` · ${count(paragraphs(task.research ?? "").length, "note")}`)}`;
	const summary = `${label("Brief")}${state.writing ? `${p.fg("dim", ` · being written ${SPIN[c.s.frame % SPIN.length]}`)}${research}` : state.busy ? p.fg("dim", " · queued for drafting")
		: state.brief ? `${p.fg("dim", ` · ${count(sections(task.brief!), "section")}`)}${research}`
		: state.failed ? p.fg("error", " · not saved. Try again (t) writes it again.") : p.fg("dim", " · not written yet; the model writes it when drafting")}`;
	sheet.add(wrap(summary, Math.max(1, w - 2)).map((line) => ` ${line}`));
	const controls = new Sheet();
	chips(c, controls, ["View brief", ...(accepted ? [] : ["Accept"])], (label) => label === "Accept" ? nav.approve()
		: nav.modal({ kind: "plan-brief", planId: subjectOf(c)!.id, taskId: task.id, tab: 0 }),
		{ id: "task-brief", keys: { "View brief": "v", Accept: "a" }, disabled: [...(!state.canView ? ["View brief"] : []), ...(state.reason ? ["Accept"] : [])], focusable: true });
	const note = accepted ? `${p.bold(p.fg("success", "✓"))} ${p.fg("muted", "Accepted")}` : state.reason ? p.italic(p.fg("dim", state.reason)) : "";
	if (note) {
		const last = controls.lines.length - 1, line = controls.lines[last] ?? " ", room = w - W(line) - 2;
		if (W(note) <= room) controls.lines[last] = `${line}  ${note}`;
		else controls.add(wrap(note, Math.max(1, w - 2)).map((row) => ` ${row}`));
	}
	sheet.take(controls, 0, sheet.lines.length, w); sheet.add(controls.lines);
}
const readers = new WeakMap<BriefReader, { theme: Ctx["t"]; colors: Ctx["t"]["colors"]; texts: string[]; bodies: Markdown[] }>();
export function briefCard(c: Ctx, m: BriefReader, width: number): Sheet {
	const { p } = c, sheet = new Sheet(), item = subjectOf(c);
	const plan = item?.kind === "plan" && item.id === m.planId ? planOf(c) : undefined, task = plan && findTask(plan, m.taskId);
	const texts = task ? [task.brief?.trim() || "No brief saved yet.", task.research?.trim() || "No research notes saved yet."] : ["This task is no longer available.", "This task is no longer available."];
	let entry = readers.get(m);
	if (!entry || entry.theme !== c.t || entry.colors !== c.t.colors || entry.texts.some((text, i) => text !== texts[i])) {
		entry = { theme: c.t, colors: c.t.colors, texts, bodies: texts.map(text => new Markdown(safeText(text), 0, 0, getMarkdownTheme())) }; readers.set(m, entry);
	}
	const articles = entry.bodies.map(body => body.render(Math.max(1, width - 4)));
	sheet.add(articles[m.tab].map((line) => ` ${line}`));
	const notice = task && plan && planReview(c, plan, task).writing
		? [...wrap(p.fg("muted", "The model is still writing this brief; it may change."), Math.max(1, width - 4)).map((line) => ` ${line}`), ""] : [];
	// Both tabs reserve the tallest article plus its pinned context from the first render.
	sheet.minBodyRows = Math.max(articles[0].length + notice.length, articles[1].length) - (m.tab ? 0 : notice.length);
	const tabs = ["Brief", "Research"].map((label, i) => i === m.tab ? p.bold(p.fg("text", label)) : p.fg("muted", label));
	sheet.sticky = [` ${tabs.join("   ")}`, ""];
	let x = 1;
	for (const [i, label] of ["Brief", "Research"].entries()) {
		sheet.stickyRects.push({ id: `brief-tab:${i}`, x, y: 0, w: label.length, h: 1, region: "modal", act: () => briefTab(c, m, i as 0 | 1) }); x += label.length + 3;
	}
	if (!m.tab) sheet.sticky.push(...notice);
	sheet.fixed = dialogRow(c, ["Close"], 0, width - 2);
	return modalBox(p, sheet, width, { title: ` ${p.bold(p.fg("pageHeading", safeText(`Task ${m.taskId} · ${task?.name ?? "Brief"}`)))} ` });
}
function briefTab(c: Ctx, m: BriefReader, tab: 0 | 1) {
	if (m.tab === tab) return;
	m.tab = tab; c.s.scroll.modal = 0; c.s.reveal = false;
}
export function briefKey(c: Ctx, m: BriefReader, data: string, close: () => void): void {
	if (matchesKey(data, Key.escape) || matchesKey(data, Key.enter)) return close();
	if (matchesKey(data, Key.left) || matchesKey(data, Key.right)) return briefTab(c, m, matchesKey(data, Key.left) ? 0 : 1);
	if (matchesKey(data, Key.home) || matchesKey(data, Key.end)) return scrollTo(c, "modal", matchesKey(data, Key.home) ? 0 : c.s.scroll["modal:end"] ?? 0);
	if (matchesKey(data, Key.up) || matchesKey(data, Key.down) || matchesKey(data, Key.pageUp) || matchesKey(data, Key.pageDown)) {
		const up = matchesKey(data, Key.up) || matchesKey(data, Key.pageUp), page = matchesKey(data, Key.pageUp) || matchesKey(data, Key.pageDown);
		scrollTo(c, "modal", (c.s.scroll.modal ?? 0) + (up ? -1 : 1) * (page ? Math.max(1, (c.s.scroll["modal:rows"] ?? 1) - 1) : 1));
	}
}
