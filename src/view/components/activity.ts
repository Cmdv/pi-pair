/** A reusable, non-interactive activity region. Hosts choose its lane; it never owns focus or history. */
import type { Theme } from "@earendil-works/pi-coding-agent";
import { mixColors, stripTerminalSequences, truncateToWidth } from "@earendil-works/pi-tui";
import { fitTo, rule, safeText, wrap, type Paint } from "../theme/paint.ts";
import { paletteFor } from "../theme/palette.ts";
import { ACTIVITY_ERROR_LIFETIME } from "../../app/conversation.ts";

export type ActivityMessage = { id: string; text: string; state?: "running" | "success" | "error" | "cancelled" };
export type ActivityStatus = { title: string; text: string; nextSteps?: readonly string[]; expanded?: boolean; focused?: boolean; details?: readonly { text: string; focused?: boolean; disabled?: boolean }[] };
type Options = { theme: Theme; p: Paint; width: number; maxRows: number; active: boolean; items: readonly ActivityMessage[]; status?: ActivityStatus; warning?: string; warningTime?: number; now?: number };
const ease = (progress: number) => 1 - (1 - Math.max(0, Math.min(1, progress))) ** 2;
const errorAlpha = (now: number, at: number) => Math.max(0, Math.min(1, (ACTIVITY_ERROR_LIFETIME - (now - at)) / 2000));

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
	private active = false;
	private warningTime?: number;
	private rows(now: number) {
		const { from, to, started } = this.transition;
		return Math.round(from + (to - from) * ease((now - started) / 100));
	}
	animating(now = Date.now()): boolean {
		return !!this.queue.length || this.transition.from !== this.transition.to && now - this.transition.started < 120
			|| this.tail.from !== this.tail.to && now - this.tail.started < 300
			|| this.warningTime !== undefined && now - this.warningTime >= ACTIVITY_ERROR_LIFETIME - 2000 && now - this.warningTime < ACTIVITY_ERROR_LIFETIME;
	}
	render({ theme, p, width, maxRows, active, items, status, warning, warningTime, now = Date.now() }: Options): string[] {
		width = Math.max(1, width); maxRows = Math.max(0, maxRows);
		this.layout = { status: -1, details: -1, detailRows: 0 }; this.warningRow = -1;
		const clean = (text: string) => safeText(stripTerminalSequences(text)).replace(/\s+/g, " ").trim();
		const room = Math.max(1, width - 2), statusText = status?.text.trim() ? clean(status.text).slice(0, 2048) : "";
		const label = status?.expanded === undefined ? statusText : `${status.expanded ? "▾" : "▸"} ${statusText}`;
		const suggestions = (status?.nextSteps ?? []).slice(0, 3).map((line) => `• ${clean(line).slice(0, 300)}`);
		const palette = paletteFor(theme);
		this.warningTime = warning ? warningTime ?? this.warningTime ?? now : undefined;
		const warningOpacity = this.warningTime === undefined ? 0 : errorAlpha(now, this.warningTime);
		const warningText = warning && warningOpacity ? clean(warning).slice(0, 512) : "";
		const warningInk = (text: string) => p.active ? theme.style(text, { fg: mixColors(palette.surface, palette.failure.edge, warningOpacity) }) : p.fg("dim", text);
		const warningRows = warningText && maxRows >= 3 ? [` ${warningInk(truncateToWidth(warningText, room, "…"))}`] : [];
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
		const budget = Math.max(0, Math.min(6 - statusRows.length - warningRows.length, maxRows - 2 - pinned));
		const guidanceRows = statusRows.length + details.length;
		// Animate the whole live block, not its feed alone: warnings borrow a feed row without moving the top border.
		const target = active && (budget || warningRows.length) ? budget + warningRows.length + (guidanceRows ? 0 : 1) : 0;
		if (target !== this.transition.to) this.transition = { from: this.rows(now), to: target, started: now };
		// Pace presentation only: execution, permission checks and results are never buffered here.
		if (active) {
			if (!this.active) { this.items = []; this.queue = []; this.seen.clear(); this.revealAt = now; this.tail.key = ""; }
			const latest = new Map(items.slice(-24).map((item) => [item.id, item]));
			const refresh = (item: ActivityMessage): ActivityMessage => latest.get(item.id) ?? item;
			this.items = this.items.map(refresh); this.queue = this.queue.map(refresh);
			for (const item of latest.values()) if (!this.seen.has(item.id)) { this.seen.add(item.id); this.queue.push(refresh(item)); }
			this.queue = this.queue.slice(-24);
			if (this.queue.length && now >= this.revealAt) { this.items.push(this.queue.shift()!); this.items = this.items.slice(-24); this.revealAt = now + 140; }
			this.seen = new Set([...latest.keys(), ...this.items.map((item) => item.id), ...this.queue.map((item) => item.id)]);
		} else this.queue = [];
		this.active = active;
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
		// Warnings stay outside feed overflow while supplied; tiny hosts keep them in the rule.
		const tinyWarning = !!warningText && !warningRows.length;
		const heading = tinyWarning ? ` ${truncateToWidth(warningText, Math.max(0, width - 4), "…")} ` : statusText && !statusRows.length ? ` ${truncateToWidth(`Next: ${paragraphs.join(" ")}`, Math.max(0, width - 4), "…")} ` : active ? " Activity " : pinned ? " Next " : count ? " Activity " : "";
		const borderText = fitTo(rule(2) + heading + rule(Math.max(0, width - 2 - heading.length)), width);
		const border = tinyWarning ? warningInk(borderText) : p.fg("pageBorder", borderText);
		// Next guidance and failure labels are never clipped by the feed's opening/closing or oldest-message fade.
		const body = pinned
			? [...(count ? feed.slice(-count) : []), ...warningRows, ...statusRows, ...details, p.fg("pageBorder", rule(width))]
			: [...feed, p.fg("pageBorder", rule(width))].slice(budget + 1 - count);
		this.warningRow = warningRows.length ? 1 + count : tinyWarning ? 0 : -1;
		this.layout = { status: statusRows.length ? 1 + count + warningRows.length : statusText && !tinyWarning ? 0 : -1, details: statusRows.length ? 1 + count + warningRows.length + statusRows.length : -1, detailRows: statusRows.length ? details.length : 0 };
		return [border, ...body].map((line) => fitTo(line, width));
	}
}
