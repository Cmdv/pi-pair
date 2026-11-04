/** One local Work draft. Creation/profile saving never starts a request. */
import { randomUUID } from "node:crypto";
import { Input, Key, matchesKey, truncateToWidth } from "@earendil-works/pi-tui";
import type { Profile } from "../core/settings.ts";
import type { Goal } from "../core/workspace-model.ts";
import { MAX_SETUP_GOALS } from "../core/work-setup.ts";
import { MAX_WORK_TITLE, type Entry } from "../core/runtime-store.ts";
import { Sheet, choiceCards } from "./shared.ts";
import { profileSections } from "./profile.ts";
import { safeText, W, wrap } from "./paint.ts";
import { move } from "./navigation.ts";
import type { Ctx, Rect, State } from "./state.ts";
type Step = "details" | "profile";
export type GoalDraft = Omit<Goal, "text"> & { input: Input };
export const goalDraft = ({ text, ...goal }: Goal): GoalDraft => { const input = new Input(); input.setValue(text); return { ...goal, input }; };
export type WorkDraft = { title: string; intent: string; profile: Profile; learningGoals: Goal[] };
export type WorkSetup = {
	kind: "work-setup"; step: Step; name: Input; intent: Input; mode?: "plan" | "none"; plan?: Entry; plans: Entry[]; profile: Profile; editing?: boolean; fromPlan?: boolean;
	goals: GoalDraft[]; error: string; committed: boolean; controls: { label: string; act: () => unknown; input?: Input; changed?: () => void }[]; rects: Rect[];
	validate: (name: string, plan?: Entry) => void; selectPlan: (plan: Entry) => void;
	done: (draft: WorkDraft, plan?: Entry) => void | Promise<void>; cancel: () => void;
};
export function setupStep(s: State, m: WorkSetup, step: Step) { m.step = step; m.error = ""; s.modalSel = 0; s.scroll.modal = 0; delete s.scroll.modalChoice; }
export function setupCard(c: Ctx, width: number): Sheet {
	const { p, s } = c, m = s.modal as WorkSetup, sheet = new Sheet(), body = new Sheet(), tw = Math.max(1, width - 4); m.controls = [];
	const lines = (text: string, tone: "text" | "muted" | "dim" | "warning" = "muted") => body.add(wrap(p.fg(tone, safeText(text)), tw).map((line) => ` ${line}`));
	const control = (label: string, act: () => unknown, chosen?: boolean, beside = false, description?: string) => {
		const i = m.controls.length, on = s.modalSel === i; m.controls.push({ label, act });
		if (chosen !== undefined) {
			choiceCards({ ...c, w: tw }, body, [{ id: `opt:${i}`, label, description, selected: chosen, focused: on, act }], 1); return;
		}
		const text = ` ${p.fg("controlText", label)} `, width = Math.min(W(text) + 2, tw - 1), drawn = p.control([text], width, false, on);
		const previous = body.lines.at(-1) ?? "", inline = beside && body.lines.length >= 3 && W(previous) + 1 + width <= tw + 1;
		body.place(`opt:${i}`, body.lines.length - (inline ? 3 : 0), inline ? W(previous) + 1 : 2, width, 3);
		if (inline) drawn.forEach((line, row) => { body.lines[body.lines.length - 3 + row] += ` ${line}`; }); else body.add(drawn.map((line) => `  ${line}`));
	};
	const input = (label: string, value: Input, changed?: () => void) => {
		const i = m.controls.length; lines(label, "text"); value.focused = s.modalSel === i;
		m.controls.push({ label, input: value, changed, act: () => { s.modalSel = i; } }); body.place(`opt:${i}`, body.lines.length, 1, tw, 1);
		body.add([` ${s.modalSel === i ? value.render(tw)[0] : value.getValue() ? p.fg("text", safeText(value.getValue())) : p.fg("dim", "optional")}`, ""]);
	};
	const validate = () => {
		const name = m.name.getValue().trim(); if (!name) throw new Error("Give the work a name.");
		if (name.length > MAX_WORK_TITLE) throw new Error(`Keep the work name to ${MAX_WORK_TITLE} characters.`);
		if (!m.mode) throw new Error("Choose with or without a plan."); if (m.mode === "plan" && !m.plan) throw new Error("Choose a plan.");
		m.validate(name, m.mode === "plan" ? m.plan : undefined); return name;
	};
	if (m.editing) { lines("This Work only. Edit intent, goals and profile; saving invalidates old requests, not saved evidence."); body.add([""]); }
	if (m.error) { lines(m.error, "warning"); body.add([""]); }
	if (m.step === "details") {
		input(`Work name · up to ${MAX_WORK_TITLE} characters`, m.name); input("What do you want to work on or learn?", m.intent);
		lines("Optional intent. Conceptual, practice and non-code work are valid; no activity classification is needed.", "dim"); body.add([""]);
		if (m.editing) lines(`Plan: ${m.plan?.title ?? "none"}. Links are changed separately.`);
		else {
			control("Without a plan", () => { m.mode = "none"; m.plan = undefined; }, m.mode === "none", false, "Start standalone Work."); control("With a plan", () => { m.mode = "plan"; }, m.mode === "plan", false, "Link Work to an approved Plan.");
			if (m.mode === "plan") {
				lines("Choose an open, fully approved Plan. Its profile is not inherited."); if (!m.plans.length) lines("No eligible Plan. You can work without one, or cancel and prepare a Plan first.", "warning");
				for (const plan of m.plans) control(plan.title, () => { m.selectPlan(plan); m.plan = plan; }, m.plan?.id === plan.id, false, plan.note);
			}
		}
		body.add([""]); control("Continue to profile", () => { validate(); setupStep(s, m, "profile"); });
	} else {
		if (m.editing) { lines(m.name.getValue().trim(), "text"); if (m.plan) lines(`Plan: ${m.plan.title}`); }
		if (m.editing && m.intent.getValue().trim()) lines(`Intent: ${m.intent.getValue().trim()}`); body.add([""]);
		const sections = profileSections({ ...c, w: tw }, m.profile, (change) => { m.profile = { ...m.profile, ...change }; }, s.modalSel, !m.editing);
		for (const [label, section] of [["Profile", sections.pairing], ["Tests (when relevant)", sections.tests]] as const) {
			if (m.editing) body.add([` ${p.fg("accent", `── ${label}`)}`, ""]); const y = body.lines.length, base = m.controls.length; body.add(section.lines); body.take(section, 1, y, tw);
			for (const [i, rect] of section.rects.entries()) { m.controls.push({ label: rect.id, act: () => rect.act?.() }); body.rects[base + i].id = `opt:${base + i}`; }
		}
		if (m.editing) {
			lines("Learning goals", "text"); lines("Goals are objectives, not prior knowledge or evidence.", "dim");
			if (!m.goals.length) lines("No goals yet. Add one if you want to record an objective.");
			for (const [i, goal] of m.goals.entries()) {
				input(`Goal ${i + 1} · ${goal.origin === "suggested" ? "Suggested" : "Your objective"}`, goal.input, () => { goal.origin = "explicit"; });
				control(`Remove goal ${i + 1}`, () => { m.goals.splice(i, 1); });
			}
			if (m.goals.length < MAX_SETUP_GOALS) control("Add goal", () => { m.goals.push(goalDraft({ id: randomUUID(), text: "", origin: "explicit", status: "active", evidenceIds: [] })); });
			body.add([""]);
		}
		control(m.editing ? "Save Work options" : "Create Work", async () => {
			if (m.committed) return; const title = validate(); m.committed = true;
			try { await m.done({ title, intent: m.intent.getValue().trim(), profile: structuredClone(m.profile), learningGoals: m.goals.filter((goal) => goal.input.getValue().trim()).map(({ input, ...goal }) => ({ ...goal, text: input.getValue().trim() })) }, m.mode === "plan" ? m.plan : undefined); }
			catch (error) { m.committed = false; throw error; }
		});
		if (!m.fromPlan) control("Back to name and intent", () => setupStep(s, m, "details"), undefined, true);
	}
	control("Cancel setup", m.cancel, undefined, true);
	body.add([""]); lines("⇥ next control · arrows move · Enter selects · Esc cancels setup", "dim");
	// Creating: "New work · Profile" with what it is for on the right (its name and Plan), as in the mockups.
	const about = m.step === "profile" && !m.editing ? [...new Set([m.name.getValue().trim(), m.plan?.title ?? ""].filter(Boolean))].join(" · ") : "";
	const title = ` ${p.bold(p.fg("text", m.step === "details" ? "New work" : m.editing ? "Work options" : "New work · Profile"))} `;
	sheet.add(p.box(body.lines, width, body.lines.length + 2, { title, ...(about ? { right: ` ${p.fg("muted", truncateToWidth(safeText(about), Math.max(1, width - W(title) - 8), "…"))} ` } : {}), tone: "accent" }));
	sheet.take(body, 1, 1, width - 2); m.rects = sheet.rects; s.modalSel = Math.max(0, Math.min(s.modalSel, m.controls.length - 1)); return sheet;
}
export function chooseSetup(s: State, i: number) {
	const m = s.modal; if (m?.kind !== "work-setup" || m.committed) return; s.modalSel = i;
	const fail = (error: unknown) => { m.error = error instanceof Error ? error.message : String(error); s.modalSel = 0; s.scroll.modal = 0; delete s.scroll.modalChoice; };
	try { m.error = ""; const result = m.controls[i]?.act(); if (result instanceof Promise) return result.catch(fail); } catch (error) { fail(error); }
}
export function setupKey(s: State, data: string) {
	const m = s.modal; if (m?.kind !== "work-setup" || m.committed) return;
	if (matchesKey(data, Key.escape)) return m.cancel();
	if (matchesKey(data, Key.tab) || matchesKey(data, "shift+tab")) { s.modalSel = (s.modalSel + m.controls.length + (matchesKey(data, "shift+tab") ? -1 : 1)) % m.controls.length; return; }
	const input = m.controls[s.modalSel]?.input, dir = matchesKey(data, Key.up) ? "up" : matchesKey(data, Key.down) ? "down" : matchesKey(data, Key.left) ? "left" : matchesKey(data, Key.right) ? "right" : undefined;
	if (dir && !(input && (dir === "left" || dir === "right"))) { const nav = { ...s, sel: { ...s.sel, [s.place]: `opt:${s.modalSel}` }, navRects: m.rects }; move(nav, dir); s.modalSel = Number(nav.sel[s.place]!.slice(4)); return; }
	if (input) {
		if (matchesKey(data, Key.enter)) s.modalSel = Math.min(m.controls.length - 1, s.modalSel + 1);
		else { const before = input.getValue(); input.handleInput(data); if (input.getValue() !== before) m.controls[s.modalSel]?.changed?.(); }
	} else if (matchesKey(data, Key.enter)) return chooseSetup(s, s.modalSel);
}
