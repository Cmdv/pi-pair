/** Settings-style action browser. Selecting a row only previews it; buttons run the action. */
import { Key, matchesKey } from "@earendil-works/pi-tui";
import type { Ctx, Nav, State } from "../shell/state.ts";
import { safeText, wrap } from "../theme/paint.ts";
import { dialogHint, dialogRow } from "./dialog.ts";
import { modalBox } from "./modal-frame.ts";
import { listRow, Sheet } from "./sheet.ts";

export type PanelButton = { label: string; run(): unknown; disabled?: boolean; keepOpen?: boolean };
export type PanelItem = { label: string; detail: string; buttons: PanelButton[] };
export type ActionPanel = { kind: "action-panel"; title: string; caption: string; selected: number; items: PanelItem[]; footer?: PanelButton[]; closeLabel?: string };
const footer = (m: ActionPanel): PanelButton[] => [...(m.footer ?? []), { label: m.closeLabel ?? "Close", run() {} }];
const buttons = (m: ActionPanel) => [...m.items[m.selected].buttons, ...footer(m)];

export function panelCard(c: Ctx, m: ActionPanel, width: number, maxH: number) {
	const { p, s } = c, sheet = new Sheet(), rail = new Sheet(), detail = new Sheet(), wide = width >= 52;
	const inner = width - 2, left = wide ? Math.min(27, Math.floor(inner * .37)) : inner, x = wide ? left + 2 : 0, room = inner - x;
	const item = m.items[m.selected], n = m.items.length;
	sheet.sticky = wrap(p.fg("muted", safeText(m.caption)), inner - 2).map(line => ` ${line}`);
	for (const [i, row] of m.items.entries()) {
		const current = i === m.selected;
		const text = listRow(c, left - (wide ? 1 : 0), { title: p.fg(current ? "text" : "muted", safeText(row.label)), focused: current, alternate: i % 2 === 1 });
		rail.add([text + (wide ? p.fg("borderMuted", "│") : "")]); rail.place(`opt:${i}`, i, 0, left, 1);
		if (wide) rail.rects.at(-1)!.current = current;
	}
	detail.add([` ${p.bold(p.fg("pageHeading", safeText(item.label)))}`, ...wrap(p.fg("text", safeText(item.detail)), room - 2).map(line => ` ${line}`), ""]);
	const row = (picks: PanelButton[], offset: number, w: number) => dialogRow(c, picks.map(b => b.label), s.modalSel, w, picks.filter(b => b.disabled).map(b => b.label), offset);
	const actions = row(item.buttons, n, room); detail.take(actions, 0, detail.lines.length, room); detail.add(actions.lines);
	if (!wide) { sheet.take(rail, 0, 0, left); sheet.add([...rail.lines, ""]); }
	sheet.take(detail, x, sheet.lines.length, room); sheet.add(detail.lines.map(line => " ".repeat(x) + line));
	if (wide) while (sheet.lines.length < Math.min(n, maxH)) sheet.add([""]);
	sheet.fixed = row(footer(m), n + item.buttons.length, inner);
	const card = modalBox(p, sheet, width, { title: m.title, right: dialogHint(c) });
	if (wide) { card.rail = rail; card.railW = left; }
	return card;
}
export function panelChoose(s: State, nav: Nav, m: ActionPanel, i: number) {
	if (i < 0) return;
	if (i < m.items.length) { m.selected = s.modalSel = i; s.scroll.modal = 0; s.reveal = true; return; }
	const button = buttons(m)[i - m.items.length]; if (!button || button.disabled) return;
	if (!button.keepOpen) nav.close();
	return button.run();
}
export function panelKey(s: State, nav: Nav, m: ActionPanel, data: string) {
	const n = m.items.length, rail = s.modalSel < n, enabled = buttons(m).flatMap((button, i) => button.disabled ? [] : [n + i]);
	const focus = [m.selected, ...enabled], at = focus.indexOf(s.modalSel);
	s.reveal = true;
	if (matchesKey(data, Key.escape)) return nav.close();
	if (rail && (matchesKey(data, Key.up) || matchesKey(data, Key.down) || matchesKey(data, Key.home) || matchesKey(data, Key.end))) {
		const to = matchesKey(data, Key.home) ? 0 : matchesKey(data, Key.end) ? n - 1 : m.selected + (matchesKey(data, Key.up) ? -1 : 1);
		return panelChoose(s, nav, m, Math.max(0, Math.min(n - 1, to)));
	}
	if (matchesKey(data, Key.enter) || data === " ") { if (rail) s.modalSel = enabled[0]; else return panelChoose(s, nav, m, s.modalSel); }
	else if (matchesKey(data, Key.left) && !rail) s.modalSel = m.selected;
	else if (matchesKey(data, Key.right) || matchesKey(data, Key.tab) || matchesKey(data, Key.down)) s.modalSel = focus[(at + 1) % focus.length];
	else if (matchesKey(data, "shift+tab") || matchesKey(data, Key.up)) s.modalSel = focus[(at - 1 + focus.length) % focus.length];
}
