/** Shared modal layer. Readers and forms keep their content; actions all use the same row. */
import { getMarkdownTheme } from "@earendil-works/pi-coding-agent";
import { basename } from "node:path";
import { Key, Markdown, matchesKey, truncateToWidth } from "@earendil-works/pi-tui";
import { wrap, W, safeText, fitTo } from "../theme/paint.ts";
import { Sheet, chips, choiceCards, filterText, diff, listRow } from "./sheet.ts";
import { matchesText, matching, itemRow } from "./library.ts";
import { modalBox, viewportKey } from "./modal-frame.ts";
import { dropdownCard } from "./dropdown.ts";
import { dialogHint, dialogRow } from "./dialog.ts";
import { questionPane, chooseQuestion } from "./question-pane.ts";
import { isListModal, PI_KEY, type Ctx, type Modal, type Nav, type State } from "../shell/state.ts";
import { optionsCard, ruleLabel } from "../pages/settings/options.ts";
import { chooseSetup, setupCard } from "../pages/work/setup.ts";
import { fieldKey, inputField } from "./text-input.ts";
import { reviewCard } from "./review/navigator.ts";
import { briefCard } from "../pages/plans/brief.ts";

type Choice = Extract<Modal, { kind: "choice" }>;
const readers = new WeakMap<Choice, { theme: Ctx["t"]; text: string; body: Markdown }>();
const errors = new WeakMap<Choice, { theme: Ctx["t"]; colors: Ctx["t"]["colors"]; width: number; text: string; label: string; lines: string[] }>();
function readingCard(c: Ctx, m: Choice, width: number, maxH: number): Sheet {
	const { p, t } = c, sheet = new Sheet(), tw = Math.max(1, width - 4);
	if (m.toolError !== undefined) {
		let entry = errors.get(m);
		if (!entry || entry.theme !== t || entry.colors !== t.colors || entry.width !== width || entry.text !== m.text || entry.label !== m.toolError) {
			const title = wrap(t.fg("toolTitle", t.bold(safeText(m.toolError))), tw);
			const output = safeText(m.text).replace(/\t/g, "  ").split("\n").flatMap((line) => wrap(t.fg("toolOutput", line), tw));
			entry = { theme: t, colors: t.colors, width, text: m.text, label: m.toolError, lines: [...title, "", ...output].map((line) => t.bg("toolErrorBg", ` ${fitTo(line, tw)} `)) }; errors.set(m, entry);
		}
		sheet.add(entry.lines);
	} else {
		let entry = readers.get(m);
		if (!entry || entry.theme !== t || entry.text !== m.text) { entry = { theme: t, text: m.text, body: new Markdown(safeText(m.text), 0, 0, getMarkdownTheme()) }; readers.set(m, entry); }
		sheet.add(entry.body.render(tw).map((line) => ` ${line}`));
	}
	if (maxH >= 7) sheet.sticky = [""];
	sheet.fixed = dialogRow(c, m.options.map(([label]) => label), c.s.modalSel, width - 2, m.disabled);
	return modalBox(p, sheet, width, { title: ` ${p.bold(p.fg("pageHeading", safeText(m.title)))} ` });
}
const matchingRules = (m: Extract<Modal, { kind: "rules" }>) => m.items.filter((rule) => matchesText(ruleLabel(rule), m.filter.query));
const matchingProjects = (m: Extract<Modal, { kind: "projects" }>) => m.items.filter((project) => matchesText(`${basename(project.root)} ${project.root}`, m.filter.query));
const projectChoices = (m: Extract<Modal, { kind: "projects" }>) => [...(m.tab === "choose" && !m.filter.query ? [{ id: "all", root: "All projects" }] : []), ...matchingProjects(m)];
export const modalOptions = (m: Modal): string[] => m.kind === "review" ? m.visible().map((index) => m.files[index].path) : m.kind === "options" ? m.controls.map((control) => control.id) : m.kind === "work-setup" ? m.controls.map((control) => control.label) : m.kind === "choice" ? [...m.choices?.map((choice) => choice.label) ?? [], ...m.options.map(([label]) => label)] : m.kind === "keys" || m.kind === "plan-brief" ? ["Close"] : m.kind === "form" ? ["Create plan", "Cancel"]
	: m.kind === "list" ? matching(m.items, m.filter.query).map((item) => item.title) : m.kind === "rules" ? matchingRules(m).map(ruleLabel) : m.kind === "projects" ? projectChoices(m).map((project) => project.root)
	: m.kind === "grade" ? [...m.options.map((option) => option.text), ...(m.selected ? ["Submit answer"] : [])] : [];
function listCard(c: Ctx, m: Extract<Modal, { kind: "list" | "rules" | "projects" }>, width: number): Sheet {
	const { p, s } = c, sheet = new Sheet(), count = modalOptions(m).length;
	s.modalSel = Math.max(0, Math.min(s.modalSel, count - 1));
	const items = m.kind === "list" ? matching(m.items, m.filter.query) : [], mixed = items.some((item) => item.kind !== items[0]?.kind);
	const lines = m.kind === "list" ? items.map((item, i) => itemRow(c, item, width - 3, 1, { focused: i === s.modalSel, index: i, showKind: mixed }))
		: m.kind === "rules" ? matchingRules(m).map((rule, i) => ` ${p.fg(i === s.modalSel ? "focus" : "muted", `${i === s.modalSel ? "▸" : " "} ${safeText(ruleLabel(rule))}`)}`)
		: projectChoices(m).map((project, i) => ` ${listRow(c, width - 4, { title: p.bold(p.fg("text", project.id === "all" ? "All projects" : safeText(basename(project.root)))), detail: p.fg("muted", project.id === "all" ? "Plans and work across projects" : safeText(project.root)), right: project.id === "all" ? "" : p.fg(project.id === m.current ? "accent" : "muted", project.id === m.current ? "Current project" : "Other project"), focused: i === s.modalSel, alternate: i % 2 === 1 })}`);
	const title = ` ${p.bold(p.fg("pageHeading", safeText(m.title)))} `, right = ` ${filterText(c, m.filter, m.kind === "rules" ? Math.max(6, width - 20) : Math.max(10, width - W(title) - 8))} `;
	if (m.kind === "projects") {
		const tabs = new Sheet();
		chips({ ...c, w: width - 3 }, tabs, ["Choose", "Manage"], (label) => { const id = projectChoices(m)[s.modalSel]?.id; m.tab = label === "Choose" ? "choose" : "manage"; s.modalSel = Math.max(0, projectChoices(m).findIndex((pr) => pr.id === id)); s.reveal = true; c.redraw(); }, { id: "project-tab", plain: true, noKeys: true, chosen: m.tab === "choose" ? "Choose" : "Manage" });
		sheet.sticky = [...tabs.lines, ""]; sheet.stickyRects = tabs.rects;
	} else if (m.kind !== "rules") sheet.sticky = [""];
	sheet.add(lines.length ? lines : [" Nothing matches."]); for (let i = 0; i < count; i++) sheet.place(`opt:${i}`, i, 1, width - 4, 1);
	sheet.fixed = new Sheet(); if (m.kind === "projects") sheet.fixed.add([""]);
	sheet.fixed.add([` ${p.fg("dim", m.kind === "projects" ? m.tab === "choose" ? "Enter chooses a project. ←/→ changes tab." : "Enter to edit the location or delete saved data. ←/→ changes tab." : count ? `${count} items` : "Nothing matches.")}`]);
	const framed = modalBox(p, sheet, width, { title: m.kind === "rules" ? title : truncateToWidth(title, Math.max(0, width - W(right) - 6), "…"), right });
	if (m.kind !== "rules") framed.stickyRects.push({ id: "list-filter", x: width - W(right) - 2, y: 0, w: W(right), h: 1, region: "modal", mouseOnly: true });
	return framed;
}
export function modalCard(c: Ctx, width: number, maxH: number, nav: Nav): Sheet {
	const { p, s } = c, m = s.modal!, sheet = new Sheet(), tw = Math.max(1, width - 4);
	if (m.help) {
		sheet.add([" Here", ...(m.kind === "work-setup" ? [" Tab next field or action · ↑↓ move", " Enter next field or choose", " Shift+Enter, Alt+Enter or Ctrl+J adds a line", " Typing goes to Name or Goal"] : m.kind === "ask" ? [" ↑↓ question or choice", " → enter choices · ← return to questions", " Enter choose · Tab actions"] : [" ←→ move between actions · Tab next control", " Enter choose"]), " Esc cancel", "", " k or Esc returns to the dialog"]);
		return modalBox(p, sheet, width, { title: " Keys " });
	}
	if (m.kind === "choice" && m.anchor) return dropdownCard(c, m, width);
	if (m.kind === "review") return reviewCard(c, m, width, maxH);
	if (m.kind === "plan-brief") return briefCard(c, m, width);
	if (m.kind === "options") return optionsCard(c, nav, width);
	if (m.kind === "work-setup") return setupCard(c, width, nav);
	if (isListModal(m)) return listCard(c, m, width);
	if (m.kind === "choice" && m.reading) return readingCard(c, m, width, maxH);
	const title = ` ${p.bold(p.fg("pageHeading", safeText(m.kind === "form" ? "New plan" : m.kind === "keys" ? "Keys" : m.title)))} `;
	if (m.kind === "ask") return modalBox(p, questionPane(c, m, width - 2, nav), width, { title, right: dialogHint(c) });
	if (m.kind === "form") {
		const field = (label: string, i: 0 | 1, tip: string) => { sheet.add([` ${p.bold(p.fg(m.field === i ? "accent" : "muted", label))}`]); const lines = inputField(c.t, i ? m.goal : m.name, tw, m.field === i, tip); sheet.place(`field:${i}`, sheet.lines.length, 1, tw, lines.length); sheet.add([...lines.map((line) => ` ${line}`), ""]); };
		field("Name", 0, "a short name"); field("What do you want to work on?", 1, "what the plan is for");
		if (m.error) sheet.add(wrap(p.fg("warning", safeText(m.error)), tw));
		sheet.fixed = dialogRow(c, modalOptions(m), m.field - 2, width - 2);
	} else if (m.kind === "grade") {
		sheet.add(["", ...wrap(safeText(m.question), tw).map((line) => ` ${p.fg("text", line)}`), "", " Choose an answer, then Submit. One attempt.", ""]);
		choiceCards({ ...c, w: tw + 1 }, sheet, m.options.map((option, i) => ({ id: `opt:${i}`, label: option.text, selected: option.id === m.selected, focused: s.modalSel === i })), 1);
		if (m.selected) sheet.fixed = dialogRow(c, ["Submit answer"], s.modalSel, width - 2, [], m.options.length);
	} else if (m.kind === "keys") {
		const row = ([key, value]: string[]) => `   ${p.bold(p.fg("accent", key.padEnd(12)))} ${p.fg("muted", value)}`;
		sheet.add([" Here", ...m.here.map(row), "", " Everywhere", ...[["h p w", "Home, Plans, Work"], ["o", "Options"], [PI_KEY, "Pi chat"], ["←↑↓→", "move"], ["PgUp/PgDn", "scroll"], ["Enter / Tab", "open / expand"], ["f", "filter a list"], ["Esc", "back or close"], ["i", "compose in Pi's prompt"], ["Ctrl+C", "stop; Pair navigation → prompt"], ["Ctrl+Alt+/", "Pair or Pi's chat"], ["?", "waiting questions"], ["k", "keys"]].map(row)]);
		sheet.fixed = dialogRow(c, ["Close"], 0, width - 2);
	} else {
		sheet.add(["", ...safeText(m.text).split("\n").flatMap((line) => wrap(p.fg("muted", line), tw).map((text) => ` ${text}`)), ...(m.diff ? ["", ...diff(c, safeText(m.diff), tw).map((line) => ` ${line}`)] : []), ""]);
		if (m.choices?.length) {
			choiceCards({ ...c, w: width - 3 }, sheet, m.choices.map((choice, i) => ({ id: `opt:${i}`, label: choice.label, selected: choice.selected, focused: s.modalSel === i })), 1);
			sheet.add([""]);
			sheet.fixed = dialogRow(c, m.options.map(([label]) => label), s.modalSel, width - 2, m.disabled, m.choices.length);
		} else {
			const actions = dialogRow(c, modalOptions(m), s.modalSel, width - 2, m.disabled);
			// Long pick lists must scroll; a normal confirmation stays pinned below its disclosure.
			if (actions.lines.length > Math.max(2, maxH - 5)) { sheet.take(actions, 0, sheet.lines.length, width - 2); sheet.add(actions.lines); } else sheet.fixed = actions;
		}
	}
	return modalBox(p, sheet, width, { title, right: m.kind === "keys" ? undefined : dialogHint(c) });
}
export function choose(s: State, nav: Nav, i: number) {
	const m = s.modal; if (!m || m.help) return;
	if (m.kind === "ask") return chooseQuestion(s, nav, m, i);
	if (m.kind === "review") return m.open();
	if (m.kind === "work-setup") return chooseSetup(s, i);
	if (m.kind === "options") { const control = m.controls[i]; if (control) { s.sel.options = control.id; s.modalSel = i; return control.act?.(); } return; }
	if (m.kind === "choice") {
		const choice = m.choices?.[i];
		if (choice) { choice.selected = !choice.selected; choice.set(choice.selected); return; }
		const option = m.options[i - (m.choices?.length ?? 0)];
		if (option && !m.disabled?.includes(option[0])) { nav.close(); return option[1](); } return;
	}
	if (m.kind === "grade") {
		const option = m.options[i]; if (option) { m.selected = option.id; s.modalSel = m.options.length; return; }
		if (i === m.options.length && m.selected) { nav.close(); return m.submit(m.selected); } return;
	}
	if (m.kind === "keys" || m.kind === "plan-brief") return nav.close();
	if (m.kind === "list") { const item = matching(m.items, m.filter.query)[i]; if (item) { nav.close(); return nav.pick(item, m.from); } return; }
	if (m.kind === "rules") { const rule = matchingRules(m)[i]; if (rule) { nav.close(); return m.done(rule); } return; }
	if (m.kind === "projects") { const project = projectChoices(m)[i]; if (project) { nav.close(); return m.tab === "manage" ? m.manage(project as import("../../core/storage/global/catalog.ts").GlobalProject) : m.done(project.id); } return; }
	if (m.pending) return;
	if (i === 1) return nav.close();
	const name = m.name.getExpandedText().trim(), goal = m.goal.getExpandedText().trim();
	if (!name) { m.error = "Give the plan a name."; m.field = 0; return; }
	if (!goal) { m.error = "Say what you want to work on: the model outlines tasks from it."; m.field = 1; return; }
	const fail = (error: unknown) => { m.error = error instanceof Error ? error.message : String(error); };
	m.pending = true; m.error = "";
	try { return Promise.resolve(m.done(name, goal)).catch(fail).finally(() => { m.pending = false; }); }
	catch (error) { m.pending = false; fail(error); }
}
export function formKey(s: State, nav: Nav, data: string) {
	const m = s.modal; if (m?.kind !== "form" || m.pending) return; s.reveal = true;
	if (matchesKey(data, Key.escape)) return nav.close();
	const move = (by: number) => { m.field = ((m.field + 4 + by) % 4) as typeof m.field; };
	if (matchesKey(data, Key.tab) || matchesKey(data, "shift+tab")) return move(matchesKey(data, Key.tab) ? 1 : -1);
	if (m.field >= 2) {
		if (matchesKey(data, Key.left) || matchesKey(data, Key.right)) { m.field = matchesKey(data, Key.left) ? 2 : 3; return; }
		if (matchesKey(data, Key.up) || matchesKey(data, Key.down)) { m.field = matchesKey(data, Key.up) ? 1 : 0; return; }
		if (matchesKey(data, Key.enter)) return choose(s, nav, m.field - 2);
		const view = { top: s.scroll.modal ?? 0, end: s.scroll["modal:end"] ?? 0, rows: s.scroll["modal:rows"] ?? 1 };
		if (viewportKey(view, data)) { s.scroll.modal = view.top; s.reveal = false; } return;
	}
	if (matchesKey(data, Key.enter)) { if (!m.field) { move(1); return; } return choose(s, nav, 0); }
	const edge = fieldKey(m.field === 0 ? m.name : m.goal, data); if (edge) move(edge === "up" ? -1 : 1);
}
