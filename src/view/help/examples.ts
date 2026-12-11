/** Tiny, inert illustrations. Use the same control painters as Pair, never live components or actions. */
import type { HelpContext } from "./content.ts";
import { approachLabel } from "../../core/learning/approach.ts";
import { effectiveRun } from "../../core/work/profile.ts";
import type { Label } from "../../core/work/status.ts";
import { filledChip } from "../components/chip.ts";
import { NEW_PLAN_CAPTION, NEW_WORK_CAPTION } from "../components/action-labels.ts";
import { dropdownField } from "../components/dropdown.ts";
import { stateMark } from "../components/status.ts";
import { diff } from "../components/sheet.ts";
import { stepGlyph, stepKind } from "../pages/learning/steps.ts";
import { fitTo, safeText, W, wrap, type Paint, type Tone } from "../theme/paint.ts";
import type { PageColour } from "../theme/palette.ts";

export type HelpElement =
	| { readonly kind: "button"; readonly label: string; readonly prefixKey?: string; readonly verbatim?: boolean; readonly selected?: boolean; readonly disabled?: boolean; readonly danger?: boolean }
	| { readonly kind: "dropdown"; readonly label: string; readonly value: string; readonly disabled?: boolean }
	| { readonly kind: "field"; readonly label: string; readonly value: string; readonly disabled?: boolean }
	| { readonly kind: "status"; readonly label: Label }
	| { readonly kind: "step"; readonly step: keyof typeof stepKind }
	| { readonly kind: "label"; readonly label: string; readonly page?: PageColour; readonly tone?: Tone }
	| { readonly kind: "diff" };
export type HelpExample = { readonly after: number; readonly rows: readonly (readonly HelpElement[])[] };
const button = (label: string, extra: Omit<Extract<HelpElement, { kind: "button" }>, "kind" | "label"> = {}): HelpElement => ({ kind: "button", label, ...extra });
const dropdown = (label: string, value: string, disabled = false): HelpElement => ({ kind: "dropdown", label, value, disabled });
const field = (label: string, value: string): HelpElement => ({ kind: "field", label, value });
const status = (label: Label): HelpElement => ({ kind: "status", label });
const label = (text: string, page?: PageColour, tone?: Tone): HelpElement => ({ kind: "label", label: text, page, tone });
const steps = (): HelpElement[] => (["read", "code", "question", "try"] as const).map(step => ({ kind: "step", step }));
const answers = (): HelpElement[][] => [[label("★"), button("Recommended answer", { selected: false, verbatim: true })], [button("Chosen answer", { selected: true, verbatim: true })]];
const run = (value: string) => ({ asked: "Only when asked", handback: "Before task hand-back", each: "After each change" })[value] ?? value;

/** Article identities, not title parsing. Values come only from the already-detached Help context. */
export function helpExamples(c: HelpContext, id: string): readonly HelpExample[] {
	const p = c.profile, setup = c.setup, task = c.plan?.task, readOnly = c.foreignProject || c.plan?.closed || c.plan?.drafting;
	const example = (...rows: HelpElement[][]): HelpExample[] => [{ after: 0, rows }];
	switch (id) {
		case "home": return example([label("Plan", "plans"), label("Work", "work")]);
		case "home-plan": return example([button(NEW_PLAN_CAPTION, { prefixKey: "⇧P" })]);
		case "home-work": return example([button(NEW_WORK_CAPTION, { prefixKey: "⇧W" })]);
		case "home-view": return example([field("Filter", c.home?.filter || "name, goal or task")], [dropdown("View", !c.home?.views || c.home.views.length === 5 ? "Everything" : c.home.views.join(" · ") || "Nothing")]);
		case "projects": return example(c.projectsTab === "manage" ? [button("Edit location"), button("Delete saved project", { danger: true })] : [button("All projects"), button("Current project")]);
		case "plan": case "plan-task":
			if (c.foreignProject) return example([label("Plan preview", "plans")]);
			if (!c.plan) return [];
			return example([task?.accepted || c.plan.ready ? label("✓ Accepted", undefined, "success") : c.plan.closed ? label("Finished")
				: c.plan.drafting ? label("⠸ Drafting…", undefined, "workTeal") : task?.unanswered ? label(`● ${task.unanswered} to answer`, undefined, "warning")
				: task?.unsent ? label(`● ${task.unsent} not submitted`, undefined, "warning") : task?.drafted && task.brief ? label("◆ Ready to accept", undefined, "accent") : label("○ Not drafted")],
				...(id === "plan-task" && task?.drafted && task.brief && !task.accepted && !task.unanswered && !task.unsent && !readOnly ? [[button("Accept")]] : []));
		case "plan-questions": return readOnly ? example([label("★ Recommended"), label("● Chosen answer", undefined, "selection")]) : example(...answers(), [button("Other…"), button("Submit answers")]);
		case "plan-brief": return example([button("Brief", { selected: c.briefTab !== 1 }), button("Research", { selected: c.briefTab === 1 })]);
		case "new-plan": return example([field("Name", "Short name")], [field("Goal", "What do you want to work on?")], [button("Create plan"), button("Cancel")]);
		case "new-task": return example([field("Name", "Short name")], [field("Description", "What should this task do?")], [button("Add draft"), button("Cancel")]);
		case "task-position": return example([button(task ? `before ${task.id} · ${task.name}` : "before 1 · First task", { verbatim: true }), label("→"), button("Add draft")]);
		case "linked-works": return example([label("Work", "work"), status("Not started"), status("Done")]);
		case "plan-order": return example([button("Move up"), button("Move down")], [button("Save order"), button("Cancel")]);
		case "pi-chat": return example([label("home", "home"), label("plan", "plans"), label("work", "work"), label("π", "pi")]);
		case "settings-profile": case "setup-profile":
			if (!p) return [];
			return [{ after: 0, rows: [[dropdown("Code writer", p.driver === "user" ? "Human" : "Model"), dropdown("Learning", p.learning.enabled ? "On" : "Off")],
				...(p.learning.enabled ? [[dropdown("Approach", approachLabel(p.learning.approach))]] : [])] },
				{ after: 2, rows: [...(p.driver === "user" ? [[dropdown("Help level", { hints: "Hints", examples: "Examples", solution: "Solution" }[p.help])]] : []), [dropdown("Model pauses", p.pauses === "small" ? "After a small change" : "After the task")]] }];
		case "settings-tests": return p ? example([dropdown("Test style", { asked: "Only when asked", with: "With changes", tdd: "Tests first (TDD)" }[p.create])], [dropdown("Run tests", run(effectiveRun(p)), p.create === "tdd")]) : [];
		case "settings-permissions": {
			const f = c.dialog?.permissions;
			return example(...(f ? [[dropdown("Save to", { global: "Everywhere", project: "This project", session: "Until Pi closes" }[f.scope])],
				[dropdown("Ask before edits", { always: "Always", rules: "Use my rules", never: "Never" }[f.options.askEdits])]] : []), [button("Tool rules"), button("Show files")]);
		}
		case "learning-memory": return example([label("Learning memory · automatic during learning")]);
		case "setup-details": return setup?.editing ? example([field("Work name", "Name your work")], [field("Goal", "Describe your goal")]) : example([field("Work name", "Name your work")], [button("Without a plan", { selected: setup?.mode !== "plan" }), button("With a plan", { selected: setup?.mode === "plan", disabled: setup?.plansAvailable === false })]);
		case "setup-goal": return example([field("Goal", "Describe your goal")], [button("Continue to start")]);
		case "setup-start": return example([button("Start work"), button("Cancel")]);
		case "permission-rules": return example(c.topic === "dialog:permission-rule" ? [button("Remove rule", { danger: true }), button("Cancel")]
			: c.topic === "dialog:permission-save" ? [button("allow"), button("ask"), button("deny")] : [button("Close")]);
		case "permission-prompts": return example([button("Yes"), button("No"), button("No, and say why")]);
		case "memory-review": return example([button("Cancel")]);
		case "memory-links": return example([button("Keep original only (no local link)")]);
		case "memory-export": return example([button("All memory"), button("Current project")]);
		case "memory-import": return example([button("Review observations"), button("Import"), button("Cancel")]);
		case "memory-files": return example([button("Close")]);
		case "pi-session": return example([button("Keep current session")], [button("Start new session"), button("Cancel")]);
		case "review-files": case "work-files": return id === "review-files" && !c.dialog?.review?.files ? [] : example([{ kind: "diff" }]);
		case "assessment": return example([button("Submit answer")]);
		case "questions": return example(...answers(), [button("Other…"), button("Submit answers")]);
		case "selection": return example([field("Filter", "Search names")], [button("Close")]);
		case "work": return [];
		case "work-chat": case "work-discussion": return example([label("Work", "work"), label("→"), label(c.work?.taskId ? "Task" : "Goal", "work")]);
		case "work-tasks": return example([status("Not started"), status("Ready for review"), status("Done")]);
		case "work-activity": return example([status("Running"), status("Interrupted"), button("View")]);
		case "work-result": return example([status("Ready for review"), button(c.work?.taskId || c.work?.tasks ? "Complete task" : "Finish Work")]);
		case "work-cards": return example([label("Code", undefined, "dim"), label("Change", undefined, "dim"), label("User writes", undefined, "dim")], [button("See cards")]);
		case "work-role": return p ? example([dropdown("Code writer", p.driver === "user" ? "Human" : "Model"), dropdown("Learning", p.learning.enabled ? "On" : "Off")]) : [];
		case "learn-lessons": return example(steps());
		case "learn-step": return example(c.work?.lesson?.kind ? [{ kind: "step", step: c.work.lesson.kind }] : steps());
		case "learn-approach": return p ? example([dropdown(p.learning.enabled ? "Approach" : "Learning", p.learning.enabled ? approachLabel(p.learning.approach) : "Off")]) : [];
		case "learn-chat": return example([label("Lesson chat", "learning"), label("Step chat", "learning")]);
		default: return [];
	}
}

/** Only returns painted rows. In particular, no Sheet rects, Editor instances or callbacks can escape. */
export function renderHelpExample(p: Paint, example: HelpExample, width: number): string[] {
	width = Math.max(1, width);
	const lines: string[] = [];
	for (const row of example.rows) {
		let line = "";
		const flush = () => { if (line) { lines.push(fitTo(line, Math.min(width, W(line)))); line = ""; } };
		for (const item of row) {
			if (item.kind === "diff") { flush(); lines.push(...diff({ p, w: width }, "- Removed line\n+ Added line")); continue; }
			let text: string;
			if (item.kind === "button") text = filledChip(p, item, width)[0];
			else if (item.kind === "dropdown" || item.kind === "field") {
				const name = p.fg("muted", safeText(item.label)), value = safeText(item.value).replace(/\s+/g, " ");
				const pad = item.kind === "dropdown" ? 6 : 4, inline = W(name) + Math.min(W(value), 8) + pad + 1 <= width;
				if (!inline) { flush(); lines.push(...wrap(name, width)); }
				const room = Math.max(1, width - (inline ? W(name) + 1 : 0) - pad);
				const w = Math.min(W(value), room);
				const control = item.kind === "dropdown" ? dropdownField(p, value, w, false)
					: p.fg("controlBorder", "[") + p.controlFill(` ${p.fg("controlText", fitTo(value, w))} `, w + 2) + p.fg("controlBorder", "]");
				text = (inline ? `${name} ` : "") + (item.disabled ? p.fg("dim", control) : control);
			} else if (item.kind === "status") { const mark = stateMark(item.label); text = p.fg(mark.tone, `${mark.glyph} ${mark.word}`); }
			else if (item.kind === "step") text = p.fg("muted", stepGlyph[item.step]) + " " + p.page("learning", stepKind[item.step]);
			else text = item.page ? p.page(item.page, safeText(item.label)) : p.fg(item.tone ?? "muted", safeText(item.label));
			if (line && W(line) + W(text) + 2 > width) flush();
			if (W(text) > width) { flush(); lines.push(...wrap(text, width)); }
			else line += (line ? "  " : "") + text;
		}
		flush();
	}
	return lines.map(line => fitTo(line, Math.min(width, W(line))));
}
