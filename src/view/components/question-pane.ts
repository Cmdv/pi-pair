/** One question pane for a transient ask or saved Plan questions. Only the host decides where answers go. */
import { Key, matchesKey } from "@earendil-works/pi-tui";
import type { Ask, Ctx, Nav, State } from "../shell/state.ts";
import { safeText, fitTo, wrap, W } from "../theme/paint.ts";
import { filledChip } from "./chip.ts";
import { dialogRow } from "./dialog.ts";
import { Sheet } from "./sheet.ts";
import { fieldKey, inputField } from "./text-input.ts";

const saving = (m: Ask, i: number) => !!m.saved && !!m.answers[i] && m.recorded?.[i]?.answer !== m.answers[i]?.answer;
const choices = (m: Ask) => m.reviewOnly ? [] : [...m.questions[m.tab].options, ...(m.questions[m.tab].closed ? [] : ["Other…"])];
const submitReady = (m: Ask) => !m.reviewOnly && m.answers.every((answer, i) => answer && !saving(m, i)) && (!m.saved || !!m.unsent?.().length);
const foot = (m: Ask) => m.inline ? m.reviewOnly || !m.unsent?.().length && m.answers.every(Boolean) ? [] : ["Submit answers"] : m.reviewOnly ? ["Close"] : ["Submit answers", "Cancel"];
const footerAt = (m: Ask) => m.questions.length + choices(m).length;
export function openQuestionsPane(s: State, m: Ask, review = false) {
	m.tab = Math.max(0, Math.min(m.tab, m.questions.length - 1));
	s.modalSel = review && submitReady(m) ? footerAt(m) : m.tab;
}
const focus = (s: State, m: Ask, i: number) => { if (i < m.questions.length) m.tab = i; s.modalSel = i; s.reveal = true; };
function save(s: State, m: Ask, text: string, typed: boolean) {
	const index = m.tab;
	if (m.reviewOnly || saving(m, index) || !text.trim()) return;
	const old = m.answers[index], value = { answer: text, typed };
	m.answers[index] = value; m.input = undefined;
	if (m.saved && old?.answer !== text) m.save?.(index, value);
	const n = m.questions.length;
	for (let step = 1; step <= n; step++) { const i = (index + step) % n; if (!m.answers[i]) { focus(s, m, i); return; } }
	// Keep focus on Submit even if the last local save is still settling. Use a stable choice count.
	focus(s, m, footerAt(m));
}
const enterChoices = (s: State, m: Ask) => {
	if (!choices(m).length || saving(m, m.tab)) return;
	const q = m.questions[m.tab], answer = m.answers[m.tab];
	focus(s, m, m.questions.length + (answer?.typed ? q.options.length : Math.max(0, q.options.indexOf(answer?.answer ?? ""))));
};
export function chooseQuestion(s: State, nav: Nav, m: Ask, i: number) {
	const n = m.questions.length;
	if (i < n) { focus(s, m, i); return enterChoices(s, m); }
	const index = i - n, q = m.questions[m.tab];
	if (i >= footerAt(m)) {
		const action = foot(m)[i - footerAt(m)];
		if (action === "Submit answers") { if (!submitReady(m)) return; nav.close(); return m.done(m.answers); }
		if (action === "Cancel" || action === "Close") { nav.close(); return m.cancel?.(); }
		return;
	}
	if (m.reviewOnly || saving(m, m.tab)) return;
	if (index < q.options.length) return save(s, m, q.options[index], false);
	if (!q.closed) { m.input = nav.newInput(); const prev = m.answers[m.tab]; if (prev?.typed) m.input.setText(prev.answer); focus(s, m, i); }
}
export function questionKey(s: State, nav: Nav, m: Ask, key: string) {
	if (m.input) {
		if (matchesKey(key, Key.escape)) { m.input = undefined; return; }
		if (matchesKey(key, Key.enter)) return save(s, m, m.input.getExpandedText().trim(), true);
		fieldKey(m.input, key); s.reveal = true; return;
	}
	const n = m.questions.length, end = footerAt(m), last = end + foot(m).length - 1, i = s.modalSel;
	const firstAction = end + (!m.inline && !m.reviewOnly && !submitReady(m) ? 1 : 0);
	if (matchesKey(key, Key.escape)) { nav.close(); return m.cancel?.(); }
	if (matchesKey(key, Key.enter)) return chooseQuestion(s, nav, m, i);
	if (matchesKey(key, Key.tab) || matchesKey(key, "shift+tab")) {
		const back = matchesKey(key, "shift+tab");
		if (i < n) { if (back || !choices(m).length) focus(s, m, back ? last : firstAction); else enterChoices(s, m); }
		else if (i < end) focus(s, m, back ? m.tab : firstAction);
		else if (back && i === firstAction && choices(m).length) enterChoices(s, m);
		else focus(s, m, back && i > firstAction ? i - 1 : !back && i < last ? i + 1 : m.tab);
		return;
	}
	const up = matchesKey(key, Key.up), down = matchesKey(key, Key.down), left = matchesKey(key, Key.left), right = matchesKey(key, Key.right);
	if (i < n) { if (right) enterChoices(s, m); else if (down || up) focus(s, m, down && i === n - 1 ? firstAction : Math.max(0, i + (up ? -1 : 1))); }
	else if (i < end) { if (left) focus(s, m, m.tab); else if (up || down) focus(s, m, down && i === end - 1 ? firstAction : Math.max(n, i + (up ? -1 : 1))); }
	else if (up || left && i <= firstAction) focus(s, m, m.tab);
	else if (right || left) focus(s, m, Math.max(firstAction, Math.min(last, i + (left ? -1 : 1))));
}
/** Unframed content: usable in a dialog today or an inline panel. The action row stays outside the scrolling body. */
export function questionPane(c: Ctx, m: Ask, width: number, nav: Nav): Sheet {
	const { p, s } = c, sheet = new Sheet(), list = new Sheet(), detail = new Sheet(), n = m.questions.length, q = m.questions[m.tab], previous = m.answers[m.tab];
	const listW = Math.max(10, Math.min(26, Math.floor(width / 3))), inner = Math.max(1, width - listW - 4), unsent = new Set(m.unsent?.() ?? []);
	sheet.sticky = [` ${p.fg("muted", `${m.answers.filter(Boolean).length} of ${n} answered`)}`, ""];
	m.questions.forEach((question, i) => {
		const answer = m.answers[i], pending = m.saved && (unsent.has(question.label) || saving(m, i));
		const mark = p.fg(answer ? pending ? "warning" : "success" : "dim", answer ? "✓" : "○");
		const cursor = p.fg("controlFocus", s.modalSel === i ? "▏" : " ");
		const lines = [`${cursor}${mark} ${p.fg(i === m.tab ? "controlText" : "muted", safeText(question.label))}`, ...(answer ? wrap(p.fg("muted", safeText(answer.answer)), listW - 3).map((line) => `   ${line}`) : []), ...(pending ? wrap(p.fg("warning", "not submitted"), listW - 3).map((line) => `   ${line}`) : [])];
		list.add(lines, `opt:${i}`, () => { m.input = undefined; focus(s, m, i); });
	});
	const text = (value: string, bold = false) => detail.add(safeText(value).split("\n").flatMap((line) => wrap(bold ? p.bold(p.fg("text", line)) : p.fg("muted", line), inner)));
	text(q.question, true); if (q.context) { detail.add([""]); text(q.context); } detail.add([""]);
	const own = q.options.length;
	if (m.reviewOnly) text(previous ? `“${previous.answer}”` : "Not answered");
	else choices(m).forEach((label, i) => {
		const typed = i === own && !!previous?.typed, chosen = typed || !!previous && !previous.typed && previous.answer === q.options[i];
		const lines = filledChip(p, { label: typed ? "Your own answer" : label, selected: chosen, disabled: saving(m, m.tab), focused: !m.input && s.modalSel === n + i }, inner, 2);
		const y = detail.lines.length, w = W(lines[0]), h = lines.length;
		if (i === q.recommended) {
			const tag = p.fg("dim", "recommended");
			if (w + 2 + W(tag) <= inner) lines[0] += `  ${tag}`; else lines.push(tag);
		}
		detail.add(lines);
		if (!saving(m, m.tab)) detail.place(`opt:${n + i}`, y, 0, w, h, () => { m.input = undefined; return chooseQuestion(s, nav, m, n + i); });
		if (typed) text(`“${previous.answer}”`);
		if (i === own && m.input) detail.add(inputField(c.t, m.input, inner, true, "Your answer", { box: true }));
	});
	if (saving(m, m.tab)) text("Saving this answer to the Plan…");
	if (m.saved && !m.reviewOnly && (!m.inline || !unsent.size) && m.answers.every(Boolean) && !m.answers.some((_, i) => saving(m, i)))
		text(unsent.size ? `${unsent.size} ${unsent.size === 1 ? "answer" : "answers"} not submitted yet` : "All submitted. Change an answer to submit it again.");
	const x = listW + 3;
	for (let row = 0; row < Math.max(list.lines.length, detail.lines.length); row++) sheet.add([` ${fitTo(list.lines[row] ?? "", listW)}${p.fg("dim", "│")} ${detail.lines[row] ?? ""}`]);
	sheet.take(list, 1, 0, listW); sheet.take(detail, x, 0, inner);
	sheet.fixed = dialogRow(c, foot(m), s.modalSel, width, submitReady(m) ? [] : ["Submit answers"], footerAt(m));
	return sheet;
}
