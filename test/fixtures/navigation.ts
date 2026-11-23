/** Fresh canonical collections, including siblings sharing task 1 but never local state. */
import { randomUUID } from "node:crypto";
import type { TestContext } from "node:test";
import { defaultProfile, type Profile } from "../../src/core/work/profile.ts";
import { entries } from "../../src/app/workspace.ts";
import { scope, richEvidence } from "../workspace-fixtures.ts";
import { harness, KEY } from "./shell.ts";
export { KEY, until, call } from "./shell.ts";
export const profile = (enabled: boolean, approach: Profile["learning"]["approach"] = "explain", driver: Profile["driver"] = "model"): Profile => ({ ...defaultProfile(), driver, learning: { enabled, approach }, help: "examples" });
export async function navigation(t: TestContext) {
	const h = await harness(t);
	const records = await h.edit(async (s) => {
		const state = () => s.inspect()!;
		await s.editPlan({ planId: h.planId, revision: state().plans[h.planId].revision }, { title: "Shimmer plugin" });
		await s.updateWork({ workId: h.workId, revision: state().works[h.workId].revision }, { title: "Sketch alpha", profile: profile(false) });
		const make = async (title: string, settings: Profile, linked = false) => (await s.createWork({ title, profile: settings, ...(linked ? { plan: { planId: h.planId, revision: state().plans[h.planId].revision } } : {}) })).value;
		let beta = await make("Sketch beta", profile(true, "explain", "user"), true);
		beta = (await s.selectTask({ workId: beta.id, revision: beta.revision }, { planId: h.planId, revision: state().plans[h.planId].revision }, "1")).value;
		await s.saveLocal(scope(s, beta.id), { history: [{ id: randomUUID(), workId: beta.id, contextId: beta.selectedContextId, time: 1, who: "You", channel: "work", kind: "message", text: "Beta's independently saved draft discussion." }], sessionProvenance: [{ sessionId: "opaque-beta-native-session", contextId: beta.selectedContextId }] });
		await s.updateWork({ workId: beta.id, revision: state().works[beta.id].revision }, { status: "finished" });
		const solo = await make("Standalone 界", profile(true, "checked"));
		const study = await make("Study Work", profile(false, "checked", "user"));
		await s.saveLocal(scope(s, study.id), richEvidence(study));
		const finished = await make("Finished work", profile(false), true);
		await s.updateWork({ workId: finished.id, revision: finished.revision }, { status: "finished" });
		const otherPlan = (await s.createPlan({ title: "Unused plan", goal: "Independent canonical definitions" })).value;
		return { beta: beta.id, solo: solo.id, study: study.id, finished: finished.id, otherPlan: otherPlan.id };
	});
	const list = (_place: "plan" | "work") => { h.key(KEY.esc); h.key("h"); };
	const search = (text: string) => {
		h.key("f"); h.key(KEY.esc); h.key("f"); for (const ch of text) h.key(ch); h.key(KEY.enter); h.text();
		const target = entries(h.cwd).find((item) => item.title.toLowerCase().includes(text.toLowerCase()));
		if (target && !target.open) {
			h.click(target.kind === "work" ? "Works" : "Plans", true);
			h.key("f"); for (const ch of text) h.key(ch); h.key(KEY.enter); h.text();
		}
	};
	const entry = (id: string) => entries(h.cwd).find((item) => item.id === id)!;
	return { h, ...records, list, search, entry };
}
