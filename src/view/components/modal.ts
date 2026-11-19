/** Shared modal layer: choices, lists, forms, keys and questions. Text entry stays in local dialogs. */
import { getMarkdownTheme } from "@earendil-works/pi-coding-agent";
import { basename } from "node:path";
import { Key, Markdown, matchesKey, truncateToWidth } from "@earendil-works/pi-tui";
import { labelled } from "../../integrations/pi/ask.ts";
import { wrap, W, safeText, spread, fitTo } from "../theme/paint.ts";
import { Sheet, chip, chips, choiceCards, filterText, hot, diff, listRow } from "./sheet.ts";
import { matchesText, matching, itemRow } from "./library.ts";
import { modalBox, viewportKey } from "./modal-frame.ts";
import { dropdownCard } from "./dropdown.ts";
import { isListModal, PI_KEY, type Ask, type Ctx, type Modal, type Nav, type State } from "../shell/state.ts";
import { optionsCard, ruleLabel } from "../pages/settings/options.ts";
import { chooseSetup, setupCard } from "../pages/work/setup.ts";
import { fieldKey, inputField } from "./text-input.ts";
import { reviewCard } from "./review/navigator.ts";

const readingBodies = new WeakMap<Modal, { theme: Ctx["t"]; text: string; body: Markdown }>();
const errorBodies = new WeakMap<Modal, { theme: Ctx["t"]; colors: Ctx["t"]["colors"]; width: number; text: string; label: string; lines: string[] }>();
/** Local readers keep their heading and close action outside the scrolling body. */
function readingCard(c: Ctx, m: Extract<Modal, { kind: "choice" }>, width: number, maxH: number): Sheet {
	let cached = readingBodies.get(m);
	if (m.toolError === undefined && (!cached || cached.theme !== c.t || cached.text !== m.text)) {
		cached = { theme: c.t, text: m.text, body: new Markdown(safeText(m.text), 0, 0, getMarkdownTheme()) };
		readingBodies.set(m, cached);
	}
	const { p, t } = c, sheet = new Sheet(), innerW = width - 2, textWidth = Math.max(1, width - 4);
	let error = errorBodies.get(m);
	if (m.toolError !== undefined && (!error || error.theme !== t || error.colors !== t.colors || error.width !== width || error.text !== m.text || error.label !== m.toolError)) {
		// Match Pi's tool shell, without treating stack traces or shell output as Markdown.
		const title = wrap(t.fg("toolTitle", t.bold(safeText(m.toolError))), textWidth);
		const output = safeText(m.text).replace(/\t/g, "  ").split("\n").flatMap((line) => wrap(t.fg("toolOutput", line), textWidth));
		error = { theme: t, colors: t.colors, width, text: m.text, label: m.toolError,
			lines: [...title, "", ...output].map((line) => t.bg("toolErrorBg", ` ${fitTo(line, textWidth)} `)) };
		errorBodies.set(m, error);
	}
	const rendered = m.toolError !== undefined ? error!.lines : cached!.body.render(textWidth);
	const body = m.toolError !== undefined ? rendered : (rendered.length ? rendered : [""]).map((line) => ` ${line}`);
	const close = ` ${chip(c, "Close", true, undefined, "esc", true)}`;
	const actions = spread(close, p.fg("dim", "↑↓ scroll · PgUp/PgDn "), innerW);
	const compact = maxH < 7; sheet.lines = body; sheet.sticky = compact ? [] : [""];
	sheet.fixed = new Sheet(); sheet.fixed.lines = [...(compact ? [] : [p.fg("pageBorder", "─".repeat(innerW))]), actions];
	sheet.fixed.place("opt:0", compact ? 0 : 1, 0, W(close), 1);
	return modalBox(p, sheet, width, { title: ` ${p.bold(p.fg("pageHeading", safeText(m.title)))} ` });
}

const matchingRules = (m: Extract<Modal, { kind: "rules" }>) => m.items.filter((rule) => matchesText(ruleLabel(rule), m.filter.query));
const matchingProjects = (m: Extract<Modal, { kind: "projects" }>) => m.items.filter((project) => matchesText(`${basename(project.root)} ${project.root}`, m.filter.query));
const projectChoices = (m: Extract<Modal, { kind: "projects" }>) => [...(m.tab === "choose" && !m.filter.query ? [{ id: "all", root: "All projects" }] : []), ...matchingProjects(m)];

const questionChoices = (m: Ask): string[] => m.tab === m.questions.length ? ["Send answers"]
	: m.saved && (m.reviewOnly || m.recorded?.[m.tab] || m.answers[m.tab]) ? []
	: [...labelled(m.questions[m.tab].options, m.questions[m.tab].recommended), ...(m.questions[m.tab].closed ? [] : ["Other…"])];
const questionNavigation = (m: Ask): string[] => m.saved ? [
	...(m.recorded?.some(Boolean) && !m.recorded[m.tab] ? ["Review recorded answers"] : []),
	...(m.recorded?.[m.tab] && m.answers.some((answer) => !answer) && !m.reviewOnly ? ["Next unanswered"] : []), "Close"]
	: [...(m.tab > 0 ? ["Previous question"] : []),
		...(m.tab < m.questions.length ? [m.tab === m.questions.length - 1 ? "Review answers" : "Next question"] : []), "Skip questions"];

export const modalOptions = (m: Modal): string[] => m.kind === "review" ? m.visible().map((index) => m.files[index].path) : m.kind === "options" ? m.controls.map((control) => control.id) : m.kind === "work-setup" ? m.controls.map((control) => control.label) : m.kind === "choice" ? m.options.map(([label]) => label) : m.kind === "keys" ? ["Close"] : m.kind === "form" ? ["Create plan"]
	: m.kind === "list" ? matching(m.items, m.filter.query).map((item) => item.title) : m.kind === "rules" ? matchingRules(m).map(ruleLabel) : m.kind === "projects" ? projectChoices(m).map((project) => project.root)
	: m.kind === "grade" ? [...m.options.map((option) => `${option.id === m.selected ? "●" : "○"} ${option.text}`), ...(m.selected ? ["Submit answer"] : [])] : [...questionChoices(m), ...questionNavigation(m)];

/** Live answers remain editable drafts; question tabs and navigation never submit them. */
function questionCard(c: Ctx, m: Extract<Modal, { kind: "ask" }>, width: number, nav: Nav): Sheet {
	const { p, s } = c, sheet = new Sheet(), tw = Math.max(1, width - 4), header = new Sheet();
	const buttons = (selected: string): Ctx => ({ ...c, w: width - 2, s: { ...s, modal: undefined, chatFocus: undefined, sel: { ...s.sel, [s.place]: selected } } });
	const tabs = [...m.questions.map((q, i) => `${i + 1} ${m.answers[i] ? "☒" : "☐"} ${q.label}`), "Review"];
	chips(buttons(`question-tab:${tabs[m.tab]}`), header, tabs, (label) => goQuestion(s, m, tabs.indexOf(label)), { id: "question-tab", noKeys: true, plain: true, focusable: true });
	sheet.sticky = [...header.lines, ""];
	// Header tabs are clickable; keyboard navigation uses the choices and explicit Previous/Next controls.
	sheet.stickyRects = header.rects.map((rect) => ({ ...rect, mouseOnly: true }));
	const text = (value: string, tone: "text" | "muted" | "warning", bold = false) => sheet.add(safeText(value).split("\n")
		.flatMap((line) => wrap(p.fg(tone, bold ? p.bold(line) : line), tw)).map((line) => ` ${line}`));
	const question = m.questions[m.tab], choices = questionChoices(m);
	if (question) {
		text(question.question, "text", true); sheet.add([""]);
		if (question.context) { text(question.context, "muted"); sheet.add([""]); }
		const previous = m.answers[m.tab], actions = new Sheet();
		choiceCards({ ...c, w: tw + 1 }, actions, choices.map((label, i) => ({ id: `opt:${i}`,
			label: previous?.typed && i === question.options.length ? "Other… · edit your answer" : label,
			description: previous?.typed && i === question.options.length ? previous.answer : undefined,
			focused: s.modalSel === i, selected: !!previous && (previous.typed ? i === question.options.length : previous.answer === question.options[i]) })), 1);
		sheet.take(actions, 0, sheet.lines.length, width - 2); sheet.add(actions.lines);
	} else {
		text("Local selections only; nothing is submitted until Send answers. Choose a question tab to edit.", "muted"); sheet.add([""]);
		m.questions.forEach((q, i) => {
			text(q.question, "muted");
			text(m.answers[i] ? `→ ${m.answers[i]!.answer}` : "not answered", m.answers[i] ? "text" : "warning"); sheet.add([""]);
		});
	}
	const labels = question ? questionNavigation(m) : [...choices, ...questionNavigation(m)], offset = question ? choices.length : 0;
	const actions = new Sheet();
	chips(buttons(`question-nav:${labels[s.modalSel - offset]}`), actions, labels, (label) => choose(s, nav, offset + labels.indexOf(label)), { id: "question-nav", noKeys: true, plain: true, focusable: true });
	for (const rect of actions.rects) rect.id = `opt:${offset + labels.indexOf(rect.id.slice("question-nav:".length))}`;
	sheet.add([""]); sheet.take(actions, 0, sheet.lines.length, width - 2); sheet.add(actions.lines);
	sheet.fixed = new Sheet();
	sheet.fixed.add(wrap(p.fg("dim", "↑↓/Tab choice · ←→ question · Local until Send answers · Esc closes; Skip makes no decision"), tw).map((line) => ` ${line}`));
	return modalBox(p, sheet, width, { title: ` ${p.bold(p.fg("pageHeading", safeText(m.title)))} ` });
}

/** Saved answers are recorded individually, not a live local selection; earlier tabs are read-only. */
function savedQuestionCard(c: Ctx, m: Ask, width: number, nav: Nav): Sheet {
	const { p, s } = c, sheet = new Sheet(), tw = Math.max(1, width - 4), header = new Sheet();
	const buttons = (selected: string): Ctx => ({ ...c, w: width - 2, s: { ...s, modal: undefined, chatFocus: undefined, sel: { ...s.sel, [s.place]: selected } } });
	const tabs = m.questions.map((q, i) => `${i + 1} ${m.recorded?.[i] ? "●" : "○"} ${q.label}`);
	chips(buttons(`question-tab:${tabs[m.tab]}`), header, tabs, (label) => goQuestion(s, m, tabs.indexOf(label)), { id: "question-tab", noKeys: true, plain: true, focusable: true });
	sheet.sticky = [...header.lines, ""];
	sheet.stickyRects = header.rects.map((rect) => ({ ...rect, mouseOnly: true }));
	const text = (value: string, tone: "text" | "muted" | "warning", bold = false) => sheet.add(safeText(value).split("\n")
		.flatMap((line) => wrap(p.fg(tone, bold ? p.bold(line) : line), tw)).map((line) => ` ${line}`));
	const recorded = m.recorded?.filter(Boolean).length ?? 0, q = m.questions[m.tab], choices = questionChoices(m);
	text(`Question ${m.tab + 1} of ${m.questions.length} · ${recorded} recorded · ${m.questions.length - recorded} outstanding`, "muted"); sheet.add([""]);
	text(`${q.label} · ${q.question}`, "text", true); sheet.add([""]);
	if (q.context) { text(q.context, "muted"); sheet.add([""]); }
	if (m.recorded?.[m.tab]) text(`Recorded answer: ${m.recorded[m.tab]!.answer}`, "text");
	else if (m.answers[m.tab]) text("Saving this answer to the Plan…", "warning");
	else if (m.reviewOnly) text("Not answered. Close and use Answer questions to respond.", "warning");
	else {
		const actions = new Sheet();
		choiceCards({ ...c, w: tw + 1 }, actions, choices.map((label, i) => ({ id: `opt:${i}`, label, focused: s.modalSel === i })), 1);
		sheet.take(actions, 0, sheet.lines.length, width - 2); sheet.add(actions.lines);
	}
	const other = m.questions.flatMap((item, i) => i !== m.tab && m.recorded?.[i] ? [`Answered: ${item.label} → ${m.recorded[i]!.answer}`] : []);
	if (other.length) { sheet.add([""]); other.forEach((answer) => text(answer, "muted")); }
	const labels = questionNavigation(m), offset = choices.length, actions = new Sheet();
	chips(buttons(`question-nav:${labels[s.modalSel - offset]}`), actions, labels, (label) => choose(s, nav, offset + labels.indexOf(label)), { id: "question-nav", noKeys: true, plain: true, focusable: true });
	for (const rect of actions.rects) rect.id = `opt:${offset + labels.indexOf(rect.id.slice("question-nav:".length))}`;
	sheet.add([""]); sheet.take(actions, 0, sheet.lines.length, width - 2); sheet.add(actions.lines);
	sheet.fixed = new Sheet(); sheet.fixed.add(wrap(p.fg("dim", m.reviewOnly
		? "Review only · Esc closes; recorded answers remain in the Plan · [ ] question"
		: "Each choice saves to the Plan · Esc closes; recorded answers remain · [ ] question"), tw).map((line) => ` ${line}`));
	return modalBox(p, sheet, width, { title: ` ${p.bold(p.fg("pageHeading", safeText(m.title)))} ` });
}

export function modalCard(c: Ctx, width: number, maxH: number, nav: Nav): Sheet {
	const { p, s } = c, m = s.modal!, sheet = new Sheet(), tw = Math.max(1, width - 4);
	if (m.kind === "choice" && m.anchor) return dropdownCard(c, m, width);
	if (m.kind === "review") return reviewCard(c, m, width, maxH);
	if (m.kind === "options") return optionsCard(c, nav, width);
	if (m.kind === "work-setup") return setupCard(c, width);
	if (m.kind === "ask") return m.saved ? savedQuestionCard(c, m, width, nav) : questionCard(c, m, width, nav);
	if (m.kind === "choice" && m.reading) return readingCard(c, m, width, maxH);
	if (m.kind === "choice" && m.layout === "actions") {
		sheet.add(["", ...safeText(m.text).split("\n").flatMap((line) => wrap(p.fg("muted", line), tw).map((text) => ` ${text}`)), ""]);
		const labels = modalOptions(m), split = m.secondary ?? labels.length;
		// Reuse the width-aware button rows, with the choice dialog's own selection and option ids.
		const buttons: Ctx = { ...c, w: width - 2, s: { ...s, modal: undefined, chatFocus: undefined, sel: { ...s.sel, [s.place]: `choice:${labels[s.modalSel]}` } } };
		chips(buttons, sheet, labels.slice(0, split), (label) => choose(s, nav, labels.indexOf(label)), { id: "choice", noKeys: true, disabled: m.disabled });
		if (split < labels.length) {
			sheet.add([""]);
			chips(buttons, sheet, labels.slice(split), (label) => choose(s, nav, labels.indexOf(label)), { id: "choice", noKeys: true, plain: true, focusable: true, disabled: m.disabled });
		}
		for (const rect of sheet.rects) rect.id = `opt:${labels.indexOf(rect.id.slice("choice:".length))}`;
		sheet.add([""]);
		return modalBox(p, sheet, width, { title: ` ${p.bold(p.fg("pageHeading", safeText(m.title)))} `, right: ` ${p.fg("dim", "esc closes")} ` });
	}
	if (isListModal(m)) {
		const count = modalOptions(m).length;
		s.modalSel = Math.max(0, Math.min(s.modalSel, count - 1));
		const items = m.kind === "list" ? matching(m.items, m.filter.query) : [], mixed = items.some((item) => item.kind !== items[0]?.kind);
		const lines = m.kind === "list" ? items.map((item, i) => itemRow(c, item, width - 3, 1, { focused: i === s.modalSel, index: i, showKind: mixed }))
			: m.kind === "rules" ? matchingRules(m).map((rule, i) => ` ${p.fg(i === s.modalSel ? "focus" : "muted", `${i === s.modalSel ? "▸" : " "} ${safeText(ruleLabel(rule))}`)}`)
			: projectChoices(m).map((project, i) => ` ${listRow(c, width - 4, {
				title: p.bold(p.fg("text", project.id === "all" ? "All projects" : safeText(basename(project.root)))),
				detail: p.fg("muted", project.id === "all" ? "Plans and work across projects" : safeText(project.root)),
				right: project.id === "all" ? "" : p.fg(project.id === m.current ? "accent" : "muted", project.id === m.current ? "Current project" : "Other project"),
				focused: i === s.modalSel, alternate: i % 2 === 1,
			})}`);
		const title = ` ${p.bold(p.fg("pageHeading", safeText(m.title)))} `;
		const right = ` ${filterText(c, m.filter, m.kind === "rules" ? Math.max(6, width - 20) : Math.max(10, width - W(title) - 8))} `;
		// Keep the border filter visible while typing, shortening the title only when space is tight.
		const heading = m.kind === "rules" ? title : truncateToWidth(title, Math.max(0, width - W(right) - 6), "…");
		if (m.kind === "projects") {
			const tabs = new Sheet();
			chips({ ...c, w: width - 3 }, tabs, ["Choose", "Manage"], (label) => {
				const id = projectChoices(m)[s.modalSel]?.id;
				m.tab = label === "Choose" ? "choose" : "manage";
				s.modalSel = Math.max(0, projectChoices(m).findIndex((project) => project.id === id));
				s.reveal = true; c.redraw();
			}, { id: "project-tab", plain: true, noKeys: true, chosen: m.tab === "choose" ? "Choose" : "Manage" });
			sheet.sticky = [...tabs.lines, ""];
			sheet.stickyRects = tabs.rects.map((rect) => ({ ...rect, region: "modal" as const }));
		} else if (m.kind !== "rules") sheet.sticky = [""];
		sheet.add(lines.length ? lines : [" Nothing matches."]);
		for (let i = 0; i < count; i++) sheet.place(`opt:${i}`, i, 1, width - 4, 1);
		sheet.fixed = new Sheet();
		if (m.kind === "projects") sheet.fixed.add([""]);
		sheet.fixed.add([` ${p.fg("dim", m.kind === "projects" ? m.tab === "choose" ? "Enter scopes browsing only; typing in another Work asks before switching." : "Enter to edit the location or delete saved data. ←/→ changes tab." : count ? `${count} items` : "Nothing matches.")}`]);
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
		lines.push(...create.map((line) => ` ${line}`), ...(m.error ? ["", ` ${p.fg("warning", m.error)}`] : []), "", ...wrap(p.fg("dim", "↑↓ move at text edges · ⇥ next field · ⏎ next, or create · ⇧⏎ new line · esc cancels"), tw).map((line) => ` ${line}`));
		sheet.add(lines);
		return modalBox(p, sheet, width, { title: ` ${p.bold(p.fg("pageHeading", "New plan"))} ` });
	}
	if (m.kind === "grade") {
		const lines = [` ${p.bold(p.fg("pageHeading", safeText(m.title)))}`, "", ...wrap(safeText(m.question), tw).map((line) => ` ${p.fg("text", line)}`), "",
			...wrap("Choose an answer, then Submit. One attempt; Escape leaves it unanswered.", tw).map((line) => ` ${p.fg("dim", line)}`), ""];
		const choices = new Sheet();
		choiceCards({ ...c, w: tw + 1 }, choices, m.options.map((option, i) => ({ id: `opt:${i}`, label: option.text, selected: option.id === m.selected, focused: s.modalSel === i })), 1);
		if (m.selected) {
			const submit = p.control([` ${p.fg("controlText", "Submit answer")} `], 17, false, s.modalSel === m.options.length);
			choices.add(submit.map((line) => ` ${line}`), `opt:${m.options.length}`);
		}
		sheet.take(choices, 0, lines.length, width - 2); lines.push(...choices.lines);
		sheet.add(lines); return modalBox(p, sheet, width, { title: ` ${p.bold(p.fg("pageHeading", safeText(m.title)))} ` });
	}
	let inner: string[];
	if (m.kind === "keys") {
		const row = ([key, value]: [string, string]) => `   ${p.bold(p.fg("accent", key.padEnd(12)))} ${p.fg("muted", value)}`;
		inner = [` ${p.bold(p.fg("pageHeading", "Keys"))}`, "", ` ${p.fg("pageHeading", "Here")}`, ...m.here.map(row), "", ` ${p.fg("pageHeading", "Everywhere")}`,
			...([ ["h p w l", "Home, Plans, Work, Learn"], ["/pair:options / o", "Options (o while browsing)"], [PI_KEY, "π, Pi's own chat"], ["←↑↓→", "move controls/lists"], ["↑↓ in chat", "focus messages; scroll inside long blocks"], ["PgUp/PgDn / wheel", "scroll chat"], ["⏎ / ⇥", "open / expand"], ["f", "filter a list"], ["esc", "back/close; leave the prompt, keeping its draft"], ["i", "compose in Pi's prompt"], ["Ctrl+C", "stop; Pair navigation → prompt"], ["Ctrl+Alt+/", "Pair or Pi's chat"], ["?", "the model's waiting questions"], ["e", "visible Activity error details"], ["k", "this list"] ] as [string, string][]).map(row), ""];
	} else inner = ["", ...safeText(m.text).split("\n").flatMap((line) => wrap(p.fg("muted", line), tw).map((text) => ` ${text}`)), ...(m.diff ? ["", ...diff(c, safeText(m.diff), tw).map((line) => ` ${line}`)] : []), ""];
	const options = modalOptions(m);
	const keys = m.kind === "choice" ? m.keys : undefined;
	const actions = new Sheet();
	options.forEach((label, i) => {
		const key = keys?.[label], at = key ? label.toLowerCase().indexOf(key) : -1;
		const text = ` ${at < 0 && key ? `${p.fg("key", key)} ` : ""}${hot(c, label, at >= 0 ? at : undefined, "controlText")} `;
		const drawn = m.kind === "keys" ? [chip(c, label, s.modalSel === i, undefined, undefined, true)]
			: p.control([text], Math.min(W(text) + 2, tw), false, s.modalSel === i);
		actions.place(`opt:${i}`, actions.lines.length, 1, W(drawn[0]), drawn.length); actions.rects.at(-1)!.key = key;
		actions.add(drawn.map((line) => ` ${line}`));
	});
	sheet.take(actions, 0, inner.length, width - 2);
	const lines = [...inner, ...actions.lines, ""];
	sheet.add(lines);
	return modalBox(p, sheet, width, { title: ` ${p.bold(p.fg("pageHeading", m.kind === "keys" ? "Keys" : safeText(m.title)))} ` });
}
/** Enter on a row. A choice runs; questions keep each answer and send the whole set only from Send. */
export function choose(s: State, nav: Nav, i: number) {
	const m = s.modal;
	if (!m) return;
	if (m.kind === "review") return m.open();
	if (m.kind === "work-setup") return chooseSetup(s, i);
	if (m.kind === "options") { const control = m.controls[i]; if (control) { s.sel.options = control.id; s.modalSel = i; return control.act?.(); } return; }
	if (m.kind === "choice") { const option = m.options[i]; if (option && !m.disabled?.includes(option[0])) { nav.close(); return option[1](); } return; }
	if (m.kind === "grade") {
		const option = m.options[i];
		if (option) { m.selected = option.id; s.modalSel = m.options.length; return; }
		if (i === m.options.length && m.selected) { nav.close(); return m.submit(m.selected); }
		return;
	}
	if (m.kind === "keys") return nav.close();
	if (m.kind === "list") { const item = matching(m.items, m.filter.query)[i]; if (item) { nav.close(); return nav.pick(item, m.from); } return; }
	if (m.kind === "rules") { const rule = matchingRules(m)[i]; if (rule) { nav.close(); return m.done(rule); } return; }
	if (m.kind === "projects") { const project = projectChoices(m)[i]; if (project) { nav.close(); return m.tab === "manage" ? m.manage(project as import("../../core/storage/global/catalog.ts").GlobalProject) : m.done(project.id); } return; }
	if (m.kind === "form") {
		if (m.pending) return;
		const name = m.name.getExpandedText().trim(), goal = m.goal.getExpandedText().trim();
		if (!name) { m.error = "Give the plan a name."; m.field = 0; return; }
		if (!goal) { m.error = "Say what you want to work on: the model outlines tasks from it."; m.field = 1; return; }
		const fail = (error: unknown) => { m.error = error instanceof Error ? error.message : String(error); };
		m.pending = true; m.error = "";
		try { return Promise.resolve(m.done(name, goal)).catch(fail).finally(() => { m.pending = false; }); }
		catch (error) { m.pending = false; fail(error); }
		return;
	}
	if (i >= questionChoices(m).length) {
		const action = modalOptions(m)[i];
		if (action === "Close") return nav.close();
		if (action === "Skip questions") { nav.close(); return m.cancel?.(); }
		if (action === "Review recorded answers") return goQuestion(s, m, m.recorded!.findIndex(Boolean));
		if (action === "Next unanswered") return goQuestion(s, m, nextOpen(m, m.tab) ?? m.tab);
		if (action === "Previous question") return goQuestion(s, m, m.tab - 1);
		if (action === "Next question" || action === "Review answers") return goQuestion(s, m, m.tab + 1);
		return;
	}
	if (m.tab === m.questions.length) {
		if (i !== 0) return;
		if (m.answers.some((answer) => !answer)) return nav.error("Answer every question before sending. Use the question tabs or Previous question.");
		s.modal = undefined; return m.done(m.answers);
	}
	if (m.saved && (m.reviewOnly || m.recorded?.[m.tab] || m.answers[m.tab])) return;
	const question = m.questions[m.tab];
	if (i === question.options.length && !question.closed) {
		const tab = m.tab, previous = m.answers[tab];
		return nav.type(`Answer · ${question.question}`, (text) => { if (!text.trim()) return; return answer(s, m, tab, { answer: text.trim(), typed: true }); }, !m.saved && previous?.typed ? previous.answer : undefined);
	}
	if (!question.options[i]) return;
	return answer(s, m, m.tab, { answer: question.options[i], typed: false });
}
/** Save a Plan answer and advance, or keep a live selection local until the whole set is sent. */
function answer(s: State, m: Extract<Modal, { kind: "ask" }>, tab: number, value: NonNullable<Extract<Modal, { kind: "ask" }>["answers"][number]>) {
	m.answers[tab] = value; s.modalSel = 0;
	if (!m.saved) return goQuestion(s, m, tab + 1);
	m.save?.(tab, value);
	const next = nextOpen(m, tab);
	if (next === undefined) { if (s.modal === m) s.modal = undefined; return m.done(m.answers); }
	m.tab = next;
}
/** Move without answering; a live question restores its selected or typed answer on revisit. */
export function goQuestion(s: State, m: Extract<Modal, { kind: "ask" }>, tab: number) {
	if (s.modal !== m) return;
	const next = Math.max(0, Math.min(m.questions.length - (m.saved ? 1 : 0), tab));
	if (next === m.tab) return;
	m.tab = next;
	const question = m.questions[next], previous = m.answers[next];
	s.modalSel = !m.saved && question && previous ? previous.typed ? question.options.length : Math.max(0, question.options.indexOf(previous.answer)) : 0;
	// Read a new question from the top; later option navigation reveals the selected row.
	s.scroll.modal = 0; delete s.scroll.modalChoice; delete m.rowSel; s.reveal = false;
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
	if (m.pending) return;
	if (matchesKey(data, Key.tab)) { m.field = ((m.field + 1) % 3) as typeof m.field; return; }
	if (matchesKey(data, "shift+tab")) { m.field = ((m.field + 2) % 3) as typeof m.field; return; }
	if (m.field === 2) {
		if (matchesKey(data, Key.up)) { m.field = 1; return; }
		if (matchesKey(data, Key.down)) { m.field = 0; return; }
		const view = { top: s.scroll.modal ?? 0, end: s.scroll["modal:end"] ?? 0, rows: s.scroll["modal:rows"] ?? 1 };
		if (viewportKey(view, data)) { s.scroll.modal = view.top; s.reveal = false; return; }
	}
	const input = m.field === 0 ? m.name : m.field === 1 ? m.goal : undefined;
	if (input && !matchesKey(data, Key.enter)) {
		const edge = fieldKey(input, data);
		if (edge) m.field = ((m.field + (edge === "up" ? 2 : 1)) % 3) as typeof m.field;
		return;
	}
	if (m.field === 0) { m.field = 1; return; }
	if (matchesKey(data, Key.enter)) return choose(s, nav, 0);
}
