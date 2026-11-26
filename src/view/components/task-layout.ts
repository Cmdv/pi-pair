/** Work's tasks/cards, selected task and task-specific side panel share one geometry. */
import { fitTo, safeText, wrap } from "../theme/paint.ts";
import { mountActivity } from "../conversation/activity.ts";
import { Sheet, chips } from "./sheet.ts";
import { actionLabel } from "./action-labels.ts";
import { conversation } from "../conversation/conversation.ts";
import { changesPanel } from "../pages/work/changes.ts";
import { subjectOf, type Ctx, type Nav, type Rect } from "../shell/state.ts";
import { presentedRecord } from "../shell/presentation.ts";
import { taskCompleted } from "../../core/work/status.ts";
import { workspaceColumns, workspaceList, foldedPanel, type ListRow } from "./workspace-layout.ts";

export type Step = { title: string; lines: string[]; nextSteps?: readonly string[]; chatNote?: string; hideStatus?: boolean; labels: string[]; disabled?: string[]; reasons?: Record<string, string | undefined>; keys?: Record<string, string>; act: (label: string) => void };
export type Actions = { labels: string[]; reserve?: string[]; disabled?: string[]; keys?: Record<string, string>; act: (label: string) => void };
export type Mode = "work" | "learn";
export const WIDE = 96;
export type Thread = string | null | readonly string[];
export type Content = { title?: string; sub?: string; meter?: string; body: (left: Ctx, sheet: Sheet) => void; card?: string | null; thread?: readonly string[]; chat?: string; setup?: boolean; list?: (into: Ctx, sheet: Sheet, folded: boolean) => void };
export const panels = (c: Pick<Ctx, "s" | "w">, talk = c.s.learnChat ?? true) => {
	const cols = workspaceColumns(c, true, talk, c.s.foldCards);
	return { list: cols.list, card: true, talk: cols.side, listW: cols.listW, talkW: cols.sideW };
};
export function talkToggle(c: Ctx, nav: Nav, width: number, unread: boolean, title = "Chat"): { line: string; rect: Rect } {
	const at = Math.max(0, width - 2);
	return { line: `${fitTo(c.p.bold(c.p.fg("pageHeading", title)), at)}${unread ? c.p.fg("notice", "●") : " "}${c.p.bold(c.p.fg("key", "]"))}`,
		rect: { id: "fold:talk", x: 0, y: 0, w: width, h: 1, region: "page", mouseOnly: true, act: () => nav.fold("talk") } };
}
export function openTalk(c: Ctx, nav: Nav, homes: string[], width: number, thread: Thread, title = "Chat", empty?: string, note?: string): Sheet {
	const sheet = conversation(c, nav, homes, width, thread, empty, false, note), toggle = talkToggle(c, nav, width, false, title);
	sheet.sticky = [toggle.line, ""]; sheet.stickyRects = [toggle.rect]; sheet.chat = true; sheet.bottom = true;
	return sheet;
}
export const conversationShown = (c: Pick<Ctx, "s" | "w">, _card: boolean) => workspaceColumns(c, true, c.s.learnChat ?? true).side;
export const workPanel = (c: Pick<Ctx, "s" | "w">) => workspaceColumns(c, true, c.s.workPanel ?? true).side;

/** Selecting tasks is presentation only. No context, binding, queue or running request changes. */
export function workTaskRows(c: Ctx, nav: Nav): ListRow[] {
	const { shell, ctx, s } = c, entry = subjectOf(c)!, record = presentedRecord(shell, ctx.cwd, entry.id), selected = shell.selectedTask(ctx.cwd)?.id;
	const rows: ListRow[] = shell.load(ctx.cwd).tasks.map((task) => {
		const status = shell.label(ctx.cwd, task) ?? "Not started", done = taskCompleted(record, task.id);
		const glyph = done ? "✓" : ({ Running: "⠸", Queued: "◌", "Waiting for you": "●", Interrupted: "!", "Ready for review": "◆", Next: "▸" } as Record<string, string>)[status] ?? "○";
		return { id: `work-task:${task.id}`, name: `${task.id}  ${task.name}`, glyph, status, current: !!s.workTask && selected === task.id, act: () => nav.workTask(task.id) };
	});
	if (record.profile.learning.enabled) rows.unshift({ id: "work-setup", name: "Learning setup", glyph: record.route?.status === "accepted" ? "✓" : "○", status: record.route?.status === "accepted" ? "Accepted" : "Review setup", current: !s.workTask, act: () => nav.work("Learning setup") });
	return rows;
}
export function taskView(c: Ctx, nav: Nav, mode: Mode, step: Step, footer: Actions, content?: Content): Sheet {
	const { p, w, s, shell, ctx } = c, entry = subjectOf(c)!, task = shell.selectedTask(ctx.cwd), cols = workspaceColumns(c, !content?.setup, mode === "work" ? s.workPanel ?? true : s.learnChat ?? true, content?.list ? s.foldCards : s.foldTasks);
	const sheet = new Sheet(), homes = mode === "learn" ? ["learn", "work"] : ["work", "learn"];
	const record = presentedRecord(shell, ctx.cwd, entry.id), tasks = shell.load(ctx.cwd).tasks, at = tasks.findIndex((item) => item.id === task?.id);
	const earlier = tasks.slice(0, Math.max(0, at)).filter((item) => !taskCompleted(record, item.id));
	const chatNote = [step.chatNote, earlier.length ? `Earlier unfinished tasks: ${earlier.map((item) => `${item.id} · ${item.name}`).join(", ")}.` : undefined].filter(Boolean).join(" ") || undefined;
	if (cols.listW) {
		if (content?.list) { const rail = new Sheet(); content.list({ ...c, w: cols.listW }, rail, cols.list === "rail"); sheet.rail = rail; }
		else sheet.rail = workspaceList({ ...c, w: cols.listW }, nav, workTaskRows(c, nav), cols.list === "rail");
		sheet.railW = cols.listW;
	}
	const title = content?.title ?? (task ? `Task ${task.id} · ${task.name}` : undefined);
	sheet.head = [...(cols.compact ? [p.fg("key", "Tasks [   " + (mode === "learn" ? "Chat ]" : "Changes ]"))] : []), ...(title ? [` ${p.bold(p.fg("pageHeading", safeText(title)))}`] : []), ...(content?.sub ? [` ${p.fg("muted", safeText(content.sub))}`] : [])];
	if (mode === "learn" || content) {
		if (content) {
			content.body({ ...c, w: cols.centre }, sheet);
			if (mode === "work" && !content.setup && step.lines.length) sheet.add(["", ...wrap(step.lines.join(" "), cols.centre - 2).map((line) => ` ${line}`)]);
		}
		else sheet.add(wrap(p.fg("muted", "Start learning on the page bar, or send a prompt about this task."), cols.centre - 1).map((line) => ` ${line}`));
	} else {
		const chat = conversation(c, nav, homes, cols.centre, undefined, "Write your first prompt to begin this task.", true, chatNote);
		sheet.virtual = chat.virtual; sheet.add(chat.lines); sheet.take(chat, 0, 0, cols.centre); sheet.bottom = true; sheet.chat = true;
	}
	// Step content may supply its own heading; compact panel controls must remain visible.
	if (cols.compact) {
		const controls = p.fg("key", "Tasks [   " + (mode === "learn" ? "Chat ]" : "Changes ]"));
		if (!sheet.head.includes(controls)) sheet.head.unshift(controls);
	}
	if (cols.sideW) {
		sheet.split = cols.split;
		sheet.side = !cols.side ? foldedPanel(c, nav, mode === "learn" ? "Chat" : "Changes") : mode === "learn"
			? openTalk(c, nav, homes, cols.sideW, content?.thread ?? content?.card ?? null, content?.thread ? "Step chat" : "Task chat", "Ask about this task or step in the prompt.", [chatNote, step.lines.join(" "), ...step.nextSteps ?? []].filter(Boolean).join(" "))
			: changesPanel(c, nav, cols.sideW);
	}
	const labels = [...new Set([...step.labels, ...footer.labels.filter((label) => label !== "Learning" || !content?.setup), "Goal & progress", "Options"])];
	const display = (label: string) => actionLabel(label, mode === "work" && !s.workCards);
	sheet.fixed = new Sheet();
	const keys = Object.fromEntries(Object.entries({ ...footer.keys, ...step.keys, "Goal & progress": "g", Options: "o", Back: "b", "Back to steps": "b" }).map(([label, key]) => [display(label), display(label) === label ? key : display(label)[0].toLowerCase()]));
	const reasons = Object.entries(step.reasons ?? {}).filter(([label, why]) => why && labels.includes(label)).flatMap(([, why]) => wrap(p.fg("muted", safeText(why!)), w - 2));
	const allReasons = Object.values(step.reasons ?? {}).filter(Boolean).flatMap((why) => wrap(p.fg("muted", safeText(why!)), w - 2));
	sheet.fixed.add([...reasons, ...Array(Math.max(0, (footer.reserve ? allReasons.length : 0) - reasons.length)).fill("")]);
	chips({ ...c, w: w - 2 }, sheet.fixed, labels.map(display), (shown) => {
		const label = labels.find((label) => display(label) === shown)!;
		if (label === "Choose task") {
			s.foldTasks = false; s.listFocus = true; s.chatFocus = undefined;
			s.sel[s.place] = sheet.rail?.rects.find((rect) => rect.current)?.id ?? sheet.rail?.rects.find((rect) => !rect.mouseOnly)?.id;
			s.reveal = true; c.redraw(); return;
		}
		return label === "Options" ? nav.go("options") : label === "Goal & progress" ? nav.work(label) : step.labels.includes(label) ? step.act(label) : footer.act(label);
	}, { id: "foot", plain: true, keys, disabled: [...step.disabled ?? [], ...footer.disabled ?? []].map(display) });
	// Hidden first-card controls must not move the page bar or the code beneath it.
	if (footer.reserve) {
		const reserve = new Sheet();
		reserve.add(allReasons);
		chips({ ...c, w: w - 2 }, reserve, [...new Set([...footer.reserve, "Goal & progress", "Options"])].map(display), () => {}, { id: "reserve", plain: true, keys });
		while (sheet.fixed.lines.length < reserve.lines.length) sheet.fixed.add([""]);
	}
	if (!s.sel[s.place]) s.sel[s.place] = content?.card ? `card:${content.card}` : s.listFocus ? workTaskRows(c, nav).find((row) => row.current)?.id : sheet.rects.find((rect) => !rect.mouseOnly)?.id;
	mountActivity(c, sheet, nav);
	return sheet;
}
