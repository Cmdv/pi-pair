/** Work's tasks/cards, selected task and task-specific side panel share one geometry. */
import { fitTo, safeText, W, wrap } from "../theme/paint.ts";
import { mountActivity } from "../conversation/activity.ts";
import { Sheet, chips } from "./sheet.ts";
import { actionLabel } from "./action-labels.ts";
import { conversation, type ChatNotes } from "../conversation/conversation.ts";
import { intervalPanel } from "../pages/work/changes.ts";
import { hasTaskWorkflow, subjectOf, type Ctx, type Nav, type Rect, type TalkPanel } from "../shell/state.ts";
import { presentedRecord } from "../shell/presentation.ts";
import { taskCompleted } from "../../core/work/status.ts";
import { isLabel, stateMark } from "./status.ts";
import { workspaceColumns, workspaceList, wideTalkLeft, foldedPanel, laneHeading, centreHeading, centreFocused, shortTaskName, type ListRow } from "./workspace-layout.ts";

export type Step = { title: string; lines: string[]; nextSteps?: readonly string[]; chatNote?: string; handback?: string; hideStatus?: boolean; labels: string[]; disabled?: string[]; ready?: string; reasons?: Record<string, string | undefined>; keys?: Record<string, string>; act: (label: string) => void };
export type Actions = { labels: string[]; reserve?: string[]; disabled?: string[]; keys?: Record<string, string>; act: (label: string) => void };
export type Mode = "work" | "learn";
export const WIDE = 96;
export type Thread = string | null | readonly string[];
/** A Cards reader: the chosen card's place among the collection's numbered titles, and that card's own chat. */
export type Reader = { at: number; total: number; pick: (index: number) => void; chat: { title: string; card: string; label: string } };
export type Content = { title?: string; sub?: string; meter?: string; headingFocused?: boolean; body: (left: Ctx, sheet: Sheet) => void; card?: string | null; learningThread?: ChatNotes["thread"]; chat?: string; listed?: boolean; list?: (into: Ctx, folded: boolean) => Sheet; reader?: Reader };
export const panels = (c: Pick<Ctx, "s" | "w">, talk = c.s.learnChat ?? true) => {
	const cols = workspaceColumns(c, true, talk, c.s.foldCards);
	return { list: cols.list, card: true, talk: cols.side, listW: cols.listW, talkW: cols.sideW };
};
/** The right panel's heading; it is the focused lane while its conversation or Interval list has the keys. */
export function talkToggle(c: Ctx, nav: Nav, width: number, unread: boolean, title = "Chat", leadRule = false): { line: string; rect: Rect } {
	const focused = !c.s.modal && !c.s.listFocus && (c.s.chatFocus === "side" || !!c.s.inPanel);
	const lead = leadRule ? `${focused ? c.p.fg("border", "━━") : c.p.fg("borderMuted", "──")} ` : "";
	return { line: lead + laneHeading(c, title, width - W(lead), focused, "]", unread ? c.p.fg("notice", "●") : " "),
		rect: { id: "fold:talk", x: Math.max(0, width - 1), y: 0, w: 1, h: 1, region: "page", mouseOnly: true, act: () => nav.fold("talk") } };
}
export function openTalk(c: Ctx, nav: Nav, homes: string[], width: number, thread: Thread, title = "Chat", empty?: string, notes?: ChatNotes, panel?: TalkPanel): Sheet {
	const sheet = conversation(c, nav, homes, width, thread, empty, false, notes), wide = panel && c.s.wideTalk?.[panel];
	const { p } = c, resize = panel ? `${p.fg("muted", wide ? "→" : "←")} ${p.bold(p.fg("key", "}"))} ` : "";
	const toggle = talkToggle(c, nav, width - W(resize), false, title, !!panel);
	sheet.sticky = [resize + toggle.line, ""]; sheet.stickyRects = [{ ...toggle.rect, x: width - 1 }];
	if (panel) sheet.stickyRects.push({ id: wide ? "talk:restore" : "talk:expand", x: 0, y: 0, w: 3, h: 1, region: "page", mouseOnly: true, act: () => nav.resizeTalk(panel) });
	sheet.chat = true; sheet.bottom = true;
	return sheet;
}
/** A Work card's own chat beside the Cards reader: the card's title under the heading, then its conversation. */
function cardChat(c: Ctx, nav: Nav, homes: string[], width: number, reader: Reader, handback?: string): Sheet {
	const sheet = openTalk(c, nav, homes, width, reader.chat.card, reader.chat.title, undefined, { handback }, "readerChat");
	sheet.sticky = [sheet.sticky[0], fitTo(` ${c.p.fg("muted", safeText(reader.chat.label))}`, width)];
	return sheet;
}
export const conversationShown = (c: Pick<Ctx, "s" | "w">, _card: boolean) => workspaceColumns(c, true, c.s.learnChat ?? true).side;
export const workPanel = (c: Pick<Ctx, "s" | "w" | "ctx" | "shell">) => workspaceColumns(c, true, c.s.workPanel ?? true, c.s.foldTasks, listedWork(c)).side;
/** Only a Work with tasks has a left list; a goal-led Build Work goes straight to its conversation, and the Cards reader
 * keeps its titles beside the card. */
export const listedWork = (c: Pick<Ctx, "s" | "ctx" | "shell">) => !c.s.workCards && hasTaskWorkflow(c);

/** Selecting tasks is presentation only. No context, binding, queue or running request changes. */
export function workTaskRows(c: Ctx, nav: Nav): ListRow[] {
	const { shell, ctx, s } = c, entry = subjectOf(c)!, record = presentedRecord(shell, ctx.cwd, entry.id), selected = shell.selectedTask(ctx.cwd)?.id;
	const rows: ListRow[] = shell.load(ctx.cwd).tasks.map((task) => {
		const label = taskCompleted(record, task.id) ? "Done" : shell.label(ctx.cwd, task) ?? "Not started", mark = stateMark(isLabel(label) ? label : "Not started", s.frame);
		return { id: `work-task:${task.id}`, name: `${task.id} ${shortTaskName(task.name)}`, glyph: mark.glyph, status: label, tone: mark.tone, current: !!s.workTask && selected === task.id, act: () => nav.workTask(task.id) };
	});
	return rows;
}
export function taskView(c: Ctx, nav: Nav, mode: Mode, step: Step, footer: Actions, content?: Content): Sheet {
	const { p, w, s, shell, ctx } = c, entry = subjectOf(c)!, task = shell.selectedTask(ctx.cwd), reader = content?.reader, listed = !reader && (content?.listed ?? (!!content?.list || hasTaskWorkflow(c)));
	const cols = workspaceColumns(c, true, mode === "learn" ? s.learnChat ?? true : reader ? s.readerChat ?? true : s.workPanel ?? true, content?.list ? s.foldCards : s.foldTasks, listed);
	// Compact pages keep their panel controls; a list control appears only where there is a list.
	const controls = p.fg("key", [...(listed ? ["["] : []), mode === "learn" || reader ? "Chat ]" : "Interval ]"].join("   "));
	const sheet = new Sheet(), homes = mode === "learn" && (content?.learningThread?.card || content?.learningThread?.lesson || content?.learningThread?.stepId) ? ["learn"] : ["work", "learn"];
	const record = presentedRecord(shell, ctx.cwd, entry.id), tasks = shell.load(ctx.cwd).tasks, at = tasks.findIndex((item) => item.id === task?.id);
	const earlier = tasks.slice(0, Math.max(0, at)).filter((item) => !taskCompleted(record, item.id));
	const chatNote = step.chatNote, warning = earlier.length ? `Earlier unfinished tasks: ${earlier.map((item) => `${item.id} · ${item.name}`).join(", ")}.` : undefined;
	if (cols.listW) {
		if (content?.list) sheet.rail = content.list({ ...c, w: cols.listW }, cols.list === "rail");
		else sheet.rail = workspaceList({ ...c, w: cols.listW }, nav, workTaskRows(c, nav), cols.list === "rail");
		sheet.railW = cols.listW;
	}
	// The centre lane's own heading names the task (or the goal's chat) beside its state, level with the other lanes' headings.
	const label = !content?.title && (task || mode === "work") ? taskCompleted(record, task?.id) ? "Done" : shell.label(ctx.cwd, task) ?? "Not started" : undefined;
	const mark = label ? stateMark(isLabel(label) ? label : "Not started") : undefined, title = content?.title ?? (task ? shortTaskName(task.name) : "Work chat");
	sheet.head = cols.compact ? [controls] : [];
	if (cols.compact) {
		const toggle = (side: "cards" | "talk", x: number, w: number): Rect => ({ id: `fold:${side}`, x, y: 0, w, h: 1, region: "page", mouseOnly: true, act: () => nav.fold(side) });
		sheet.headRects = [...(listed ? [toggle("cards", 0, 1)] : []), toggle("talk", listed ? 4 : 0, W(controls) - (listed ? 4 : 0))];
	}
	if (reader) {
		// The reader's titles and card are one reader under one heading, from the collection's name to its < > pager.
		const focused = centreFocused(c), arrow = (ok: boolean, text: string) => p.fg(ok ? focused ? "key" : "muted" : "dim", ok && focused ? p.bold(text) : text);
		const pager = reader.total > 1 ? `${arrow(reader.at > 0, " < ")}${arrow(reader.at < reader.total - 1, " > ")}` : "", x = cols.centre - W(pager);
		sheet.sticky = [centreHeading(c, title, cols.centre, focused, pager)];
		sheet.stickyRects = pager ? [
			{ id: "cards:previous", x, y: 0, w: 3, h: 1, region: "page", mouseOnly: true, act: () => { if (reader.at > 0) reader.pick(reader.at - 1); } },
			{ id: "cards:next", x: x + 3, y: 0, w: 3, h: 1, region: "page", mouseOnly: true, act: () => { if (reader.at < reader.total - 1) reader.pick(reader.at + 1); } },
		] : [];
	} else {
		// Without a Tasks lane, supply the one-cell inset that its divider normally gives the heading.
		const inset = listed ? "" : " ";
		sheet.sticky = [`${inset}${centreHeading(c, title, cols.centre - inset.length, content?.headingFocused ?? centreFocused(c), mark ? p.bold(p.fg(mark.tone, mark.word)) : "")}`, ...(content?.sub ? [` ${p.fg("muted", safeText(content.sub))}`] : []), ""];
	}
	const labels = [...new Set([...step.labels, ...footer.labels])];
	const display = actionLabel;
	const keys = Object.fromEntries(Object.entries({ ...footer.keys, ...step.keys }).map(([label, key]) => [display(label), display(label) === label ? key : display(label)[0].toLowerCase()]));
	if (labels.includes("Complete task")) keys[display("Complete task")] = "c";
	if (labels.includes("Reopen task")) keys[display("Reopen task")] = "c";
	if (mode === "work" && !s.workCards && labels.includes("Check my changes")) keys["Check my changes"] = "k";
	// Mirror the explicit start action near its brief or reading. The page bar owns the shortcut.
	const start = mode === "work" && !content && step.labels.includes("Start task") ? "Start task"
		: mode === "learn" && step.labels.includes("Start lesson") ? "Start lesson"
			: mode === "learn" && task && entry.open && !taskCompleted(record, task.id) && step.labels.includes("Start learning") ? "Start learning" : undefined;
	if (start === "Start lesson" && labels.includes("Tasks")) keys.Tasks = "a";
	function mirrorStart(into: Sheet, label: string, gap: boolean) {
		const top = new Sheet();
		chips({ ...c, w: cols.centre }, top, [display(label)], () => step.act(label), { id: "task-start", keys, plain: true, ready: step.ready === label ? display(label) : undefined, disabled: [...step.disabled ?? [], ...footer.disabled ?? []].map(display) });
		const y = into.sticky.length;
		into.sticky.push(...top.lines, ...(gap ? [""] : []));
		into.stickyRects.push(...top.rects.map((rect) => ({ ...rect, y: rect.y + y, key: undefined, label: undefined })));
	}
	if (start && start !== "Start lesson") mirrorStart(sheet, start, true);
	if (mode === "learn" || content) {
		if (content) {
			content.body({ ...c, w: cols.centre }, sheet);
			if (start === "Start lesson" && sheet.stepReader) mirrorStart(sheet.stepReader.text, start, false);
			if (mode === "work" && step.lines.length) sheet.add(["", ...wrap(step.lines.join(" "), cols.centre - 2).map((line) => ` ${line}`)]);
		}
		else sheet.add(wrap(p.fg("muted", "Start learning on the page bar, or send a prompt about this task."), cols.centre - 1).map((line) => ` ${line}`));
	} else {
		const empty = start ? "Begin this task with its brief, or write your own prompt." : task ? "No conversation for this task yet." : "Write your first prompt to begin.";
		const chat = conversation(c, nav, homes, cols.centre, false, empty, true, { thread: {}, note: chatNote, warning, handback: step.handback });
		sheet.virtual = chat.virtual; sheet.add(chat.lines); sheet.take(chat, 0, 0, cols.centre); sheet.bottom = true; sheet.chat = true;
	}
	// Step content may supply its own heading; compact panel controls must remain visible.
	if (cols.compact && !sheet.head.includes(controls)) sheet.head.unshift(controls);
	if (cols.sideW) {
		sheet.split = cols.split;
		const panel = mode === "learn" ? "learnChat" : reader ? "readerChat" : undefined;
		const left = sheet.wideTalkLeft = panel && wideTalkLeft(c, cols, panel), width = left === undefined ? cols.sideW : w - left;
		sheet.side = !cols.side ? foldedPanel(c, nav) : mode === "learn"
			? openTalk(c, nav, homes, width, content?.card ?? null, content?.chat ?? "Task chat", undefined, { thread: content?.learningThread ?? {}, note: [chatNote, ...step.nextSteps ?? []].filter(Boolean).join(" ") || undefined, warning }, "learnChat")
			: reader ? cardChat(c, nav, homes, width, reader, step.handback) : intervalPanel(c, nav, width);
	}
	sheet.fixed = new Sheet();
	const reasons = Object.entries(step.reasons ?? {}).filter(([label, why]) => why && labels.includes(label)).flatMap(([, why]) => wrap(p.fg("muted", safeText(why!)), w - 2));
	const allReasons = Object.values(step.reasons ?? {}).filter(Boolean).flatMap((why) => wrap(p.fg("muted", safeText(why!)), w - 2));
	sheet.fixed.add([...reasons, ...Array(Math.max(0, (footer.reserve ? allReasons.length : 0) - reasons.length)).fill("")]);
	chips({ ...c, w: w - 2 }, sheet.fixed, labels.map(display), (shown) => {
		const label = labels.find((label) => display(label) === shown)!;
		return step.labels.includes(label) ? step.act(label) : footer.act(label);
	}, { id: "foot", pageBar: true, plain: true, keys, ready: step.ready && step.ready !== start ? display(step.ready) : undefined, disabled: [...step.disabled ?? [], ...footer.disabled ?? []].map(display) });
	// Hidden first-card controls must not move the page bar or the code beneath it.
	if (footer.reserve) {
		const reserve = new Sheet();
		reserve.add(allReasons);
		chips({ ...c, w: w - 2 }, reserve, [...new Set(footer.reserve)].map(display), () => {}, { id: "reserve", pageBar: true, plain: true, keys });
		while (sheet.fixed.lines.length < reserve.lines.length) sheet.fixed.add([""]);
	}
	if (!s.sel[s.place]) s.sel[s.place] = content?.card ? `${mode === "learn" ? "card" : "wcard"}:${content.card}` : s.listFocus ? workTaskRows(c, nav).find((row) => row.current)?.id : sheet.taskLessons?.list.rects.find((rect) => rect.current)?.id ?? sheet.rects.find((rect) => !rect.mouseOnly)?.id;
	// Progress is live-only; unresolved failures use a compact notice at their own destination.
	mountActivity(c, sheet, nav, mode === "work" ? { scope: task?.name ?? "Work" } : undefined);
	return sheet;
}
