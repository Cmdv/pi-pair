/** Shared modal layer: choices, lists, New plan, keys and the model's questions. All text outside a form/filter is typed in Pi's prompt. */
import { getMarkdownTheme } from "@earendil-works/pi-coding-agent";
import { Key, Markdown, matchesKey } from "@earendil-works/pi-tui";
import { labelled } from "../ask.ts";
import { wrap, W, safeText, spread } from "./paint.ts";
import { Sheet, chip, choiceCards, hot, diff } from "./shared.ts";
import { matchesText, matching, itemRow } from "./library.ts";
import { scrollbar, scrolling, scrollTop } from "./navigation.ts";
import { isListModal, type Ctx, type Modal, type Nav, type State } from "./state.ts";
import { optionsCard, ruleLabel } from "./options.ts";
import { chooseSetup, setupCard } from "./work-setup.ts";

const readingBodies = new WeakMap<Modal, { theme: Ctx["t"]; text: string; body: Markdown }>();
/** Reference readers keep their heading and close action outside the scrolling Markdown body. */
function readingCard(c: Ctx, m: Extract<Modal, { kind: "choice" }>, width: number, maxH: number): Sheet {
	let cached = readingBodies.get(m);
	if (!cached || cached.theme !== c.t || cached.text !== m.text) {
		cached = { theme: c.t, text: m.text, body: new Markdown(safeText(m.text), 0, 0, getMarkdownTheme()) };
		readingBodies.set(m, cached);
	}
	const { p } = c, sheet = new Sheet(), innerW = width - 2;
	const rendered = cached.body.render(Math.max(1, width - 4));
	const body = (rendered.length ? rendered : [""]).map((line) => ` ${line}`);
	const close = ` ${chip(c, "Close", true, undefined, "esc", true)}`;
	const actions = spread(close, p.fg("dim", "↑↓ scroll · PgUp/PgDn "), innerW);
	const lines = p.box(["", ...body, p.fg("borderMuted", "─".repeat(innerW)), actions], width, body.length + 5,
		{ title: ` ${p.bold(p.fg("accent", safeText(m.title)))} `, tone: "accent" });
	const compact = maxH < 7;
	sheet.sticky = lines.slice(0, compact ? 1 : 2);
	sheet.lines = lines.slice(2, -3);
	sheet.fixed = new Sheet(); sheet.fixed.lines = lines.slice(compact ? -2 : -3);
	sheet.fixed.place("opt:0", compact ? 0 : 1, 1, W(close), 1);
	return sheet;
}

const matchingRules = (m: Extract<Modal, { kind: "rules" }>) => m.items.filter((rule) => matchesText(ruleLabel(rule), m.filter.query));

export const modalOptions = (m: Modal): string[] => m.kind === "options" ? m.controls.map((control) => control.id) : m.kind === "work-setup" ? m.controls.map((control) => control.label) : m.kind === "choice" ? m.options.map(([label]) => label) : m.kind === "keys" ? ["Close"] : m.kind === "form" ? ["Create plan"]
	: m.kind === "list" ? matching(m.items, m.filter.query).map((item) => item.title) : m.kind === "rules" ? matchingRules(m).map(ruleLabel)
	: m.kind === "grade" ? [...m.options.map((option) => `${option.id === m.selected ? "●" : "○"} ${option.text}`), ...(m.selected ? ["Submit answer"] : [])] : m.tab === m.questions.length ? ["Send answers"]
	: [...labelled(m.questions[m.tab].options, m.questions[m.tab].recommended), ...(m.questions[m.tab].closed ? [] : ["Other…"])];
export function modalCard(c: Ctx, width: number, maxH: number, nav: Nav): Sheet {
	const { p, s } = c, m = s.modal!, sheet = new Sheet(), tw = Math.max(1, width - 4);
	if (m.kind === "options") return optionsCard(c, nav, width);
	if (m.kind === "work-setup") return setupCard(c, width);
	if (m.kind === "choice" && m.reading) return readingCard(c, m, width, maxH);
	if (isListModal(m)) {
		const count = modalOptions(m).length, rows = Math.max(1, Math.min(Math.max(count, 1), maxH - 5));
		s.modalSel = Math.max(0, Math.min(s.modalSel, count - 1));
		const before = m.top, bar = scrollbar(c, "modal:list");
		m.top = scrollTop(m.top, s.modalSel, rows, count); m.rows = rows;
		bar.update(count, rows, c.redraw);
		if (s.userScroll && m.top !== before) bar.activity();
		const lines = m.kind === "list" ? matching(m.items, m.filter.query).map((item, i) => itemRow(c, item, width - 3, 1, i === s.modalSel))
			: matchingRules(m).map((rule, i) => ` ${p.fg(i === s.modalSel ? "focus" : "muted", `${i === s.modalSel ? "▸" : " "} ${safeText(ruleLabel(rule))}`)}`);
		const body = scrolling(lines, m.top, rows, width - 2, (text) => p.fg("accent", text), (text) => p.fg("borderMuted", text), bar.visible);
		const filter = m.filter, right = filter.typing ? ` ${p.fg("accent", "filter:")} ${p.fg("text", filter.query)}${p.fg("accent", "█")} ` : filter.query ? ` ${p.fg("accent", `filter: ${filter.query}`)} ` : ` ${p.hot("filter", "muted")} `;
		sheet.add(p.box([...body, "", ` ${p.fg("dim", count ? `${m.top + 1}–${Math.min(m.top + rows, count)} of ${count}` : "Nothing matches.")}`], width, rows + 4, { title: ` ${p.bold(p.fg("accent", safeText(m.title)))} `, right, tone: "accent" }));
		Array.from({ length: Math.max(0, Math.min(rows, count - m.top)) }, (_, i) => sheet.place(`opt:${m.top + i}`, 1 + i, 1, width - 3, 1));
		if (bar.visible) sheet.place("bar", 1, width - 2, 1, rows);
		return sheet;
	}
	if (m.kind === "form") {
		m.name.focused = m.field === 0; m.goal.focused = m.field === 1;
		const label = (text: string, field: number) => ` ${p.fg(m.field === field ? "accent" : "muted", p.bold(text))}`;
		const name = m.field === 0 ? m.name.render(tw)[0] : p.fg("text", m.name.getValue()) || p.fg("dim", "a short name");
		const goal = m.field === 1 ? m.goal.render(tw) : [p.fg("borderMuted", "─".repeat(tw)), ...wrap(p.fg("text", m.goal.getText() || "what the plan is for"), tw), p.fg("borderMuted", "─".repeat(tw))];
		const lines = [label("Name", 0), ` ${name}`, "", label("What do you want to work on?", 1), ...goal.map((line) => ` ${line}`), ""];
		sheet.place("field:0", 1, 1, width - 2, 2); sheet.place("field:1", 4, 1, width - 2, goal.length + 1);
		const create = p.control([` ${p.fg("controlText", "Create plan")} `], 15, false, m.field === 2);
		sheet.place("opt:0", 1 + lines.length, 1, 15, 3);
		lines.push(...create.map((line) => ` ${line}`), ...(m.error ? ["", ` ${p.fg("warning", m.error)}`] : []), "", ...wrap(p.fg("dim", "⇥ next field · ⏎ next, or create · ⇧⏎ new line · esc cancels"), tw).map((line) => ` ${line}`));
		sheet.add(p.box(lines, width, lines.length + 2, { title: ` ${p.bold(p.fg("accent", "New plan"))} `, tone: "accent" }));
		return sheet;
	}
	if (m.kind === "grade") {
		const lines = [` ${p.bold(p.fg("accent", safeText(m.title)))}`, "", ...wrap(safeText(m.question), tw).map((line) => ` ${p.fg("text", line)}`), "",
			...wrap("Choose an answer, then Submit. One attempt; Escape leaves it unanswered.", tw).map((line) => ` ${p.fg("dim", line)}`), ""];
		const choices = new Sheet();
		choiceCards({ ...c, w: tw + 1 }, choices, m.options.map((option, i) => ({ id: `opt:${i}`, label: option.text, selected: option.id === m.selected, focused: s.modalSel === i })), 1);
		if (m.selected) {
			const submit = p.control([` ${p.fg("controlText", "Submit answer")} `], 17, false, s.modalSel === m.options.length);
			choices.add(submit.map((line) => ` ${line}`), `opt:${m.options.length}`);
		}
		sheet.take(choices, 0, 1 + lines.length, width - 2); lines.push(...choices.lines);
		sheet.add(p.box(lines, width, lines.length + 2, { tone: "accent" })); return sheet;
	}
	let inner: string[];
	if (m.kind === "keys") {
		const row = ([key, value]: [string, string]) => `   ${p.bold(p.fg("accent", key.padEnd(12)))} ${p.fg("muted", value)}`;
		inner = [` ${p.bold(p.fg("text", "Keys"))}`, "", ` ${p.fg("accent", "Here")}`, ...m.here.map(row), "", ` ${p.fg("accent", "Everywhere")}`,
			...([ ["h p w l c o", "Home, Plan, Work, Learn, Chat, Options"], ["←↑↓→", "move controls/lists"], ["↑↓ in chat", "focus messages; scroll inside long blocks"], ["PgUp/PgDn / wheel", "scroll chat"], ["⏎ / ⇥", "open / expand"], ["f", "filter a list"], ["esc", "back/close; leave the prompt, keeping its draft"], ["i", "compose in Pi's prompt"], ["Ctrl+C", "stop; Pair navigation → prompt"], ["Ctrl+Alt+/", "Pair or Pi's chat"], ["?", "the model's waiting questions"], ["k", "this list"] ] as [string, string][]).map(row), ""];
	} else if (m.kind === "choice") inner = [` ${p.bold(p.fg("text", safeText(m.title)))}`, "", ...safeText(m.text).split("\n").flatMap((line) => wrap(p.fg("muted", line), tw).map((text) => ` ${text}`)), ...(m.diff ? ["", ...diff(c, safeText(m.diff), tw).map((line) => ` ${line}`)] : []), ""];
	else {
		inner = [` ${p.fg("warning", p.bold(safeText(m.title)))}`, "", ` ${[...m.questions.map((q, i) => `${m.answers[i] ? "☒" : "☐"} ${safeText(q.label)}`), "Send"].map((label, i) => chip(c, label, i === m.tab)).join(" ")}`, ""];
		if (m.tab === m.questions.length) m.questions.forEach((q, i) => inner.push(...wrap(p.fg("muted", safeText(q.question)), tw).map((line) => ` ${line}`), `   ${m.answers[i] ? p.fg("text", `→ ${safeText(m.answers[i]!.answer)}`) : p.fg("warning", "not answered")}`, ""));
		else inner.push(...wrap(p.fg("text", p.bold(safeText(m.questions[m.tab].question))), tw).map((line) => ` ${line}`), "");
	}
	const options = modalOptions(m);
	const keys = m.kind === "choice" ? m.keys : undefined;
	const actions = new Sheet();
	if (m.kind === "ask" && m.tab < m.questions.length) {
		choiceCards({ ...c, w: tw + 1 }, actions, options.map((label, i) => ({ id: `opt:${i}`, label, focused: s.modalSel === i,
			selected: m.answers[m.tab]?.answer === m.questions[m.tab].options[i] })), 1);
	} else options.forEach((label, i) => {
		const key = keys?.[label], at = key ? label.toLowerCase().indexOf(key) : -1;
		const text = ` ${at < 0 && key ? `${p.fg("key", key)} ` : ""}${hot(c, label, at >= 0 ? at : undefined, "controlText")} `;
		const drawn = m.kind === "keys" ? [chip(c, label, s.modalSel === i, undefined, undefined, true)]
			: p.control([text], Math.min(W(text) + 2, tw), false, s.modalSel === i);
		actions.place(`opt:${i}`, actions.lines.length, 1, W(drawn[0]), drawn.length); actions.rects.at(-1)!.key = key;
		actions.add(drawn.map((line) => ` ${line}`));
	});
	sheet.take(actions, 0, 1 + inner.length, width - 2);
	const lines = [...inner, ...actions.lines, "",
		...(m.kind === "ask" ? wrap(p.fg("dim", "←→ question · Other… types in the prompt"), tw).map((line) => ` ${line}`) : [])];
	sheet.add(p.box(lines, width, lines.length + 2, { tone: "accent" }));
	return sheet;
}
/** Enter on a row. A choice runs; questions keep each answer and send the whole set only from Send. */
export function choose(s: State, nav: Nav, i: number) {
	const m = s.modal;
	if (!m) return;
	if (m.kind === "work-setup") return chooseSetup(s, i);
	if (m.kind === "options") { const control = m.controls[i]; if (control) { s.sel.options = control.id; s.modalSel = i; return control.act?.(); } return; }
	if (m.kind === "choice") { const option = m.options[i]; if (option) { nav.close(); return option[1](); } return; }
	if (m.kind === "grade") {
		const option = m.options[i];
		if (option) { m.selected = option.id; s.modalSel = m.options.length; return; }
		if (i === m.options.length && m.selected) { nav.close(); return m.submit(m.selected); }
		return;
	}
	if (m.kind === "keys") return nav.close();
	if (m.kind === "list") { const item = matching(m.items, m.filter.query)[i]; if (item) { nav.close(); nav.pick(item, m.from); } return; }
	if (m.kind === "rules") { const rule = matchingRules(m)[i]; if (rule) { nav.close(); return m.done(rule); } return; }
	if (m.kind === "form") {
		const name = m.name.getValue().trim(), goal = m.goal.getText().trim();
		if (!name) { m.error = "Give the plan a name."; m.field = 0; return; }
		if (!goal) { m.error = "Say what you want to work on: the model outlines tasks from it."; m.field = 1; return; }
		try { m.done(name, goal); } catch (error) { m.error = (error as Error).message; }
		return;
	}
	if (m.tab === m.questions.length) {
		if (m.answers.some((answer) => !answer)) return nav.error("Answer every question first (←→).");
		s.modal = undefined; return m.done(m.answers);
	}
	const question = m.questions[m.tab];
	if (i >= question.options.length && !question.closed) {
		const tab = m.tab;
		return nav.type(`Answer · ${question.question}`, (text) => { if (!text.trim()) return; m.answers[tab] = { answer: text.trim(), typed: true }; m.tab = tab + 1; s.modalSel = 0; });
	}
	if (!question.options[i]) return;
	m.answers[m.tab] = { answer: question.options[i], typed: false }; m.tab++; s.modalSel = 0;
}
export function formKey(s: State, nav: Nav, data: string) {
	const m = s.modal;
	if (m?.kind !== "form") return;
	if (matchesKey(data, Key.escape)) return nav.close();
	if (matchesKey(data, Key.tab)) { m.field = ((m.field + 1) % 3) as typeof m.field; return; }
	if (matchesKey(data, "shift+tab")) { m.field = ((m.field + 2) % 3) as typeof m.field; return; }
	if (m.field === 0 && !matchesKey(data, Key.enter)) return m.name.handleInput(data);
	if (m.field === 1 && !matchesKey(data, Key.enter)) return m.goal.handleInput(data);
	if (m.field === 0) { m.field = 1; return; }
	if (matchesKey(data, Key.enter)) choose(s, nav, 0);
}
