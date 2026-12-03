/** The section rail is navigation, not a setting: browsing it never edits the displayed Work or policy. */
import { profileSections, dropdownSetting } from "./profile.ts";
import { type Ctx, type Nav, type State } from "../../shell/state.ts";
import { settingsWork } from "./context.ts";
import { modalBox } from "../../components/modal-frame.ts";
import { moveRows } from "../../shell/navigation.ts";
import { DIVIDER, fitTo, wrap, safeText } from "../../theme/paint.ts";
import type { ConfigScope, PermissionOptions, PermissionRule } from "../../../permissions/config/store.ts";
import { Sheet, chips, subhead } from "../../components/sheet.ts";
import { laneHeading, ruledHeading } from "../../components/workspace-layout.ts";
import { learningMemoryDescription } from "./memory.ts";

export const ruleLabel = (rule: PermissionRule) => `${rule.surface} · ${rule.pattern} · ${typeof rule.action === "string" ? rule.action : `deny: ${rule.action.reason ?? "configured rule"}`}${rule.grant?.startsWith("task:") ? ` · task ${rule.grant.slice(rule.grant.lastIndexOf(":") + 1)}` : ""}`;
const sections = [
	{ name: "Work profile", heading: "Pairing", first: "who" }, { name: "Tests", heading: "Tests (when relevant)", first: "create" },
	{ name: "Permissions", heading: "Permission prompts", first: "permission-scope" }, { name: "Learning memory", heading: "Learning memory", first: "settings:Close" },
];
const sectionId = (n: number) => `section:${n}`;
const inRail = (id?: string) => id?.startsWith("section:");
export function selectSection(s: State, n: number, edit = false) {
	const m = s.modal; if (m?.kind !== "settings" || !m.controls.some(r => r.id === sectionId(n))) return;
	m.section = n; s.sel.settings = edit ? sections[n - 1].first : sectionId(n);
	s.scroll.modal = 0; s.reveal = true;
}
export function moveSettings(s: State, dir: "up" | "down" | "left" | "right" | "tab" | "backtab") {
	const m = s.modal; if (m?.kind !== "settings") return;
	const id = s.sel.settings, rail = m.controls.filter(r => inRail(r.id)), editor = m.controls.filter(r => !inRail(r.id));
	const current = sectionId(m.section);
	if (dir === "tab" || dir === "backtab") {
		const stops = [current, ...editor.map(r => r.id)], i = stops.indexOf(id ?? current);
		s.sel.settings = stops[(i + stops.length + (dir === "tab" ? 1 : -1)) % stops.length];
	} else if (dir === "left") { s.sel.settings = current; }
	else if (inRail(id)) {
		if (dir === "right") s.sel.settings = editor[0]?.id ?? current;
		else { const i = rail.findIndex(r => r.id === current), next = rail[i + (dir === "down" ? 1 : -1)]; if (next) selectSection(s, Number(next.key)); }
	} else s.sel.settings = moveRows(editor, id, dir, m.rowSel ??= {})?.id;
	if (inRail(s.sel.settings)) s.scroll.modal = 0;
	s.reveal = true;
}
const scopeName = (scope: ConfigScope) => scope === "project" ? "This project" : scope === "global" ? "Everywhere" : "Until Pi closes";
export function settingsCard(c: Ctx, nav: Nav, width: number): Sheet {
	const { s, p } = c, m = s.modal;
	if (m?.kind !== "settings") throw new Error("Settings is not open.");
	const work = settingsWork(c), config = c.permissions.config(c.ctx), scopes: ConfigScope[] = ["session", ...(config.trusted ? ["project" as const] : []), "global"];
	const scope = s.permissionScope && scopes.includes(s.permissionScope) ? s.permissionScope : config.trusted ? "project" : "session";
	if (!work && m.section === 2) { m.section = 1; s.sel.settings = sectionId(1); }
	const scopeAt = (n: number) => n <= 2 ? work ? "This Work" : "No current Work" : n === 3 ? scopeName(scope) : "Everywhere";
	const inner = width - 2, split = inner >= 62, rw = split ? 21 : inner - 2, offset = split ? rw + 4 : 1;
	const form = { ...c, w: inner - offset - 1 }, rail = new Sheet(), body = new Sheet(), sec = sections[m.section - 1];
	const browsing = !!inRail(s.sel.settings), heading = ruledHeading(c, sec.heading, form.w, scopeAt(m.section), !browsing && s.sel.settings !== "settings:Close");
	const railHead = laneHeading(c, "Sections", rw, browsing), edge = p.fg("borderMuted", DIVIDER);
	for (const [i, item] of sections.entries()) {
		const n = i + 1; if (n === 2 && !work) continue;
		const current = n === m.section, mark = current && browsing ? p.fg("controlFocus", "▌") : " ";
		const label = p.fg(current ? "selection" : "text", current ? p.bold(item.name) : item.name), scopeText = p.fg("muted", scopeAt(n));
		const lines = split ? [`${mark}${current ? "▸" : " "} ${label}`, `   ${scopeText}`] : [`${mark}${current ? "▸" : " "} ${label}  ${scopeText}`];
		rail.add(lines.map(line => current ? p.chipFill(fitTo(line, rw), rw, false, true) : line), sectionId(n), () => selectSection(s, n));
		Object.assign(rail.rects.at(-1)!, { w: rw, current, key: String(n) }); if (split) rail.add([""]);
	}
	// Measure every section before choosing one, just as Help measures every article.
	const sectionEditor = (section: number, fullProfile = false) => {
		const editor = new Sheet();
		if (section <= 2 && work) {
			const profile = fullProfile ? { ...work.profile, learning: { ...work.profile.learning, enabled: true } } : work.profile;
			const target = { kind: "work" as const, workId: work.id, revision: work.revision };
			const parts = profileSections(form, profile, change => nav.profile({ ...profile, ...change }, target), nav), fields = section === 1 ? parts.pairing : parts.tests;
			editor.take(fields, 0, 0, form.w); editor.add(fields.lines);
			if (section === 1) {
				editor.add([subhead(c, "Goals", form.w), ""]);
				for (const line of [work.intent ? `Goal: ${work.intent}` : "No Work goal set.", ...work.learningGoals.map(g => `${g.origin === "suggested" ? "Suggested" : "Your learning goal"}: ${g.text}`)]) editor.add(wrap(p.fg("muted", safeText(line)), form.w - 2).map(l => ` ${l}`));
				chips(form, editor, ["Edit goals"], () => nav.editWork(), { keys: { "Edit goals": "e" } });
			} else editor.add(wrap(p.fg("muted", "These choices apply when the Work involves code or tests."), form.w));
		} else if (section === 1) editor.add(wrap(p.fg("muted", "No current Work. Choose a profile when you start a new Work."), form.w));
		else if (section === 3) {
			const policy = config.optionsFor(scope), update = (change: Partial<PermissionOptions>) => config.setOptions(scope, change);
			dropdownSetting(form, nav, editor, "Save to", "permission-scope", scopes.map(scopeName), scopes.indexOf(scope), i => { s.permissionScope = scopes[i]; });
			dropdownSetting(form, nav, editor, "Asks appear", "placement", ["Over the page", "In the prompt's place"], policy.askPlacement === "overlay" ? 0 : 1, i => update({ askPlacement: i ? "prompt" : "overlay" }));
			const edits: PermissionOptions["askEdits"][] = ["always", "rules", "never"];
			dropdownSetting(form, nav, editor, "Ask before edits", "ask-edits", ["Always", "Use my rules", "Never"], edits.indexOf(policy.askEdits), i => update({ askEdits: edits[i] }));
			dropdownSetting(form, nav, editor, "Ask before other tools", "ask-tools", ["Use my rules", "Never"], policy.askTools === "rules" ? 0 : 1, i => update({ askTools: i ? "never" : "rules" }));
			dropdownSetting(form, nav, editor, "Show diffs", "show-diffs", ["Before allowing", "Not needed"], policy.showDiffs ? 0 : 1, i => update({ showDiffs: i === 0 }), undefined, policy.askEdits === "never" ? "Edits never ask." : undefined);
			editor.add([subhead(c, "Rules and files", form.w), ""]);
			chips(form, editor, ["Tool rules", "Add rule", "Show files"], label => {
				if (label === "Tool rules") return showRules(c, nav, scope);
				if (label === "Add rule") return addRule(c, nav, scope);
				nav.modal({ kind: "choice", helpTopic: "dialog:permission-files", title: "Permission files", text: `Everywhere → trusted project → Until Pi closes\n${scope === "session" ? "Temporary changes disappear when you switch or close Pi." : config.path(scope)}\nEverywhere: ${config.path("global")}\ndocs/permissions.md${config.issues.length ? `\n${config.issues.join("\n")}` : ""}`, reading: true, options: [["Close", () => {}]] });
			}, { keys: { "Show files": "s" } });
		} else {
			for (const paragraph of learningMemoryDescription) editor.add([...wrap(p.fg("muted", paragraph), form.w), ""]);
		}
		return editor;
	};
	const editors = sections.map((_, i) => sectionEditor(i + 1)), editor = editors[m.section - 1];
	const editorRows = Math.max(sectionEditor(1, true).lines.length, ...editors.map(part => part.lines.length));
	if (split) {
		body.sticky = [` ${railHead} ${edge} ${heading}`, " ".repeat(rw + 2) + edge];
		// Reserve space, not fake content: shorter sections have no blank scroll tail.
		body.minBodyRows = Math.max(editorRows, rail.lines.length);
	} else {
		body.sticky = [` ${railHead}`]; body.take(rail, 1, 0, rw); body.add([...rail.lines.map(l => ` ${l}`), "", ` ${heading}`, ""]);
		body.minBodyRows = body.lines.length + editorRows;
	}
	body.take(editor, offset, body.lines.length, form.w); body.add(editor.lines.map(line => " ".repeat(offset) + line));
	body.fixed = new Sheet();
	chips({ ...c, w: inner }, body.fixed, ["Close"], () => nav.close(), { id: "settings" });
	const card = modalBox(p, body, width, { title: work ? `Settings · ${safeText(work.title)}` : "Settings", right: ` ${p.fg("dim", "esc closes")} ` });
	if (split) {
		card.rail = rail; card.railW = offset;
		rail.lines = Array.from({ length: body.minBodyRows }, (_, i) => ` ${fitTo(rail.lines[i] ?? "", rw)} ${edge} `);
		rail.rects.forEach(r => r.x++);
	}
	// One ordered list drives keyboard focus, mouse hits, and the floating dropdown's anchor.
	m.controls = [...(card.rail?.rects ?? []), ...card.rects, ...card.fixed!.rects];
	const numbered = (rects: typeof m.controls) => rects.map(r => ({ ...r, id: `opt:${m.controls.indexOf(r)}` }));
	if (card.rail) card.rail.rects = numbered(card.rail.rects);
	card.rects = numbered(card.rects); card.fixed!.rects = numbered(card.fixed!.rects);
	const at = m.controls.findIndex(r => r.id === s.sel.settings);
	if (at < 0) { s.sel.settings = sectionId(m.section); return settingsCard(c, nav, width); }
	s.modalSel = at; return card;
}
function showRules(c: Ctx, nav: Nav, scope: ConfigScope) {
	const items = c.permissions.listRules(c.ctx, scope);
	nav.modal({ kind: "rules", title: `Permissions · ${scopeName(scope)} · ${items.length} saved rules`, items, filter: { query: "", typing: false }, top: 0, rows: 0,
		done: (rule) => nav.modal({ kind: "choice", helpTopic: "dialog:permission-rule", title: "Permission rule", text: `${scopeName(scope)}\n${ruleLabel(rule)}`,
			options: [["Remove rule", () => { c.permissions.removeRule(c.ctx, rule); showRules(c, nav, scope); }], ["Back", () => showRules(c, nav, scope)]] }) });
}
async function addRule(c: Ctx, nav: Nav, scope: ConfigScope) {
	const surface = await c.permissions.readInput(c.ctx, `Permission rule · ${scopeName(scope)} · tool/surface (e.g. bash, path_read)`);
	if (!surface?.trim()) return;
	const pattern = await c.permissions.readInput(c.ctx, "Permission rule · pattern (* is a wildcard)");
	if (!pattern?.trim()) return;
	nav.modal({ kind: "choice", helpTopic: "dialog:permission-save", title: "Save permission rule", text: `${scopeName(scope)}\n${surface} · ${pattern}\nAn explicit policy makes unspecified surfaces ask.`,
		options: (["allow", "ask", "deny"] as const).map((action) => [action, () => { c.permissions.config(c.ctx).saveRule(scope, surface.trim(), pattern, action); showRules(c, nav, scope); }]) });
}
