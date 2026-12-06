/** Scoped Pair conversations. Work keeps words, cards and one-line file notes; diffs belong to Changed files. */
import { sliceByColumn, stripTerminalSequences, truncateToWidth } from "@earendil-works/pi-tui";
import { markdown as render } from "../pages/learning/cards.ts";
import { fileChange, type Said } from "../../app/conversation.ts";
import { snapshot } from "../../app/workspace/queries.ts";
import { sameThread, type LearningThread } from "../../core/learning/subjects.ts";
import { activeBlock } from "../../core/work/history.ts";
import type { Report } from "../../app/requests/run.ts";
import { fitTo, wrap, SPIN, safeText } from "../theme/paint.ts";
import { CHAT_TEXT_INSET, Sheet, section } from "../components/sheet.ts";
import type { Ctx, Nav, State } from "../shell/state.ts";
import { paletteFor } from "../theme/palette.ts";
import { liveActivity, usesActivityRegion } from "./activity.ts";
import { cardAt, groupTone, groupsOf, meta } from "../pages/work/cards.ts";
import { ConversationWindow, type BlockRows, type ConversationBlock } from "./window.ts";

export const words = (item: Said) => item.kind === "said" || item.kind === "request";
/** A Plan chat merges the whole Plan and selected task; a queued prompt still belongs to its captured Plan. */
export function chatQueue(c: Ctx, homes: readonly string[]) {
	return homes.flatMap((home) => c.shell.queue.for(home)).filter(({ home }) =>
		home.place !== "plan" && home.place !== "task" || !home.subject || home.subject === c.shell.subject);
}
export const speakerColors = (c: Ctx, item: Said) => {
	const palette = paletteFor(c.t);
	if (item.question) return palette.warning;
	if (item.who === "You") return palette.you;
	if (item.who === "Model") return palette.model;
	return item.severity === "error" ? palette.failure : palette.warning;
};
/** The title strip and body fill the space after the cursor gutter, with padding inside the tint. */
function messageBlock(c: Ctx, item: Said, lines: string[], width: number): string[] {
	const { p } = c, colors = speakerColors(c, item), inner = Math.max(1, width - 1);
	const compact = c.s.place === "work" || c.s.place === "learn";
	if (compact && lines[1] === "") lines = [lines[0], ...lines.slice(2)];
	// Give every message bottom padding, reusing Markdown's trailing blank row when present.
	if (stripTerminalSequences(lines.at(-1) ?? "").trim()) lines = [...lines, ""];
	return lines.map((line, index) => {
		const background = index === 0 ? colors.bg : colors.body;
		const text = fitTo(p.active ? line : stripTerminalSequences(line), inner);
		const content = index === 0 ? c.t.style(text, { fg: colors.fg }) : p.fg("text", text);
		return " " + (p.active ? p.surface(content, width, background) : p.fg("dim", text));
	});
}
export function talkLines(c: Ctx, item: Said, width: number): string[] {
	const w = width - 1; // Keep the first cell free for the message cursor, even on wrapped rows.
	if (item.systemNote) return wrap(c.p.fg("muted", `· ${safeText(item.text)}`), w - 1).map(line => `  ${line}`);
	const time = new Date(item.time).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
	// Old work files stored reports as plain messages; keep them readable without a migration.
	const legacy = !item.report && item.who === "Model" && !item.id.endsWith(":findings") ? /^(Handed back|Blocked): ([\s\S]*)$/.exec(item.text) : null;
	const [summary, checks] = legacy?.[2].split("\nChecks: ") ?? [];
	const report: Report | undefined = item.report ?? (legacy ? { status: legacy[1] === "Handed back" ? "implemented" : "blocked", summary, checks, changes: [] } : undefined);
	// Message padding and report sections supply the outer gaps; keep Markdown's internal spacing.
	const prose = (text: string) => {
		const lines = render(text, w - 4).map((line) => ` ${line}`);
		while (lines.length && !stripTerminalSequences(lines[0]).trim()) lines.shift();
		while (lines.length && !stripTerminalSequences(lines.at(-1)!).trim()) lines.pop();
		return lines;
	};
	// Read-only findings are already an ordinary reply. Only explicit follow-up guidance needs another message.
	if (report?.status === "reviewed") return report.nextSteps?.length
		? messageBlock(c, item, [` ${c.p.bold("Model")} ${time}`, "", ...report.nextSteps.flatMap((text) => wrap(safeText(text), w - 4).map((line) => ` ${line}`))], w) : [];
	if (report) {
		const title = report.status === "blocked" ? "! Blocked" : "✓ Handed back", tone = report.status === "blocked" ? "warning" : "success";
		const heading = (label: string) => ` ${c.p.bold(c.p.fg("accent", label))}`;
		const header = ` ${c.p.bold(c.p.fg(tone, title))} · Model ${time}`;
		const followUp = report.nextSteps?.length ? ["", heading("Follow-up"), ...report.nextSteps.flatMap((text) => wrap(safeText(text), w - 4).map((line) => ` ${line}`))] : [];
		const exercise = item.home.key === "learn" && !!(item.step || item.scope?.stepId);
		const assessment = report.status === "implemented" ? exercise ? "I’ve implemented this exercise. It’s ready for your review." : "I’ve finished the work on this task. It’s ready for your review." : exercise ? "I couldn’t finish this exercise." : "I couldn’t finish this task.";
		// Both drivers review in the Interval panel: point to its list of changed files.
		const pointer = "Changed files → Interval";
		const subject = report.commitMessage?.split(/\r?\n/).find((line) => line.trim())?.trim();
		return messageBlock(c, item, [header, "", ...prose(assessment), "", heading("Review"), ...prose(report.summary), "",
			` ${c.p.fg("accent", truncateToWidth(pointer, Math.max(1, w - 2), "…"))}`,
			"", heading("Checks"), ...prose(report.checks || "No checks were reported."), ...followUp,
			...(subject ? ["", heading("Commit message"), ...wrap(safeText(subject), Math.max(1, w - 4)).map((line) => ` ${line}`)] : [])], w);
	}
	const delivery = item.delivery === "pending" ? ` · ${c.p.fg("muted", "Pending delivery")}` : item.delivery === "failed" ? ` · ${c.p.fg("warning", "Not delivered")}` : "";
	return messageBlock(c, item, [` ${c.p.bold(item.question ? "? Question" : item.who)} ${time}${delivery}`, "",
		...(item.who === "Model" ? prose(item.text) : wrap(safeText(item.text), w - 4).map((line) => ` ${line}`))], w);
}
type PaintedMessage = {
	text: string; who: Said["who"]; time: Said["time"]; severity: Said["severity"]; delivery: Said["delivery"]; question: Said["question"]; report: string | undefined;
	width: number; active: boolean; compact: boolean; colors: Ctx["t"]["colors"]; appearance: Ctx["t"]["appearance"]; mode: ReturnType<Ctx["t"]["getColorMode"]>;
	lines: string[]; copy: string[];
};
const painted = new WeakMap<State, Map<string, PaintedMessage>>();
const windows = new WeakMap<State, { key: string; rows: ConversationWindow }>();
export const invalidateConversation = (state: State) => { painted.delete(state); windows.get(state)?.rows.invalidate(); };
const copyLines = (lines: string[], width: number) => lines.map((line) => sliceByColumn(stripTerminalSequences(line), CHAT_TEXT_INSET, Math.max(0, width - CHAT_TEXT_INSET)).trimEnd());
/** Shell.page recreates message objects; cache their material content, not object identity. */
function paintedMessage(c: Ctx, item: Said, width: number, cache: Map<string, PaintedMessage>): PaintedMessage {
	const report = item.report ? JSON.stringify([item.report, c.shell.settings(c.ctx.cwd).driver]) : undefined, mode = c.t.getColorMode(), prior = cache.get(item.id), compact = c.s.place === "work" || c.s.place === "learn";
	if (prior && prior.width === width && prior.active === c.p.active && prior.compact === compact && prior.colors === c.t.colors && prior.appearance === c.t.appearance && prior.mode === mode &&
		prior.text === item.text && prior.who === item.who && prior.time === item.time && prior.severity === item.severity && prior.delivery === item.delivery && prior.question === item.question && prior.report === report) return prior;
	const lines = talkLines(c, item, width), next = { text: item.text, who: item.who, time: item.time, severity: item.severity, delivery: item.delivery, question: item.question, report,
		width, active: c.p.active, compact, colors: c.t.colors, appearance: c.t.appearance, mode, lines, copy: copyLines(lines, width) };
	cache.set(item.id, next); return next;
}
/** Keep the cursor gutter, status glyph and filename in separate cells. Only the label is copyable. */
function fileNote(c: Ctx, item: Said, width: number): BlockRows {
	const failed = item.toolState === "error", stopped = item.toolState === "cancelled";
	const icon = c.p.bold(c.p.fg(failed ? "error" : stopped ? "warning" : "success", failed ? "✗" : stopped ? "–" : "✓"));
	const text = safeText(item.text).replace(/\s+/g, " ") + (stopped ? " · stopped" : "");
	const label = stripTerminalSequences(truncateToWidth(text, Math.max(0, width - 3), "…"));
	return { lines: [` ${icon} ${c.p.fg("muted", label)}`], copy: [` ${label}`] };
}
/** The stop an empty conversation's message cursor rests on: it is not a message, so it never counts as something said. */
export const EMPTY = "talk:empty";
/** A contextual note and the one handback whose saved follow-up suggestions still apply. Display only. */
export type ChatNotes = { note?: string; warning?: string; handback?: string; thread?: LearningThread };
export function inLearningThread(item: Said, thread: LearningThread): boolean {
	return !item.workCard && !item.check && sameThread({ workId: item.scope?.workId ?? item.home.subject, contextId: item.scope?.contextId ?? item.home.contextId, pathId: item.scope?.pathId ?? item.home.pathId, stepId: item.step ?? item.scope?.stepId, lesson: item.lesson ?? item.scope?.lesson, card: item.card ?? item.scope?.card ?? item.scope?.workCard }, thread);
}
/** KEYS merges homes into one time-ordered conversation (a task's Work and Learning history); storage stays per home. */
/** CARD keeps a lesson card's conversation on that card: a card id shows only its thread, null hides every card's thread,
 * and false (the Work chat) hides only Work cards' own chats, which their Cards reader shows. */
/** EMPTY is what an empty conversation says it is for; an empty string leaves it blank. */
export function conversation(c: Ctx, nav: Nav, keys: string | string[], w: number, card?: string | null | readonly string[] | false, empty?: string, windowed = false, { note, warning, handback, thread }: ChatNotes = {}): Sheet {
	const homes = typeof keys === "string" ? [keys] : keys, key = homes[0];
	const workCards = card === false ? new Set(Object.keys(c.shell.work(c.ctx.cwd).cards)) : undefined;
	const { p, s, shell } = c, sheet = new Sheet(), items = homes.flatMap((home) => shell.page(c.ctx.cwd, home)).sort((a, b) => a.time - b.time).filter((item) => item.workCard || words(item) || homes.includes("work") && fileChange(item) && item.toolState !== "running")
		// Keep readiness in history, not as a blank message or an invisible cursor stop.
		.filter((item) => item.report?.status !== "reviewed" || item.id === handback && !!item.report.nextSteps?.length)
		.filter((item) => thread ? inLearningThread(item, thread) : card === undefined || (workCards ? !item.scope?.workCard && !workCards.has(item.card ?? "") : !item.check && (typeof card === "object" && card !== null ? card.includes(item.card ?? item.scope?.card ?? item.scope?.workCard ?? "") : (item.card ?? item.scope?.card ?? item.scope?.workCard ?? null) === card)));
	const ask = s.ask, question = ask && homes.includes(ask.home.key) ? items.findLast((item) => item.question && ask.questions.every((q) => item.text.includes(q.question))) : undefined;
	// Keep the semantic question saved, but show its text only once while the answer dialog is open.
	const shown = items.filter((item) => item !== question || s.modal !== ask).map((item) => item === question && s.modal !== ask
		? { ...item, text: `${item.text}\n\nThe question dialog opens when the current interaction finishes.` } : item);
	const cache = painted.get(s) ?? new Map<string, PaintedMessage>();
	if (windowed) painted.delete(s);
	else {
		painted.set(s, cache);
		const ids = new Set(items.filter(words).map((item) => item.id));
		for (const id of cache.keys()) if (!ids.has(id)) cache.delete(id);
	}
	const blocks: ConversationBlock[] = [];
	const add = (id: string, version: readonly unknown[], draw: () => BlockRows, act?: () => unknown, expand?: () => unknown, message = true) => {
		if (windowed) {
			blocks.push({ id, version, message, gap: message, act, expand, draw: () => {
				const rows = draw(); return message ? { lines: [...rows.lines, ""], copy: [...rows.copy, ""] } : rows;
			} });
		} else {
			const rows = draw(), top = sheet.lines.length;
			sheet.add(rows.lines, message ? id : undefined, act, expand);
			for (const [i, text] of rows.copy.entries()) sheet.copy.set(top + i, text);
			if (message) { sheet.rects.at(-1)!.message = true; sheet.add([""]); }
		}
	};
	// An empty conversation's explanation is where the message cursor rests, so moving into it shows where you are.
	const queued = chatQueue(c, homes).filter(({ home }) => !thread || sameThread(home, thread) && (!home.subject || home.subject === shell.subject) && (!home.contextId || home.contextId === shell.work(c.ctx.cwd).origin?.contextId)), planChat = key === "plan" || key.startsWith("task:");
	if (!items.length && !((planChat || thread) && queued.length)) {
		add(EMPTY, [empty, card], () => {
			const lines = wrap(empty !== undefined ? p.fg("muted", empty) : p.fg("dim", card ? "Ask about this card in the prompt. Pair replies here." : "Nothing said yet."), w - 4).map((line) => `  ${line}`);
			return { lines, copy: lines.map(() => "") };
		});
	}
	// The cards a request left show once, where it left them: one grey box; its marks say which are still to do.
	const seenGroups = new Set<string>(), groups = items.some((item) => item.workCard) ? groupsOf(c) : [];
	for (const item of shown) {
		if (item.workCard) {
			const group = groups.find((group) => group.cards.some((card) => card.id === item.workCard));
			if (!group || seenGroups.has(group.id)) continue;
			seenGroups.add(group.id);
			const title = meta(group).replace(/ · \d\d:\d\d$/, "");
			add(`card-call:${item.id}`, [title, ...group.cards.flatMap((card) => [card.id, card.done, card.name, cardAt(card.pinned)])], () => {
				const tone = groupTone(c, group), grey = paletteFor(c.t).card;
				const label = ` ${p.bold(c.t.style(title, { fg: tone.edge }))} ${p.fg("dim", "⏎ opens")}`;
				const rows = group.cards.slice(0, 4).map((card) => ` ${card.done ? p.fg("success", "✓") : p.fg("warning", "•")} ${p.fg("text", `${card.name} · ${cardAt(card.pinned)}`)}`);
				const lines = [label, ...rows, ...(group.cards.length > 4 ? [p.fg("muted", ` … ${group.cards.length - 4} more`)] : []), ""].map((line) => {
					const text = fitTo(line, w - 2);
					return " " + (p.active ? p.surface(text, w - 1, grey) : text);
				});
				const copy = copyLines(lines, w); copy[0] = title;
				return { lines, copy };
			}, () => nav.cards(undefined, group.cards[0]?.id));
			continue;
		}
		if (words(item)) {
			// Hide superseded suggestions in this projection, never in saved history. Both caches see the displayed report.
			const message = item.report?.nextSteps && item.id !== handback ? { ...item, report: { ...item.report, nextSteps: undefined } } : item;
			add(`talk:${item.id}`, [item.text, item.who, item.time, item.severity, item.delivery, item.question, message.report && JSON.stringify([message.report, shell.settings(c.ctx.cwd).driver])], () => {
				if (!windowed) return paintedMessage(c, message, w, cache);
				const lines = talkLines(c, message, w); return { lines, copy: copyLines(lines, w) };
			}, item.id === question?.id ? () => nav.modal(ask!) : undefined);
		} else {
			add(`talk:${item.id}`, [item.text, item.toolState], () => fileNote(c, item, w));
		}
	}
	const block = homes.includes("work") && (card == null || card === false) ? activeBlock(shell.work(c.ctx.cwd), shell.selectedTask(c.ctx.cwd)?.id) : undefined;
	if (block) add("active-block", [block.id], () => {
		const lines = wrap(p.fg("warning", "! Blocked report. You can follow up in the prompt."), w - 4).map((line) => `  ${line}`);
		return { lines, copy: lines.map(() => "") };
	}, undefined, undefined, false);
	if (note) add("work-guidance", [note], () => {
		const lines = wrap(p.fg("muted", `· ${safeText(note)}`), w - 4).map((line) => `  ${line}`);
		return { lines, copy: lines.map(() => "") };
	}, undefined, undefined, false);
	if (warning) add("work-warning", [warning], () => {
		const colors = paletteFor(c.t).warning;
		const lines = wrap(safeText(warning), w - 4).map((line) => ` ${p.active ? c.t.style(` ${line} `, { fg: colors.fg, bg: colors.bg }) : p.fg("dim", ` ${line} `)}`);
		return { lines, copy: lines.map(() => "") };
	}, undefined, undefined, false);
	const running = shell.runs.serving ?? shell.runs.pending[0];
	// Pages without a live activity description (Work, Learning, Plan and task pages have one).
	if (key !== "work" && key !== "learn" && key !== "plan" && !key.startsWith("task:") && running?.open && homes.includes(running.home.key)) {
		const text = `${SPIN[s.frame % 10]} working…`;
		add("live:working", [text], () => { const lines = wrap(p.fg("warning", text), w - 2).map((line) => ` ${line}`); return { lines, copy: lines.map(() => "") }; }, undefined, undefined, false);
	}
	for (const [i, item] of queued.entries()) add(`queued:${i}`, [item.label], () => ({
		lines: [` ${p.fg("muted", "◌ Queued")} ${p.fg("muted", safeText(item.label))}`], copy: [""],
	}), undefined, undefined, false);
	// Paint, don't append to history. Keep it last, with a blank row before the footer/prompt.
	const activity = !usesActivityRegion(c) && homes.includes(shell.runs.serving?.home.key ?? "") ? liveActivity(c) : undefined;
	if (activity) add("live:activity", [activity, s.frame % 10], () => ({ lines: [fitTo(`  ${p.fg("warning", SPIN[s.frame % 10])} ${p.fg("muted", activity)}`, w), ""], copy: ["", ""] }), undefined, undefined, false);
	if (windowed) {
		const context = snapshot(c.ctx.cwd)?.works[shell.subject ?? ""]?.selectedContextId;
		const key = JSON.stringify([c.ctx.cwd, shell.subject, context, homes, card]);
		let window = windows.get(s);
		if (window?.key !== key) { window = { key, rows: new ConversationWindow() }; windows.set(s, window); }
		window.rows.update(blocks, w, [c.t, c.t.colors, c.t.appearance, c.t.getColorMode(), p.active]);
		sheet.virtual = window.rows; sheet.rects = window.rows.rects;
	}
	for (const rect of sheet.rects) rect.mouseOnly = true;
	sheet.bottom = true;
	return sheet;
}
export function pane(c: Ctx, nav: Nav, key: string | string[], w: number, card?: string | null, title = "Conversation"): Sheet {
	const sheet = new Sheet(); sheet.add([section(c, title), ""]);
	const body = conversation(c, nav, key, w, card);
	sheet.add(body.lines); sheet.take(body, 0, 2, w); sheet.bottom = true; sheet.chat = true;
	return sheet;
}
