/** One local Work draft. Completed Learning creation starts route setup; profile saving stays passive. */
import { randomUUID } from "node:crypto";
import { Key, matchesKey, truncateToWidth, type Editor } from "@earendil-works/pi-tui";
import type { Profile } from "../../../core/work/profile.ts";
import type { MemorySnapshot } from "../../../core/memory/memory.ts";
import type { Goal } from "../../../core/storage/model.ts";
import { MAX_SETUP_GOALS } from "../../../core/work/setup.ts";
import { MAX_WORK_TITLE, type Entry } from "../../../app/workspace/queries.ts";
import { dialogHint, dialogRow } from "../../components/dialog.ts";
import { Sheet, choiceCards } from "../../components/sheet.ts";
import { profileSections } from "../settings/profile.ts";
import { safeText, W, wrap } from "../../theme/paint.ts";
import { moveRows } from "../../shell/navigation.ts";
import { modalBox, viewportKey } from "../../components/modal-frame.ts";
import { fieldKey, inputField } from "../../components/text-input.ts";
import type { Ctx, Rect, State } from "../../shell/state.ts";
type Step = "details" | "profile" | "goal" | "memory" | "session";
export type GoalDraft = Omit<Goal, "text"> & { input: Editor };
export const goalDraft = ({ text, ...goal }: Goal, input: Editor): GoalDraft => { input.setText(text); return { ...goal, input }; };
export type WorkDraft = { title: string; intent: string; profile: Profile; learningGoals: Goal[] };
export type WorkSetup = {
	kind: "work-setup"; step: Step; name: Editor; intent: Editor; mode?: "plan" | "none"; plan?: Entry; plans: Entry[]; profile: Profile; editing?: boolean; fromPlan?: boolean;
	goals: GoalDraft[]; error: string; committed: boolean; rowSel?: Record<string, string>; controls: { label: string; act: () => unknown; input?: Editor; changed?: () => void }[]; rects: Rect[];
	validate: (name: string, plan?: Entry) => void; selectPlan: (plan: Entry) => void;
	readMemory: () => MemorySnapshot; memory?: MemorySnapshot; enableMemory?: MemorySnapshot; newInput: () => Editor;
	done: (draft: WorkDraft, plan?: Entry, enableMemory?: MemorySnapshot, session?: "current" | "new") => void | Promise<void>; cancel: () => void;
};
export function setupStep(s: State, m: WorkSetup, step: Step) { m.step = step; m.error = ""; s.modalSel = 0; s.scroll.modal = 0; delete s.scroll.modalChoice; }
export function setupCard(c: Ctx, width: number): Sheet {
	const { p, s } = c, m = s.modal as WorkSetup, body = new Sheet(), tw = Math.max(1, width - 4); m.controls = [];
	const lines = (text: string, tone: "text" | "muted" | "dim" | "warning" = "muted") => body.add(wrap(p.fg(tone, safeText(text)), tw).map((line) => ` ${line}`));
	type Button = [string, () => unknown];
	const cancel: Button = ["Cancel", m.cancel];
	const actions = (...buttons: Button[]) => {
		const start = m.controls.length, row = dialogRow(c, buttons.map(([label]) => label), s.modalSel, tw, [], start);
		for (const [label, act] of buttons) m.controls.push({ label, act });
		for (const rect of row.rects) rect.row = `actions:${start}`;
		body.take(row, 0, body.lines.length, tw); body.add(row.lines);
	};
	const choice = (label: string, act: () => unknown, selected: boolean, description?: string) => {
		const i = m.controls.length; m.controls.push({ label, act });
		choiceCards({ ...c, w: tw }, body, [{ id: `opt:${i}`, label, description, selected, focused: s.modalSel === i, act }], 1);
	};
	const input = (label: string, value: Editor, changed?: () => void, large = false) => {
		const i = m.controls.length; lines(label, "text");
		const field = inputField(c.t, value, tw, s.modalSel === i, large ? "Describe the outcome, scope or topic. Pair can ask questions when you start." : "optional", large ? 10 : Infinity);
		if (large && field.length < 10) field.splice(field.length - 1, 0, ...Array<string>(10 - field.length).fill(""));
		m.controls.push({ label, input: value, changed, act: () => { s.modalSel = i; } }); body.place(`opt:${i}`, body.lines.length, 1, tw, field.length);
		body.add([...field.map((line) => ` ${line}`), ""]);
	};
	const validate = () => {
		const name = m.name.getExpandedText().trim(); if (!name) throw new Error("Give the work a name.");
		if (name.length > MAX_WORK_TITLE) throw new Error(`Keep the work name to ${MAX_WORK_TITLE} characters.`);
		if (!m.mode) throw new Error("Choose with or without a plan."); if (m.mode === "plan" && !m.plan) throw new Error("Choose a plan.");
		m.validate(name, m.mode === "plan" ? m.plan : undefined); return name;
	};
	const sessionStep = (enableMemory?: MemorySnapshot) => { m.enableMemory = enableMemory; setupStep(s, m, "session"); };
	const beforeStart = () => setupStep(s, m, m.mode === "none" ? "goal" : "profile");
	const continueStart = () => {
		if (m.profile.learning.enabled) { m.memory = m.readMemory(); if (!m.memory.enabled) { setupStep(s, m, "memory"); return; } }
		sessionStep();
	};
	const commit = async (session?: "current" | "new") => {
		if (m.committed) return; const title = validate(); m.committed = true;
		try { await m.done({ title, intent: m.intent.getExpandedText().trim(), profile: structuredClone(m.profile), learningGoals: m.goals.filter((goal) => goal.input.getExpandedText().trim()).map(({ input, ...goal }) => ({ ...goal, text: input.getExpandedText().trim() })) }, m.mode === "plan" ? m.plan : undefined, m.enableMemory, session); }
		catch (error) { m.committed = false; throw error; }
	};
	if (m.editing) { lines("This Work only. Edit intent, goals and profile; saving invalidates old requests, not saved evidence."); body.add([""]); }
	if (m.error) { lines(m.error, "warning"); body.add([""]); }
	if (m.step === "details") {
		input(`Work name · up to ${MAX_WORK_TITLE} characters`, m.name);
		if (m.editing) input("What do you want to work on or learn?", m.intent);
		body.add([""]);
		if (m.editing) lines(`Plan: ${m.plan?.title ?? "none"}. Links are changed separately.`);
		else {
			choice("Without a plan", () => { m.mode = "none"; m.plan = undefined; }, m.mode === "none", "Start standalone Work."); choice("With a plan", () => { m.mode = "plan"; }, m.mode === "plan", "Link Work to an approved Plan.");
			if (m.mode === "plan") {
				lines("Choose an open, fully approved Plan. Its profile is not inherited."); if (!m.plans.length) lines("No eligible Plan. You can work without one, or cancel and prepare a Plan first.", "warning");
				for (const plan of m.plans) choice(plan.title, () => { m.selectPlan(plan); m.plan = plan; }, m.plan?.id === plan.id, plan.note);
			}
		}
		body.add([""]); actions(["Continue to profile", () => { validate(); setupStep(s, m, "profile"); }], cancel);
	} else if (m.step === "goal") {
		input(m.profile.learning.enabled ? "What do you want to learn?" : "What do you want to work on?", m.intent, undefined, true);
		lines("Use as much space as you need. This is the starting goal, not a plan or evidence of prior knowledge.", "dim");
		lines(m.profile.learning.enabled ? "Conceptual and non-code learning are welcome. Pair will clarify your goal when learning setup starts." : "You can also clarify the goal in your first prompt."); body.add([""]);
		actions(["Continue to start", continueStart], ["Back to profile", () => setupStep(s, m, "profile")], cancel);
	} else if (m.step === "memory") {
		lines("Learning memory is off. Enable it for this and future learning Work?", "text"); body.add([""]);
		lines("Memory is user-wide, across projects. Learning can recall relevant reviewed observations; every new observation still needs your review before saving. No observations are saved automatically.");
		lines(`Database: ${m.memory!.database}`, "dim"); body.add([""]);
		lines("Either choice continues to Start. Keeping memory off does not limit local learning."); body.add([""]);
		actions(["Keep memory off", () => sessionStep()], ["Enable memory", () => sessionStep(m.memory)]);
		actions([m.mode === "none" ? "Back to goal" : "Back to profile", beforeStart], cancel);
	} else if (m.step === "session") {
		lines(`Create ${m.name.getExpandedText().trim()} in the current Pi session or a new Pi session?`, "text"); body.add([""]);
		lines(m.profile.learning.enabled ? "Your choice creates the Work and starts read-only learning setup automatically. Pair may ask questions, then proposes learning choices for you to accept. No task or implementation starts." : "Your choice creates and opens the Work. Nothing is sent to the model until you write a prompt or start a task."); body.add([""]);
		actions(["Keep current session", () => commit("current")], ["Start new session", () => commit("new")], [m.mode === "none" ? "Back to goal" : "Back to profile", beforeStart], cancel);
	} else {
		if (m.editing) { lines(m.name.getExpandedText().trim(), "text"); if (m.plan) lines(`Plan: ${m.plan.title}`); }
		if (m.editing && m.intent.getExpandedText().trim()) lines(`Intent: ${m.intent.getExpandedText().trim()}`); body.add([""]);
		const sections = profileSections({ ...c, w: tw }, m.profile, (change) => { m.profile = { ...m.profile, ...change }; }, s.modalSel, !m.editing);
		for (const [label, section] of [["Profile", sections.pairing], ["Tests (when relevant)", sections.tests]] as const) {
			if (m.editing) body.add([` ${p.fg("pageHeading", `── ${label}`)}`, ""]); const y = body.lines.length, base = m.controls.length; body.add(section.lines); body.take(section, 1, y, tw);
			for (const [i, rect] of section.rects.entries()) { m.controls.push({ label: rect.id, act: () => rect.act?.() }); body.rects[base + i].id = `opt:${base + i}`; }
		}
		if (m.editing) {
			lines("Learning goals", "text"); lines("Goals are objectives, not prior knowledge or evidence.", "dim");
			if (!m.goals.length) lines("No goals yet. Add one if you want to record an objective.");
			for (const [i, goal] of m.goals.entries()) {
				input(`Goal ${i + 1} · ${goal.origin === "suggested" ? "Suggested" : "Your objective"}`, goal.input, () => { goal.origin = "explicit"; });
				actions([`Remove goal ${i + 1}`, () => { m.goals.splice(i, 1); }]);
			}
			if (m.goals.length < MAX_SETUP_GOALS) actions(["Add goal", () => { m.goals.push(goalDraft({ id: randomUUID(), text: "", origin: "explicit", status: "active", evidenceIds: [] }, m.newInput())); }]);
			body.add([""]);
		}
		actions([m.editing ? "Save Work options" : m.mode === "none" ? "Continue to goal" : "Continue to start", () => {
			validate();
			if (m.editing) return commit();
			if (m.mode === "none") return setupStep(s, m, "goal");
			continueStart();
		}], ...(!m.fromPlan ? [[m.editing ? "Back to name and intent" : "Back to name and Plan", () => setupStep(s, m, "details")] as Button] : []), cancel);
	}
	// Creating: "New work · Profile" with what it is for on the right (its name and Plan), as in the mockups.
	const about = m.step === "profile" && !m.editing ? [...new Set([m.name.getExpandedText().trim(), m.plan?.title ?? ""].filter(Boolean))].join(" · ") : "";
	const title = ` ${p.bold(p.fg("pageHeading", m.step === "details" ? "New work" : m.editing ? "Work options" : m.step === "memory" ? "New work · Learning memory" : m.step === "session" ? "New work · Start" : m.step === "goal" ? "New work · Goal" : "New work · Profile"))} `;
	const heading = about ? `${title}${p.fg("muted", truncateToWidth(safeText(about), Math.max(1, width - W(title) - 31), "…"))} ` : title;
	const sheet = modalBox(p, body, width, { title: heading, right: dialogHint(c) });
	m.rects = sheet.rects; s.modalSel = Math.max(0, Math.min(s.modalSel, m.controls.length - 1)); return sheet;
}
export function chooseSetup(s: State, i: number) {
	const m = s.modal; if (m?.kind !== "work-setup" || m.committed) return; s.modalSel = i;
	const fail = (error: unknown) => { m.error = error instanceof Error ? error.message : String(error); s.modalSel = 0; s.scroll.modal = 0; delete s.scroll.modalChoice; };
	try { m.error = ""; const result = m.controls[i]?.act(); if (result instanceof Promise) return result.catch(fail); } catch (error) { fail(error); }
}
export function setupKey(s: State, data: string) {
	const m = s.modal; if (m?.kind !== "work-setup" || m.committed) return; s.reveal = true;
	if (matchesKey(data, Key.escape)) return m.cancel();
	if (matchesKey(data, Key.tab) || matchesKey(data, "shift+tab")) { s.modalSel = (s.modalSel + m.controls.length + (matchesKey(data, "shift+tab") ? -1 : 1)) % m.controls.length; return; }
	const control = m.controls[s.modalSel], input = control?.input, dir = matchesKey(data, Key.up) ? "up" : matchesKey(data, Key.down) ? "down" : matchesKey(data, Key.left) ? "left" : matchesKey(data, Key.right) ? "right" : undefined;
	if (input) {
		if (matchesKey(data, Key.enter)) { s.modalSel = Math.min(m.controls.length - 1, s.modalSel + 1); return; }
		const before = input.getExpandedText(), edge = fieldKey(input, data);
		if (input.getExpandedText() !== before) control.changed?.();
		if (!edge) return;
	}
	if (dir) { const next = moveRows(m.rects, `opt:${s.modalSel}`, dir, m.rowSel ??= {}); if (next) s.modalSel = Number(next.id.slice(4)); return; }
	if (matchesKey(data, Key.pageUp) || matchesKey(data, Key.pageDown)) {
		const view = { top: s.scroll.modal ?? 0, end: s.scroll["modal:end"] ?? 0, rows: s.scroll["modal:rows"] ?? 1 };
		viewportKey(view, data); s.scroll.modal = view.top; s.reveal = false; return;
	}
	if (matchesKey(data, Key.enter)) return chooseSetup(s, s.modalSel);
}
