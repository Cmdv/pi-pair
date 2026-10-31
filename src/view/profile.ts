/** Pairing and test choices, shared by Options and the first-work modal. */
import { effectiveRun, type Settings } from "../core/settings.ts";
import { isOn, type Ctx } from "./state.ts";
import { W, wrap, fitTo } from "./paint.ts";
import { Sheet, chip } from "./shared.ts";

export function profileSections(c: Ctx, settings: Settings, update: (change: Partial<Settings>) => void, focused?: number, lesson = false): { pairing: Sheet; tests: Sheet } {
	const pairing = new Sheet(), tests = new Sheet();
	let index = 0;
	const row = (sheet: Sheet, label: string, id: string, values: string[], chosen: number, set: (i: number) => void, note?: string) => {
		setting(c, sheet, label, id, values, chosen, set, note, focused === undefined ? undefined : focused - index);
		index += values.length;
	};
	if (lesson) pairing.add([` ${c.p.fg("text", "You write · the model guides this lesson.")}`, ""]);
	else row(pairing, "Who writes", "who", ["Model writes", "You write"], settings.driver === "user" ? 1 : 0,
		(i) => update({ driver: i === 0 ? "model" : "user" }), settings.driver === "user" ? "The model guides; the editor highlights the note you are on." : "The model edits; you review its changes as diffs.");
	const learning: Settings["learning"][] = lesson ? ["lesson", "deep"] : ["off", "explain", "lesson", "deep"];
	row(pairing, "Learning", "learning", lesson ? ["Lesson", "Deep"] : ["Off", "Explain", "Lesson", "Deep"], learning.indexOf(settings.learning), (i) => update({ learning: learning[i] }),
		lesson ? "Lesson starts with a few questions; Deep probes foundations and checks each step. You write; checks wait for Next or Continue." : settings.learning === "off" ? "No teaching." : settings.learning === "explain" ? "Concepts beside the work." : "Open Learn for human-driven lessons with saved paths and checks; model driving does not run the journey.");
	if (settings.driver === "user") {
		const helps: Settings["help"][] = ["hints", "examples", "solution"];
		row(pairing, "Help level", "help", ["Hints", "Examples", "Solution"], helps.indexOf(settings.help), (i) => update({ help: helps[i] }));
	} else row(pairing, "Model pauses", "pauses", ["After a small change", "After the task"], settings.pauses === "small" ? 0 : 1, (i) => update({ pauses: i === 0 ? "small" : "task" }));
	const creates: Settings["create"][] = ["asked", "with", "tdd"], runs: Settings["run"][] = ["asked", "handback", "each"];
	row(tests, "Create tests", "create", ["Only when asked", "With changes", "Before implementation (TDD)"], creates.indexOf(settings.create), (i) => update({ create: creates[i] }));
	row(tests, "Run tests", "run", ["Only when asked", "Before task hand-back", "After each change"], runs.indexOf(effectiveRun(settings)), (i) => { if (settings.create !== "tdd") update({ run: runs[i] }); }, settings.create === "tdd" ? "Fixed by TDD; your saved choice returns when TDD is off." : undefined);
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
export function profileSummary(settings: Settings): string[] {
	return [settings.driver === "user" ? `You write · ${settings.help}` : `Model writes · pauses after ${settings.pauses === "small" ? "a small change" : "the task"}`,
		`Learning: ${settings.learning}`, `Create tests: ${settings.create === "asked" ? "only when asked" : settings.create === "with" ? "with changes" : "before implementation (TDD)"}`,
		`Run tests: ${effectiveRun(settings) === "asked" ? "only when asked" : effectiveRun(settings) === "handback" ? "before task hand-back" : "after each change"}`];
}
