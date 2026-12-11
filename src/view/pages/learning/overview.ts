/** Saved-content summaries for the Task page. Reading and highlighting never write progress. */
import { journeyFor, taught, unfinishedLessonChecks } from "../../../core/learning/lesson.ts";
import { tryNeedsCompletion } from "../../../core/learning/lesson-gate.ts";
import { guidanceVersion } from "../../../core/learning/code.ts";
import { lessonReadKey } from "../../../core/storage/model.ts";
import type { WorkView } from "../../../core/work/presentation.ts";
import { Sheet } from "../../components/sheet.ts";
import { centreHeading, centreFocused } from "../../components/workspace-layout.ts";
import type { Ctx } from "../../shell/state.ts";
import { paletteFor } from "../../theme/palette.ts";
import { fitTo, safeText, spread, W, wrap } from "../../theme/paint.ts";
import { savedCardsOf, markdown } from "./cards.ts";

export type LessonSummary = { id: string; title: string; taught: boolean; state: "Done" | "Current" | "Later"; steps: number; remaining: number; fresh: number; kinds: Record<"read" | "code" | "try" | "question", number> };
export function lessonOverview(work: WorkView, task: string | undefined, read: ReadonlySet<string>) {
	const native = work.lessonPath, legacy = journeyFor(work, task), position = native?.position ?? legacy?.position ?? 0;
	const rows: LessonSummary[] = native ? native.lessons.map((lesson, i) => {
		const kinds = { read: 0, code: 0, try: 0, question: 0 }; for (const step of lesson.steps) kinds[step.kind]++;
		const remaining = unfinishedLessonChecks(lesson, { workId: native.workId, contextId: native.contextId, evidence: work.origin!.record.evidence, cards: work.origin!.record.cards });
		return { id: lesson.id, title: lesson.title, taught: lesson.state === "taught", state: i < position ? "Done" : i === position ? "Current" : "Later", steps: lesson.steps.length, remaining,
			fresh: lesson.steps.filter((step) => !read.has(lessonReadKey({ workId: native.workId, contextId: native.contextId, pathId: native.id, lesson: lesson.id, step: step.id }))).length, kinds };
	}) : (legacy?.steps ?? []).map((lesson, i) => {
		const cards = savedCardsOf(work, lesson), kinds = { read: 0, code: 0, try: 0, question: 0 };
		for (const card of cards) kinds[card.kind === "question" ? "question" : card.kind === "write" ? "try" : card.at ? "code" : "read"]++;
		const guide = lesson.code && work.cards[lesson.code.card], last = lesson.code?.attempts.at(-1);
		const remaining = Number(!!lesson.check && !lesson.check.attempt) + Number(!!lesson.code && !(last?.state === "passed" && guide && !guide.done && last.guidance === guidanceVersion(guide)));
		return { id: lesson.id, title: lesson.title, taught: taught(lesson), state: i < position ? "Done" : i === position ? "Current" : "Later", steps: cards.length, remaining, fresh: cards.filter((card) => !card.id.startsWith("prose:") && !read.has(card.id)).length, kinds };
	});
	const current = rows[position], lesson = native?.lessons[position], step = legacy?.steps[position];
	const pending = lesson?.steps.find(part => part.kind === "try" ? tryNeedsCompletion(part, work.origin!.record.cards[part.check.card]) : part.kind === "question" && !part.question.attempt);
	const exercise = native ? pending?.kind === "try" : !!step?.code && !!current?.remaining;
	const resume = current && { lesson: current.id, step: native ? pending?.id : exercise ? step?.code?.card : step?.check && !step.check.attempt ? step.check.id : undefined,
		label: exercise ? "Open current exercise" : "Continue current lesson" };
	return { native: !!native, saved: !!(native || legacy), position, rows, resume, ended: rows.length > 0 && position === rows.length, totalSteps: rows.reduce((n, row) => n + row.steps, 0) };
}
const stepCount = (count: number) => `${count} ${count === 1 ? "step" : "steps"}`;
export type Overview = ReturnType<typeof lessonOverview>;
export const overviewRow = (overview: Overview, id: string) => `${overview.native ? "llesson" : "lstep"}:${id}`;
export function highlightedLesson(c: Pick<Ctx, "s">, overview: Overview) {
	return overview.rows.find((row) => c.s.sel.learn === overviewRow(overview, row.id)) ?? overview.rows.find((row) => row.id === c.s.stepRow) ?? overview.rows[overview.position] ?? overview.rows.at(-1);
}
export function overviewBody(c: Ctx, sheet: Sheet, overview: Overview, brief: string | undefined, enter: (row: LessonSummary) => void) {
	const { p, w, s } = c, hi = highlightedLesson(c, overview), task = c.shell.selectedTask(c.ctx.cwd);
	const pinned = !!task && overview.rows.length > 0;
	if (brief) {
		sheet.add(markdown(brief, w - 2).map(line => ` ${line}`), "learning-brief");
		Object.assign(sheet.rects.at(-1)!, { reading: true, overflowOnly: !pinned });
		if (!pinned) sheet.add([""]);
	}
	if (!overview.saved) {
		const hint = task ? "You can also write about this task in the prompt." : "Start learning on the page bar, or write about what you want to learn.";
		sheet.add(wrap(p.fg("muted", hint), w - 2).map((line) => ` ${line}`)); return;
	}
	const meter = `${overview.position}/${overview.rows.length} done · ${stepCount(overview.totalSteps)}`, focused = centreFocused(c) && overview.rows.some(row => s.sel.learn === overviewRow(overview, row.id));
	const heading = (width: number) => centreHeading(c, "Lessons", width, focused, width > 11 ? p.fg("muted", fitTo(meter, Math.min(W(meter), width - 11))) : "");
	const list = pinned ? new Sheet() : sheet, palette = paletteFor(c.t);
	if (pinned) sheet.taskLessons = { list, heading };
	else list.add([heading(w), ""]);
	for (const [i, row] of overview.rows.entries()) {
		const id = overviewRow(overview, row.id), selected = row === hi, focused = s.sel.learn === id && !s.chatFocus && !s.listFocus && !s.modal;
		const state = !row.taught ? "Later" : row.state, tone = state === "Done" ? "taskGreen" : state === "Current" ? "pageAccent" : "dim";
		const glyph = state === "Done" ? "✓" : state === "Current" ? "◆" : "○";
		// The last cell belongs to the scrollbar when the pinned list overflows.
		const title = `${p.fg(tone, glyph)} ${i + 1}  ${safeText(row.title)}`, badge = p.fg(tone, state), room = w - (pinned ? 3 : 2);
		const lines = W(title) + W(state) + 2 <= room ? [spread(p.bold(p.fg("text", title)), badge, room)] : [...wrap(p.bold(p.fg("text", title)), room), badge];
		lines.push(...wrap(p.fg("muted", row.taught ? `${stepCount(row.steps)} · ${row.remaining} to do · ${row.fresh} new` : `${stepCount(row.steps)} · Not taught yet`), room));
		if (row.steps) lines.push(...wrap(p.fg("muted", Object.entries(row.kinds).filter(([, count]) => count).map(([kind, count]) => `${count} ${kind === "try" ? "exercise" : kind}`).join(" · ")), room));
		const fill = selected ? palette.focus : pinned && i % 2 === 1 ? palette.list.stripe : undefined;
		list.add(lines.map((line) => {
			const painted = `${focused ? p.fg("controlFocus", "▌") : " "} ${line}`;
			return fill && p.active ? p.surface(painted, w, fill) : fitTo(painted, w);
		}), id, () => { s.stepRow = row.id; enter(row); });
		list.rects.at(-1)!.current = selected;
		if (!pinned && i + 1 < overview.rows.length) list.add([""]);
	}
}
/** Resolve a native entry by stable identity; a goal skips the Task overview. */
export function nativeLessonOf(c: Pick<Ctx, "s" | "shell" | "ctx">) {
	return savedNativeLesson(c.shell.work(c.ctx.cwd), c.shell.selectedTask(c.ctx.cwd)?.id, c.s);
}
export function savedNativeLesson(work: WorkView, task: string | undefined, s: Ctx["s"]) {
	const path = work.lessonPath, goal = !task && !work.origin!.record.planId && !work.origin!.record.outline?.length;
	const place = s.lesson?.task === task ? s.lesson : undefined;
	const id = place?.native ? place.lesson : undefined;
	const index = path ? id ? path.lessons.findIndex((lesson) => lesson.id === id) : goal && !place?.overviewOnly ? Math.min(path.position, path.lessons.length - 1) : -1 : -1;
	const lesson = path && index >= 0 && index <= path.position ? path.lessons[index] : undefined;
	return { work, path, task, goal, lesson, index };
}
