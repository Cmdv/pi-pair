/** Options uses the prototype's numbered boxes and choice rows. No permission switches pretend to work before commit B. */
import { effectiveRun, type Settings } from "../core/settings.ts";
import { subjectOf, isOn, type Ctx, type Nav } from "./state.ts";
import { W, wrap, fitTo } from "./paint.ts";
import { Sheet, chips, chip } from "./shared.ts";

export function optionsPage(c: Ctx, nav: Nav): Sheet {
	const { p, w, shell, ctx, s } = c, sheet = new Sheet(), settings = shell.settings(ctx.cwd), ic = { ...c, w: w - 4 };
	sheet.add([` ${p.grad("Options", "text", "accent")}`, ""]);
	if (s.style) { chips(c, sheet, ["Start with this style", "Back"], (label) => nav.work(label)); sheet.add([""]); }
	const pairing = new Sheet();
	setting(ic, pairing, "Who writes", "who", ["Model writes", "You write"], settings.driver === "user" ? 1 : 0,
		(i) => nav.settings({ driver: i === 0 ? "model" : "user" }), settings.driver === "user" ? "The model guides; the editor highlights the note you are on." : "The model edits; you review its changes as diffs.");
	const learning: Settings["learning"][] = ["off", "explain", "lesson", "deep"];
	setting(ic, pairing, "Learning", "learning", ["Off", "Explain", "Lesson", "Deep"], learning.indexOf(settings.learning), (i) => nav.settings({ learning: learning[i] }),
		settings.learning === "off" ? "No teaching." : settings.learning === "explain" ? "Concepts beside the work." : "Lesson paths and checks arrive in stage 4; explains concepts for now.");
	if (settings.driver === "user") {
		const helps: Settings["help"][] = ["hints", "examples", "solution"];
		setting(ic, pairing, "Help level", "help", ["Hints", "Examples", "Solution"], helps.indexOf(settings.help), (i) => nav.settings({ help: helps[i] }));
	} else setting(ic, pairing, "Model pauses", "pauses", ["After a small change", "After the task"], settings.pauses === "small" ? 0 : 1, (i) => nav.settings({ pauses: i === 0 ? "small" : "task" }));
	const scope = subjectOf(c) ? "this subject's · chosen before its first work" : "defaults for new plans and work";
	optionBox(c, sheet, 1, "Pairing", scope, pairing, "who:0");
	const tests = new Sheet(), creates: Settings["create"][] = ["asked", "with", "tdd"], runs: Settings["run"][] = ["asked", "handback", "each"];
	setting(ic, tests, "Create tests", "create", ["Only when asked", "With changes", "Before implementation (TDD)"], creates.indexOf(settings.create), (i) => nav.settings({ create: creates[i] }));
	setting(ic, tests, "Run tests", "run", ["Only when asked", "Before task hand-back", "After each change"], runs.indexOf(effectiveRun(settings)), (i) => settings.create === "tdd" ? nav.say("TDD runs tests after each change. Change Create tests first.") : nav.settings({ run: runs[i] }), settings.create === "tdd" ? "Fixed by TDD; your saved choice returns when TDD is off." : undefined);
	optionBox(c, sheet, 2, "Tests", subjectOf(c) ? "this subject's" : "defaults for new plans and work", tests, "create:0");
	return sheet;
}
function setting(c: Ctx, sheet: Sheet, label: string, id: string, values: string[], chosen: number, set: (i: number) => void, note?: string) {
	const { p } = c, lead = c.w < 70 ? " " : ` ${p.fg("muted", label.padEnd(15))}`;
	if (c.w < 70) sheet.add([` ${p.fg("muted", label)}`]);
	let x = W(lead), line = lead;
	for (const [i, value] of values.entries()) {
		const text = `${isOn(c, `${id}:${i}`) ? p.fg("accent", "▸") : " "}${chip(c, value, chosen === i)}`;
		if (x > W(lead) && x + W(text) > c.w) { sheet.add([line]); line = " ".repeat(W(lead)); x = W(lead); }
		const width = Math.min(W(text), Math.max(1, c.w - x));
		sheet.place(`${id}:${i}`, sheet.lines.length, x, width, 1, () => set(i)); line += fitTo(text, width); x += width;
	}
	sheet.add([line, ...(note ? wrap(p.fg("dim", note), Math.max(1, c.w - W(lead) - 1)).map((line) => `${" ".repeat(W(lead) + 1)}${line}`) : []), ""]);
}
/** A section of Options in a box: its number in the top edge (a key that jumps there), its scope on the right. */
function optionBox(c: Ctx, sheet: Sheet, n: number, title: string, scope: string, inner: Sheet, first: string) {
	const { p, s, w } = c, y = sheet.lines.length, on = inner.rects.some((r) => isOn(c, r.id)), lines = ["", ...inner.lines.slice(0, -1)];
	const num = p.active ? p.bold(p.fg("error", String(n))) : p.fg("dim", String(n));
	sheet.add(p.box(lines.map((l) => ` ${l}`), w - 1, lines.length + 2, { title: ` ${num} ${p.bold(p.fg("accent", title))} `, right: ` ${p.fg("dim", scope)} `, tone: on ? "accent" : "borderMuted" }).map((l) => ` ${l}`));
	sheet.take(inner, 3, y + 2, w - 4);
	sheet.rects.push({ id: `section:${n}`, x: 0, y, w: 0, h: 1, region: "page", key: String(n), act: () => { s.sel.options = first; s.scroll["options:main"] = y; } });
	sheet.add([""]);
}
