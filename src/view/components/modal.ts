/** Shared modal layer: choices, lists, forms, keys and questions. Text entry stays in local dialogs. */
import { getMarkdownTheme } from "@earendil-works/pi-coding-agent";
import { basename } from "node:path";
import { Key, Markdown, matchesKey, truncateToWidth } from "@earendil-works/pi-tui";
import { labelled } from "../../integrations/pi/ask.ts";
import { wrap, W, safeText, spread } from "../theme/paint.ts";
import { Sheet, chip, choiceCards, filterText, hot, diff, listRow } from "./sheet.ts";
import { matchesText, matching, itemRow } from "./library.ts";
import { modalBox, viewportKey } from "./modal-frame.ts";
import { isListModal, PI_KEY, type Ctx, type Modal, type Nav, type State } from "../shell/state.ts";
import { optionsCard, ruleLabel } from "../pages/settings/options.ts";
import { chooseSetup, setupCard } from "../pages/work/setup.ts";
import { inputField } from "./text-input.ts";
import { reviewCard } from "./review/navigator.ts";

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
	const compact = maxH < 7; sheet.lines = body; sheet.sticky = compact ? [] : [""];
	sheet.fixed = new Sheet(); sheet.fixed.lines = [...(compact ? [] : [p.fg("borderMuted", "─".repeat(innerW))]), actions];
	sheet.fixed.place("opt:0", compact ? 0 : 1, 0, W(close), 1);
	return modalBox(p, sheet, width, { title: ` ${p.bold(p.fg("accent", safeText(m.title)))} ` });
}

const matchingRules = (m: Extract<Modal, { kind: "rules" }>) => m.items.filter((rule) => matchesText(ruleLabel(rule), m.filter.query));
const matchingProjects = (m: Extract<Modal, { kind: "projects" }>) => m.items.filter((project) => matchesText(`${basename(project.root)} ${project.root}`, m.filter.query));
const projectChoices = (m: Extract<Modal, { kind: "projects" }>) => [...(!m.filter.query ? [{ id: "all", root: "All projects" }] : []), ...matchingProjects(m)];

export const modalOptions = (m: Modal): string[] => m.kind === "review" ? m.visible().map((index) => m.files[index].path) : m.kind === "options" ? m.controls.map((control) => control.id) : m.kind === "work-setup" ? m.controls.map((control) => control.label) : m.kind === "choice" ? m.options.map(([label]) => label) : m.kind === "keys" ? ["Close"] : m.kind === "form" ? ["Create plan"]
	: m.kind === "list" ? matching(m.items, m.filter.query).map((item) => item.title) : m.kind === "rules" ? matchingRules(m).map(ruleLabel) : m.kind === "projects" ? projectChoices(m).map((project) => project.root)
	: m.kind === "grade" ? [...m.options.map((option) => `${option.id === m.selected ? "●" : "○"} ${option.text}`), ...(m.selected ? ["Submit answer"] : [])] : m.tab === m.questions.length ? ["Send answers"]
	: [...labelled(m.questions[m.tab].options, m.questions[m.tab].recommended), ...(m.questions[m.tab].closed ? [] : ["Other…"])];
export function modalCard(c: Ctx, width: number, maxH: number, nav: Nav): Sheet {
	const { p, s } = c, m = s.modal!, sheet = new Sheet(), tw = Math.max(1, width - 4);
	if (m.kind === "review") return reviewCard(c, m, width, maxH);
	if (m.kind === "options") return optionsCard(c, nav, width);
	if (m.kind === "work-setup") return setupCard(c, width);
	if (m.kind === "choice" && m.reading) return readingCard(c, m, width, maxH);
	if (isListModal(m)) {
		const count = modalOptions(m).length;
		s.modalSel = Math.max(0, Math.min(s.modalSel, count - 1));
		const lines = m.kind === "list" ? matching(m.items, m.filter.query).map((item, i) => itemRow(c, item, width - 3, 1, i === s.modalSel))
			: m.kind === "rules" ? matchingRules(m).map((rule, i) => ` ${p.fg(i === s.modalSel ? "focus" : "muted", `${i === s.modalSel ? "▸" : " "} ${safeText(ruleLabel(rule))}`)}`)
			: projectChoices(m).map((project, i) => ` ${listRow(c, width - 4, {
				title: p.bold(p.fg("text", project.id === "all" ? "All projects" : safeText(basename(project.root)))),
				detail: p.fg("muted", project.id === "all" ? "Plans and work across projects" : safeText(project.root)),
				right: project.id === "all" ? "" : p.fg(project.id === m.current ? "accent" : "warning", project.id === m.current ? "Current project" : "Read only"),
				focused: i === s.modalSel,
			})}`);
		const title = ` ${p.bold(p.fg("accent", safeText(m.title)))} `;
		const right = ` ${filterText(c, m.filter, m.kind === "rules" ? Math.max(6, width - 20) : Math.max(10, width - W(title) - 8))} `;
		// Keep the border filter visible while typing, shortening the title only when space is tight.
		const heading = m.kind === "rules" ? title : truncateToWidth(title, Math.max(0, width - W(right) - 6), "…");
		if (m.kind !== "rules") sheet.sticky = [""];
		sheet.add(lines.length ? lines : [" Nothing matches."]);
		for (let i = 0; i < count; i++) sheet.place(`opt:${i}`, i, 1, width - 4, 1);
		sheet.fixed = new Sheet();
		if (m.kind === "projects") sheet.fixed.add([""]);
		sheet.fixed.add([` ${p.fg("dim", m.kind === "projects" ? "Switching sessions is a separate action." : count ? `${count} items` : "Nothing matches.")}`]);
		const framed = modalBox(p, sheet, width, { title: heading, right });
		if (m.kind !== "rules") framed.stickyRects.push({ id: "list-filter", x: width - W(right) - 2, y: 0, w: W(right), h: 1, region: "modal", mouseOnly: true });
		return framed;
	}
	if (m.kind === "form") {
		m.name.focused = m.field === 0; m.goal.focused = m.field === 1;
		const label = (text: string, field: number) => ` ${p.fg(m.field === field ? "accent" : "muted", p.bold(text))}`;
		const name = inputField(c.t, m.name, tw, m.field === 0, "a short name"), goal = inputField(c.t, m.goal, tw, m.field === 1, "what the plan is for");
		const lines = [label("Name", 0), ...name.map((line) => ` ${line}`), "", label("What do you want to work on?", 1), ...goal.map((line) => ` ${line}`), ""];
		sheet.place("field:0", 1, 1, width - 2, name.length + 1); sheet.place("field:1", name.length + 3, 1, width - 2, goal.length + 1);
		const create = p.control([` ${p.fg("controlText", "Create plan")} `], 15, false, m.field === 2);
		sheet.place("opt:0", lines.length, 1, 15, 3);
		lines.push(...create.map((line) => ` ${line}`), ...(m.error ? ["", ` ${p.fg("warning", m.error)}`] : []), "", ...wrap(p.fg("dim", "⇥ next field · ⏎ next, or create · ⇧⏎ new line · esc cancels"), tw).map((line) => ` ${line}`));
		sheet.add(lines);
		return modalBox(p, sheet, width, { title: ` ${p.bold(p.fg("accent", "New plan"))} ` });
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
		sheet.take(choices, 0, lines.length, width - 2); lines.push(...choices.lines);
		sheet.add(lines); return modalBox(p, sheet, width, { title: ` ${p.bold(p.fg("accent", safeText(m.title)))} ` });
	}
	let inner: string[];
	if (m.kind === "keys") {
		const row = ([key, value]: [string, string]) => `   ${p.bold(p.fg("accent", key.padEnd(12)))} ${p.fg("muted", value)}`;
		inner = [` ${p.bold(p.fg("text", "Keys"))}`, "", ` ${p.fg("accent", "Here")}`, ...m.here.map(row), "", ` ${p.fg("accent", "Everywhere")}`,
			...([ ["h p w l o", "Home, Plans, Work, Learn, Options"], [PI_KEY, "π, Pi's own chat"], ["←↑↓→", "move controls/lists"], ["↑↓ in chat", "focus messages; scroll inside long blocks"], ["PgUp/PgDn / wheel", "scroll chat"], ["⏎ / ⇥", "open / expand"], ["f", "filter a list"], ["esc", "back/close; leave the prompt, keeping its draft"], ["i", "compose in Pi's prompt"], ["Ctrl+C", "stop; Pair navigation → prompt"], ["Ctrl+Alt+/", "Pair or Pi's chat"], ["?", "the model's waiting questions"], ["k", "this list"] ] as [string, string][]).map(row), ""];
	} else if (m.kind === "choice") inner = [` ${p.bold(p.fg("text", safeText(m.title)))}`, "", ...safeText(m.text).split("\n").flatMap((line) => wrap(p.fg("muted", line), tw).map((text) => ` ${text}`)), ...(m.diff ? ["", ...diff(c, safeText(m.diff), tw).map((line) => ` ${line}`)] : []), ""];
	else if (m.save) {
		// One question at a time: where you are, the question, then what you already answered.
		const dots = m.questions.map((_, i) => i === m.tab ? p.fg("accent", "◆") : m.answers[i] ? p.fg("success", "●") : p.fg("dim", "○")).join(" "), q = m.questions[m.tab];
		inner = [spread(` ${p.bold(p.fg("accent", `Question ${m.tab + 1} of ${m.questions.length}`))}`, `${dots} `, tw + 1), "", ` ${p.fg("warning", `${p.bold(safeText(q.label))} · ${safeText(m.title)}`)}`,
			...wrap(p.fg("text", p.bold(safeText(q.question))), tw).map((line) => ` ${line}`), ""];
	} else {
		inner = [` ${p.fg("warning", p.bold(safeText(m.title)))}`, "", ` ${[...m.questions.map((q, i) => `${m.answers[i] ? "☒" : "☐"} ${safeText(q.label)}`), "Send"].map((label, i) => chip(c, label, i === m.tab)).join(" ")}`, ""];
		if (m.tab === m.questions.length) m.questions.forEach((q, i) => inner.push(...wrap(p.fg("muted", safeText(q.question)), tw).map((line) => ` ${line}`), `   ${m.answers[i] ? p.fg("text", `→ ${safeText(m.answers[i]!.answer)}`) : p.fg("warning", "not answered")}`, ""));
		else inner.push(...wrap(p.fg("text", p.bold(safeText(m.questions[m.tab].question))), tw).map((line) => ` ${line}`), "");
	}
	const options = modalOptions(m);
	const keys = m.kind === "choice" ? m.keys : undefined;
	const actions = new Sheet();
	if (m.kind === "ask" && m.tab < m.questions.length) {
		choiceCards({ ...c, w: tw + 1 }, actions, options.map((label, i) => ({ id: `opt:${i}`, label, focused: s.modalSel === i,
			selected: !!m.answers[m.tab] && (m.answers[m.tab]!.typed ? i === m.questions[m.tab].options.length : m.answers[m.tab]!.answer === m.questions[m.tab].options[i]) })), 1);
	} else options.forEach((label, i) => {
		const key = keys?.[label], at = key ? label.toLowerCase().indexOf(key) : -1;
		const text = ` ${at < 0 && key ? `${p.fg("key", key)} ` : ""}${hot(c, label, at >= 0 ? at : undefined, "controlText")} `;
		const drawn = m.kind === "keys" ? [chip(c, label, s.modalSel === i, undefined, undefined, true)]
			: p.control([text], Math.min(W(text) + 2, tw), false, s.modalSel === i);
		actions.place(`opt:${i}`, actions.lines.length, 1, W(drawn[0]), drawn.length); actions.rects.at(-1)!.key = key;
		actions.add(drawn.map((line) => ` ${line}`));
	});
	sheet.take(actions, 0, inner.length, width - 2);
	const answered = m.kind === "ask" && m.save ? m.questions.flatMap((q, i) => i !== m.tab && m.answers[i] ? [` ${p.fg("dim", "Answered:")} ${p.fg("muted", safeText(q.label))} ${p.fg("text", `→ ${safeText(m.answers[i]!.answer)}`)}`] : []) : [];
	const lines = [...inner, ...actions.lines, "", ...answered.flatMap((line) => wrap(line, tw).map((part, i) => i ? `   ${part}` : part)), ...(answered.length ? [""] : []),
		...(m.kind === "ask" ? wrap(p.fg("dim", m.save ? "↑↓ row · ⏎ answer, next · [ ] question · esc stop, answers kept" : "↑↓ row · [ ] question · Other… opens a text field"), tw).map((line) => ` ${line}`) : [])];
	sheet.add(lines);
	return modalBox(p, sheet, width, { title: ` ${p.bold(p.fg("accent", m.kind === "keys" ? "Keys" : safeText(m.title)))} ` });
}
/** Enter on a row. A choice runs; questions keep each answer and send the whole set only from Send. */
export function choose(s: State, nav: Nav, i: number) {
	const m = s.modal;
	if (!m) return;
	if (m.kind === "review") return m.open();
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
	if (m.kind === "projects") { const project = projectChoices(m)[i]; if (project) { nav.close(); return m.done(project.id); } return; }
	if (m.kind === "form") {
		const name = m.name.getExpandedText().trim(), goal = m.goal.getExpandedText().trim();
		if (!name) { m.error = "Give the plan a name."; m.field = 0; return; }
		if (!goal) { m.error = "Say what you want to work on: the model outlines tasks from it."; m.field = 1; return; }
		try { m.done(name, goal); } catch (error) { m.error = (error as Error).message; }
		return;
	}
	if (m.tab === m.questions.length) {
		if (m.answers.some((answer) => !answer)) return nav.error("Answer every question first ([ ]).");
		s.modal = undefined; return m.done(m.answers);
	}
	const question = m.questions[m.tab];
	if (i >= question.options.length && !question.closed) {
		const tab = m.tab;
		return nav.type(`Answer · ${question.question}`, (text) => { if (!text.trim()) return; answer(s, m, tab, { answer: text.trim(), typed: true }); });
	}
	if (!question.options[i]) return;
	answer(s, m, m.tab, { answer: question.options[i], typed: false });
}
/** Keep one answer and move on: a saved set walks to the next open question and finishes after the last; a live set moves to the next tab. */
function answer(s: State, m: Extract<Modal, { kind: "ask" }>, tab: number, value: NonNullable<Extract<Modal, { kind: "ask" }>["answers"][number]>) {
	m.answers[tab] = value; s.modalSel = 0;
	if (!m.save) { m.tab = tab + 1; return; }
	m.save(tab, value);
	const next = nextOpen(m, tab);
	if (next === undefined) { if (s.modal === m) s.modal = undefined; return m.done(m.answers); }
	m.tab = next;
}
/** The next unanswered question after `from`, wrapping round; undefined once every question has an answer. */
export function nextOpen(m: Extract<Modal, { kind: "ask" }>, from: number): number | undefined {
	for (let step = 1; step <= m.questions.length; step++) { const i = (from + step) % m.questions.length; if (!m.answers[i]) return i; }
	return undefined;
}
export function formKey(s: State, nav: Nav, data: string) {
	const m = s.modal;
	if (m?.kind !== "form") return; s.reveal = true;
	if (matchesKey(data, Key.escape)) return nav.close();
	if (matchesKey(data, Key.tab)) { m.field = ((m.field + 1) % 3) as typeof m.field; return; }
	if (matchesKey(data, "shift+tab")) { m.field = ((m.field + 2) % 3) as typeof m.field; return; }
	if (m.field === 2) {
		if (matchesKey(data, Key.up)) { m.field = 1; return; }
		if (matchesKey(data, Key.down)) { m.field = 0; return; }
		const view = { top: s.scroll.modal ?? 0, end: s.scroll["modal:end"] ?? 0, rows: s.scroll["modal:rows"] ?? 1 };
		if (viewportKey(view, data)) { s.scroll.modal = view.top; s.reveal = false; return; }
	}
	if (m.field === 0 && !matchesKey(data, Key.enter)) return m.name.handleInput(data);
	if (m.field === 1 && !matchesKey(data, Key.enter)) return m.goal.handleInput(data);
	if (m.field === 0) { m.field = 1; return; }
	if (matchesKey(data, Key.enter)) choose(s, nav, 0);
}
