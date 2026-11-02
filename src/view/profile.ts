/** One persisted Work profile, shared by setup and explicitly scoped Options. */
import { effectiveRun, type Profile } from "../core/settings.ts";
import { isOn, type Ctx } from "./state.ts";
import { W, wrap, fitTo } from "./paint.ts";
import { Sheet, chip } from "./shared.ts";
export type ProfileTarget = { kind: "work"; workId: string; revision: number } | { kind: "defaults"; revision: number };
export const approachLabel = (approach: Profile["learning"]["approach"]) => approach === "explain" ? "Explain as we go" : "Teach, practise and check";
export function profileSections(c: Ctx, profile: Profile, update: (change: Partial<Profile>) => void, focused?: number): { pairing: Sheet; tests: Sheet } {
	const pairing = new Sheet(), tests = new Sheet(); let index = 0;
	const row = (sheet: Sheet, label: string, id: string, values: string[], chosen: number, set: (i: number) => void, note?: string) => {
		setting(c, sheet, label, id, values, chosen, set, note, focused === undefined ? undefined : focused - index); index += values.length;
	};
	row(pairing, "Driving", "who", ["Model drives", "You drive"], profile.driver === "user" ? 1 : 0, (i) => update({ driver: i ? "user" : "model" }), "Who implements when you explicitly request implementation. Learning never changes this choice.");
	row(pairing, "Learning", "learning", ["Off", "On"], profile.learning.enabled ? 1 : 0, (i) => update({ learning: { ...profile.learning, enabled: !!i } }), profile.learning.enabled ? "Optional teaching, independent of driving. This does not enable user-wide memory." : "Paused, not erased: saved paths, answers and evidence stay readable.");
	if (profile.learning.enabled) row(pairing, "Approach", "approach", ["Explain as we go", "Teach, practise and check"], profile.learning.approach === "checked" ? 1 : 0,
		(i) => update({ learning: { ...profile.learning, approach: i ? "checked" : "explain" } }), profile.learning.approach === "explain" ? "Relevant explanations; practice when requested, without mandatory understanding gates." : "Small teaching and practice steps with explicit checks; results are evidence, not mastery.");
	if (profile.driver === "user" || profile.learning.enabled) {
		const values: Profile["help"][] = ["hints", "examples", "solution"];
		row(pairing, "Help level", "help", ["Hints", "Examples", "Solution"], values.indexOf(profile.help), (i) => update({ help: values[i] }));
	}
	if (profile.driver === "model") row(pairing, "Model pauses", "pauses", ["After a small change", "After the task"], profile.pauses === "small" ? 0 : 1, (i) => update({ pauses: i ? "task" : "small" }));
	tests.add([...wrap(c.p.fg("dim", "These preferences apply only when code or tests are relevant to your request. Conceptual and non-code work needs neither."), Math.max(1, c.w - 2)).map((line) => ` ${line}`), ""]);
	const creates: Profile["create"][] = ["asked", "with", "tdd"], runs: Profile["run"][] = ["asked", "handback", "each"];
	row(tests, "Create tests", "create", ["Only when asked", "With changes", "Before implementation (TDD)"], creates.indexOf(profile.create), (i) => update({ create: creates[i] }));
	row(tests, "Run tests", "run", ["Only when asked", "Before task hand-back", "After each change"], runs.indexOf(effectiveRun(profile)), (i) => { if (profile.create !== "tdd") update({ run: runs[i] }); }, profile.create === "tdd" ? "Fixed by TDD; your saved choice returns when TDD is off." : undefined);
	return { pairing, tests };
}
export function setting(c: Ctx, sheet: Sheet, label: string, id: string, values: string[], chosen: number, set: (i: number) => void, note?: string, focused?: number) {
	const { p } = c, lead = c.w < 70 ? " " : ` ${p.fg("muted", label.padEnd(15))}`;
	if (c.w < 70) sheet.add([` ${p.fg("muted", label)}`]);
	let x = W(lead), line = lead;
	for (const [i, value] of values.entries()) {
		const on = focused === undefined ? isOn(c, `${id}:${i}`) : focused === i;
		const text = `${chosen === i ? p.fg("focus", "●") : p.fg("dim", "○")}${chip(c, value, on)}`;
		if (x > W(lead) && x + W(text) > c.w) { sheet.add([line]); line = " ".repeat(W(lead)); x = W(lead); }
		const width = Math.min(W(text), Math.max(1, c.w - x));
		sheet.place(`${id}:${i}`, sheet.lines.length, x, width, 1, () => set(i)); line += fitTo(text, width); x += width;
	}
	sheet.add([line, ...(note ? wrap(p.fg("dim", note), Math.max(1, c.w - W(lead) - 1)).map((line) => `${" ".repeat(W(lead) + 1)}${line}`) : []), ""]);
}
export function profileSummary(profile: Profile): string[] {
	return [profile.driver === "user" ? `You drive · ${profile.help}` : `Model drives · pauses after ${profile.pauses === "small" ? "a small change" : "the task"}`,
		`Learning: ${profile.learning.enabled ? approachLabel(profile.learning.approach) : "Off"}`, ...(!profile.learning.enabled ? [`Saved approach: ${approachLabel(profile.learning.approach)}`] : []), `Help level: ${profile.help}`, `Create tests: ${profile.create === "asked" ? "only when asked" : profile.create === "with" ? "with changes" : "before implementation (TDD)"}`,
		`Run tests: ${effectiveRun(profile) === "asked" ? "only when asked" : effectiveRun(profile) === "handback" ? "before task hand-back" : "after each change"}`];
}
