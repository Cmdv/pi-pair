/** Chat uses Pi's message styling; page panes keep their compact words-only slice. */
import { getMarkdownTheme } from "@earendil-works/pi-coding-agent";
import { Markdown, stripTerminalSequences } from "@earendil-works/pi-tui";
import type { Said } from "../core/conversation.ts";
import { fitTo, wrap, SPIN, safeText } from "./paint.ts";
import { Sheet, bar, section } from "./shared.ts";
import { PLACES, PARENT, type Ctx, type Nav } from "./state.ts";

export const words = (item: Said) => item.kind === "said" || item.kind === "request";
const messages = new WeakMap<Said, { theme: Ctx["t"]; component: Markdown }>();
function chatLines(c: Ctx, item: Said, width: number): string[] {
	let cached = messages.get(item);
	if (!cached || cached.theme !== c.t) {
		cached = { theme: c.t, component: new Markdown(safeText(item.text).trim(), 1, 0, getMarkdownTheme()) };
		messages.set(item, cached);
	}
	return cached.component.render(width).map((line) => c.p.active ? line : c.t.fg("dim", stripTerminalSequences(line)));
}
export function talkLines(c: Ctx, item: Said, w: number): string[] {
	const { p } = c, tone = item.who === "Model" ? "accent" : item.who === "You" ? "success" : "warning", g = ` ${p.fg(tone, "│")}`;
	return [`${g} ${p.fg(tone, p.bold(item.who))} ${p.fg("dim", new Date(item.time).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }))}`,
		...wrap(p.fg("text", safeText(item.text)), w - 4).map((line) => `${g} ${line}`)];
}
export function conversation(c: Ctx, nav: Nav, key: string | undefined, w: number): Sheet {
	const { p, s, shell } = c, sheet = new Sheet(), items = key ? shell.conversation.words(key) : shell.conversation.all();
	if (!items.length) sheet.add([` ${p.fg("dim", "Nothing said yet.")}`, ""]);
	for (const item of items) {
		const id = `talk:${item.id}`, open = s.open.has(id), toggle = !key && item.detail ? () => nav.toggle(id) : undefined;
		const place = PLACES.find(([place]) => place === (PARENT[item.home.place] ?? item.home.place))?.[1] ?? "Chat";
		const label = safeText(item.home.label).replace(/^Lesson\b/, "Learn");
		const context = item.home.key === "talk" ? "" : label === place || label.startsWith(`${place} · `) ? label : `${place} · ${label}`;
		const card = !key && words(item), marker = toggle ? bar(c, id) : " ";
		let lines: string[];
		if (card) {
			const badge = context ? p.bg("selectedBg", p.fg(place === "Work" ? "warning" : place === "Learn" ? "success" : "accent", p.bold(` ${context} `))) : "";
			const heading = `${marker}${p.bold(p.fg(item.who === "You" ? "success" : "accent", item.who))}${badge ? `  ${badge}` : ""}${item.kind === "request" ? p.fg("dim", " · Pair request") : ""}`;
			if (sheet.lines.at(-1) !== "") sheet.add([""]);
			lines = ["", fitTo(heading, w), "", ...chatLines(c, item, w)];
		} else if (words(item)) lines = talkLines(c, item, w);
		else {
			const icon = item.kind === "thinking" ? "…" : item.kind === "tool" ? item.toolState === "error" ? "✗" : item.toolState === "success" ? "✓" : "⚙" : "·";
			const tone = item.toolState === "error" ? "error" : item.kind === "tool" && !item.toolState ? "warning" : "muted";
			// Breadcrumbs stop terminal path auto-linking from stealing collapsed-row clicks.
			const text = toggle && !open ? safeText(item.text).replace(/[\\/]/g, " › ") : safeText(item.text);
			lines = [fitTo(`${marker} ${p.fg(tone, icon)} ${p.fg("muted", text)}`, w)];
		}
		if (open && item.detail && !key) lines.push(...safeText(item.detail).split("\n").flatMap((text) => wrap(p.fg("dim", text), w - 6).map((line) => `   ${p.fg("borderMuted", "┊")} ${line}`)));
		const background = item.who === "You" ? "userMessageBg" : "customMessageBg";
		const drawn = card ? [...lines, ""].map((line) => p.bg(background, fitTo(line, w))) : lines;
		sheet.add([...drawn, ...(words(item) ? [""] : [])], toggle ? id : undefined, toggle, toggle);
	}
	const running = shell.runs.serving ?? shell.runs.pending[0];
	if (running?.open && (!key || running.home.key === key)) {
		const status = key ? wrap(p.fg("warning", `${SPIN[s.frame % 10]} working${running.purpose === "plan" && running.scope.step === "approve" ? " · building the task from your answers and conversation" : "…"}`), w - 2).map((line) => ` ${line}`) : [""];
		sheet.add(status);
	}
	for (const item of (key ? shell.queue.for(key) : shell.queue.items)) sheet.add([` ${p.fg("warning", "⏳ queued")} ${p.fg("muted", `${safeText(item.label)}${key ? "" : ` · ${safeText(item.home.label)}`}`)}`]);
	sheet.bottom = true;
	return sheet;
}
export function pane(c: Ctx, nav: Nav, key: string, w: number): Sheet {
	const sheet = new Sheet(); sheet.add([section(c, "Conversation"), ""]);
	const body = conversation(c, nav, key, w);
	sheet.add(body.lines); sheet.take(body, 0, 2, w); sheet.bottom = true;
	return sheet;
}
