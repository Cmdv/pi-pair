/** One persisted Work profile, shared by setup and current-Work Options. */
import { effectiveRun, type Profile } from "../../../core/work/profile.ts";
import { approachLabel, learningApproaches } from "../../../core/learning/approach.ts";
import { isOn, type Ctx, type Nav } from "../../shell/state.ts";
import { fitTo, safeText, W, wrap } from "../../theme/paint.ts";
import { Sheet } from "../../components/sheet.ts";
import { chipRow } from "../../components/chip.ts";
import { dropdownControl } from "../../components/dropdown.ts";
export type ProfileTarget = { kind: "work"; workId: string; revision: number };
export { approachLabel };
/** Shown when the model writes while Guided practice is selected. */
export const NUDGE = "Bold move. Watching someone else lift won't build your muscles.";
export function profileSections(c: Ctx, profile: Profile, update: (change: Partial<Profile>) => void, focused?: number, compact = false, nav?: Nav): { pairing: Sheet; tests: Sheet } {
	const pairing = new Sheet(), tests = new Sheet(); let index = 0;
	const row = (sheet: Sheet, label: string, id: string, values: string[], chosen: number, set: (i: number) => void, note?: string | readonly string[]) => {
		if (nav) dropdownSetting(c, nav, sheet, label, id, values, chosen, set, note);
		else pickSetting(c, sheet, label, id, values, chosen, set, note, focused === undefined ? undefined : focused - index);
		index += values.length;
	};
	row(pairing, "Driving", "who", ["You drive", "Model drives"], profile.driver === "user" ? 0 : 1, (i) => update({ driver: i ? "model" : "user" }));
	row(pairing, "Learning", "learning", ["Off", "On"], profile.learning.enabled ? 1 : 0, (i) => update({ learning: { ...profile.learning, enabled: !!i } }));
	if (profile.learning.enabled && profile.learning.approach === "checked" && profile.driver === "model") nudge(c, pairing);
	if (profile.learning.enabled) row(pairing, "Approach", "approach", [approachLabel("explain"), approachLabel("checked")], profile.learning.approach === "checked" ? 1 : 0,
		(i) => update({ learning: { ...profile.learning, approach: i ? "checked" : "explain" } }), [learningApproaches.explain.description, learningApproaches.checked.description]);
	if (profile.driver === "user" || profile.learning.enabled) {
		const values: Profile["help"][] = ["hints", "examples", "solution"];
		row(pairing, "Help level", "help", ["Hints", "Examples", "Solution"], values.indexOf(profile.help), (i) => update({ help: values[i] }));
	}
	const creates: Profile["create"][] = ["asked", "with", "tdd"], runs: Profile["run"][] = ["asked", "handback", "each"];
	if (compact) {
		row(tests, "Test style", "create", ["Only when asked", "With changes", "Tests first (TDD)"], creates.indexOf(profile.create), (i) => update({ create: creates[i] }));
		return { pairing, tests };
	}
	if (profile.driver === "model") row(pairing, "Model pauses", "pauses", ["After a small change", "After the task"], profile.pauses === "small" ? 0 : 1, (i) => update({ pauses: i ? "task" : "small" }));
	row(tests, "Create tests", "create", ["Only when asked", "With changes", "Before implementation (TDD)"], creates.indexOf(profile.create), (i) => update({ create: creates[i] }));
	row(tests, "Run tests", "run", ["Only when asked", "Before task hand-back", "After each change"], runs.indexOf(effectiveRun(profile)), (i) => { if (profile.create !== "tdd") update({ run: runs[i] }); }, profile.create === "tdd" ? "Fixed by TDD; your saved choice returns when TDD is off." : undefined);
	tests.add([...wrap(c.p.fg("dim", "Only used when code or tests are relevant."), Math.max(1, c.w - 2)).map((line) => ` ${line}`), ""]);
	return { pairing, tests };
}
/** A boxed warning under Driving: it never blocks the choice. */
function nudge(c: Ctx, sheet: Sheet) {
	const { p } = c, at = labelColumn(c), w = Math.max(8, c.w - at - 1);
	const text = [...wrap(p.bold(p.fg("warning", NUDGE)), w - 4), ...wrap(p.fg("text", "The model writes the code and you explain it back. Any step can be switched to \"I'll write this one\" when you feel ready."), w - 4)];
	sheet.add(p.box(text.map((line) => ` ${line}`), w, text.length + 2, { tone: "warning" }).map((line) => `${" ".repeat(at)}${line}`));
	sheet.add([""]);
}
/** Labels sit beside their options when there is room, else above them. */
const LABEL = 15;
const labelColumn = (c: Pick<Ctx, "w">) => c.w >= 52 ? LABEL + 1 : 2;
/** A single label column for the first setting and every following row. */
function lead(c: Ctx, sheet: Sheet, label: string, at: number) {
	const title = ` ${c.p.bold(c.p.fg("text", safeText(label)))}`;
	if (at >= LABEL) return fitTo(title, at);
	sheet.add([title]); return " ".repeat(at);
}
function noteBelow(c: Ctx, sheet: Sheet, at: number, note?: string) {
	if (note) sheet.add(wrap(c.p.fg("dim", note), Math.max(1, c.w - at - 1)).map((line) => " ".repeat(at) + line));
	sheet.add([""]);
}
export function dropdownSetting(c: Ctx, nav: Nav, sheet: Sheet, label: string, id: string, values: string[], chosen: number, set: (i: number) => void, note?: string | readonly string[]) {
	const at = labelColumn(c), prefix = lead(c, sheet, label, at), field = dropdownControl(c, id, "", values, chosen);
	sheet.place(id, sheet.lines.length, at, W(field), 1, () => nav.modal({ kind: "choice", title: label, text: "", anchor: id, selected: chosen, options: values.map((value, i) => [value, () => set(i)]) }));
	sheet.rects.at(-1)!.dropdown = true; sheet.add([prefix + field]); noteBelow(c, sheet, at, typeof note === "string" ? note : note?.[chosen]);
}
/** Setup and route review pick directly; neither changes its value just because focus moved. */
export function pickSetting(c: Ctx, sheet: Sheet, label: string, id: string, values: string[], chosen: number, set: (i: number) => void, note?: string | readonly string[], focused?: number, at = labelColumn(c)) {
	const prefix = lead(c, sheet, label, at), y = sheet.lines.length;
	const items = values.map((value, i) => ({ label: value, selected: chosen === i, focused: focused === undefined ? isOn(c, `${id}:${i}`) : focused === i }));
	const row = chipRow(c.p, items, c.w, prefix);
	sheet.add(row.lines); row.places.forEach((r, i) => { sheet.place(`${id}:${i}`, y + r.y, r.x, r.w, r.h, () => set(i)); sheet.rects.at(-1)!.row = id; });
	const preview = items.findIndex((item) => item.focused); noteBelow(c, sheet, at, typeof note === "string" ? note : note?.[preview < 0 ? chosen : preview]);
}
export function profileSummary(profile: Profile): string[] {
	return [profile.driver === "user" ? `You drive · ${profile.help}` : `Model drives · pauses after ${profile.pauses === "small" ? "a small change" : "the task"}`,
		`Learning: ${profile.learning.enabled ? approachLabel(profile.learning.approach) : "Off"}`, ...(!profile.learning.enabled ? [`Saved approach: ${approachLabel(profile.learning.approach)}`] : []), `Help level: ${profile.help}`, `Create tests: ${profile.create === "asked" ? "only when asked" : profile.create === "with" ? "with changes" : "before implementation (TDD)"}`,
		`Run tests: ${effectiveRun(profile) === "asked" ? "only when asked" : effectiveRun(profile) === "handback" ? "before task hand-back" : "after each change"}`];
}
