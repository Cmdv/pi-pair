/** Options shows the current Work profile; permission and memory scopes remain independent. */
import { profileSections, dropdownSetting } from "./profile.ts";
import { isOn, showsItem, subjectOf, viewSnapshot, type Ctx, type Nav, type State } from "../../shell/state.ts";
import { snapshot } from "../../../app/workspace/queries.ts";
import { modalBox } from "../../components/modal-frame.ts";
import { moveRows } from "../../shell/navigation.ts";
import { wrap, safeText, W } from "../../theme/paint.ts";
import type { ConfigScope, PermissionOptions, PermissionRule } from "../../../permissions/config/store.ts";
import { Sheet, chips } from "../../components/sheet.ts";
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
	const control = modal.controls[chosen];
	if (control) (modal.rowSel ??= {})[control.row ?? control.id] = control.id;
	const work = optionsWork(c), title = work ? `Options · ${work.title}` : "Options";
	const sheet = modalBox(c.p, body, width, { title: ` ${c.p.bold(c.p.fg("pageHeading", safeText(title)))} `, right: ` ${c.p.fg("dim", "k keys · esc cancels")} ` });
	sheet.rects = modal.controls.map((rect, i) => ({ ...rect, id: `opt:${i}`, x: rect.x + 1 }));
	return sheet;
}
/** Up/Down visit logical rows; Left/Right stay within that row, including wrapped choices. */
export function moveOptions(s: State, dir: "up" | "down" | "left" | "right") {
	const modal = s.modal;
	if (modal?.kind !== "options" || !modal.controls.length) return;
	const next = moveRows(modal.controls, s.sel.options, dir, modal.rowSel ??= {}); if (!next) return;
	s.sel.options = next.id; s.modalSel = modal.controls.indexOf(next); s.reveal = true;
}
function optionsPage(c: Ctx, nav: Nav): Sheet {
	const { p, w, shell, ctx, s } = c, sheet = new Sheet(), ic = { ...c, w: w - 4 }, modal = s.modal;
	if (modal?.kind !== "options") throw new Error("Choose Options first.");
	const work = optionsWork(c);
	const profileBox = new Sheet(); sheet.add([""]);
	if (work) {
		const target = { kind: "work" as const, workId: work.id, revision: work.revision }, profile = work.profile;
		const { pairing, tests } = profileSections(ic, profile, (change) => nav.profile({ ...profile, ...change }, target), nav);
		profileBox.add(pairing.lines); profileBox.take(pairing, 0, 0, ic.w);
		const detail = `Work: ${work.title}${work.intent ? ` · Intent: ${work.intent}` : ""}`;
		profileBox.add(wrap(p.fg("muted", safeText(detail)), ic.w - 2).map((line) => ` ${line}`));
		for (const goal of work.learningGoals) profileBox.add(wrap(p.fg("muted", safeText(`${goal.origin === "suggested" ? "Suggested" : "Your objective"}: ${goal.text}`)), ic.w - 2).map((line) => ` ${line}`));
		chips(ic, profileBox, ["Edit intent and goals"], () => nav.editWork(), { keys: { "Edit intent and goals": "e" } }); profileBox.add([""]);
		const scope = "This Work";
		optionBox(c, sheet, 1, "Work profile", scope, profileBox, "who");
		optionBox(c, sheet, 2, "Tests (when relevant)", scope, tests, "create");
	} else {
		profileBox.add([` ${p.fg("muted", "No current Work. Choose a profile when you start a new Work.")}`, ""]);
		optionBox(c, sheet, 1, "Work profile", "No current Work", profileBox, "permission-scope");
	}
	const config = c.permissions.config(ctx), permissionScopes: ConfigScope[] = ["session", ...(config.trusted ? ["project" as const] : []), "global"];
	const permissionScope = s.permissionScope && permissionScopes.includes(s.permissionScope) ? s.permissionScope : config.trusted ? "project" : "session";
	const policy = config.optionsFor(permissionScope), permissions = new Sheet();
	dropdownSetting(ic, nav, permissions, "Save to", "permission-scope", permissionScopes.map(scopeName), permissionScopes.indexOf(permissionScope), (i) => { s.permissionScope = permissionScopes[i]; });
	const update = (change: Partial<PermissionOptions>) => config.setOptions(permissionScope, change);
	dropdownSetting(ic, nav, permissions, "Asks appear", "placement", ["Over the page", "In the prompt's place"], policy.askPlacement === "overlay" ? 0 : 1, (i) => update({ askPlacement: i ? "prompt" : "overlay" }));
	const edits: PermissionOptions["askEdits"][] = ["always", "rules", "never"];
	dropdownSetting(ic, nav, permissions, "Ask before edits", "ask-edits", ["Always", "Use my rules", "Never"], edits.indexOf(policy.askEdits), (i) => update({ askEdits: edits[i] }));
	dropdownSetting(ic, nav, permissions, "Ask before other tools", "ask-tools", ["Use my rules", "Never"], policy.askTools === "rules" ? 0 : 1, (i) => update({ askTools: i ? "never" : "rules" }));
	dropdownSetting(ic, nav, permissions, "Show diffs", "show-diffs", ["Before approving", "Not needed"], policy.showDiffs ? 0 : 1, (i) => update({ showDiffs: i === 0 }), undefined, policy.askEdits === "never" ? "Edits never ask." : undefined);
	chips(ic, permissions, ["Rules", "Add rule"], (label) => label === "Rules" ? showRules(c, nav, permissionScope) : addRule(c, nav, permissionScope), { keys: { Rules: "r", "Add rule": "a" } });
	chips(ic, permissions, ["Show files"], () => nav.modal({ kind: "choice", title: "Permission files", text: `Everywhere → trusted project → Until Pi closes\n${permissionScope === "session" ? "Temporary changes disappear when you switch or close Pi." : config.path(permissionScope)}\nEverywhere: ${config.path("global")}\ndocs/permissions.md${config.issues.length ? `\n${config.issues.join("\n")}` : ""}`, reading: true, options: [["Close", () => {}]] }), { id: "permission-files" });
	permissions.add([""]);
	optionBox(c, sheet, 3, "Permissions", scopeName(permissionScope), permissions, "permission-scope");
	const memory = new Sheet();
	memory.add([...wrap(p.fg("dim", "Optional observations available everywhere, separate from this Work's learning profile and evidence. Inspect, correct, forget or transfer your data."), ic.w - 2).map((line) => ` ${line}`), ""]);
	chips(ic, memory, ["Manage memory"], () => showMemory(c, nav), { keys: { "Manage memory": "m" }, id: "memory" }); memory.add([""]);
	optionBox(c, sheet, 4, "Learning memory", "Everywhere", memory, "memory:Manage memory");
	chips(c, sheet, ["Close"], () => nav.close(), { keys: { Close: "esc" }, id: "options", plain: true, focusable: true });
	return sheet;
}
function optionsWork(c: Ctx) {
	const selected = ["work", "learn", "tasks"].includes(c.s.place) && showsItem(c) ? subjectOf(c) : undefined;
	const state = selected?.kind === "work" ? viewSnapshot(c) : snapshot(c.ctx.cwd);
	return state?.works[selected?.kind === "work" ? selected.id : c.shell.subject ?? ""];
}
const scopeName = (scope: ConfigScope) => scope === "project" ? "This project" : scope === "global" ? "Everywhere" : "Until Pi closes";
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
	const heading = ` ${num} ${p.bold(p.fg("pageHeading", title))} `, context = ` ${p.fg("dim", scope)} `;
	sheet.add(p.box(lines.map((l) => ` ${l}`), w - 1, lines.length + 2, { title: heading, right: W(heading) + W(context) + 5 <= w - 1 ? context : undefined, tone: on ? "focus" : "pageBorder" }).map((l) => ` ${l}`));
	sheet.take(inner, 3, y + 2, w - 4);
	sheet.rects.push({ id: `section:${n}`, x: 0, y, w: 0, h: 1, region: "page", key: String(n), act: () => { s.sel.options = first; s.scroll.modal = y; delete s.scroll.modalChoice; } });
	sheet.add([""]);
}
