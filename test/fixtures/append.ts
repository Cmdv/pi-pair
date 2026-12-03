/** Fresh append subjects and the real underlying tool entry, without legacy records. */
import type { TestContext } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionToolContext, ToolDefinition, ToolCallEvent } from "@earendil-works/pi-coding-agent";
import { defaultProfile, type Profile } from "../../src/core/work/profile.ts";
import { WorkspaceStore } from "../../src/core/storage/workspace-store.ts";
import { Shell } from "../../src/app/session.ts";
import { Permissions } from "../../src/permissions/index.ts";
import { registerTools } from "../../src/integrations/pi/tools.ts";
import { planToken, workToken, richEvidence, scope, task } from "../workspace-fixtures.ts";
import { harness, call, KEY, until, textOf } from "./shell.ts";
export { call, KEY, until, textOf, planToken, workToken };
export const added = { name: "Third", text: "Add the requested outcome, preserving the current flow.", brief: "Done when: the new outcome works.\nStart from: a.txt and the existing flow.\nChecks: test the outcome.", research: "Reuse the saved flow." };
export const payload = () => ({ tasks: [structuredClone(added), { ...added, name: "Fourth", text: "A second complete outcome." }] });
export function deferred() { let resolve!: () => void; const promise = new Promise<void>((done) => { resolve = done; }); return { promise, resolve }; }
export function requestDraft(h: Awaited<ReturnType<typeof harness>>, name: string, description: string) {
	h.key(name); h.key(KEY.enter); h.key(description); h.key(KEY.enter); h.key(KEY.enter);
}
export async function prepare(storage: WorkspaceStore, planId: string, workId: string, driver: Profile["driver"], shared: boolean, closed: boolean) {
	let state = storage.inspect()!, work = state.works[workId];
	await storage.updateWork(workToken(work), { profile: { ...defaultProfile(), driver, learning: { enabled: true, approach: "checked" } } });
	await storage.saveLocal(scope(storage, workId), richEvidence(storage.inspect()!.works[workId]));
	if (shared) {
		state = storage.inspect()!;
		let sibling = (await storage.createWork({ title: "Finished sibling", plan: planToken(state.plans[planId]), profile: { ...defaultProfile(), driver: driver === "model" ? "user" : "model", learning: { enabled: true, approach: "explain" } } })).value;
		sibling = (await storage.selectTask(workToken(sibling), planToken(storage.inspect()!.plans[planId]), "2")).value;
		await storage.saveLocal(scope(storage, sibling.id), richEvidence(sibling));
		await storage.updateWork(workToken(storage.inspect()!.works[sibling.id]), { status: "finished" });
	}
	await storage.setWorkTaskDone(workToken(storage.inspect()!.works[workId]), "1", true);
	if (closed) await storage.setPlanClosed(planToken(storage.inspect()!.plans[planId]), true);
}
export async function liveAppend(t: TestContext, { driver = "model" as Profile["driver"], shared = true, closed = false, editor = false, bufferState = true } = {}) {
	const h = await harness(t, { editor, bufferState, selection: "2" });
	await h.edit((s) => prepare(s, h.planId, h.workId, driver, shared, closed));
	let confirmations = 0;
	const start = async (route: "plan" | "chat", script = [[call("append", "pair_add_tasks", payload())]]) => {
		h.state.script = script;
		if (route === "plan") { h.key("p"); h.click("New task", true); requestDraft(h, "Draft outcomes", "Add the two draft outcomes"); await h.turn(); }
		else await h.session.prompt("Add new tasks for the two finalized outcomes");
	};
	const begin = (route: "plan" | "chat", script?: Parameters<typeof start>[1]) => start(route, script);
	const confirm = async (accept = true) => { await until(() => h.text().includes("? questions"), "shared impact"); confirmations++; h.key("?"); const text = h.text().split("\n").map((line) => line.split("│")[2]?.trim()).filter(Boolean).join(" "); h.key(KEY.right); if (accept) h.key(KEY.down); h.key(KEY.enter); h.key(KEY.enter); return text; };
	return { h, begin, confirm, confirmations: () => confirmations };
}
export async function toolAppend(t: TestContext, { driver = "model" as Profile["driver"], shared = true, closed = false, zero = false, participating = false } = {}) {
	const root = mkdtempSync(join(tmpdir(), "pair-append-tool-")), f = { root, store: new WorkspaceStore(root) }; f.store.acquire();
	const plan = (await f.store.createPlan({ title: "Flow", goal: "Keep the original goal", tasks: [task("1"), task("2")] })).value;
	let work = (await f.store.createWork({ title: "Origin", plan: planToken(plan) })).value;
	work = (await f.store.selectTask(workToken(work), planToken(f.store.inspect()!.plans[plan.id]), "2")).value;
	await prepare(f.store, plan.id, work.id, driver, shared, closed);
	const tools = new Map<string, ToolDefinition<any, any, any>>(), pi = { registerTool: (tool: ToolDefinition<any, any, any>) => { tools.set(tool.name, tool); } } as unknown as ExtensionAPI;
	if (participating) await f.store.setParticipation(workToken(f.store.inspect()!.works[work.id]), work.selectedContextId, true);
	if (zero) for (const value of Object.values(f.store.inspect()!.works)) await f.store.deleteWork(workToken(value));
	const shell = new Shell(pi); shell.active = shell.on = true; shell.subject = zero ? plan.id : work.id;
	const permissions = new Permissions(pi, shell, `${f.root}/agent`); registerTools(pi, shell, permissions);
	t.after(async () => { permissions.reset(); await shell.dispose(); await f.store.release(); rmSync(f.root, { recursive: true, force: true }); });
	const notices: string[] = [], confirmations: { title: string; options: string[] }[] = [];
	let choice = 1;
	const ctx = { cwd: f.root, mode: "rpc", isIdle: () => true, hasUI: true, isProjectTrusted: () => true, sessionManager: { getSessionId: () => "append-tool" }, ui: { notify: (text: string) => { notices.push(text); }, select: async (title: string, options: string[]) => { confirmations.push({ title, options }); return options[choice]; } } } as unknown as ExtensionToolContext;
	const run = await shell.newRun(f.root, "An explicit finalized addition request", { key: "work", label: "Work", place: "work" }, "plan", { subject: shell.subject, step: "append" });
	const execute = async (input: unknown = payload(), id = "append", request = run) => {
		const event = { type: "tool_call", toolName: "pair_add_tasks", toolCallId: id, input } as ToolCallEvent;
		const refusal = await permissions.authorize(event, ctx, request); if (refusal) throw new Error(refusal.reason);
		try { return await tools.get("pair_add_tasks")!.execute(id, input, undefined, undefined, ctx); } finally { permissions.release(id); }
	};
	return { ...f, shell, ctx, run, execute, permissions, planId: plan.id, workId: work.id, notices, confirmations, deny: () => { choice = 0; } };
}
