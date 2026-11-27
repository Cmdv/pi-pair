/** Keys uses the same enabled controls that the frame routes, not a second action list. */
import { PLACES, subjectOf, tabAvailable, type Ctx, type Modal, type Rect } from "./state.ts";
export type KeyRow = [string, string];
export function actionKeys(rects: readonly Rect[]): KeyRow[] {
	const seen = new Set<string>();
	return rects.flatMap((rect): KeyRow[] => {
		if (!rect.key || !rect.label || !rect.act || seen.has(rect.key)) return [];
		seen.add(rect.key);
		return [[rect.key, rect.label]];
	});
}
export function globalKeys(c: Ctx): KeyRow[] {
	if (c.s.modal && c.s.modal.kind !== "keys") return [["k", "Keys"], ["esc", "Cancel or close"]];
	const tabs = PLACES.filter(([place]) => tabAvailable(c, place)).map(([place, name, key]): KeyRow => [place === "talk" ? "π / Alt+P" : key, place === "talk" ? "Pi chat" : name]);
	return [...tabs, ["o", "Options"], ["b / esc", "Back"], ["k", "Keys"],
		...(!c.s.previewProject ? [["i", "Write in Pi's prompt"] as KeyRow] : []),
		...(c.s.modal?.kind === "keys" && c.s.modal.here.some(([key]) => key === "r") ? [["r", "Reply"] as KeyRow] : []),
		...(c.s.ask || subjectOf(c)?.kind === "plan" && c.s.planQuestions ? [["?", "Questions"] as KeyRow] : []),
		["Ctrl+C", "Stop Pi; leave navigation for the prompt"], ["Shift+Esc", "Write in Pi's prompt"], ["Ctrl+Alt+/", "Pair or Pi chat"]];
}
export function modalKeys(modal: Modal): KeyRow[] {
	if (modal.kind === "options") return [...actionKeys(modal.controls), ["↑↓ / tab", "Move between controls"], ["enter / space", "Open or choose"], ["1–4", "Jump to section"]];
	if (modal.kind === "work-setup" || modal.kind === "form") return [["tab", "Next field or action"], ["↑↓", "Move at text edges"], ["enter", "Next field or choose"], [modal.kind === "work-setup" ? "Shift+Enter / Ctrl+J" : "Shift+Enter", "Add a line"], ["esc", "Cancel"]];
	if (modal.kind === "ask") return [["↑↓", "Question or choice"], ["→ / ←", "Choices or questions"], ["enter", "Choose"], ["tab", "Actions"], ["esc", "Cancel"]];
	if (modal.kind === "review") return [["↑↓", "File or scroll"], ["enter", "Open diff"], ...(modal.overview ? [["v", "Open diff in Pair"]] : [["[ / ]", "Comparison"], ["m", "Mark reviewed"]]) as KeyRow[], ["tab", "Details"], ...(modal.handbacks ? [["←→", "Earlier or later handback"], ["e", "Earlier handbacks"]] as KeyRow[] : []), ["esc", "Back"]];
	if (modal.kind === "plan-brief") return [["←→", "Brief or Research"], ["↑↓ / PgUp / PgDn", "Scroll"], ["enter / esc", "Close"]];
	if (modal.kind === "list" || modal.kind === "rules" || modal.kind === "projects") return [["↑↓", "Row"], ["enter", "Choose"], ["f", "Filter"], ...(modal.kind === "projects" ? [["←→", "Choose or Manage"]] as KeyRow[] : []), ["esc", "Clear filter or close"]];
	return [["↑↓ / ←→ / tab", "Move between choices and actions"], ["enter", "Choose"], ...(modal.kind === "choice" && modal.reading ? [["PgUp / PgDn", "Scroll"]] as KeyRow[] : []), ["esc", "Cancel or close"]];
}
