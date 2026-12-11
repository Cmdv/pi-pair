/** One question pane for a transient ask or saved Plan questions. Only the host decides where answers go. */
import { Key, matchesKey, truncateToWidth } from "@earendil-works/pi-tui";
import type { Ask, Ctx, Nav, State } from "../shell/state.ts";
import { safeText, fitTo, spread, wrap, W } from "../theme/paint.ts";
import { paletteFor } from "../theme/palette.ts";
import { chipRow, filledChip } from "./chip.ts";
import { dialogRow } from "./dialog.ts";
import { Sheet } from "./sheet.ts";
import { fieldKey, inputField } from "./text-input.ts";
import { scrollTo } from "../shell/navigation.ts";
import { contentViewport, viewportState } from "./modal-frame.ts";

const saving = (m: Ask, i: number) => !!m.saved && !!m.answers[i] && m.recorded?.[i]?.answer !== m.answers[i]?.answer;
const choices = (m: Ask) => m.reviewOnly ? [] : [...m.questions[m.tab].options, ...(m.questions[m.tab].closed ? [] : ["Other…"])];
/** Every question answered and saved, something new to send, and (for saved Plan questions) Pi idle: rechecked when pressed. */
export const submitReady = (m: Ask) => !m.reviewOnly && !m.blocked?.() && m.answers.every((answer, i) => answer && !saving(m, i)) && (!m.saved || !!m.unsent?.().length);
const foot = (m: Ask) => m.inline ? m.reviewOnly || !m.unsent?.().length && m.answers.every(Boolean) && !m.answers.some((_, i) => saving(m, i)) ? [] : ["Submit answers"] : m.reviewOnly ? ["Close"] : ["Submit answers", "Cancel"];
export const footerAt = (m: Ask) => m.questions.length + choices(m).length;
/** The index title column: a word or two, at most 16 columns. */
const TITLE_W = 16;
const OTHER_TIP = "Write your own answer, as long as it needs to be. Shift+Enter starts a new line; Enter saves; Esc keeps the earlier answer.";
/** Roughly 28:72: a compact question index, then the question and its choices beside a divider. */
export const questionSplit = (width: number) => { const list = Math.max(12, Math.min(28, Math.round(width * .28))); return { list, detail: Math.max(1, width - list - 3) }; };
// Non-option focus stops, resolved against the *wrapped* question and actual dialog height.
const ENTER_PANE = -2, READ_TEXT = -1;
export function openQuestionsPane(s: State, m: Ask, review = false) {
	m.tab = Math.max(0, Math.min(m.tab, m.questions.length - 1));
	s.modalSel = review && submitReady(m) ? footerAt(m) : m.reviewOnly ? m.tab : ENTER_PANE;
}
const focus = (s: State, m: Ask, i: number) => { if (i >= 0 && i < m.questions.length) m.tab = i; s.modalSel = i; s.reveal = true; };
/** Keep drafts isolated if a question is replaced or its choices change. */
const draftKey = (m: Ask, index: number) => { const q = m.questions[index]; return JSON.stringify([q.id ?? index, q.question, q.options]); };
function save(s: State, m: Ask, text: string, typed: boolean) {
	const index = m.tab;
	if (m.reviewOnly || saving(m, index) || !text.trim()) return;
	const old = m.answers[index], value = { answer: text, typed };
	if (typed || old?.typed) (m.otherDrafts ??= {})[draftKey(m, index)] = typed ? text : old!.answer;
	m.answers[index] = value; m.input = undefined;
	if (m.saved && old?.answer !== text) m.save?.(index, value);
	const n = m.questions.length;
	for (let step = 1; step <= n; step++) { const i = (index + step) % n; if (!m.answers[i]) { focus(s, m, i); if (!m.inline) s.modalSel = ENTER_PANE; return; } }
	// Keep focus on Submit even if the last local save is still settling. Use a stable choice count.
	focus(s, m, footerAt(m));
}
const enterChoices = (s: State, m: Ask) => {
	if (!choices(m).length || saving(m, m.tab)) return;
	const q = m.questions[m.tab], answer = m.answers[m.tab];
	focus(s, m, m.questions.length + (answer?.typed ? q.options.length : Math.max(0, q.options.indexOf(answer?.answer ?? ""))));
};
const enterDetail = (s: State, m: Ask) => m.textOverflows ? focus(s, m, READ_TEXT) : enterChoices(s, m);
export function chooseQuestion(s: State, nav: Nav, m: Ask, i: number) {
	const n = m.questions.length;
	if (i < 0) return;
	if (i < n) { focus(s, m, i); if (!m.inline && !m.reviewOnly) { s.modalSel = ENTER_PANE; return; } return enterChoices(s, m); }
	const index = i - n, q = m.questions[m.tab];
	if (i >= footerAt(m)) {
		const action = foot(m)[i - footerAt(m)];
		if (action === "Submit answers") { if (!submitReady(m)) return; nav.close(); return m.done(m.answers); }
		if (action === "Cancel" || action === "Close") { nav.close(); return m.cancel?.(); }
		return;
	}
	if (m.reviewOnly || saving(m, m.tab)) return;
	if (index < q.options.length) return save(s, m, q.options[index], false);
	if (!q.closed) {
		m.input = nav.newInput();
		const prev = m.answers[m.tab], draft = prev?.typed ? prev.answer : m.otherDrafts?.[draftKey(m, m.tab)];
		if (draft !== undefined) m.input.setText(draft);
		focus(s, m, i);
	}
	return undefined;
}
export function questionKey(s: State, nav: Nav, m: Ask, key: string) {
	if (m.input) {
		if (matchesKey(key, Key.escape)) { m.input = undefined; return; }
		if (matchesKey(key, Key.enter)) return save(s, m, m.input.getExpandedText().trim(), true);
		fieldKey(m.input, key); s.reveal = true; return;
	}
	const n = m.questions.length, end = footerAt(m), last = end + foot(m).length - 1, i = s.modalSel;
	// An unavailable Submit is not a focus stop; with no action left, the keys stay with the questions.
	const firstAction = end + (!m.reviewOnly && !submitReady(m) && foot(m)[0] === "Submit answers" ? 1 : 0), action = firstAction <= last ? firstAction : undefined;
	if (matchesKey(key, Key.escape)) { nav.close(); return m.cancel?.(); }
	if (i === READ_TEXT) {
		if (matchesKey(key, Key.down) || matchesKey(key, Key.up)) scrollTo({ s }, "modal", (s.scroll.modal ?? 0) + (matchesKey(key, Key.down) ? 1 : -1));
		else if (matchesKey(key, Key.left) || matchesKey(key, "shift+tab")) focus(s, m, m.tab);
		else if (matchesKey(key, Key.tab) || matchesKey(key, Key.right) || matchesKey(key, Key.enter)) enterChoices(s, m);
		return;
	}
	if (matchesKey(key, Key.enter)) return chooseQuestion(s, nav, m, i);
	if (matchesKey(key, Key.tab) || matchesKey(key, "shift+tab")) {
		const back = matchesKey(key, "shift+tab");
		if (i < n) { if (back || !choices(m).length) focus(s, m, back ? action === undefined ? m.tab : last : action ?? m.tab); else enterDetail(s, m); }
		else if (i < end) focus(s, m, back ? m.textOverflows ? READ_TEXT : m.tab : action ?? m.tab);
		else if (back && i === firstAction && choices(m).length) enterChoices(s, m);
		else focus(s, m, back && i > firstAction ? i - 1 : !back && i < last ? i + 1 : m.tab);
		return;
	}
	const up = matchesKey(key, Key.up), down = matchesKey(key, Key.down), left = matchesKey(key, Key.left), right = matchesKey(key, Key.right);
	if (i < n) { if (right) enterDetail(s, m); else if (down || up) focus(s, m, down && i === n - 1 ? action ?? i : Math.max(0, i + (up ? -1 : 1))); }
	else if (i < end) { if (left) focus(s, m, m.tab); else if (up || down) focus(s, m, down && i === end - 1 ? action ?? i : Math.max(n, i + (up ? -1 : 1))); }
	else if (up || left && i <= firstAction) focus(s, m, m.tab);
	else if (right || left) focus(s, m, Math.max(firstAction, Math.min(last, i + (left ? -1 : 1))));
	return undefined;
}
/** Whether arrows past the pane's last control should leave it (saved Plan questions sit inside a page). */
export const paneEnd = (m: Ask, i: number) => !m.input && (i >= footerAt(m) || (i === m.questions.length - 1 || i === footerAt(m) - 1) && !(foot(m)[0] === "Submit answers" && submitReady(m)));
function answerRows(c: Ctx, nav: Nav, m: Ask, inner: number, focused: boolean, maxRows?: number) {
	const { p, s } = c, picks = new Sheet(), q = m.questions[m.tab], previous = m.answers[m.tab], n = m.questions.length, chipW = Math.max(1, inner - 2);
	for (const [i, label] of choices(m).entries()) {
		const own = i === q.options.length, typed = own && !!previous?.typed, chosen = typed || !!previous && !previous.typed && previous.answer === q.options[i];
		// ★ has its own gutter, apart from focus and the choice.
		const lines = filledChip(p, { label: typed ? "Your own answer" : label, verbatim: !own, selected: chosen, disabled: saving(m, m.tab), focused: focused && !m.input && s.modalSel === n + i, width: chipW, alt: i % 2 === 1 }, chipW, 2);
		const y = picks.lines.length;
		picks.add(lines.map((line, j) => `${!j && i === q.recommended ? p.bold(p.fg("muted", "★")) : " "} ${line}`));
		if (!saving(m, m.tab)) picks.place(`opt:${n + i}`, y, 0, inner, lines.length, () => { m.input = undefined; return chooseQuestion(s, nav, m, n + i); });
		if (own && m.input) picks.add(inputField(c.t, m.input, chipW, focused, OTHER_TIP, { box: true, maxRows }).map(line => `  ${line}`));
		else if (typed) {
			const quoted = wrap(safeText(`“${previous.answer}”`).replace(/\s+/g, " "), Math.max(1, chipW - 3));
			picks.add((quoted.length > 4 ? [...quoted.slice(0, 3), truncateToWidth(quoted.slice(3).join(" "), Math.max(1, chipW - 3), "…")] : quoted).map(line => `   ${p.fg("selection", "│")} ${p.fg("muted", line)}`));
		}
	}
	return picks;
}
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
/** Unframed content: usable in a dialog or inline in a page. The index keeps one row per question, the current one filled and
 * marked with an amber ▌ while the index has the keys; beside it, the question's title and position, any background, the question
 * in bold and its ○/● choices. The action row stays outside the scrolling body. FOCUSED: whether the pane has the keys at all. */
export function questionPane(c: Ctx, m: Ask, width: number, nav: Nav, focused = true, modalHeight?: number): Sheet {
	const { p, s } = c, sheet = new Sheet(), list = new Sheet(), detail = new Sheet(), n = m.questions.length, q = m.questions[m.tab], previous = m.answers[m.tab];
	const { list: listW, detail: inner } = questionSplit(width), unsent = new Set(m.unsent?.() ?? []), fill = paletteFor(c.t).focus;
	sheet.sticky = [` ${p.fg("muted", `${m.answers.filter(Boolean).length} of ${n} answered`)}`, ""];
	const labelW = Math.min(TITLE_W, listW - 2), room = listW - labelW - 3;
	m.questions.forEach((question, i) => {
		const answer = m.answers[i], pending = !!answer && !!m.saved && (unsent.has(question.id ?? question.label) || saving(m, i)), current = i === m.tab;
		const mark = p.bold(p.fg(answer ? pending ? "warning" : "success" : "dim", answer ? "✓" : "○")), title = fitTo(safeText(question.label).replace(/\s+/g, " "), labelW);
		// Whatever room is left previews the answer, never crossing the divider.
		const preview = room < 1 ? "" : ` ${p.fg(pending ? "warning" : "muted", fitTo(pending ? room >= 13 ? "not submitted" : "unsent" : safeText(answer?.answer ?? "").replace(/\s+/g, " "), room))}`;
		const line = `${mark} ${current ? p.bold(p.fg("text", title)) : p.fg("text", title)}${preview}`;
		list.add([current && p.active ? p.surface(fitTo(line, listW), listW, fill) : line], `opt:${i}`, () => { m.input = undefined; focus(s, m, i); });
	});
	const text = (value: string, tone: "text" | "muted" = "muted", style = (line: string) => line) => detail.add(safeText(value).split("\n").flatMap((line) => wrap(style(p.fg(tone, line)), inner)));
	// Title and position on the left; ★ recommended (just ★ when tight) on the right.
	const count = `${m.tab + 1}/${n}`, star = q.recommended === undefined ? "" : inner >= 13 + W(count) + 3 ? "★ recommended" : "★";
	const titleW = Math.max(1, inner - (star ? W(star) + 1 : 0)), label = truncateToWidth(safeText(q.label).replace(/\s+/g, " "), Math.max(0, Math.min(TITLE_W, titleW - W(count) - 1)), "…");
	detail.add([spread(p.bold(p.fg("pageHeading", fitTo(label ? `${label} ${count}` : count, titleW).trimEnd())), star ? p.fg("muted", star) : "", inner)]);
	if (q.context) text(q.context, "muted", p.italic);
	const promptStart = detail.lines.length;
	text(q.question, "text", p.bold);
	const promptH = detail.lines.length - promptStart;
	const bounded = modalHeight !== undefined && !m.reviewOnly;
	if (!bounded) detail.add([""]);
	const renderAnswers = () => answerRows(c, nav, m, inner, focused, modalHeight);
	let picks = renderAnswers();
	if (m.reviewOnly) text(previous ? `“${previous.answer}”` : "Not answered");
	else if (!bounded) { detail.take(picks, 0, detail.lines.length, inner); detail.add(picks.lines); }
	// A pick waiting to be submitted keeps the answer Pi last received beside it, until Submit replaces that.
	const key = q.id ?? q.label, before = m.saved && previous && unsent.has(key) ? m.sent?.(key) : undefined;
	if (before !== undefined && !saving(m, m.tab)) { detail.add([""]); text(before === null ? "Not submitted yet: Pi hasn't had an answer to this." : `Last submitted: “${before.replace(/\s+/g, " ")}”`, "muted", p.italic); }
	if (saving(m, m.tab)) text("Saving this answer to the Plan…");
	if (!m.inline && m.saved && !m.reviewOnly && m.answers.every(Boolean) && !m.answers.some((_, i) => saving(m, i)))
		text(unsent.size ? `${plural(unsent.size, "answer")} not submitted yet` : "All submitted. Change an answer to submit it again.");
	const ready = submitReady(m);
	sheet.fixed = m.inline ? submitRow(c, m, width, focused, ready)
		: dialogRow(c, foot(m), s.modalSel, width, ready ? [] : ["Submit answers"], footerAt(m), ready ? "Submit answers" : undefined);
	const x = listW + 3, divider = p.fg("borderMuted", "│"), margin = " ".repeat(listW + 1) + divider + " ";
	if (bounded) {
		// Reserve both frame edges, footer rule and action row before allocating text and answer space.
		// On very short screens the answer window follows its selected chip or Other's editing caret.
		const room = Math.max(2, modalHeight - 3 - sheet.fixed.lines.length);
		sheet.sticky.length = room >= 6 ? 1 : 0;
		const pickH = Math.min(picks.lines.length, Math.max(1, room - sheet.sticky.length - 1));
		const textRoom = Math.max(1, room - sheet.sticky.length - pickH);
		// Keep the question above its choices while the blurb scrolls, if the heading and some blurb still fit.
		// Otherwise let the question scroll with the blurb so a wrapped prompt is never clipped away.
		const pinnedPrompt = q.context && promptH + 2 <= textRoom ? detail.lines.splice(promptStart, promptH) : [];
		const textH = textRoom - pinnedPrompt.length;
		// Keep the outer frame fixed as questions trade space between text and answers.
		sheet.minBodyRows = textH;
		m.textOverflows = detail.lines.length > textH;
		if (s.modalSel === ENTER_PANE || s.modalSel === READ_TEXT && !m.textOverflows) {
			s.modalSel = m.tab;
			enterDetail(s, m); picks = renderAnswers();
		}
		if (sheet.sticky.length && m.textOverflows && !m.input) {
			const reading = s.modalSel === READ_TEXT, hint = reading ? "↑↓ scroll · Tab to answers" : "Shift+Tab: answers to text";
			const label = p.fg(reading ? "controlFocus" : "dim", hint);
			sheet.sticky[0] = W(sheet.sticky[0]) + W(label) + 2 <= width ? spread(sheet.sticky[0], label, width - 1) : ` ${label}`;
		}
		const rail = sheet.rail = new Sheet(); sheet.railW = x;
		// Continue the divider through reserved blank rows, all the way to the answer dock.
		for (let i = 0; i < Math.max(n, textH); i++) {
			const mark = focused && !m.input && s.modalSel === i && i < n ? p.fg("controlFocus", "▌") : " ";
			rail.add([mark + fitTo(list.lines[i] ?? "", listW) + divider + " "]);
		}
		rail.take(list, 1, 0, listW);
		for (const [i, rect] of rail.rects.entries()) { rect.current = i === m.tab; rect.act = () => { m.input = undefined; return chooseQuestion(s, nav, m, i); }; }
		sheet.add(detail.lines.map(line => " ".repeat(x) + line));
		while (sheet.lines.length < Math.min(n, textH)) sheet.add([""]);
		if (m.textOverflows) sheet.place("question-text", 0, x, inner, detail.lines.length, () => { if (!m.input) focus(s, m, READ_TEXT); });
		const dock = sheet.aboveFooter = new Sheet(), view = viewportState();
		dock.add(pinnedPrompt.map(line => margin + line));
		dock.add(contentViewport(p, picks.lines, inner, pickH, view, { focus: picks.rects.find(r => r.id === `opt:${s.modalSel}`), reveal: true, caret: !!m.input }).map(line => margin + line));
		for (const r of picks.rects) {
			const start = Math.max(r.y, view.top), end = Math.min(r.y + r.h, view.top + pickH);
			if (start < end) dock.rects.push({ ...r, x: x + r.x, y: pinnedPrompt.length + start - view.top, h: end - start });
		}
		return sheet;
	}
	const listFocused = focused && !m.input && s.modalSel < n;
	for (let row = 0; row < Math.max(list.lines.length, detail.lines.length); row++)
		sheet.add([`${listFocused && row === m.tab ? p.fg("controlFocus", "▌") : " "}${fitTo(list.lines[row] ?? "", listW)}${p.fg("borderMuted", "│")} ${detail.lines[row] ?? ""}`]);
	sheet.take(list, 1, 0, listW); sheet.take(detail, x, 0, inner);
	return sheet;
}
/** Graded Learning is not an Ask: no recommendation, Other, draft answer or separate Submit. */
export type GradedQuestion = { id: string; text: string; context?: string; options: { id: string; text: string; feedback?: string }[]; correct?: string; attempt?: { choice: string; correct: boolean } };
export function gradedQuestionPane(c: Ctx, q: GradedQuestion, width: number, choose: (id: string) => void, editable: boolean, pending = false): Sheet {
	const sheet = new Sheet(), { p } = c, room = Math.max(1, width - 4), fill = paletteFor(c.t).list.stripe;
	const text = (value: string, style = (line: string) => p.fg("muted", line)) => sheet.add(safeText(value).split("\n").flatMap((line) => wrap(line, room)).map((line) => `  ${style(line)}`));
	if (q.context) { text(q.context, (line) => p.italic(p.fg("muted", line))); sheet.add([""]); }
	text(q.text, (line) => p.bold(p.fg("text", line))); sheet.add([""]);
	q.options.forEach((option, i) => {
		const chosen = q.attempt?.choice === option.id, correct = !!q.attempt && q.correct === option.id;
		const mark = correct ? p.bold(p.fg("success", "✓")) : chosen && !q.attempt!.correct ? p.bold(p.fg("danger", "✗")) : " ";
		const lines = filledChip(p, { label: option.text, verbatim: true, selected: chosen, focused: editable && !pending && !q.attempt && !c.s.listFocus && !c.s.chatFocus && c.s.sel.learn === `qopt:${option.id}`, width: room, alt: i % 2 === 1 }, room, Number.MAX_SAFE_INTEGER);
		const y = sheet.lines.length; sheet.add(lines.map((line, index) => ` ${index ? " " : mark} ${line}`));
		if (editable && !q.attempt && !pending) sheet.place(`qopt:${option.id}`, y, 0, width, lines.length, () => choose(option.id));
	});
	sheet.add([""]);
	if (q.attempt) {
		const y = sheet.lines.length;
		text(q.attempt.correct ? "Correct." : "Not correct.", (line) => p.bold(p.fg(q.attempt!.correct ? "success" : "danger", line)));
		if (!q.attempt.correct) text(`Answer: ${q.options.find((option) => option.id === q.correct)?.text ?? ""}`, (line) => p.bold(p.fg("text", line)));
		text(q.options.find((option) => option.id === q.attempt!.choice)?.feedback ?? "");
		sheet.place(`qresult:${q.id}`, y, 0, width, 1); sheet.rects.at(-1)!.reading = true;
	} else text(pending ? "Saving your answer…" : editable ? "Choose one answer. One attempt; Enter, Space or click submits." : "This saved Question is read-only.");
	sheet.lines = sheet.lines.map((line) => p.surface(fitTo(line, width), width, fill));
	return sheet;
}
/** Under saved Plan questions: Submit answers and how many are waiting, or, once every answer is submitted, how to change one. */
function submitRow(c: Ctx, m: Ask, width: number, focused: boolean, ready: boolean): Sheet {
	const { p, s } = c, sheet = new Sheet(), labels = foot(m), unsent = m.unsent?.().length ?? 0, left = m.answers.filter((answer) => !answer).length;
	// Read-only while the task is being drafted (or the Plan isn't open): say what is waiting, not how to change it.
	if (!labels.length) {
		const status = !m.reviewOnly ? "All submitted. Change an answer to submit it again." : [unsent ? `${plural(unsent, "answer")} not submitted yet` : left ? `${left} still to answer` : "All submitted.", m.blocked?.()].filter(Boolean).join(" · ");
		sheet.add(wrap(p.fg("dim", status), Math.max(1, width - 2)).map((line) => ` ${line}`)); return sheet;
	}
	const row = chipRow(p, [{ label: labels[0], focused: focused && s.modalSel === footerAt(m), disabled: !ready, ready }], width);
	const why = !left ? m.blocked?.() : undefined;
	const note = [unsent ? `${p.bold(p.fg("warning", "●"))} ${p.fg("muted", `${plural(unsent, "answer")} not submitted yet`)}` : left ? p.fg("dim", `${left} still to answer`) : "", why ? p.italic(p.fg("dim", why)) : ""].filter(Boolean).join(p.fg("dim", " · "));
	const line = row.lines[0] ?? " ", fits = W(line) + 2 + W(note) <= width;
	sheet.add([note && fits ? `${line}  ${note}` : line, ...(note && !fits ? wrap(note, Math.max(1, width - 2)).map((text) => ` ${text}`) : [])]);
	// Keep the selected destination through the async save; otherwise the frame's missing-selection fallback moves focus away.
	// It remains disabled until submitReady, and chooseQuestion rechecks readiness before submitting.
	const settling = focused && s.modalSel === footerAt(m) && m.answers.every(Boolean) && m.answers.some((_, i) => saving(m, i));
	if (ready || settling) { const at = row.places[0]; sheet.place(`opt:${footerAt(m)}`, at.y, at.x, at.w, at.h); sheet.rects.at(-1)!.row = "actions"; }
	return sheet;
}
