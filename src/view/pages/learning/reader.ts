/** One Lesson reader: independent Lessons, compact Steps and reading-text lanes. */
import { Sheet } from "../../components/sheet.ts";
import { gradedQuestionPane } from "../../components/question-pane.ts";
import { checkNotice, savedTryChangesFor } from "../../components/saved-changes.ts";
import { exampleShown } from "../../../core/learning/lesson-model.ts";
import { lessonReadKey } from "../../../core/storage/model.ts";
import { centreHeading, workspaceList, type ListRow } from "../../components/workspace-layout.ts";
import type { Content } from "../../components/task-layout.ts";
import { fitTo, safeText, W, wrap } from "../../theme/paint.ts";
import { paletteFor } from "../../theme/palette.ts";
import type { Ctx, Nav } from "../../shell/state.ts";
import { actualShell } from "../../shell/presentation.ts";
import { cardBody, markdown, spot, type lessonOf } from "./cards.ts";
import { handoffButton } from "./handoff.ts";
import { lessonOverview } from "./overview.ts";
import { readingOf, readingTextKey, stepGlyph, stepKind, stepListKey } from "./steps.ts";

const stepCount = (count: number) => `${count} ${count === 1 ? "step" : "steps"}`;
export function stepsRail(c: Ctx, nav: Nav, folded: boolean) {
	const open = readingOf(c), summary = lessonOverview(open.work, open.task, c.shell.readCards(c.ctx.cwd));
	const rows: ListRow[] = summary.rows.map((row, i) => ({ id: `rail-step:${row.id}`, name: `${i + 1} ${row.title}`,
		status: `${row.taught ? `${stepCount(row.steps)} · ${row.remaining} to do` : "Not taught yet"} · ${row.state}`,  glyph: row.state === "Done" ? "✓" : row.state === "Current" ? "◆" : "○", tone: row.state === "Current" ? "pageAccent" : "dim", current: row.id === open.lesson?.id,
		act() { if (i <= summary.position) nav.lesson(row.id, undefined, summary.native ? { native: true } : undefined); else nav.modal({ kind: "choice", title: "Later lesson", text: "Finish the current lesson and choose Next lesson before opening this one.", options: [["Close", () => {}]] }); } }));
	return workspaceList(c, nav, rows, folded, "Lessons");
}
export const threadTitle = (open: ReturnType<typeof lessonOf>) => open.card ? `Step ${open.card.n} chat` : "Lesson chat";
export function readerContent(c: Ctx, nav: Nav, note: string, readOnly = false): Content {
	const open = readingOf(c), { work, lesson, steps, selected, key, summary } = open;
	const onList = c.s.lesson?.chat ? c.s.lesson.chat === "lesson" : c.s.listFocus, thread = onList || !selected ? open.native ? { lesson: lesson!.id } : { stepId: lesson!.id } : open.native ? { lesson: lesson!.id, stepId: selected.id } : open.legacy.thread;
	const pick = (id: string) => nav.lesson(lesson!.id, id, open.native ? { native: true } : undefined);
	const current = !readOnly && open.index === open.position;
	return { title: "Steps", chat: onList || !selected ? "Lesson chat" : `Step ${steps.indexOf(selected) + 1} chat`, learningThread: thread,
		list: (into, folded) => stepsRail(into, nav, folded), body(left, sheet) {
			const { p, w, s } = left, list = new Sheet(), text = new Sheet(), focused = !s.listFocus && !s.chatFocus && !s.modal;
			const listFocus = focused && !/^(reading-|qopt:|qresult:)/.test(s.sel.learn ?? "");
			list.scrollKey = stepListKey(key); text.scrollKey = readingTextKey(key, selected);
			const counts = `${stepCount(steps.length)} · ${summary?.remaining ?? 0} to do · ${summary?.fresh ?? 0} new`, state = current ? "Current" : "Read-only";
			list.sticky = [centreHeading(left, counts, w, listFocus, W(counts) + W(state) + 4 <= w ? p.fg("dim", state) : "")];
			for (const [i, step] of steps.entries()) {
				const chosen = step === selected, id = `read-step:${step.id}`, lead = chosen ? p.fg(listFocus ? "controlFocus" : "muted", "▌") : " ";
				const check = step.kind === "try" || step.kind === "question", approved = step.saved?.kind === "try" && step.saved.approved, implemented = step.saved?.kind === "try" && step.saved.implemented, shown = step.saved && exampleShown(step.saved);
				const status = implemented ? "Exercise · implemented" : approved ? "Exercise · approved" : shown ? "Example · shown" : `${stepKind[step.kind]}${check ? step.done ? " · done ✓" : " · to do" : ""}`;
				const chip = step.fresh ? `${p.surface(p.fg("text", " new "), 5, paletteFor(c.t).notice)} ` : "";
				const badge = `${chip}${p.fg(check && !step.done && !shown ? "warning" : "dim", status)}`, right = W(badge) + 8 < w ? badge : p.fg("dim", implemented ? "Implemented" : approved ? "Approved" : shown ? "Shown" : stepKind[step.kind]);
				const row = `${fitTo(`${lead}${p.fg("dim", `${i + 1}`)} ${p.fg("muted", stepGlyph[step.kind])} ${safeText(step.title)}`, Math.max(1, w - W(right) - 1))} ${right}`;
				list.add([chosen && p.active ? p.surface(row, w, paletteFor(c.t).focus) : row], id, () => pick(step.id)); list.rects.at(-1)!.current = chosen;
			}
			if (!steps.length) list.add([` ${p.fg("muted", "Not taught yet")}`]);
			if (selected) {
				const check = selected.kind === "try" || selected.kind === "question";
				const approved = selected.saved?.kind === "try" && selected.saved.approved, implemented = selected.saved?.kind === "try" && selected.saved.implemented;
				const watching = !approved && !implemented && selected.saved?.kind === "try" && selected.saved.show, shown = selected.saved && exampleShown(selected.saved);
				const status = implemented ? p.fg("muted", "implemented") : approved ? p.fg("muted", "approved") : !current ? p.fg("dim", "Read-only") : shown ? p.fg("muted", "shown") : check ? p.fg(selected.done ? "success" : "warning", selected.done ? "done ✓" : "to do") : "";
				text.sticky = [centreHeading(left, watching ? "‹› Worked example" : `${stepGlyph[selected.kind]} ${stepKind[selected.kind]}`, w, focused && !listFocus, status), ""];
				text.stickyRects = [{ id: "reading-heading", x: 0, y: 0, w, h: 1, region: "page", act: () => {}, reading: true }];
				if (selected.legacy) cardBody(left, text, selected.legacy, open.legacy.cards, open.legacy.step!, work, nav, readOnly);
				else if (selected.saved) {
					const step = selected.saved;
					if (step.kind === "question") {
						const pane = gradedQuestionPane(left, step.question, w, (id) => nav.lessonChoice?.(id), current, s.lessonSubmission?.question === step.question.id);
						text.take(pane, 0, text.lines.length, w); text.add(pane.lines);
					} else {
						const body = step.kind === "try" && watching ? step.example ?? "No worked example saved yet. If preparation stopped, choose Let me try, then Show me to retry." : step.body;
						if (implemented || approved) text.add([...wrap(p.fg("muted", implemented ? "The model implemented this Exercise. No practice pass was recorded." : "You approved this Exercise without passing a check."), w - 2).map((line) => ` ${line}`), ""]);
						text.add(markdown(body, w - 2).map((line) => ` ${line}`));
						if (step.kind === "try" && !watching) {
							const a = step.check.attempts.at(-1), notice = approved || implemented ? undefined : checkNotice(c, a);
							if (a?.reported) text.add(["", p.fg("muted", "Learner-reported output (not run by Pair):"), ...safeText(a.reported).split("\n").flatMap(line => wrap(p.fg("muted", line), w - 2).map(row => ` ${row}`))]);
							if (notice) text.add(["", ...wrap(p.fg("warning", notice), w - 2).map((line) => ` ${line}`)]);
							else if (!approved && !implemented && a?.state === "checking") text.add(["", p.fg("muted", "Checking your saved changes…")]);
							else if (a?.result && (a.state === "passed" || a.state === "failed")) {
								text.add(["", p.fg(a.state === "passed" ? "success" : "error", a.state === "passed" ? "✓ Check passed" : "✗ Not yet"), ...markdown(a.result.feedback, w - 2)]);
								if (a.state === "failed" && a.result.nextSteps?.length) text.add(["", ...markdown(a.result.nextSteps.map((step) => `- ${step}`).join("\n"), w - 2)]);
							}
						}
					}
					if (selected.at) text.add(["", ...wrap(p.fg("muted", `↗ ${spot(selected.at)}`), w - 2).map((line) => ` ${line}`)]);
					if (step.kind === "try" && !watching && current && !approved && !implemented) {
						const card = work.cards[step.check.card];
						if (card && !card.done && card.baselines) {
							const changes = savedTryChangesFor(c, card, step), output = actualShell(c.shell).tryOutput({ workId: open.path!.workId, contextId: open.path!.contextId, pathId: open.path!.id, revision: open.path!.revision, lesson: lesson!.id, step: step.id, check: step.check.id }, card);
							if (output && !actualShell(c.shell).checking) text.add(wrap(p.fg("muted", "Output attached · learner-reported, not run by Pair."), w - 2).map(line => ` ${line}`));
							if (changes.active) text.add(wrap(p.fg("accent", safeText(changes.hint)), w - 2).map((line) => ` ${line}`));
						}
					}
				}
				if (selected.at) { const unavailable = actualShell(c.shell).editor.unavailable("show"); if (unavailable) text.add(["", ...wrap(p.fg("muted", "Editor preview unavailable. Connect a supporting editor; Enter opens the real file when supported."), w - 2).map((line) => ` ${line}`)]); }
				if (note) text.add(["", ...wrap(p.fg("muted", note), w - 2).map((line) => ` ${line}`)]);
				if (current && open.path && selected.kind === "try") {
					text.tailAction = handoffButton(left, nav, open.path, "step", selected.id);
					text.tailGap = 1;
				}
				text.rects.unshift({ id: "reading-text", x: 0, y: 0, w, h: Math.max(1, text.lines.length), region: "page", reading: true, act: () => {} });
				if (open.path) text.cardDetail = { id: lessonReadKey({ workId: open.path.workId, contextId: open.path.contextId, pathId: open.path.id, lesson: lesson!.id, step: selected.id }), first: 0, rows: Math.max(1, text.lines.length) };
				else if (selected.legacy && !selected.id.startsWith("prose:")) text.cardDetail = { id: selected.id, first: 0, rows: Math.max(1, text.lines.length) };
			} else text.add(wrap(p.fg("muted", note || (current ? "This Lesson has no Steps yet." : "This Lesson has no saved Steps.")), w - 2).map((line) => ` ${line}`));
			sheet.sticky = []; sheet.stickyRects = []; sheet.stepReader = { list, text };
		} };
}
