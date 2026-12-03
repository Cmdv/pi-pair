/** One local draft; only Start work saves and activates it. */
import { randomUUID } from "node:crypto";
import { userMessage } from "../../../core/messages.ts";
import { Key, matchesKey, type Editor } from "@earendil-works/pi-tui";
import type { Profile } from "../../../core/work/profile.ts";
import type { Goal } from "../../../core/storage/model.ts";
import { MAX_SETUP_GOALS } from "../../../core/work/setup.ts";
import { MAX_WORK_TITLE, type Entry } from "../../../app/workspace/queries.ts";
import { dialogHint, dialogRow } from "../../components/dialog.ts";
import { Sheet, choiceCards } from "../../components/sheet.ts";
import { profileExplanation, profileSections } from "../settings/profile.ts";
import { dropdownField } from "../../components/dropdown.ts";
import { fitTo, painter, safeText, W, wrap } from "../../theme/paint.ts";
import { moveRows } from "../../shell/navigation.ts";
import { modalBox, viewportKey } from "../../components/modal-frame.ts";
import { fieldKey, inputField } from "../../components/text-input.ts";
import { FORM_STACK, formRow } from "../../components/form.ts";
import type { Ctx, Nav, Rect, State } from "../../shell/state.ts";
type Step = "details" | "profile" | "goal" | "start";
export type GoalDraft = Omit<Goal, "text"> & { input: Editor };
export const goalDraft = ({ text, ...goal }: Goal, input: Editor): GoalDraft => { input.setText(text); return { ...goal, input }; };
export type WorkDraft = { title: string; intent: string; profile: Profile; learningGoals: Goal[] };
export type WorkSetup = {
	kind: "work-setup"; step: Step; name: Editor; intent: Editor; mode?: "plan" | "none"; plan?: Entry; plans: Entry[]; profile: Profile; editing?: boolean; fromPlan?: boolean;
	goals: GoalDraft[]; error: string; committed: boolean; rowSel?: Record<string, string>; controls: { label: string; act: () => unknown; input?: Editor; changed?: () => void }[]; rects: Rect[];
	validate: (name: string, plan?: Entry) => void; selectPlan: (plan: Entry) => void;
	newInput: () => Editor;
	done: (draft: WorkDraft, plan?: Entry) => void | Promise<void>; cancel: () => void;
};
export function setupStep(s: State, m: WorkSetup, step: Step) { m.step = step; m.error = ""; s.modalSel = 0; s.scroll.modal = 0; delete s.scroll.modalChoice; }
export function setupCard(c: Ctx, width: number, nav: Nav): Sheet {
	const { p, s } = c, m = s.modal as WorkSetup, body = new Sheet(), tw = Math.max(1, width - 4), focused = m.controls[s.modalSel]?.label;
	const open = c.openDropdown?.startsWith("opt:") ? m.controls[Number(c.openDropdown.slice(4))]?.label : c.openDropdown;
	m.controls = [];
	const localNav: Nav = { ...nav, modal(menu) {
		if (menu.kind === "choice" && menu.anchor) menu.anchor = `opt:${m.controls.findIndex((control) => control.label === menu.anchor)}`;
		nav.modal(menu);
	} };
	const lines = (text: string, tone: "text" | "muted" | "dim" | "warning" = "muted") => body.add(wrap(p.fg(tone, safeText(text)), tw).map((line) => ` ${line}`));
	type Button = [string, () => unknown];
	const cancel: Button = ["Cancel", m.cancel];
	const actionRow = (target: Sheet, ...buttons: Button[]) => {
		const start = m.controls.length, row = dialogRow(c, buttons.map(([label]) => label), s.modalSel, tw, [], start);
		for (const [label, act] of buttons) m.controls.push({ label, act });
		for (const rect of row.rects) rect.row = `actions:${start}`;
		target.take(row, 0, target.lines.length, tw); target.add(row.lines);
	};
	body.fixed = new Sheet();
	const actions = (...buttons: Button[]) => actionRow(body.fixed!, ...buttons);
	const take = (section: Sheet) => {
		const base = m.controls.length;
		for (const [i, rect] of section.rects.entries()) { m.controls.push({ label: rect.id, act: () => rect.act?.() }); rect.id = `opt:${base + i}`; }
		body.take(section, 1, body.lines.length, tw); body.add(section.lines);
	};
	const choice = (label: string, act: () => unknown, selected: boolean, unavailable = false, rowWidth = tw) => {
		const i = m.controls.length; m.controls.push({ label, act });
		choiceCards({ ...c, p: unavailable ? painter(c.t, false) : p, w: rowWidth }, body, [{ id: `opt:${i}`, label, selected, focused: s.modalSel === i, act }], 1);
		return body.rects.at(-1)!;
	};
	// Labels share the profile rows' column, so fields and dropdowns line up.
	const column = tw >= FORM_STACK ? 24 : 0;
	const input = (label: string, value: Editor, changed?: () => void, large = false) => {
		const i = m.controls.length, fw = Math.max(5, tw - (column || 1));
		const tip = value === m.name ? "Name this Work" : "Describe what you want to work on or learn";
		const field = inputField(c.t, value, fw, s.modalSel === i, tip, value === m.name ? {} : { box: true, minRows: large ? 4 : 1, maxRows: large ? 6 : 4 });
		m.controls.push({ label, input: value, changed, act: () => { s.modalSel = i; } });
		const at = formRow(c, body, label, s.modalSel === i, field, column); body.place(`opt:${i}`, at.y, at.x, fw, field.length);
		body.add([""]);
	};
	const validate = () => {
		const name = m.name.getExpandedText().trim(); if (!name) throw new Error("Give the work a name.");
		if (name.length > MAX_WORK_TITLE) throw new Error(`Keep the work name to ${MAX_WORK_TITLE} characters.`);
		if (m.mode === "plan" && !m.plan) throw new Error("Choose a Plan.");
		m.validate(name, m.mode === "plan" ? m.plan : undefined); return name;
	};
	const beforeStart = () => setupStep(s, m, m.mode === "none" ? "goal" : "profile");
	const continueStart = () => setupStep(s, m, "start");
	const commit = async () => {
		if (m.committed) return; const title = validate(); m.committed = true;
		try { await m.done({ title, intent: m.intent.getExpandedText().trim(), profile: structuredClone(m.profile), learningGoals: m.goals.filter((goal) => goal.input.getExpandedText().trim()).map(({ input, ...goal }) => ({ ...goal, text: input.getExpandedText().trim() })) }, m.mode === "plan" ? m.plan : undefined); }
		catch (error) { m.committed = false; throw error; }
	};
	const errors = m.error ? wrap(p.fg("warning", safeText(m.error)), tw).map((line) => ` ${line}`) : [];
	body.add([...errors, ...Array(Math.max(0, 2 - errors.length)).fill("")]);
	if (m.step === "details") {
		input("Work name", m.name);
		if (m.editing) input("Goal", m.intent, undefined, true);
		if (m.editing) lines(`Plan: ${m.plan?.title ?? "none"}`);
		else {
			choice("Without a plan", () => { m.mode = "none"; m.plan = undefined; }, m.mode === "none");
			const planX = Math.min(column || 18, Math.max(2, tw - 12));
			const withPlan = choice("With a plan", () => { if (m.plans.length) { m.mode = "plan"; m.plan ??= m.plans[0]; m.selectPlan(m.plan); } }, m.mode === "plan", !m.plans.length, planX - 1);
			const enabled = m.mode === "plan" && !!m.plans.length, i = m.controls.length;
			const fieldPaint = enabled ? open === "plan" ? painter(c.t, true) : p : painter(c.t, false);
			const fieldWidth = Math.max(1, Math.min(tw - planX - 6, Math.max(W("plan name"), ...m.plans.map((plan) => W(safeText(plan.title))))));
			const field = dropdownField(fieldPaint, enabled ? m.plan?.title ?? "plan name" : "plan name", fieldWidth, enabled && (s.modalSel === i || open === "plan"));
			body.lines[withPlan.y] = fitTo(body.lines[withPlan.y], planX) + field;
			if (enabled) {
				const act = () => localNav.modal({ kind: "choice", title: "Choose a Plan", text: "", anchor: "plan", selected: Math.max(0, m.plans.findIndex((plan) => plan.id === m.plan?.id)), options: m.plans.map((plan) => [plan.title, () => { m.plan = plan; m.selectPlan(plan); }]) });
				m.controls.push({ label: "plan", act }); body.place(`opt:${i}`, withPlan.y, planX, W(field), 1, act);
				Object.assign(body.rects.at(-1)!, { dropdown: true, row: withPlan.row });
			}
			if (!m.plans.length) lines("No Plan has every task accepted yet.", "dim");
			body.add([""]);
		}
		actions(["Continue to profile", () => { validate(); setupStep(s, m, "profile"); }], cancel);
	} else if (m.step === "goal") {
		input("Goal", m.intent, undefined, true);
		actions(["Continue to start", continueStart], ["Back to profile", () => setupStep(s, m, "profile")], cancel);
	} else if (m.step === "start") {
		lines(m.name.getExpandedText().trim(), "text");
		if (m.plan) lines(`Plan: ${m.plan.title}`);
		if (m.intent.getExpandedText().trim()) lines(m.intent.getExpandedText().trim());
		actions(["Start work", commit], [m.mode === "none" ? "Back to goal" : "Back to profile", beforeStart], cancel);
	} else {
		const sections = profileSections({ ...c, w: tw, controlFocus: focused, openDropdown: open }, m.profile, (change) => { m.profile = { ...m.profile, ...change }; }, localNav);
		take(sections.pairing); take(sections.tests);
		if (m.editing) {
			lines("Learning goals", "text");
			for (const [i, goal] of m.goals.entries()) {
				input(`Goal ${i + 1}`, goal.input, () => { goal.origin = "explicit"; });
				actionRow(body, [`Remove goal ${i + 1}`, () => { m.goals.splice(i, 1); }]);
			}
			if (m.goals.length < MAX_SETUP_GOALS) actionRow(body, ["Add goal", () => { m.goals.push(goalDraft({ id: randomUUID(), text: "", origin: "explicit", status: "active", evidenceIds: [] }, m.newInput())); }]);
		}
		// Keep the contextual explanation and actions visible even while the profile rows scroll.
		body.aboveFooter = new Sheet();
		const description = profileExplanation(m.profile, focused, open === focused ? c.dropdownPreview : undefined);
		body.aboveFooter.add([` ${p.fg("dim", fitTo(description, Math.max(0, tw - 1)))}`]);
		actions([m.editing ? "Save Work settings" : m.mode === "none" ? "Continue to goal" : "Continue to start", () => {
			validate(); if (m.editing) return commit();
			if (m.mode === "none") return setupStep(s, m, "goal");
			continueStart();
		}], [m.editing ? "Back to name and goal" : "Back to name and Plan", () => setupStep(s, m, "details")], cancel);
	}
	s.modalSel = Math.max(0, Math.min(s.modalSel, m.controls.length - 1));
	// Rebuild once when a step or conditional row changes the focused control's identity.
	if (focused !== m.controls[s.modalSel]?.label) return setupCard(c, width, nav);
	const title = m.editing ? "Work settings" : `New work${m.step === "details" ? "" : ` · ${m.step === "profile" ? "Profile" : m.step === "goal" ? "Goal" : "Start"}`}`;
	const sheet = modalBox(p, body, width, { title: ` ${p.bold(p.fg("pageHeading", title))} `, right: dialogHint(c) });
	// Reserve the full profile (including Approach) from the first setup step, not on its first visit.
	const reference = profileSections({ ...c, w: tw }, { ...m.profile, learning: { ...m.profile.learning, enabled: true } }, () => {}, localNav);
	const referenceActions = dialogRow(c, [m.editing ? "Save Work settings" : m.mode === "none" ? "Continue to goal" : "Continue to start", m.editing ? "Back to name and goal" : "Back to name and Plan", "Cancel"], 0, tw);
	const profileBodyRows = 2 + reference.pairing.lines.length + reference.tests.lines.length;
	// Context, divider, wrapped action row and bottom edge are pinned below that body.
	const profileFooterRows = 3 + referenceActions.lines.length;
	sheet.minBodyRows = Math.max(0, profileBodyRows + profileFooterRows - (sheet.fixed?.lines.length ?? 0));
	m.rects = [...sheet.rects, ...(sheet.fixed?.rects ?? []).map((rect) => ({ ...rect, y: rect.y + sheet.lines.length }))];
	return sheet;
}
export function chooseSetup(s: State, i: number) {
	const m = s.modal; if (m?.kind !== "work-setup" || m.committed) return; s.modalSel = i;
	const fail = (error: unknown) => { m.error = userMessage(error); s.modalSel = 0; s.scroll.modal = 0; delete s.scroll.modalChoice; };
	try { m.error = ""; const result = m.controls[i]?.act(); if (result instanceof Promise) return result.catch(fail); } catch (error) { fail(error); }
	return undefined;
}
export function setupKey(s: State, data: string) {
	const m = s.modal; if (m?.kind !== "work-setup" || m.committed) return; s.reveal = true;
	if (matchesKey(data, Key.escape)) return m.cancel();
	if (matchesKey(data, Key.tab) || matchesKey(data, "shift+tab")) { s.modalSel = (s.modalSel + m.controls.length + (matchesKey(data, "shift+tab") ? -1 : 1)) % m.controls.length; return; }
	const control = m.controls[s.modalSel], input = control?.input, dir = matchesKey(data, Key.up) ? "up" : matchesKey(data, Key.down) ? "down" : matchesKey(data, Key.left) ? "left" : matchesKey(data, Key.right) ? "right" : undefined;
	if (input) {
		if (matchesKey(data, "shift+enter") || matchesKey(data, "alt+enter") || matchesKey(data, "ctrl+j")) { input.handleInput("\x1b[13;2u"); control.changed?.(); return; }
		if (matchesKey(data, Key.enter)) {
			if (input === m.name && !m.name.getExpandedText().trim()) { m.error = "Give the work a name."; return; }
			s.modalSel = Math.min(m.controls.length - 1, s.modalSel + 1); return;
		}
		const before = input.getExpandedText(), edge = fieldKey(input, data);
		if (input.getExpandedText() !== before) { control.changed?.(); m.error = ""; }
		if (!edge) return;
	}
	if (dir) { const next = moveRows(m.rects, `opt:${s.modalSel}`, dir, m.rowSel ??= {}); if (next) s.modalSel = Number(next.id.slice(4)); return; }
	if (matchesKey(data, Key.pageUp) || matchesKey(data, Key.pageDown)) {
		const view = { top: s.scroll.modal ?? 0, end: s.scroll["modal:end"] ?? 0, rows: s.scroll["modal:rows"] ?? 1 };
		viewportKey(view, data); s.scroll.modal = view.top; s.reveal = false; return;
	}
	if (matchesKey(data, Key.enter)) return chooseSetup(s, s.modalSel);
	if (!input && data && !/[\x00-\x1f\x7f]/.test(data)) {
		const goal = m.step === "goal";
		if (!goal && m.step !== "details") setupStep(s, m, "details");
		s.modalSel = 0; (goal ? m.intent : m.name).handleInput(data); m.error = "";
	}
}
