/** Numbered settings boxes; Pairing/Tests belong to the subject, permissions have their own explicit scope. */
import { effectiveRun, type Settings } from "../core/settings.ts";
import { subjectOf, isOn, type Ctx, type Nav } from "./state.ts";
import { W, wrap, fitTo, safeText } from "./paint.ts";
import { ruleLabel } from "./modal.ts";
import type { ConfigScope, PermissionOptions } from "../permissions/config/store.ts";
import { Sheet, chips, chip } from "./shared.ts";

export function optionsPage(c: Ctx, nav: Nav): Sheet {
	const { p, w, shell, ctx, s } = c, sheet = new Sheet(), settings = shell.settings(ctx.cwd), ic = { ...c, w: w - 4 };
	sheet.add([` ${p.grad("Options", "text", "accent")}`, ""]);
	if (c.permissions.compatibility) sheet.add([...safeText(c.permissions.compatibility).split("\n").flatMap((line) => wrap(p.fg("warning", line), w - 2).map((text) => ` ${text}`)), ""]);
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
	setting(ic, tests, "Run tests", "run", ["Only when asked", "Before task hand-back", "After each change"], runs.indexOf(effectiveRun(settings)), (i) => { if (settings.create !== "tdd") nav.settings({ run: runs[i] }); }, settings.create === "tdd" ? "Fixed by TDD; your saved choice returns when TDD is off." : undefined);
	optionBox(c, sheet, 2, "Tests", subjectOf(c) ? "this subject's" : "defaults for new plans and work", tests, "create:0");
	const config = c.permissions.config(ctx), scopes: ConfigScope[] = ["session", ...(config.trusted ? ["project" as const] : []), "global"];
	const permissionScope = s.permissionScope && scopes.includes(s.permissionScope) ? s.permissionScope : config.trusted ? "project" : "session";
	const policy = config.optionsFor(permissionScope), permissions = new Sheet();
	setting(ic, permissions, "Save to", "permission-scope", scopes.map(scopeName), scopes.indexOf(permissionScope), (i) => { s.permissionScope = scopes[i]; });
	const update = (change: Partial<PermissionOptions>) => config.setOptions(permissionScope, change);
	setting(ic, permissions, "Asks appear", "placement", ["Over the page", "In the prompt's place"], policy.askPlacement === "overlay" ? 0 : 1, (i) => update({ askPlacement: i ? "prompt" : "overlay" }), "Pi's prompt place is always used when Pair is closed.");
	setting(ic, permissions, "Edit diffs", "review-edits", ["Review first", "Follow rules"], policy.reviewEdits ? 0 : 1, (i) => update({ reviewEdits: i === 0 }));
	const yolos: PermissionOptions["yolo"][] = ["off", "on", "diffs"];
	setting(ic, permissions, "Yolo", "yolo", ["Off", "On", "On, with diffs"], yolos.indexOf(policy.yolo), (i) => update({ yolo: yolos[i] }), "On skips asks, not explicit denies. With diffs, only edits/writes ask.");
	chips(ic, permissions, ["Rules", "Add rule"], (label) => label === "Rules" ? showRules(c, nav, permissionScope) : addRule(c, nav, permissionScope), { noKeys: true });
	const current = config.options;
	permissions.add(["", ...wrap(p.fg("dim", `Active now: ${current.askPlacement === "overlay" ? "over page" : "prompt"} · ${current.reviewEdits ? "review edits" : "edits follow rules"} · yolo ${current.yolo}. Global → trusted directory → session.`), ic.w - 2).map((line) => ` ${line}`),
		...wrap(p.fg("dim", permissionScope === "session" ? "These changes disappear when this Pi session closes." : safeText(config.path(permissionScope))), ic.w - 2).map((line) => ` ${line}`),
		...config.issues.flatMap((issue) => wrap(p.fg("warning", safeText(issue)), ic.w - 2).map((line) => ` ${line}`)), ""]);
	optionBox(c, sheet, 3, "Permissions", scopeName(permissionScope), permissions, "permission-scope:0");
	return sheet;
}
const scopeName = (scope: ConfigScope) => scope === "project" ? "This directory" : scope === "global" ? "Global" : "This session";
function showRules(c: Ctx, nav: Nav, scope: ConfigScope) {
	const items = c.permissions.listRules(c.ctx, scope);
	nav.modal({ kind: "rules", title: `Permissions · ${scopeName(scope)} · ${items.length} saved rules`, items, filter: { query: "", typing: false }, top: 0, rows: 0,
		done: (rule) => nav.modal({ kind: "choice", title: "Permission rule", text: `${scopeName(scope)}\n${ruleLabel(rule)}`,
			options: [["Remove rule", () => { c.permissions.removeRule(c.ctx, rule); showRules(c, nav, scope); }], ["Back", () => showRules(c, nav, scope)]] }) });
}
async function addRule(c: Ctx, nav: Nav, scope: ConfigScope) {
	const surface = await c.permissions.readInput(c.ctx, `Permission rule · ${scopeName(scope)} · tool/surface (e.g. bash, path_read)`);
	if (!surface?.trim()) return;
	const pattern = await c.permissions.readInput(c.ctx, "Permission rule · pattern (* is a wildcard)");
	if (!pattern?.trim()) return;
	nav.modal({ kind: "choice", title: "Save permission rule", text: `${scopeName(scope)}\n${surface} · ${pattern}\nAn explicit policy makes unspecified surfaces ask.`,
		options: (["allow", "ask", "deny"] as const).map((action) => [action, () => { c.permissions.config(c.ctx).saveRule(scope, surface.trim(), pattern, action); showRules(c, nav, scope); }]) });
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
