/** Name/plan and profile stay drafts until the final profile action; no extra confirmation screen. */
import { Input, Key, matchesKey, truncateToWidth } from "@earendil-works/pi-tui";
import type { Settings } from "../core/settings.ts";
import { MAX_WORK_TITLE, type Entry } from "../core/runtime-store.ts";
import { Sheet, chip } from "./shared.ts";
import { profileSections } from "./profile.ts";
import { safeText, W, wrap } from "./paint.ts";
import { move } from "./navigation.ts";
import type { Ctx, Rect, State } from "./state.ts";

type Step = "details" | "profile";
export type WorkSetup = {
	kind: "work-setup"; step: Step; name: Input; mode?: "plan" | "none"; plan?: Entry; plans: Entry[]; settings: Settings; profileOnly?: boolean;
	/** Lesson creation shares the modal lifecycle but also collects a learning goal. */
	lesson?: { goal: Input };
	error: string; committed: boolean; controls: { label: string; act: () => unknown }[]; rects: Rect[];
	validate: (name: string, plan?: Entry) => void;
	selectPlan: (plan: Entry) => Settings;
	done: (name: string, settings: Settings, plan?: Entry) => void | Promise<void>;
	cancel: () => void;
};
export function setupStep(s: State, m: WorkSetup, step: Step) {
	m.step = step; m.error = ""; s.modalSel = 0; s.scroll.modal = 0; delete s.scroll.modalChoice;
}
export function setupCard(c: Ctx, width: number): Sheet {
	const { p, s } = c, m = s.modal as WorkSetup, sheet = new Sheet(), body = new Sheet(), tw = width - 4, noun = m.lesson ? "lesson" : "work";
	m.controls = [];
	const lines = (text: string, tone: "text" | "muted" | "dim" | "warning" = "muted") => body.add(wrap(p.fg(tone, safeText(text)), tw).map((line) => ` ${line}`));
	const control = (label: string, act: () => unknown, chosen?: boolean, beside = false) => {
		const i = m.controls.length, on = s.modalSel === i;
		m.controls.push({ label, act });
		const text = truncateToWidth(chip(c, `${chosen === undefined ? "" : chosen ? "● " : "○ "}${label}`, on), tw - 1);
		const previous = body.lines.at(-1) ?? "", inline = beside && W(previous) + 1 + W(text) <= tw + 1;
		const y = body.lines.length - (inline ? 1 : 0), x = inline ? W(previous) + 1 : 2;
		body.place(`opt:${i}`, y, x, W(text), 1);
		if (inline) body.lines[y] += ` ${text}`;
		else body.add([`  ${text}`]);
	};
	const next = (step: Step) => setupStep(s, m, step);
	const validate = () => {
		const name = m.name.getValue().trim();
		if (!name) throw new Error(`Give the ${noun} a name.`);
		if (!m.profileOnly && name.length > MAX_WORK_TITLE) throw new Error(`Keep the ${noun} name to ${MAX_WORK_TITLE} characters.`);
		if (m.lesson && !m.lesson.goal.getValue().trim()) throw new Error("Say what you want to learn.");
		if (!m.mode) throw new Error("Choose with or without a plan.");
		if (m.mode === "plan" && !m.plan) throw new Error("Choose a plan.");
		m.validate(name, m.mode === "plan" ? m.plan : undefined);
		return name;
	};
	lines(m.lesson ? "Name → learning goal → plan choice → profile. Learning and driver are independent; creation sends no model request." : m.profileOnly ? "Choose the profile for your first work request." : "Name → plan choice → profile. Save setup, then choose a task if this work has a plan."); body.add([""]);
	if (m.step === "details") {
		lines(`${m.lesson ? "Lesson" : "Work"} name · up to ${MAX_WORK_TITLE} characters`, "text");
		m.name.focused = s.modalSel === 0;
		m.controls.push({ label: `${m.lesson ? "Lesson" : "Work"} name`, act: () => { s.modalSel = 0; } });
		body.place("opt:0", body.lines.length, 1, tw, 1);
		body.add([` ${s.modalSel === 0 ? m.name.render(tw)[0] : p.fg("text", safeText(m.name.getValue())) || p.fg("dim", "a short name")}`, ""]);
		if (m.lesson) {
			lines("What do you want to learn?", "text");
			m.lesson.goal.focused = s.modalSel === 1;
			m.controls.push({ label: "Learning goal", act: () => { s.modalSel = 1; } });
			body.place("opt:1", body.lines.length, 1, tw, 1);
			body.add([` ${s.modalSel === 1 ? m.lesson.goal.render(tw)[0] : p.fg("text", safeText(m.lesson.goal.getValue())) || p.fg("dim", "the outcome you want to reach")}`, ""]);
		}
		control("Without a plan", () => { m.mode = "none"; m.plan = undefined; }, m.mode === "none");
		control("With a plan", () => { m.mode = "plan"; }, m.mode === "plan");
		if (m.mode === "plan") {
			body.add([""]); lines("Choose an approved plan. Drafts must be approved in Plan first.");
			if (!m.plans.length) lines(`No open plans are waiting for ${noun}. Cancel setup to create a plan first.`, "warning");
			for (const plan of m.plans) control(`${plan.title} · ${plan.note}`, () => { if (m.plan?.id !== plan.id) { m.settings = structuredClone(m.selectPlan(plan)); m.plan = plan; } }, m.plan?.id === plan.id);
		}
		body.add([""]); control("Continue to profile", () => { validate(); next("profile"); });
	} else if (m.step === "profile") {
		const sections = profileSections({ ...c, w: tw }, m.settings, (change) => { m.settings = { ...m.settings, ...change }; }, s.modalSel);
		for (const [label, section] of [["Pairing", sections.pairing], ["Tests", sections.tests]] as const) {
			body.add([` ${p.fg("accent", `── ${label} ${"─".repeat(Math.max(0, tw - label.length - 4))}`)}`, ""]);
			const y = body.lines.length, base = m.controls.length;
			body.add(section.lines); body.take(section, 1, y, tw);
			for (const [i, rect] of section.rects.entries()) { m.controls.push({ label: rect.id, act: () => rect.act?.() }); body.rects[base + i].id = `opt:${base + i}`; }
		}
		if (!m.profileOnly) control("Back to name and plan", () => next("details"));
		control(m.lesson ? "Create lesson" : m.profileOnly ? "Save profile" : "Create Work", async () => {
			if (m.committed) return;
			const name = validate(); m.committed = true;
			try { await m.done(name, structuredClone(m.settings), m.mode === "plan" ? m.plan : undefined); }
			catch (error) { m.committed = false; throw error; }
		});
	}
	control("Cancel setup", m.cancel, undefined, true);
	if (m.error) { body.add([""]); lines(m.error, "warning"); }
	body.add([""]); lines("⇥ next control · arrows move · Enter selects · Esc cancels setup", "dim");
	const stage = m.step === "details" ? "1 · Name and plan" : "2 · Pairing and tests";
	sheet.add(p.box(body.lines, width, body.lines.length + 2, { title: ` ${p.bold(p.fg("accent", `${m.lesson ? "Lesson" : "Work"} setup · ${stage}`))} `, tone: "accent" }));
	sheet.take(body, 1, 1, width - 2); m.rects = sheet.rects;
	s.modalSel = Math.max(0, Math.min(s.modalSel, m.controls.length - 1));
	return sheet;
}
export function chooseSetup(s: State, i: number) {
	const m = s.modal;
	if (m?.kind !== "work-setup" || m.committed) return;
	s.modalSel = i;
	try { m.error = ""; const result = m.controls[i]?.act(); if (result instanceof Promise) void result.catch((error) => { m.error = error instanceof Error ? error.message : String(error); }); } catch (error) { m.error = error instanceof Error ? error.message : String(error); }
}
export function setupKey(s: State, data: string) {
	const m = s.modal;
	if (m?.kind !== "work-setup" || m.committed) return;
	if (matchesKey(data, Key.escape)) return m.cancel();
	const dir = matchesKey(data, Key.up) ? "up" : matchesKey(data, Key.down) ? "down" : matchesKey(data, Key.left) ? "left" : matchesKey(data, Key.right) ? "right" : undefined;
	if (matchesKey(data, Key.tab) || matchesKey(data, "shift+tab")) { s.modalSel = (s.modalSel + m.controls.length + (matchesKey(data, "shift+tab") ? -1 : 1)) % m.controls.length; return; }
	const input = m.step === "details" ? s.modalSel === 0 ? m.name : s.modalSel === 1 ? m.lesson?.goal : undefined : undefined;
	if (dir && !(input && (dir === "left" || dir === "right"))) {
		const nav = { ...s, sel: { ...s.sel, [s.place]: `opt:${s.modalSel}` }, navRects: m.rects };
		move(nav, dir); s.modalSel = Number(nav.sel[s.place]!.slice(4)); return;
	}
	if (input) {
		if (matchesKey(data, Key.enter)) s.modalSel++;
		else input.handleInput(data);
	} else if (matchesKey(data, Key.enter)) chooseSetup(s, s.modalSel);
}
