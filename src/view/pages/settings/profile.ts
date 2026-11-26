/** One Work profile component for setup and Options. Moving focus never changes a value. */
import { effectiveRun, type Profile } from "../../../core/work/profile.ts";
import { approachLabel } from "../../../core/learning/approach.ts";
import { isOn, type Ctx, type Nav } from "../../shell/state.ts";
import { fitTo, painter, safeText, W, wrap } from "../../theme/paint.ts";
import { Sheet } from "../../components/sheet.ts";
import { chipRow } from "../../components/chip.ts";
import { dropdownField, dropdownState, focusMark } from "../../components/dropdown.ts";
export type ProfileTarget = { kind: "work"; workId: string; revision: number };
export { approachLabel };
export function profileSections(c: Ctx, profile: Profile, update: (change: Partial<Profile>) => void, nav: Nav): { pairing: Sheet; tests: Sheet } {
	const pairing = new Sheet(), tests = new Sheet();
	const row = (sheet: Sheet, label: string, id: string, values: string[], chosen: number, set: (i: number) => void, unavailable?: string) => dropdownSetting(c, nav, sheet, label, id, values, chosen, set, undefined, unavailable);
	row(pairing, "Driving", "who", ["You drive", "Model drives"], profile.driver === "user" ? 0 : 1, (i) => update({ driver: i ? "model" : "user" }));
	row(pairing, "Learning", "learning", ["Off", "On"], profile.learning.enabled ? 1 : 0, (i) => update({ learning: { ...profile.learning, enabled: !!i } }));
	row(pairing, "Approach", "approach", [approachLabel("explain"), approachLabel("checked")], profile.learning.approach === "checked" ? 1 : 0, (i) => update({ learning: { ...profile.learning, approach: i ? "checked" : "explain" } }));
	const helps: Profile["help"][] = ["hints", "examples", "solution"], creates: Profile["create"][] = ["asked", "with", "tdd"], runs: Profile["run"][] = ["asked", "handback", "each"];
	row(pairing, "Help", "help", ["Hints", "Examples", "Solution"], helps.indexOf(profile.help), (i) => update({ help: helps[i] }));
	row(pairing, "Model pauses", "pauses", ["After a small change", "After the task"], profile.pauses === "small" ? 0 : 1, (i) => update({ pauses: i ? "task" : "small" }));
	row(tests, "Test style", "create", ["Only when asked", "With changes", "Tests first (TDD)"], creates.indexOf(profile.create), (i) => update({ create: creates[i] }));
	row(tests, "Run tests", "run", ["Only when asked", "Before task hand-back", "After each change"], runs.indexOf(effectiveRun(profile)), (i) => update({ run: runs[i] }), profile.create === "tdd" ? "Fixed by Tests first (TDD)." : undefined);
	return { pairing, tests };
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
export function profileSummary(profile: Profile): string[] {
	return [profile.driver === "user" ? `You drive · ${profile.help}` : `Model drives · pauses after ${profile.pauses === "small" ? "a small change" : "the task"}`,
		`Learning: ${profile.learning.enabled ? approachLabel(profile.learning.approach) : "Off"}`, ...(!profile.learning.enabled ? [`Saved approach: ${approachLabel(profile.learning.approach)}`] : []), `Help: ${profile.help}`, `Test style: ${profile.create === "asked" ? "only when asked" : profile.create === "with" ? "with changes" : "Tests first (TDD)"}`,
		`Run tests: ${effectiveRun(profile) === "asked" ? "only when asked" : effectiveRun(profile) === "handback" ? "before task hand-back" : "after each change"}`];
}
