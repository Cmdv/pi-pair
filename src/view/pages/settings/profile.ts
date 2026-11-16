/** One persisted Work profile, shared by setup and current-Work Options. */
import { effectiveRun, type Profile } from "../../../core/work/profile.ts";
import { approachLabel, learningApproaches } from "../../../core/learning/approach.ts";
import { isOn, type Ctx } from "../../shell/state.ts";
import { fitTo, safeText, W, wrap } from "../../theme/paint.ts";
import { modalRow, Sheet } from "../../components/sheet.ts";
export type ProfileTarget = { kind: "work"; workId: string; revision: number };
export { approachLabel };
/** Shown when the model writes while Guided practice is selected. */
export const NUDGE = "Bold move. Watching someone else lift won't build your muscles.";
export function profileSections(c: Ctx, profile: Profile, update: (change: Partial<Profile>) => void, focused?: number, compact = false): { pairing: Sheet; tests: Sheet } {
	const pairing = new Sheet(), tests = new Sheet(); let index = 0;
	const row = (sheet: Sheet, label: string, id: string, values: string[], chosen: number, set: (i: number) => void, note?: string | readonly string[]) => {
		setting(c, sheet, label, id, values, chosen, set, note, focused === undefined ? undefined : focused - index); index += values.length;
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
/** One setting as a tab bar: a bold label, plain options and a thin bar under the chosen one (blue) or the focused one (amber). */
/** `column` moves the options (default: after the label column); a column below LABEL puts the label on its own row. */
export function setting(c: Ctx, sheet: Sheet, label: string, id: string, values: string[], chosen: number, set: (i: number) => void, note?: string | readonly string[], focused?: number, column?: number) {
	const start = sheet.lines.length;
	const { p, w } = c, at = column ?? labelColumn(c), title = p.bold(p.fg("text", safeText(label))), GAP = 3;
	if (at < LABEL) sheet.add([` ${title}`]);
	const blank = " ".repeat(at);
	let text = at < LABEL ? blank : fitTo(` ${title}`, at), bars = blank, x = at, preview = chosen;
	for (const [i, value] of values.entries()) {
		const picked = chosen === i, on = focused === undefined ? isOn(c, `${id}:${i}`) : focused === i;
		if (on) preview = i;
		// The tick's place is kept when not chosen, so options never shift as the choice changes.
		const word = safeText(value), width = Math.min(W(word) + 2, Math.max(4, w - at));
		if (x > at && x + width > w) { sheet.add([text.trimEnd(), bars.trimEnd()]); text = blank; bars = blank; x = at; }
		sheet.place(`${id}:${i}`, sheet.lines.length, x, width, 1, () => set(i));
		sheet.rects.at(-1)!.row = id;
		const shown = picked ? p.bold(p.fg("selection", `✓ ${word}`)) : `  ${p.fg(on ? "text" : "muted", word)}`;
		const bar = picked || on ? p.fg(on ? "controlFocus" : "selection", "▔".repeat(width)) : " ".repeat(width);
		const under = picked || !on ? bar : `  ${p.fg("controlFocus", "▔".repeat(width - 2))}`;
		text += fitTo(shown, width) + " ".repeat(GAP); bars += under + " ".repeat(GAP); x += width + GAP;
	}
	sheet.add([text.trimEnd(), bars.trimEnd()]);
	modalRow(c, sheet, start, id, true, focused === undefined ? undefined : focused >= 0 && focused < values.length);
	const description = typeof note === "string" ? note : note?.[preview];
	if (description) sheet.add([...wrap(p.fg("dim", description), Math.max(1, w - at - 1)).map((l) => `${blank}${l}`), ""]);
}
export function profileSummary(profile: Profile): string[] {
	return [profile.driver === "user" ? `You drive · ${profile.help}` : `Model drives · pauses after ${profile.pauses === "small" ? "a small change" : "the task"}`,
		`Learning: ${profile.learning.enabled ? approachLabel(profile.learning.approach) : "Off"}`, ...(!profile.learning.enabled ? [`Saved approach: ${approachLabel(profile.learning.approach)}`] : []), `Help level: ${profile.help}`, `Create tests: ${profile.create === "asked" ? "only when asked" : profile.create === "with" ? "with changes" : "before implementation (TDD)"}`,
		`Run tests: ${effectiveRun(profile) === "asked" ? "only when asked" : effectiveRun(profile) === "handback" ? "before task hand-back" : "after each change"}`];
}
