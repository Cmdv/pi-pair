/** One Lesson reader: independent Lessons, compact Steps and reading-text lanes. */
import { Sheet } from "../../components/sheet.ts";
import { gradedQuestionPane } from "../../components/question-pane.ts";
import { savedChangesFor } from "../../components/saved-changes.ts";
import { lessonReadKey } from "../../../core/storage/model.ts";
import { centreHeading, workspaceList, type ListRow } from "../../components/workspace-layout.ts";
import type { Content } from "../../components/task-layout.ts";
import { fitTo, safeText, W, wrap } from "../../theme/paint.ts";
import { paletteFor } from "../../theme/palette.ts";
import type { Ctx, Nav } from "../../shell/state.ts";
import { actualShell } from "../../shell/presentation.ts";
import { cardBody, markdown, spot, type lessonOf } from "./cards.ts";
import { lessonOverview } from "./overview.ts";
import { readingOf, stepGlyph, stepKind, stepListKey, stepTextKey } from "./steps.ts";

const stepCount = (count: number) => `${count} ${count === 1 ? "step" : "steps"}`;
export function stepsRail(c: Ctx, nav: Nav, _open: ReturnType<typeof lessonOf>, folded: boolean) {
	const open = readingOf(c), summary = lessonOverview(open.work, open.task, c.shell.readCards(c.ctx.cwd));
	const rows: ListRow[] = summary.rows.map((row, i) => ({ id: `rail-step:${row.id}`, name: `${i + 1} ${row.title}`,
		status: `${row.taught ? `${stepCount(row.steps)} · ${row.remaining} to do` : "Not taught yet"} · ${row.state}`,  glyph: row.state === "Done" ? "✓" : row.state === "Current" ? "◆" : "○", tone: row.state === "Current" ? "pageAccent" : "dim", current: row.id === open.lesson?.id,
		act() { if (i <= summary.position) nav.lesson(row.id, undefined, summary.native ? { native: true } : undefined); else nav.modal({ kind: "choice", title: "Later lesson", text: "Finish the current lesson and choose Next lesson before opening this one.", options: [["Close", () => {}]] }); } }));
	return workspaceList(c, nav, rows, folded, "Lessons");
}
export const threadTitle = (open: ReturnType<typeof lessonOf>) => open.card ? `Step ${open.card.n} chat` : "Lesson chat";
export function readerContent(c: Ctx, nav: Nav, _legacy: ReturnType<typeof lessonOf>, note: string): Content {
	const open = readingOf(c), { work, lesson, steps, selected, key, summary } = open;
	const onList = c.s.lesson?.chat ? c.s.lesson.chat === "lesson" : c.s.listFocus, thread = onList || !selected ? open.native ? { lesson: lesson!.id } : { stepId: lesson!.id } : open.native ? { lesson: lesson!.id, stepId: selected.id } : open.legacy.thread;
	const pick = (id: string) => nav.lesson(lesson!.id, id, open.native ? { native: true } : undefined);
	const remaining = summary?.remaining ?? 0, current = open.index === open.position, taught = !!steps.length;
	const preparing = open.path?.approach === "checked" && !steps.some((step) => step.kind === "try" || step.kind === "question");
	const activity = { title: "Activity", text: `${current ? !taught ? "Not taught yet" : preparing ? "Preparing this Lesson" : remaining ? "Waiting for you" : "Ready for Next lesson" : "Browsing saved teaching"} · Lesson ${open.index + 1}: ${lesson!.title}`,
		nextSteps: [!current ? "Checks here are read-only; browsing never advances." : !taught ? "Choose Write lesson to prepare its Steps." : preparing ? "Choose Write lesson to prepare a Try or Question before Next." : remaining ? `${remaining} try or question steps still to do before Next lesson.` : "Choose Next lesson when you are ready. Task and Work completion stay separate."] };
	return { title: "Steps", activity, chat: onList || !selected ? "Lesson chat" : `Step ${steps.indexOf(selected) + 1} chat`, learningThread: thread,
		list: (into, folded) => stepsRail(into, nav, open.legacy, folded), body(left, sheet) {
			const { p, w, s } = left, list = new Sheet(), text = new Sheet(), focused = !s.listFocus && !s.chatFocus && !s.modal;
			const listFocus = focused && !/^(reading-|qopt:|qresult:)/.test(s.sel.learn ?? "");
			list.scrollKey = stepListKey(key); text.scrollKey = selected ? stepTextKey(key, selected.id) : `${stepTextKey(key, "empty")}`;
			const counts = `${stepCount(steps.length)} · ${summary?.remaining ?? 0} to do · ${summary?.fresh ?? 0} new`, state = open.index < open.position ? "Done" : "Current";
			list.sticky = [centreHeading(left, counts, w, listFocus, W(counts) + W(state) + 4 <= w ? p.fg("dim", state) : "")];
			for (const [i, step] of steps.entries()) {
				const chosen = step === selected, id = `read-step:${step.id}`, lead = chosen ? p.fg(listFocus ? "controlFocus" : "muted", "▌") : " ";
				const check = step.kind === "try" || step.kind === "question", status = `${stepKind[step.kind]}${check ? step.done ? " · done ✓" : " · to do" : ""}`;
				const chip = step.fresh ? `${p.surface(p.fg("text", " new "), 5, paletteFor(c.t).notice)} ` : "";
				const badge = `${chip}${p.fg(check && !step.done ? "warning" : "dim", status)}`, right = W(badge) + 8 < w ? badge : p.fg("dim", stepKind[step.kind]);
				const row = `${fitTo(`${lead}${p.fg("dim", `${i + 1}`)} ${p.fg("muted", stepGlyph[step.kind])} ${safeText(step.title)}`, Math.max(1, w - W(right) - 1))} ${right}`;
				list.add([chosen && p.active ? p.surface(row, w, paletteFor(c.t).focus) : row], id, () => pick(step.id)); list.rects.at(-1)!.current = chosen;
			}
			if (!steps.length) list.add([` ${p.fg("muted", "Not taught yet")}`]);
			if (selected) {
				const check = selected.kind === "try" || selected.kind === "question";
				text.sticky = [centreHeading(left, `${stepGlyph[selected.kind]} ${stepKind[selected.kind]}`, w, focused && !listFocus, check ? p.fg(selected.done ? "success" : "warning", selected.done ? "done ✓" : "to do") : ""), ""];
				text.stickyRects = [{ id: "reading-heading", x: 0, y: 0, w, h: 1, region: "page", act: () => {}, reading: true }];
				if (selected.legacy) cardBody(left, text, selected.legacy, open.legacy.cards, open.legacy.step!, work, work.settings.driver === "model", nav);
				else if (selected.saved) {
					const step = selected.saved;
					if (step.kind === "question") {
						const pane = gradedQuestionPane(left, step.question, w, (id) => nav.lessonChoice?.(id), current, s.lessonSubmission?.question === step.question.id);
						text.take(pane, 0, text.lines.length, w); text.add(pane.lines);
					} else {
						text.add(markdown(step.body, w - 2).map((line) => ` ${line}`));
						if (step.kind === "try") {
							const a = step.check.attempts.at(-1), card = work.cards[step.check.card];
							if (a?.state === "checking") text.add(["", p.fg("muted", "Checking your saved changes…")]);
							else if (a?.result && a.state !== "cancelled") {
								text.add(["", p.fg(a.state === "passed" ? "success" : "error", a.state === "passed" ? "✓ Check passed" : "✗ Not yet"), ...markdown(a.result.feedback, w - 2)]);
								if (a.state === "failed" && a.result.nextSteps?.length) text.add(["", ...markdown(a.result.nextSteps.map((step) => `- ${step}`).join("\n"), w - 2)]);
							}
							if (current && card && !card.done && card.baselines) {
								const changes = savedChangesFor(c, card, step.check.attempts, step.id);
								text.add(["", ...wrap(p.fg(changes.active ? "accent" : "muted", safeText(changes.hint)), w - 2).map((line) => ` ${line}`)]);
							}
						}
					}
					if (selected.at) text.add(["", ` ${p.fg("muted", `↗ ${spot(selected.at)} · Enter opens the real file`)}`]);
				}
				if (selected.at) { const unavailable = actualShell(c.shell).editor.unavailable("show"); if (unavailable) text.add(["", ...wrap(p.fg("muted", "Editor preview unavailable. Connect a supporting editor; Enter opens the real file when supported."), w - 2).map((line) => ` ${line}`)]); }
				if (note) text.add(["", ...wrap(p.fg("muted", note), w - 2).map((line) => ` ${line}`)]);
				text.rects.unshift({ id: "reading-text", x: 0, y: 0, w, h: Math.max(1, text.lines.length), region: "page", reading: true, act: () => {} });
				if (open.path) text.cardDetail = { id: lessonReadKey({ workId: open.path.workId, contextId: open.path.contextId, pathId: open.path.id, lesson: lesson!.id, step: selected.id }), first: 0, rows: Math.max(1, text.lines.length) };
				else if (selected.legacy && !selected.id.startsWith("prose:")) text.cardDetail = { id: selected.id, first: 0, rows: Math.max(1, text.lines.length) };
			}
			sheet.sticky = []; sheet.stickyRects = []; sheet.stepReader = { list, text };
		} };
}
