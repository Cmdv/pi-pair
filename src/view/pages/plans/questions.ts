/** The shared question pane, embedded in the scrolling Plan centre. No panel or session changes. */
import { Key, matchesKey } from "@earendil-works/pi-tui";
import type { Task } from "../../../core/plans/plan.ts";
import { chooseQuestion, questionKey, questionPane } from "../../components/question-pane.ts";
import { Sheet } from "../../components/sheet.ts";
import { isOn, type Ctx, type Nav } from "../../shell/state.ts";
import { wrap } from "../../theme/paint.ts";

const PREFIX = "plan-q:";
function controller(c: Ctx, nav: Nav) {
	const ask = nav.planQuestions?.(), state = c.s.planQuestions;
	if (!ask || !state) return;
	const selected = c.s.sel[c.s.place] ?? "";
	const local = { ...c.s, modalSel: selected.startsWith(`${PREFIX}opt:`) ? Number(selected.slice(`${PREFIX}opt:`.length)) : state.index };
	let closed = false;
	const sync = () => { state.index = local.modalSel; c.s.sel[c.s.place] = closed ? "plan-questions" : `${PREFIX}opt:${local.modalSel}`; c.s.reveal = true; };
	const navigation: Nav = { ...nav, close() { closed = true; state.expanded = false; c.s.sel[c.s.place] = "plan-questions"; } };
	return { ask, state, local, sync, navigation };
}
export function planQuestionBlock(c: Ctx, nav: Nav, sheet: Sheet, task: Task): void {
	if (!task.questions.length) return;
	const model = controller(c, nav); if (!model) return;
	const { ask, state, local, navigation, sync } = model;
	const pending = Object.keys(task.pendingAnswers ?? {}).length, answered = task.questions.filter((q) => q.answer !== undefined).length;
	if (state.pending && !pending && answered === task.questions.length) state.expanded = false;
	state.pending = !!pending;
	const forced = answered < task.questions.length || !!pending, expanded = forced || state.expanded;
	const label = expanded ? `▾ Questions · ${answered} of ${task.questions.length} answered` : `▸ Questions · ${answered} answered · all submitted`;
	const hint = forced ? answered < task.questions.length && !ask.reviewOnly ? "Answer questions" : "Review answers" : `${expanded ? "Hide" : "Show"} answers`;
	const toggle = () => { if (!forced) state.expanded = !state.expanded; c.s.sel[c.s.place] = forced ? `${PREFIX}opt:${state.index}` : "plan-questions"; c.s.reveal = true; };
	sheet.add(wrap(` ${isOn(c, "plan-questions") ? c.p.fg("controlFocus", "▏") : ""}${c.p.bold(c.p.fg("pageHeading", label))}  ${c.p.fg("key", "?")} ${c.p.fg("muted", hint)}`, c.w), "plan-questions", toggle);
	Object.assign(sheet.rects.at(-1)!, { key: "?", label: "Questions" });
	if (!expanded) { sheet.add([""]); return; }
	const pane = questionPane({ ...c, s: local }, ask, c.w, navigation), offset = sheet.lines.length;
	sheet.add(pane.lines);
	for (const r of pane.rects) sheet.rects.push({ ...r, id: PREFIX + r.id, y: offset + r.y, act: () => { const result = r.act?.(); sync(); return result; } });
	if (pane.fixed?.lines.length) {
		const y = sheet.lines.length; sheet.add(pane.fixed.lines);
		for (const r of pane.fixed.rects) sheet.rects.push({ ...r, id: PREFIX + r.id, y: y + r.y, act: () => { local.modalSel = Number(r.id.slice(4)); const result = chooseQuestion(local, navigation, ask, local.modalSel); sync(); return result; } });
	}
	if (pending) sheet.add([` ${c.p.fg("warning", `● ${pending} ${pending === 1 ? "answer" : "answers"} not submitted yet`)}`]);
	sheet.add([c.p.fg("pageBorder", "─".repeat(c.w)), ""]);
}
/** Consume only the pane's local keys; the surrounding panels retain their arrows and fold state. */
export function planQuestionKey(c: Ctx, nav: Nav, data: string): boolean {
	const model = controller(c, nav); if (!model) return false;
	const { ask, state, local, navigation, sync } = model, id = c.s.sel[c.s.place] ?? "";
	if (!ask.input && !id.startsWith(PREFIX)) return false;
	if (!ask.input) {
		if (matchesKey(data, Key.tab) || matchesKey(data, "shift+tab")) return false;
		if (matchesKey(data, Key.left) && local.modalSel < ask.questions.length || matchesKey(data, Key.up) && local.modalSel === 0) return false;
		if (![Key.enter, Key.up, Key.down, Key.left, Key.right, Key.escape].some((key) => matchesKey(data, key))) return false;
	}
	void Promise.resolve(questionKey(local, navigation, ask, data)).catch(nav.error); sync(); state.index = local.modalSel; return true;
}
