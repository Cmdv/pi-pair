/** Chat uses Pi's message styling; page panes keep their compact words-only slice. */
import { getMarkdownTheme, UserMessageComponent } from "@earendil-works/pi-coding-agent";
import { Markdown, stripTerminalSequences, type Component } from "@earendil-works/pi-tui";
import type { Said } from "../core/conversation.ts";
import { fitTo, wrap, SPIN, safeText } from "./paint.ts";
import { Sheet, bar, section } from "./shared.ts";
import type { Ctx, Nav } from "./state.ts";

export const words = (item: Said) => item.kind === "said" || item.kind === "request";
const messages = new WeakMap<Said, { theme: Ctx["t"]; component: Component }>();
function chatLines(c: Ctx, item: Said, width: number): string[] {
	let cached = messages.get(item);
	if (!cached || cached.theme !== c.t) {
		cached = { theme: c.t, component: item.who === "You" ? new UserMessageComponent(safeText(item.text)) : new Markdown(safeText(item.text).trim(), 1, 0, getMarkdownTheme()) };
		messages.set(item, cached);
	}
	// Pi strips shell zones before overlay composition; our embedded messages must do the same.
	return cached.component.render(width).map((line) => {
		const clean = line.replace(/\x1b\]133;[ABC]\x07/g, "");
		return c.p.active ? clean : c.t.fg("dim", stripTerminalSequences(clean));
	});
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
		const more = toggle && !open ? p.fg("dim", `  ⇥ ${item.kind === "tool" ? "input and output" : item.kind === "thinking" ? "all of it" : "what Pair sent"}`) : "";
		const where = key ? "" : p.fg("dim", `  · ${safeText(item.home.label)}`);
		const native = !key && words(item);
		const lines = native ? chatLines(c, item, w) : words(item) ? talkLines(c, item, w) : [` ${p.fg("borderMuted", "│")} ${item.kind === "thinking" ? p.fg("muted", "… thinking") : `${p.fg("muted", item.kind === "tool" ? "⚙" : "·")} ${p.fg("text", safeText(item.text))}`}`];
		if (!native) lines[0] = fitTo(lines[0] + more + where, w);
		else if (toggle) lines.unshift(fitTo(` ${more}${where}`, w));
		if (open && item.detail && !key) lines.push(...safeText(item.detail).split("\n").flatMap((text) => wrap(p.fg("dim", text), w - 6).map((line) => `   ${p.fg("borderMuted", "┊")} ${line}`)));
		const drawn = lines.map((line, i) => toggle && (!native || i === 0) ? bar(c, id) + line.slice(1) : line);
		const background = item.toolState === "error" ? "toolErrorBg" : item.toolState === "success" ? "toolSuccessBg" : "toolPendingBg";
		sheet.add([...(!key && item.kind === "tool" ? drawn.map((line) => c.t.bg(background, fitTo(line, w))) : drawn), ...(words(item) ? [""] : [])], toggle ? id : undefined, toggle, toggle);
	}
	const running = shell.runs.serving ?? shell.runs.pending[0];
	if (running?.open && (!key || running.home.key === key)) sheet.add(wrap(p.fg("warning", `${SPIN[s.frame % 10]} working${running.purpose === "plan" && running.scope.step === "approve" ? " · building the task from your answers and conversation" : key ? "…" : ` · ${safeText(running.home.label)}`}`), w - 2).map((line) => ` ${line}`));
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
