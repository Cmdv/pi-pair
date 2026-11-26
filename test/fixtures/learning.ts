/** Fresh Work fixtures; the existing Pi harness remains the only runtime oracle. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { appendHistory } from "../../src/core/work/history.ts";
import { sha256 } from "../../src/core/files/hash.ts";
import { currentStep, journeyFor, planPath, questionStep, teachStep, type StepDraft } from "../../src/core/learning/lesson.ts";
import { linkCode } from "../../src/core/learning/code.ts";
import { LearningMemory } from "../../src/core/memory/memory.ts";
import { addCard, codeChunk } from "../../src/core/work/cards.ts";
import { defaultProfile, type Profile } from "../../src/core/work/profile.ts";
import * as store from "../../src/app/workspace.ts";
import { scope } from "../workspace-fixtures.ts";
import { call, harness, KEY, until } from "./shell.ts";
import { actionLabel } from "../../src/view/components/action-labels.ts";
export { call, KEY, until };
export type Harness = Awaited<ReturnType<typeof harness>>;
export const deferred = () => { let resolve!: () => void; const promise = new Promise<void>((done) => { resolve = done; }); return { promise, resolve }; };
export const draft = { text: "After x = y, which binding changes?", correct: 1, options: [
	{ text: "Both values change", feedback: "KEY_WRONG: assignment does not mutate the old value." },
	{ text: "Only x changes", feedback: "KEY_RIGHT: the left-hand binding changes, not y or the old value." },
	{ text: "Only y changes", feedback: "KEY_OTHER: y is read, not reassigned." },
] };
export function privateMemory(t: TestContext) {
	const home = realpathSync(mkdtempSync(join(tmpdir(), "pair-learning-home-"))), keys = ["HOME", "USERPROFILE", "LOCALAPPDATA", "XDG_DATA_HOME"], old = keys.map((key) => process.env[key]);
	Object.assign(process.env, { HOME: home, USERPROFILE: home, LOCALAPPDATA: join(home, "AppData", "Local"), XDG_DATA_HOME: join(home, ".local", "share") });
	t.after(() => { keys.forEach((key, i) => { if (old[i] === undefined) delete process.env[key]; else process.env[key] = old[i]; }); rmSync(home, { recursive: true, force: true }); });
	return { home, get memory() { return new LearningMemory(); } };
}
export async function learning(t: TestContext, options: { driver?: Profile["driver"]; approach?: Profile["learning"]["approach"]; linked?: boolean; outline?: boolean; editor?: boolean; bufferState?: boolean; memory?: boolean } = {}) {
	const env = privateMemory(t);
	const h = await harness(t, { seed: options.outline ? false : options.linked !== false, editor: options.editor, bufferState: options.bufferState });
	if (options.memory !== undefined) await env.memory.setEnabled(env.memory.snapshot(), options.memory);
	const profile: Profile = { ...defaultProfile(), driver: options.driver ?? "user", learning: { enabled: true, approach: options.approach ?? "checked" } };
	let id = h.workId;
	if (!id) { id = (await store.createWork(h.cwd, "Bindings", { intent: "Distinguish assignment and mutation", profile })).id; await open(h, id); }
	else { await h.edit((s) => s.updateWork({ workId: id, revision: h.record().revision }, { profile, intent: "Distinguish assignment and mutation" })); h.click("1  First"); }
	if (options.outline || options.linked === false) {
		await h.edit(async (s) => {
			await s.draftRoute(id, { basis: "Use a Work-local task for the same learning flow", goals: ["Distinguish assignment and mutation"], targets: [], tasks: [{ taskId: "1", name: "Explore bindings", text: "Explain and apply the binding distinction.", focus: "learn", targets: [] }] });
			await s.settleRoute({ workId: id, revision: s.inspect()!.works[id].revision }, { status: "accepted", focus: { "1": "learn" } });
			await s.selectTask({ workId: id, revision: s.inspect()!.works[id].revision }, undefined, "1");
		});
		// Fixture preparation changed the selected context; explicitly reopen it before interaction.
		await open(h, id);
	}
	const work = () => store.loadWork(h.cwd, id), record = () => store.workRecord(h.cwd, id), task = work().selection;
	const path = () => journeyFor(work(), task), step = () => currentStep(path())!;
	const save = async (edit: (work: store.WorkView) => store.WorkView, attribution?: store.CodeAttribution) => {
		const before = work(), next = edit(before); await h.edit((s) => s.saveLocal(scope(s, id), store.localDelta(before, next, attribution))); return work();
	};
	const reason = async (text = "Assignment rebinds a name, rather than mutating its previous value.") => {
		const historyId = randomUUID(); await save((w) => appendHistory(w, { id: historyId, task, time: 1, channel: "learn", kind: "message", who: "You", text }) as store.WorkView); return historyId;
	};
	// Learning opens the path's current step on a card; > moves through its cards to the one that needs the user.
	const go = (...labels: string[]) => { for (const original of labels) { const label = actionLabel(original); if (h.text().includes(label)) h.click(label, true); } h.draw(); };
	const to = (here: (text: string) => boolean) => { for (let i = 0; i < 8 && !here(h.text()) && /> Next card/.test(h.text()); i++) h.key(">"); h.draw(); };
	// A finished step has no Next step: Esc returns to the steps, where Open step opens the current one.
	const answer = () => { if (!/Next step|Show step|Choose answer/.test(h.text())) h.key(KEY.esc); go("Next step", "Open step"); to((text) => /Choose answer/.test(text)); };
	const code = () => { go("Open step"); to((text) => /Write and save the code|Not yet\. Change|Check passed|Checking your saved/.test(text)); };
	return { ...env, h, id, task, profile, work, record, path, step, save, reason, answer, code, go };
}
export type Learning = Awaited<ReturnType<typeof learning>>;
export async function open(h: Harness, id: string) { await h.command(`/pair:start --session ${JSON.stringify({ id })}`); h.key(KEY.focus); h.key("w"); const task = store.loadWork(h.cwd, id).selection;
	if (task) { const definition = store.presentationTasks(store.snapshot(h.cwd)!, id).tasks.find((item) => item.id === task); if (definition) h.click(`${task}  ${definition.name}`); }
}
export async function prepare(e: Learning, expectation: StepDraft["expectation"] = "answer", question = true, start?: Record<string, string | null>) {
	const evidence = await e.reason();
	await e.save((w) => planPath(w, e.task, 0, "Apply the actual binding distinction", [evidence], [{ title: "Predict assignment", expectation }, { title: "Explain the repair", expectation: "answer" }]) as store.WorkView);
	await e.save((w) => teachStep(w, e.task, 1, e.step().id, [{ title: "Assignment rebinds", body: "Assignment changes the left-hand binding. Predict the result and explain why." }]) as store.WorkView);
	if (expectation === "answer" && question) await e.save((w) => questionStep(w, e.task, 2, e.step().id, draft) as store.WorkView);
	if (expectation === "code") {
		const id = randomUUID(), at = { path: "a.txt", start_line: 1, end_line: 1 }, bytes = Buffer.from(e.h.read("a.txt"));
		await e.save((w) => appendHistory({ ...w, cards: addCard(w.cards, { id, task: e.task, kind: "guidance", ...at, text: "Apply the distinction and handle the edge case.", files: [at.path], baselines: { [at.path]: sha256(bytes) }, code: codeChunk(at, bytes, sha256(bytes)) }).cards }, { id: randomUUID(), time: 2, task: e.task, step: e.step().id, channel: "learn", kind: "card", who: "Model", workCard: id, text: "Apply the distinction and handle the edge case." }) as store.WorkView);
		await e.save((w) => linkCode(w, e.task, 2, e.step().id, id, ["Changes one binding and keeps the other."], start) as store.WorkView);
	}
}
export async function submit(e: Learning, correct = true) {
	const id = e.step().id, check = e.step().check!, option = check.options.find((option) => (option.id === check.correct) === correct)!;
	const saved = () => e.path()!.steps.find((step) => step.id === id)!.check!;
	e.answer(); e.h.click(option.text); await until(() => !!saved().attempt, "saved answer"); await e.h.turn();
	return saved();
}
/** An assessment ends its request; a companion call keeps the loop going so a test can hold the check between its result and settlement. */
export const held = (passed = true) => [...assess(passed), call("hold", "read", { path: "a.txt" })];
export const assess = (passed = true, id = "assess") => [call(id, "pair_lesson", { action: "assess", passed, feedback: passed ? "The saved artifact applies the distinction." : "Repair the edge case before continuing." })];
export async function choose(h: Harness, index: number) { await until(() => h.text().includes("? questions"), "review prompt"); h.key("?"); h.key(KEY.right); for (let i = 0; i < index; i++) h.key(KEY.down); h.key(KEY.enter); h.key(KEY.enter); }
export async function sibling(e: Learning, driver: Profile["driver"] = "model") {
	return e.h.edit(async (s) => {
		const plan = e.record().planId ? s.inspect()!.plans[e.record().planId!] : undefined;
		let b = (await s.createWork({ title: "Delivery B", ...(plan ? { plan: { planId: plan.id, revision: plan.revision } } : {}), profile: { ...e.profile, driver } })).value;
		if (!plan) {
			await s.draftRoute(b.id, { basis: "An independent Work owns independent learning", goals: ["Distinguish bindings"], targets: [], tasks: e.record().outline!.map((task) => ({ taskId: task.id, name: task.name, text: task.text, focus: "learn", targets: [] })) });
			b = (await s.settleRoute({ workId: b.id, revision: s.inspect()!.works[b.id].revision }, { status: "accepted", focus: Object.fromEntries(e.record().outline!.map((task) => [task.id, "learn"])) })).value;
		}
		return (await s.selectTask({ workId: b.id, revision: b.revision }, plan ? { planId: plan.id, revision: s.inspect()!.plans[plan.id].revision } : undefined, e.task!)).value;
	});
}
