/** A reusable, non-interactive activity region. Hosts choose its lane; it never owns focus or history. */
import type { Theme } from "@earendil-works/pi-coding-agent";
import { mixColors, stripTerminalSequences, truncateToWidth } from "@earendil-works/pi-tui";
import { fitTo, rule, safeText, W, wrap, type Paint } from "../theme/paint.ts";
import { paletteFor } from "../theme/palette.ts";
import { RESERVED, type Sheet } from "./sheet.ts";

export type ActivityMessage = { id: string; text: string; state?: "running" | "success" | "error" | "cancelled" };
export type ActivityStatus = { title: string; text: string; nextSteps?: readonly string[]; expanded?: boolean; focused?: boolean; details?: readonly { text: string; focused?: boolean; disabled?: boolean }[] };
type Options = { theme: Theme; p: Paint; width: number; maxRows: number; active: boolean; items: readonly ActivityMessage[]; status?: ActivityStatus; warning?: string; warningKey?: string; now?: number };
// Live Activity has six content rows. Its heading and bottom rule are additional rows.
const ACTIVITY_BODY_ROWS = 6;
export const LIVE_ACTIVITY_ROWS = ACTIVITY_BODY_ROWS + 2;
/** Prefer View's first letter without stealing a page action or the Interval's local View key. */
export function errorAction(sheet?: Sheet) {
	const used = new Set<string>(RESERVED);
	const scan = (part?: Sheet): void => {
		if (!part) return;
		for (const rect of [...part.rects, ...part.stickyRects, ...(part.headRects ?? [])]) {
			if (rect.key) used.add(rect.key);
			if (rect.id.startsWith("change:file:")) used.add("v");
		}
		for (const child of [part.fixed, part.aboveFooter, part.side, part.rail, part.stepReader?.list, part.stepReader?.text]) scan(child);
	};
	scan(sheet);
	return { id: "activity:error", key: ["v", "e"].find((key) => !used.has(key)) ?? "!", label: "View" } as const;
}
/** Keep the reader's mnemonic visible even when there is no room for the summary or attention mark. */
export function warningLine(p: Paint, width: number, summary: string, key = "v"): string {
	width = Math.max(0, width);
	if (!width) return "";
	const text = safeText(stripTerminalSequences(summary)).replace(/\s+/g, " ").trim();
	const label = width < (key === "!" ? 6 : 4) ? key : key === "!" ? "! View" : "View";
	const tab = width >= label.length + 5 ? ` ${label} ` : label;
	const mark = width >= W(tab) + 3 ? p.errorMark("!! ") : "";
	const room = Math.max(0, width - W(mark) - W(tab));
	// Reserve View on the right; only the message between it and the attention mark gets a red background.
	// Truncation inserts ANSI resets around its ellipsis; style the resulting plain text as one span.
	return mark + p.errorLabel(stripTerminalSequences(fitTo(room ? ` ${text}` : "", room)))
		+ p.errorView(tab, tab.toLowerCase().indexOf(key));
}
/** In a live Build or Plan strip, the error gets a row before the feed or either border. The whole strip stays clickable. */
export function mountLiveActivityStrip(sheet: Sheet, p: Paint, details: { label: string; act(): void }, warning: string | undefined, feed: (width: number, room: number) => string[]): void {
	sheet.activityMinRows = 3;
	sheet.activity = (width, maxRows) => {
		const rows = Math.max(0, Math.min(LIVE_ACTIVITY_ROWS, maxRows));
		if (!rows) { sheet.activityRects = []; return []; }
		const action = warning ? errorAction(sheet) : { id: "activity:details", key: details.label[0].toLowerCase(), label: details.label };
		sheet.activityRects = [{ ...action, x: 0, y: 0, w: width, h: rows, region: "page", mouseOnly: true, act: details.act }];
		const lines: string[] = [], reserved = warning ? 1 : 0;
		if (rows > reserved) lines.push(p.fg("borderMuted", width > 12 ? `╌╌ Activity ${rule(width - 12)}` : rule(width)));
		const bottom = rows > lines.length + reserved, room = rows - lines.length - Number(bottom) - reserved;
		if (room) {
			const content = feed(width, room).slice(0, room);
			lines.push(...content, ...Array(room - content.length).fill(""));
		}
		if (warning) lines.push(warningLine(p, width, warning, action.key));
		if (bottom) lines.push(p.fg("borderMuted", rule(width)));
		return lines.map((line) => fitTo(line, width));
	};
}
const ease = (progress: number) => 1 - (1 - Math.max(0, Math.min(1, progress))) ** 2;

export class ActivityRegion {
	/** Host-relative rows for controls; the component never receives callbacks or owns focus. */
	layout = { status: -1, details: -1, detailRows: 0 };
	warningRow = -1;
	private transition = { from: 0, to: 0, started: 0 };
	private tail = { from: 0, to: 0, started: 0, key: "" };
	private items: ActivityMessage[] = [];
	private queue: ActivityMessage[] = [];
	private seen = new Set<string>();
	private revealAt = 0;
	private rows(now: number) {
		const { from, to, started } = this.transition;
		return Math.round(from + (to - from) * ease((now - started) / 100));
	}
	animating(now = Date.now()): boolean {
		return !!this.queue.length || this.transition.from !== this.transition.to && now - this.transition.started < 120
			|| this.tail.from !== this.tail.to && now - this.tail.started < 300;
	}
	render({ theme, p, width, maxRows, active, items, status, warning, warningKey, now = Date.now() }: Options): string[] {
		width = Math.max(1, width); maxRows = Math.max(0, active ? Math.min(maxRows, LIVE_ACTIVITY_ROWS) : maxRows);
		this.layout = { status: -1, details: -1, detailRows: 0 }; this.warningRow = -1;
		const clean = (text: string) => safeText(stripTerminalSequences(text)).replace(/\s+/g, " ").trim();
		const room = Math.max(1, width - 2), statusText = status?.text.trim() ? clean(status.text).slice(0, 2048) : "";
		const label = status?.expanded === undefined ? statusText : `${status.expanded ? "▾" : "▸"} ${statusText}`;
		const suggestions = (status?.nextSteps ?? []).slice(0, 3).map((line) => `• ${clean(line).slice(0, 300)}`);
		const palette = paletteFor(theme);
		const warningText = warning ? warningLine(p, width, warning, warningKey) : "";
		const warningRows = warningText && maxRows >= 3 ? [warningText] : [];
		const capacity = Math.max(0, maxRows - 2 - warningRows.length), reserve = Math.min(status?.details?.length ?? 0, 4, Math.max(0, capacity - 1));
		let remaining = suggestions.length ? capacity - reserve : Math.min(3, capacity);
		const paragraphs = statusText ? [label, ...suggestions] : [], groups = paragraphs.length <= remaining ? paragraphs : [paragraphs.join(" ")];
		const statusRows = statusText ? groups.flatMap((paragraph, i) => {
			if (!remaining) return [];
			const budget = Math.max(1, Math.floor(remaining / (groups.length - i))), wrapped = wrap(paragraph, room), rows = wrapped.slice(0, budget);
			if (wrapped.length > rows.length) rows[rows.length - 1] = truncateToWidth(rows.at(-1)! + " …", room, "…");
			remaining -= rows.length;
			return rows.map((line) => ` ${p.fg(status?.focused && i === 0 ? "controlFocus" : "text", line)}`);
		}) : [];
		const details = (status?.details ?? []).slice(0, Math.max(0, maxRows - warningRows.length - statusRows.length - 2)).map((row) => ` ${p.fg(row.disabled ? "dim" : row.focused ? "controlFocus" : "muted", truncateToWidth(safeText(stripTerminalSequences(row.text)), room, "…"))}`);
		const pinned = warningRows.length + statusRows.length + details.length;
		const budget = items.length || this.items.length
			? Math.max(0, Math.min(ACTIVITY_BODY_ROWS - statusRows.length - warningRows.length, maxRows - 2 - pinned)) : 0;
		const guidanceRows = statusRows.length + details.length;
		// Animate the whole live block, not its feed alone: warnings borrow a feed row without moving the top border.
		const target = active && (budget || warningRows.length) ? budget + warningRows.length + (guidanceRows ? 0 : 1) : 0;
		if (target !== this.transition.to) this.transition = { from: this.rows(now), to: target, started: now };
		// Pace presentation only: execution, permission checks and results are never buffered here.
		if (active) {
			// A question temporarily hides the feed; resuming must not replay already consumed events.
			const latest = new Map(items.slice(-24).map((item) => [item.id, item]));
			const refresh = (item: ActivityMessage): ActivityMessage => latest.get(item.id) ?? item;
			this.items = this.items.map(refresh); this.queue = this.queue.map(refresh);
			for (const item of latest.values()) if (!this.seen.has(item.id)) { this.seen.add(item.id); this.queue.push(refresh(item)); }
			this.queue = this.queue.slice(-24);
			if (this.queue.length && now >= this.revealAt) { this.items.push(this.queue.shift()!); this.items = this.items.slice(-24); this.revealAt = now + 140; }
		} else this.queue = [];
		if (!maxRows) return [];
		const all = this.items.flatMap((item) => {
			// Cap each message at two terminal rows, including wrapped/multiline commands. Never render controls.
			const label = safeText(stripTerminalSequences(item.text)).slice(0, 2048).replace(/\t/g, "  ");
			const suffix = item.state === "error" ? " · failed" : item.state === "cancelled" ? " · stopped" : "";
			const indent = Math.min(2, Math.max(0, room - 1)), continuation = " ".repeat(indent);
			const lines = wrap(label + suffix, Math.max(1, room - indent)), capped = lines.slice(0, 2);
			if (lines.length > 2) capped[1] = truncateToWidth(capped[1] + " …", Math.max(1, room - indent), "…");
			return capped.map((text, index) => ({ id: item.id, text: ` ${index ? continuation : ""}${text}`, error: item.state === "error", completed: item.state === "success" || item.state === "cancelled" }));
		});
		const end = Math.max(0, all.length - budget);
		const key = JSON.stringify([width, budget, end, this.items.map((item) => item.id)]);
		if (key !== this.tail.key) {
			const position = this.tail.from + (this.tail.to - this.tail.from) * ease((now - this.tail.started) / 280);
			this.tail = { from: Math.min(end, Math.max(0, position)), to: end, started: now, key };
		}
		const position = this.tail.from + (this.tail.to - this.tail.from) * ease((now - this.tail.started) / 280);
		const start = Math.floor(position), fraction = position - start;
		const visibleRows = all.slice(start, start + budget), messageIds = [...new Set(visibleRows.map((line) => line.id))];
		// Delete fully scrolled-out messages, retaining only their ids so a resize or later update cannot replay them.
		const remainingIds = new Set(all.slice(start).map((line) => line.id));
		const removed = all.findIndex((line) => remainingIds.has(line.id));
		if (removed > 0) {
			this.items = this.items.filter((item) => remainingIds.has(item.id));
			this.tail = { ...this.tail, from: this.tail.from - removed, to: this.tail.to - removed,
				key: JSON.stringify([width, budget, end - removed, this.items.map((item) => item.id)]) };
		}
		const visible = visibleRows.map((line) => {
			// Colour and age belong to the message, not its individual wrapped rows.
			const index = messageIds.indexOf(line.id);
			const alpha = index === 0 && end ? Math.max(.08, .7 * (1 - fraction)) : index === 1 && end ? .85 : 1;
			const color = line.error ? palette.failure.edge : !line.completed ? theme.colors.text : theme.colors.muted;
			return p.active ? theme.style(fitTo(line.text, width), { fg: mixColors(palette.surface, color, alpha), bg: palette.surface }) : p.fg("dim", fitTo(line.text, width));
		});
		const feed = [...Array(Math.max(0, budget - visible.length)).fill(""), ...visible];
		const warningSlots = warningRows.length ? warningRows.length + (guidanceRows ? 0 : 1) : 0;
		const count = Math.min(pinned ? feed.length : feed.length + 1, Math.max(0, maxRows - (pinned ? pinned + 2 : 1)), Math.max(0, this.rows(now) - warningSlots));
		// Once closing finishes, an idle region without guidance or a warning has no border or footprint.
		if (!active && !statusText && !warningText && !count) return [];
		// Tiny hosts give the heading row to the warning rather than hiding the shortcut.
		const tinyWarning = !!warningText && !warningRows.length;
		const heading = statusText && !statusRows.length ? ` ${truncateToWidth(`${clean(status?.title ?? "Next")}: ${paragraphs.join(" ")}`, Math.max(0, width - 4), "…")} ` : active || warningText ? " Activity " : pinned ? ` ${clean(status?.title ?? "Next")} ` : count ? " Activity " : "";
		const borderText = fitTo(rule(2) + heading + rule(Math.max(0, width - 2 - heading.length)), width);
		const border = tinyWarning ? warningText : p.fg("pageBorder", borderText);
		// Next guidance and failure labels are never clipped by the feed's opening/closing or oldest-message fade.
		const body = pinned
			? [...(count ? feed.slice(-count) : []), ...warningRows, ...statusRows, ...details, p.fg("pageBorder", rule(width))]
			: [...feed, p.fg("pageBorder", rule(width))].slice(budget + 1 - count);
		this.warningRow = warningRows.length ? 1 + count : tinyWarning ? 0 : -1;
		this.layout = { status: statusRows.length ? 1 + count + warningRows.length : statusText && !tinyWarning ? 0 : -1, details: statusRows.length ? 1 + count + warningRows.length + statusRows.length : -1, detailRows: statusRows.length ? details.length : 0 };
		return [border, ...body].map((line) => fitTo(line, width));
	}
}
