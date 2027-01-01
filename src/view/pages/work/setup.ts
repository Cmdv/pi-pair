/** One local draft; only Start work saves and activates it. */
import { randomUUID } from "node:crypto";
import { userMessage } from "../../../core/messages.ts";
import { Key, matchesKey, type Editor } from "@earendil-works/pi-tui";
import type { Profile } from "../../../core/work/profile.ts";
import type { Goal, PlanRecord } from "../../../core/storage/model.ts";
import { MAX_SETUP_GOALS } from "../../../core/work/setup.ts";
import { MAX_WORK_TITLE } from "../../../app/workspace/queries.ts";
import { dialogHint, dialogRow } from "../../components/dialog.ts";
import { Sheet, choiceCards } from "../../components/sheet.ts";
import { profileSectionsNav, sectionLayout, sectionWidth, splitSections } from "../../components/section-layout.ts";
import { profileExplanation, profileSections, profileSummary } from "../settings/profile.ts";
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
type SetupPlan = Pick<PlanRecord, "title" | "id" | "revision"> & { firstTask?: string };
export type WorkSetup = {
	kind: "work-setup"; step: Step; section?: number; name: Editor; intent: Editor; mode?: "plan" | "none"; plan?: SetupPlan; plans: SetupPlan[]; hasPlans: boolean; profile: Profile; editing?: boolean; editingTitle?: string;
	goals: GoalDraft[]; error: string; committed: boolean; rowSel?: Record<string, string>; footerFromRail?: boolean; controls: { label: string; act: () => unknown; input?: Editor; changed?: () => void; footer?: boolean }[]; rects: Rect[];
	validate: (name: string, plan?: SetupPlan) => void; selectPlan: (plan: SetupPlan) => void;
	newInput: () => Editor;
	done: (draft: WorkDraft, plan?: SetupPlan) => void | Promise<void>; cancel: () => void;
};
export function setupStep(s: State, m: WorkSetup, step: Step) { m.step = step; m.error = ""; delete m.footerFromRail; s.modalSel = step === "profile" ? (m.section ?? 1) - 1 : 0; s.scroll.modal = 0; delete s.scroll.modalChoice; }
export function setupBack(s: State, m: WorkSetup) {
	if (m.committed) return;
	switch (m.step) {
		case "start": return setupStep(s, m, m.mode === "none" ? "goal" : "profile");
		case "goal": return setupStep(s, m, "profile");
		case "profile": return setupStep(s, m, "details");
		case "details": return m.cancel();
	}
}
function selectSetupSection(s: State, m: WorkSetup, n: number, edit = false) {
	m.section = n; delete m.footerFromRail; s.modalSel = edit ? profileSectionsNav.length : n - 1; s.scroll.modal = 0; s.reveal = true;
}
export function setupCard(c: Ctx, width: number, nav: Nav, maxH: number): Sheet {
	const { p, s } = c, m = s.modal as WorkSetup, body = new Sheet(), tw = Math.max(1, width - 4), formW = m.step === "profile" ? sectionWidth(width) : tw, focused = m.controls[s.modalSel]?.label;
	const open = c.openDropdown?.startsWith("opt:") ? m.controls[Number(c.openDropdown.slice(4))]?.label : c.openDropdown;
	m.controls = [];
	const section = m.section ?? 1, browsing = !!focused?.startsWith("section:");
	const layout = m.step === "profile" ? sectionLayout(c, width, profileSectionsNav.map(({ name }, i) => ({ name, n: i + 1, scope: "Draft" })), section, profileSectionsNav[section - 1].heading, browsing, !browsing, n => selectSetupSection(s, m, n)) : undefined;
	const localNav: Nav = { ...nav, modal(menu) {
		if (menu.kind === "choice" && menu.anchor) menu.anchor = `opt:${m.controls.findIndex((control) => control.label === menu.anchor)}`;
		nav.modal(menu);
	} };
	const lines = (text: string, tone: "text" | "muted" | "dim" | "warning" = "muted") => body.add(wrap(p.fg(tone, safeText(text)), formW).map((line) => ` ${line}`));
	type Button = [string, () => unknown];
	const cancel: Button = ["Cancel", m.cancel];
	const actionRow = (target: Sheet, ...buttons: Button[]) => {
		const w = target === body.fixed ? tw : formW, start = m.controls.length, row = dialogRow(c, buttons.map(([label]) => label), s.modalSel, w, [], start);
		for (const [label, act] of buttons) m.controls.push({ label, act, footer: target === body.fixed });
		for (const rect of row.rects) rect.row = `actions:${start}`;
		target.take(row, 0, target.lines.length, w); target.add(row.lines);
	};
	body.fixed = new Sheet();
	const actions = (...buttons: Button[]) => actionRow(body.fixed!, ...buttons);
	const register = (sheet: Sheet) => {
		for (const rect of sheet.rects) { const i = m.controls.push({ label: rect.id, act: () => rect.act?.() }) - 1; rect.id = `opt:${i}`; }
	};
	const choice = (label: string, act: () => unknown, selected: boolean, unavailable = false, rowWidth = tw) => {
		const i = m.controls.length, y = body.lines.length;
		if (!unavailable) m.controls.push({ label, act });
		choiceCards({ ...c, w: rowWidth }, body, [{ id: `opt:${i}`, label, selected, focused: s.modalSel === i, disabled: unavailable, act }], 1);
		return y;
	};
	// Labels share the profile rows' column, so fields and dropdowns line up.
	const column = formW >= FORM_STACK ? 24 : 0;
	const input = (label: string, value: Editor, changed?: () => void, large = false, maxRows = large ? 6 : 4) => {
		const i = m.controls.length, fw = Math.max(5, formW - (column || 1));
		const tip = value === m.name ? "Name this Work" : "Describe what you want to work on or learn";
		const field = inputField(c.t, value, fw, s.modalSel === i, tip, value === m.name ? {} : { box: true, minRows: Math.min(large ? 4 : 1, maxRows), maxRows });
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
	const planLabel = (plan: SetupPlan) => {
		const same = m.plans.filter(option => option.title === plan.title);
		return same.length > 1 ? `${plan.title} (${same.findIndex(option => option.id === plan.id) + 1} of ${same.length})` : plan.title;
	};
	const continueStart = () => setupStep(s, m, "start");
	const commit = async () => {
		if (m.committed) return; const title = validate(); m.committed = true;
		try { await m.done({ title, intent: m.intent.getExpandedText().trim(), profile: structuredClone(m.profile), learningGoals: m.goals.filter((goal) => goal.input.getExpandedText().trim()).map(({ input, ...goal }) => ({ ...goal, text: input.getExpandedText().trim() })) }, m.mode === "plan" ? m.plan : undefined); }
		catch (error) { m.committed = false; throw error; }
	};
	const errors = m.error ? wrap(p.fg("warning", safeText(m.error)), formW).map((line) => ` ${line}`) : [];
	body.add([...errors, ...Array(Math.max(0, 2 - errors.length)).fill("")]);
	if (m.step === "details") {
		input("Work name", m.name);
		if (m.editing) {
			lines(`Plan: ${m.plan?.title ?? "none"}`);
			input("Goal", m.intent, undefined, true);
			lines("Learning goals", "text");
			for (const [i, goal] of m.goals.entries()) {
				input(`Goal ${i + 1}`, goal.input, () => { goal.origin = "explicit"; });
				actionRow(body, [`Remove goal ${i + 1}`, () => { m.goals.splice(i, 1); }]);
			}
			if (m.goals.length < MAX_SETUP_GOALS) actionRow(body, ["Add goal", () => { m.goals.push(goalDraft({ id: randomUUID(), text: "", origin: "explicit", status: "active", evidenceIds: [] }, m.newInput())); }]);
		}
		else {
			choice("Without a plan", () => { m.mode = "none"; m.plan = undefined; }, m.mode === "none");
			const planX = Math.min(column || 18, Math.max(2, tw - 12));
			const planY = choice("With a plan", () => { m.mode = "plan"; m.plan ??= m.plans[0]; m.selectPlan(m.plan); }, m.mode === "plan", !m.plans.length, planX - 1);
			const enabled = m.mode === "plan" && !!m.plans.length, i = m.controls.length;
			const fieldPaint = enabled ? open === "plan" ? painter(c.t, true) : p : painter(c.t, false);
			const fieldWidth = Math.max(1, Math.min(tw - planX - 6, Math.max(W("plan name"), ...m.plans.map((plan) => W(safeText(plan.title))))));
			const selected = enabled && m.plan ? planLabel(m.plan) : "plan name";
			const field = dropdownField(fieldPaint, selected, fieldWidth, enabled && (s.modalSel === i || open === "plan"));
			body.lines[planY] = fitTo(body.lines[planY], planX) + field;
			if (enabled) {
				const act = () => localNav.modal({ kind: "choice", title: "Choose a Plan", text: "", anchor: "plan", selected: Math.max(0, m.plans.findIndex((plan) => plan.id === m.plan?.id)), options: m.plans.map((plan) => [planLabel(plan), () => { m.plan = plan; m.selectPlan(plan); }]) });
				const row = body.rects.at(-1)!.row;
				m.controls.push({ label: "plan", act }); body.place(`opt:${i}`, planY, planX, W(field), 1, act);
				Object.assign(body.rects.at(-1)!, { dropdown: true, row });
				if (W(safeText(selected)) > fieldWidth) lines(`Selected Plan: ${selected}`);
			}
			if (!m.plans.length) lines(m.hasPlans ? "No Plan is ready. An open Plan needs at least one task and every task accepted." : "No Plans yet. You can start without one.", "dim");
			body.add([""]);
		}
		if (m.editing) actions(["Save Work settings", commit], cancel);
		else actions(["Continue to profile", () => { validate(); setupStep(s, m, "profile"); }], cancel);
	} else if (m.step === "goal") {
		const buttons: Button[] = [["Continue to start", continueStart], cancel];
		const footerRows = 2 + dialogRow(c, buttons.map(([label]) => label), 0, tw).lines.length;
		// Keep the frame, stacked label, field rules and trailing gap outside the growing text area.
		const maxRows = Math.max(1, maxH - 1 - footerRows - body.lines.length - (column ? 0 : 1) - 3);
		input("Goal", m.intent, undefined, true, maxRows);
		actions(...buttons);
	} else if (m.step === "start") {
		lines(m.name.getExpandedText().trim(), "text");
		const plan = m.mode === "plan" ? m.plan : undefined, goal = m.intent.getExpandedText().trim();
		lines(`Plan: ${plan ? planLabel(plan) : "none"}`);
		const task = plan?.firstTask;
		const first = m.profile.learning.enabled
			? task ? `start Learning with “${task}”` : goal ? "start Learning with your goal" : "ask what you want to learn"
			: task ? `begin task “${task}”` : goal ? "send your goal to Work chat" : undefined;
		lines(first ? `After saving, Pair will ${first}. If there’s a session choice, Pair asks first.` : "Save only; no request will be sent.", "text");
		body.add([""]);
		for (const line of profileSummary(m.profile, false)) lines(line);
		if (goal) { body.add([""]); lines(`Goal: ${goal}`); }
		actions(["Start work", commit], cancel);
	} else {
		register(layout!.rail);
		const sections = profileSections({ ...c, w: formW, controlFocus: focused, openDropdown: open }, m.profile, (change) => { m.profile = { ...m.profile, ...change }; }, localNav);
		const fields = section === 1 ? sections.pairing : sections.tests;
		register(fields); body.take(fields, 0, body.lines.length, formW); body.add(fields.lines);
		// Keep the contextual explanation and actions visible even while the profile rows scroll.
		body.aboveFooter = new Sheet();
		const description = browsing ? "Choose a section, then move right to its settings." : profileExplanation(m.profile, focused, open === focused ? c.dropdownPreview : undefined);
		body.aboveFooter.add([` ${p.fg("dim", fitTo(description, Math.max(0, tw - 1)))}`]);
		actions([m.mode === "none" ? "Continue to goal" : "Continue to start", () => {
			validate();
			if (m.mode === "none") return setupStep(s, m, "goal");
			continueStart();
		}], cancel);
	}
	s.modalSel = Math.max(0, Math.min(s.modalSel, m.controls.length - 1));
	// Rebuild once when a step or conditional row changes the focused control's identity.
	if (focused !== m.controls[s.modalSel]?.label) return setupCard(c, width, nav, maxH);
	const title = m.editing ? `Edit goals · ${safeText(m.editingTitle ?? m.name.getExpandedText())}` : `New work${m.step === "details" ? "" : ` · ${m.step === "profile" ? "Profile" : m.step === "goal" ? "Goal" : "Start"}`}`;
	// Reserve space for the largest profile without adding blank scrollable rows.
	const referenceLayoutIsSplit = splitSections(width);
	const reference = profileSections({ ...c, w: sectionWidth(width) }, { ...m.profile, driver: "user", learning: { ...m.profile.learning, enabled: true } }, () => {}, localNav);
	const referenceActions = dialogRow(c, [m.editing ? "Save Work settings" : m.mode === "none" ? "Continue to goal" : "Continue to start", "Cancel"], 0, tw);
	const editorRows = 2 + Math.max(reference.pairing.lines.length, reference.tests.lines.length);
	const content = layout ? layout.compose(body, Math.max(body.lines.length, editorRows)) : body;
	const sheet = modalBox(p, content, width, { title: ` ${p.bold(p.fg("pageHeading", title))} `, right: dialogHint(c, m.step === "details" ? "cancels" : "back") });
	const profileBodyRows = editorRows + (referenceLayoutIsSplit ? 2 : profileSectionsNav.length + 4);
	// Context, divider, wrapped action row and bottom edge are pinned below that body.
	const profileFooterRows = 3 + referenceActions.lines.length;
	sheet.minBodyRows = Math.max(sheet.minBodyRows ?? 0, profileBodyRows + profileFooterRows - (sheet.fixed?.lines.length ?? 0) - (sheet.sticky.length - 1));
	m.rects = [...sheet.rects, ...(sheet.fixed?.rects ?? []).map((rect) => ({ ...rect, y: rect.y + sheet.lines.length }))];
	return sheet;
}
export function chooseSetup(s: State, i: number) {
	const m = s.modal; if (m?.kind !== "work-setup" || m.committed) return; s.modalSel = i;
	const fail = (error: unknown) => { m.error = userMessage(error); s.modalSel = m.step === "profile" ? (m.section ?? 1) - 1 : 0; s.scroll.modal = 0; delete s.scroll.modalChoice; };
	try { m.error = ""; const result = m.controls[i]?.act(); if (result instanceof Promise) return result.catch(fail); } catch (error) { fail(error); }
	return undefined;
}
export function setupKey(s: State, data: string) {
	const m = s.modal; if (m?.kind !== "work-setup" || m.committed) return; s.reveal = true;
	if (matchesKey(data, Key.escape)) return setupBack(s, m);
	if (matchesKey(data, Key.tab) || matchesKey(data, "shift+tab")) {
		delete m.footerFromRail;
		const stops = m.controls.map((_, i) => i).filter(i => m.step !== "profile" || i >= profileSectionsNav.length || i === (m.section ?? 1) - 1);
		s.modalSel = stops[(stops.indexOf(s.modalSel) + stops.length + (matchesKey(data, "shift+tab") ? -1 : 1)) % stops.length]; return;
	}
	const control = m.controls[s.modalSel], input = control?.input, dir = matchesKey(data, Key.up) ? "up" : matchesKey(data, Key.down) ? "down" : matchesKey(data, Key.left) ? "left" : matchesKey(data, Key.right) ? "right" : undefined;
	if (!control?.footer) delete m.footerFromRail;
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
	if (m.step === "profile" && !input) {
		const n = m.section ?? 1, rail = control?.label.startsWith("section:");
		if (data === "1" || data === "2") return selectSetupSection(s, m, Number(data), true);
		if (rail && dir) {
			if (dir === "down" && n === profileSectionsNav.length) {
				m.footerFromRail = true; s.modalSel = m.controls.findIndex(control => control.footer); return;
			}
			return selectSetupSection(s, m, dir === "up" ? Math.max(1, n - 1) : dir === "down" ? n + 1 : n, dir === "right");
		}
		// Up reverses the rail-to-footer move without changing editor-to-footer traversal.
		if (control?.footer && m.footerFromRail && (dir === "up" || dir === "down")) return selectSetupSection(s, m, dir === "up" ? profileSectionsNav.length : 1);
		if (dir === "left" && !m.rects.find(r => r.id === `opt:${s.modalSel}`)?.row) return selectSetupSection(s, m, n);
		if (rail && (matchesKey(data, Key.enter) || data === " ")) return selectSetupSection(s, m, n, true);
		if (data === " ") return chooseSetup(s, s.modalSel);
	}
	if (dir) { const next = moveRows(m.rects.filter(r => !m.controls[Number(r.id.slice(4))]?.label.startsWith("section:")), `opt:${s.modalSel}`, dir, m.rowSel ??= {}); if (next) s.modalSel = Number(next.id.slice(4)); return; }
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
