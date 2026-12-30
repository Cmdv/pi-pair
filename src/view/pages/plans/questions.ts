/** The shared question pane, embedded in the scrolling Plan centre and always open. No panel or session changes. */
import { Key, matchesKey } from "@earendil-works/pi-tui";
import type { Task } from "../../../core/plans/plan.ts";
import { chooseQuestion, paneEnd, questionKey, questionPane } from "../../components/question-pane.ts";
import { ruledHeading } from "../../components/workspace-layout.ts";
import { Sheet } from "../../components/sheet.ts";
import type { Ctx, Nav } from "../../shell/state.ts";

const PREFIX = "plan-q:";
/** Whether the questions have the keys: their index, a choice, the answer field or Submit. */
export const questionsFocused = (c: Pick<Ctx, "s">) => (c.s.sel[c.s.place] ?? "").startsWith(PREFIX) && !c.s.listFocus && !c.s.chatFocus && !c.s.modal && !c.s.prompt;
function controller(c: Ctx, nav: Nav) {
	const ask = nav.planQuestions?.(), state = c.s.planQuestions;
	if (!ask || !state) return;
	const selected = c.s.sel[c.s.place] ?? "";
	// The choices' click handlers keep this copy. It must not carry the last frame's click targets,
	// or every frame keeps the one before it alive for as long as the questions stay on screen.
	const local = { ...c.s, rects: [], navRects: [], modalSel: selected.startsWith(`${PREFIX}opt:`) ? Number(selected.slice(`${PREFIX}opt:`.length)) : state.index };
	const sync = () => { state.index = local.modalSel; c.s.sel[c.s.place] = `${PREFIX}opt:${local.modalSel}`; c.s.reveal = true; };
	// Saved questions stay open: nothing closes them, and Esc goes back through the page instead.
	const navigation: Nav = { ...nav, close() {} };
	return { ask, state, local, sync, navigation, focused: questionsFocused(c) };
}
/** Focus the selected question without changing which one it is, or any panel's fold. */
export function focusQuestions(c: Pick<Ctx, "s">): boolean {
	const state = c.s.planQuestions; if (!state) return false;
	c.s.sel[c.s.place] = `${PREFIX}opt:${Math.max(0, Math.min(state.ask.tab, state.ask.questions.length - 1))}`; c.s.listFocus = false; c.s.chatFocus = undefined; c.s.inPanel = false; c.s.reveal = true;
	return true;
}
export function planQuestionBlock(c: Ctx, nav: Nav, sheet: Sheet, task: Task): void {
	if (!task.questions.length) return;
	const model = controller(c, nav); if (!model) return;
	const { ask, local, navigation, sync, focused } = model, { p, w } = c;
	const answered = task.questions.filter((q) => q.answer !== undefined).length;
	// The heading's rule turns heavy and blue while the questions have the keys; ? or a click on it focuses the selected question.
	const heading = sheet.lines.length;
	sheet.add([` ${ruledHeading(c, "Questions", Math.max(1, w - 1), `${answered} of ${task.questions.length} answered`, focused)}`, ""]);
	sheet.place("plan-questions", heading, 0, w, 1, () => { focusQuestions(c); });
	Object.assign(sheet.rects.at(-1)!, { key: "?", label: "Questions", mouseOnly: true });
	const pane = questionPane({ ...c, s: local }, ask, w, navigation, focused), offset = sheet.lines.length;
	sheet.add(pane.lines);
	for (const r of pane.rects) sheet.rects.push({ ...r, id: PREFIX + r.id, y: offset + r.y, revealFrom: heading, act: () => { const result = r.act?.(); sync(); return result; } });
	if (pane.fixed?.lines.length) {
		sheet.add([""]);
		const y = sheet.lines.length; sheet.add(pane.fixed.lines);
		for (const r of pane.fixed.rects) sheet.rects.push({ ...r, id: PREFIX + r.id, y: y + r.y, revealFrom: heading, act: () => { local.modalSel = Number(r.id.slice(4)); const result = chooseQuestion(local, navigation, ask, local.modalSel); sync(); return result; } });
	}
	// The section's bottom border, so the brief below doesn't read as part of the questions.
	sheet.add(["", ` ${p.fg("borderMuted", "─".repeat(Math.max(1, w - 2)))}`, ""]);
}
/** Leave the questions for the page's next control below (or above) them, never one of their own choices. */
function leave(c: Ctx, down: boolean): void {
	const own = (id: string) => id.startsWith(PREFIX);
	const rects = c.s.navRects.filter((r) => r.region === "page" && !r.mouseOnly && r.w > 0);
	const anchor = rects.find((r) => r.id === c.s.sel[c.s.place] && own(r.id)); if (!anchor) return;
	// The task rail has no side-lane marker, but scrolls independently: its screen y coordinates
	// cannot be compared to the centre's, especially when either panel has scrolled.
	const page = rects.filter((r) => r.lane === anchor.lane && r.scroll === anchor.scroll);
	const pane = page.filter((r) => own(r.id));
	const top = Math.min(...pane.map((r) => r.y)), bottom = Math.max(...pane.map((r) => r.y + r.h));
	const next = down ? page.filter((r) => !own(r.id) && r.y >= bottom).sort((a, b) => a.y - b.y || a.x - b.x)[0]
		: page.filter((r) => !own(r.id) && r.y + r.h <= top).sort((a, b) => b.y - a.y || a.x - b.x)[0];
	if (next) { c.s.sel[c.s.place] = next.id; c.s.reveal = true; }
}
/** Consume only the pane's local keys; the surrounding panels retain their arrows and fold state. */
export function planQuestionKey(c: Ctx, nav: Nav, data: string): boolean {
	const model = controller(c, nav); if (!model) return false;
	const { ask, state, local, navigation, sync, focused } = model;
	// Retain an unfinished Other draft, but only its focused pane may receive input.
	if (!focused) return false;
	if (!ask.input) {
		if (matchesKey(data, Key.tab) || matchesKey(data, "shift+tab") || matchesKey(data, Key.escape)) return false;
		if (matchesKey(data, Key.left) && local.modalSel < ask.questions.length) return false;
		if (matchesKey(data, Key.up) && local.modalSel === 0) { leave(c, false); return true; }
		if (matchesKey(data, Key.down) && paneEnd(ask, local.modalSel)) { leave(c, true); return true; }
		if (![Key.enter, Key.up, Key.down, Key.left, Key.right].some((key) => matchesKey(data, key))) return false;
	}
	void Promise.resolve(questionKey(local, navigation, ask, data)).catch(nav.error); sync(); state.index = local.modalSel; return true;
}
