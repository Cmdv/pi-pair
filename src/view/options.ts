/** Numbered settings boxes; Pairing/Tests belong to the subject, permissions have their own explicit scope. */
import { profileSections, setting } from "./profile.ts";
import { subjectOf, isOn, type Ctx, type Nav } from "./state.ts";
import { wrap, safeText } from "./paint.ts";
import type { ConfigScope, PermissionOptions, PermissionRule } from "../permissions/config/store.ts";
import { Sheet, chips } from "./shared.ts";
import { showMemory } from "./memory.ts";

export const ruleLabel = (rule: PermissionRule) => `${rule.surface} · ${rule.pattern} · ${typeof rule.action === "string" ? rule.action : `deny: ${rule.action.reason ?? "configured rule"}`}${rule.grant?.startsWith("task:") ? ` · task ${rule.grant.slice(rule.grant.lastIndexOf(":") + 1)}` : ""}`;

export function optionsCard(c: Ctx, nav: Nav, width: number): Sheet {
	const modal = c.s.modal;
	if (modal?.kind !== "options") throw new Error("Options modal is not open.");
	const inner = { ...c, w: width - 2 };
	let body = optionsPage(inner, nav);
	modal.controls = body.rects.filter((rect) => rect.w > 0);
	let chosen = modal.controls.findIndex((rect) => rect.id === c.s.sel.options);
	if (chosen < 0 && modal.controls.length) {
		chosen = 0; c.s.sel.options = modal.controls[0].id;
		body = optionsPage(inner, nav); modal.controls = body.rects.filter((rect) => rect.w > 0);
	}
	modal.jumps = body.rects.filter((rect) => rect.w === 0 && rect.key);
	c.s.modalSel = Math.max(0, chosen);
	const sheet = new Sheet();
	sheet.add(c.p.box(body.lines, width, body.lines.length + 2, { title: ` ${c.p.bold(c.p.fg("accent", "Options"))} `, right: ` ${c.p.fg("dim", "esc closes")} `, tone: "accent" }));
	modal.controls.forEach((rect, i) => sheet.place(`opt:${i}`, rect.y + 1, rect.x + 1, rect.w, rect.h));
	return sheet;
}
function optionsPage(c: Ctx, nav: Nav): Sheet {
	const { p, w, shell, ctx, s } = c, sheet = new Sheet(), settings = shell.settings(ctx.cwd), ic = { ...c, w: w - 4 };
	sheet.add([""]);
	const { pairing, tests } = profileSections(ic, settings, (change) => nav.settings(change));
	const scope = subjectOf(c) ? "this subject's · chosen before its first work" : "defaults for new plans and work";
	optionBox(c, sheet, 1, "Pairing", scope, pairing, "who:0");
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
		...wrap(p.fg("dim", `More settings: edit ${safeText(config.path("global"))} · docs/permissions.md`), ic.w - 2).map((line) => ` ${line}`),
		...config.issues.flatMap((issue) => wrap(p.fg("warning", safeText(issue)), ic.w - 2).map((line) => ` ${line}`)), ""]);
	optionBox(c, sheet, 3, "Permissions", scopeName(permissionScope), permissions, "permission-scope:0");
	const memory = new Sheet();
	chips(ic, memory, ["Manage memory"], () => showMemory(c, nav), { noKeys: true, id: "memory" });
	memory.add([...wrap(p.fg("dim", "Optional user-wide observations, separate from lesson history. Inspect, correct, forget or transfer your data."), ic.w - 2).map((line) => ` ${line}`), ""]);
	optionBox(c, sheet, 4, "Learning memory", "User-wide", memory, "memory:Manage memory");
	chips(c, sheet, ["Close"], () => nav.close(), { keys: { Close: "esc" }, id: "options" });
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
/** A section of Options in a box: its number in the top edge (a key that jumps there), its scope on the right. */
function optionBox(c: Ctx, sheet: Sheet, n: number, title: string, scope: string, inner: Sheet, first: string) {
	const { p, s, w } = c, y = sheet.lines.length, on = inner.rects.some((r) => isOn(c, r.id)), lines = ["", ...inner.lines.slice(0, -1)];
	const num = p.active ? p.bold(p.fg("key", String(n))) : p.fg("dim", String(n));
	sheet.add(p.box(lines.map((l) => ` ${l}`), w - 1, lines.length + 2, { title: ` ${num} ${p.bold(p.fg("accent", title))} `, right: ` ${p.fg("dim", scope)} `, tone: on ? "focus" : "borderMuted" }).map((l) => ` ${l}`));
	sheet.take(inner, 3, y + 2, w - 4);
	sheet.rects.push({ id: `section:${n}`, x: 0, y, w: 0, h: 1, region: "page", key: String(n), act: () => { s.sel.options = first; s.scroll.modal = y + 1; } });
	sheet.add([""]);
}
