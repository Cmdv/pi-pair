/** One Work profile component for setup and Settings. Moving focus never changes a value. */
import { effectiveRun, type Profile } from "../../../core/work/profile.ts";
import { approachLabel } from "../../../core/learning/approach.ts";
import { isOn, type Ctx, type Nav } from "../../shell/state.ts";
import { fitTo, painter, safeText, W, wrap } from "../../theme/paint.ts";
import { Sheet } from "../../components/sheet.ts";
import { chipRow } from "../../components/chip.ts";
import { dropdownField, dropdownState, focusMark } from "../../components/dropdown.ts";
export type ProfileTarget = { kind: "work"; workId: string; revision: number };
export { approachLabel };
const createLabels = { asked: "Only when asked", with: "With changes", tdd: "Tests first (TDD)" } as const;
const runLabels = { asked: "Only when asked", handback: "Before task hand-back", each: "After each change" } as const;
const helpLabels = { hints: "Hints", examples: "Examples", solution: "Solution" } as const;
export function profileSections(c: Ctx, profile: Profile, update: (change: Partial<Profile>) => void, nav: Nav): { pairing: Sheet; tests: Sheet } {
	const pairing = new Sheet(), tests = new Sheet();
	const row = (sheet: Sheet, label: string, id: string, values: string[], chosen: number, set: (i: number) => void, unavailable?: string) => dropdownSetting(c, nav, sheet, label, id, values, chosen, set, undefined, unavailable);
	row(pairing, "Code writer", "who", ["Human", "Model"], profile.driver === "user" ? 0 : 1, (i) => update({ driver: i ? "model" : "user" }));
	row(pairing, "Learning", "learning", ["Off", "On"], profile.learning.enabled ? 1 : 0, (i) => update({ learning: { ...profile.learning, enabled: !!i } }));
	if (profile.learning.enabled) row(pairing, "Approach", "approach", [approachLabel("explain"), approachLabel("checked")], profile.learning.approach === "checked" ? 1 : 0, (i) => update({ learning: { ...profile.learning, approach: i ? "checked" : "explain" } }));
	const helps: Profile["help"][] = ["hints", "examples", "solution"], creates: Profile["create"][] = ["asked", "with", "tdd"], runs: Profile["run"][] = ["asked", "handback", "each"];
	if (profile.driver === "user") row(pairing, "Help level", "help", helps.map(help => helpLabels[help]), helps.indexOf(profile.help), (i) => update({ help: helps[i] }));
	row(pairing, "Model pauses", "pauses", ["After a small change", "After the task"], profile.pauses === "small" ? 0 : 1, (i) => update({ pauses: i ? "task" : "small" }));
	row(tests, "Test style", "create", creates.map(style => createLabels[style]), creates.indexOf(profile.create), (i) => update({ create: creates[i] }));
	row(tests, "Run tests", "run", runs.map(run => runLabels[run]), runs.indexOf(effectiveRun(profile)), (i) => update({ run: runs[i] }), profile.create === "tdd" ? "Fixed by Tests first (TDD)." : undefined);
	return { pairing, tests };
}
/** Explain the focused value; previewing a menu item never changes the profile. */
export function profileExplanation(profile: Profile, id?: string, preview?: number): string {
	const entries: Record<string, { selected: number; text: string[] }> = {
		who: { selected: profile.driver === "user" ? 0 : 1, text: ["The user writes the code; the model provides guidance.", "The model implements requested changes; you review them."] },
		learning: { selected: profile.learning.enabled ? 1 : 0, text: ["Work without a structured learning path.", "Add a structured learning path alongside the chosen driver."] },
		approach: { selected: profile.learning.approach === "checked" ? 1 : 0, text: ["Explore explanations and examples without required checks.", "Learn with practice, checks and feedback."] },
		help: { selected: ["hints", "examples", "solution"].indexOf(profile.help), text: ["Start with hints when guiding your work.", "Use examples when guiding your work.", "Give a solution when guiding your work."] },
		pauses: { selected: profile.pauses === "small" ? 0 : 1, text: ["The model stops after a small, reviewable change, not after each file.", "The model stops after completing the task."] },
		create: { selected: ["asked", "with", "tdd"].indexOf(profile.create), text: ["Write tests only when asked.", "Write tests alongside relevant code changes.", "Write tests first; run them after each change."] },
		run: { selected: ["asked", "handback", "each"].indexOf(effectiveRun(profile)), text: ["Run relevant tests only when asked.", "Run relevant tests before task hand-back.", "Run relevant tests after each change."] },
	};
	if (id === "run" && profile.create === "tdd") return "Tests first fixes this to After each change; your preference is saved.";
	const item = id && entries[id]; return item ? item.text[preview ?? item.selected] ?? "" : "Move to a setting to see what it does.";
}
const LABEL = 23;
const labelColumn = (c: Pick<Ctx, "w">) => c.w >= 60 ? LABEL + 1 : 2;
/** The label column: the amber ▌ marks the focused row, left of its bold label. */
function lead(c: Ctx, sheet: Sheet, label: string, at: number, focused = false) {
	const title = `${focusMark(c.p, focused)}${c.p.bold(c.p.fg("text", safeText(label)))}`;
	if (at >= LABEL) return fitTo(title, at);
	sheet.add([title]); return " ".repeat(at);
}
function noteBelow(c: Ctx, sheet: Sheet, at: number, note?: string) {
	if (note) sheet.add(wrap(c.p.fg("dim", note), Math.max(1, c.w - at - 1)).map((line) => " ".repeat(at) + line));
	sheet.add([""]);
}
export function dropdownSetting(c: Ctx, nav: Nav, sheet: Sheet, label: string, id: string, values: string[], chosen: number, set: (i: number) => void, note?: string | readonly string[], unavailable?: string) {
	const at = labelColumn(c), { open, focused } = dropdownState(c, id), prefix = lead(c, sheet, label, at, focused);
	const field = dropdownField(open ? painter(c.t, true) : c.p, values[chosen] ?? "", Math.max(0, ...values.map((value) => W(safeText(value)))), focused);
	sheet.place(id, sheet.lines.length, at, W(field), 1, () => {
		if (unavailable) return nav.modal({ kind: "choice", title: label, text: unavailable, options: [["Close", () => {}]] });
		nav.modal({ kind: "choice", title: label, text: "", anchor: id, selected: chosen, options: values.map((value, i) => [value, () => set(i)]) });
	});
	sheet.rects.at(-1)!.dropdown = true; sheet.add([prefix + (unavailable ? c.p.fg("dim", field) : field)]); noteBelow(c, sheet, at, unavailable ?? (typeof note === "string" ? note : note?.[chosen]));
}
/** Route review's direct choices share the labels but do not save a Work profile. */
export function pickSetting(c: Ctx, sheet: Sheet, label: string, id: string, values: string[], chosen: number, set: (i: number) => void, note?: string | readonly string[], focused?: number, at = labelColumn(c)) {
	const items = values.map((value, i) => ({ label: value, selected: chosen === i, focused: focused === undefined ? isOn(c, `${id}:${i}`) : focused === i }));
	const prefix = lead(c, sheet, label, at, items.some((item) => item.focused)), y = sheet.lines.length;
	const row = chipRow(c.p, items, c.w, prefix);
	sheet.add(row.lines); row.places.forEach((r, i) => { sheet.place(`${id}:${i}`, y + r.y, r.x, r.w, r.h, () => set(i)); sheet.rects.at(-1)!.row = id; });
	const preview = items.findIndex((item) => item.focused); noteBelow(c, sheet, at, typeof note === "string" ? note : note?.[preview < 0 ? chosen : preview]);
}
export function profileSummary(profile: Profile, includeSavedApproach = true): string[] {
	return [profile.driver === "user" ? `Code writer: Human · Help level: ${helpLabels[profile.help]}` : "Code writer: Model",
		`Learning: ${profile.learning.enabled ? approachLabel(profile.learning.approach) : "Off"}`, ...(includeSavedApproach && !profile.learning.enabled ? [`Saved approach: ${approachLabel(profile.learning.approach)}`] : []),
		`Test style: ${createLabels[profile.create]}`, `Run tests: ${runLabels[effectiveRun(profile)]}`,
		`Model pauses: after ${profile.pauses === "small" ? "one coherent, reviewable change" : "the task"}${profile.driver === "user" ? " (when implementing)" : ""}`];
}
