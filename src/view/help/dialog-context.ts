/** Read-only dialog facts. No editor text, private observations, rule patterns or callbacks reach articles. */
import type { ConfigScope, PermissionOptions } from "../../permissions/config/store.ts";
import { settingsWork } from "../pages/settings/context.ts";
import type { Ctx, Modal } from "../shell/state.ts";
import type { HelpContext } from "./content.ts";

export type DialogFacts = {
	readonly kind: Modal["kind"];
	readonly settingsSection?: number;
	readonly profileSource?: "saved" | "draft" | "unavailable";
	readonly foreignProfile?: boolean;
	readonly selection?: "single" | "multiple" | "reading";
	readonly review?: { readonly reader: boolean; readonly overview: boolean; readonly files: number };
	readonly permissions?: { readonly scope: ConfigScope; readonly trusted: boolean; readonly options: Readonly<PermissionOptions>; readonly rules: number; readonly issues: boolean };
};
type Context = Pick<Ctx, "s" | "ctx" | "shell"> & Partial<Pick<Ctx, "permissions">>;
export function dialogContext(c: Context, dialog: Modal | undefined): Pick<HelpContext, "dialog" | "setup" | "profile"> {
	if (!dialog) return {};
	const facts: DialogFacts = { kind: dialog.kind,
		...(dialog.kind === "choice" ? { selection: dialog.reading ? "reading" : dialog.choices ? "multiple" : "single" } : {}),
		...(dialog.kind === "review" ? { review: { reader: dialog.reader, overview: dialog.overview, files: dialog.files.length } } : {}) };
	let profile: HelpContext["profile"], setup: HelpContext["setup"];
	if (dialog.kind === "settings") {
		const work = settingsWork(c); profile = work?.profile;
		Object.assign(facts, { settingsSection: dialog.section, profileSource: work ? "saved" : "unavailable", foreignProfile: !!c.s.previewProject });
	} else if (dialog.kind === "work-setup") {
		profile = dialog.profile;
		setup = { step: dialog.step, editing: dialog.editing, mode: dialog.mode, hasPlan: !!dialog.plan, hasGoal: !!dialog.intent?.getExpandedText().trim(),
			...(dialog.plans ? { plansAvailable: !!dialog.plans.length } : {}) };
		Object.assign(facts, { profileSource: "draft", settingsSection: dialog.section ?? 1 });
	}
	const settings = dialog.kind === "settings" ? dialog : c.s.modal?.returnSettings;
	if ((settings?.section === 3 || dialog.kind === "rules") && c.permissions) {
		const config = c.permissions.config(c.ctx), trusted = config.trusted;
		const scope = c.s.permissionScope && (c.s.permissionScope !== "project" || trusted) ? c.s.permissionScope : trusted ? "project" : "session";
		Object.assign(facts, { permissions: { scope, trusted, options: { ...config.optionsFor(scope) }, rules: config.rules(scope).length, issues: !!config.issues.length } });
	}
	return { dialog: facts, ...(profile ? { profile: structuredClone(profile) } : {}), ...(setup ? { setup } : {}) };
}
