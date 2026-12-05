import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { publishSqliteWorkspace } from "../src/core/storage/sqlite/publish.ts";
import { publishGlobalWorkspace } from "../src/core/storage/global/publish.ts";
import { listGlobalProjects } from "../src/core/storage/global/catalog.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { taskHash, type Task } from "../src/core/plans/plan.ts";
import { codeFeedback } from "../src/core/learning/code.ts";
import { feedbackFor } from "../src/core/learning/lesson.ts";
import { sha256 } from "../src/core/files/hash.ts";
import { contextPath, fingerprint, localEvidence, type PlanRecord, type WorkRecord, type ScopedHistory, type ScopedCard, type ScopedJourney } from "../src/core/storage/model.ts";
import { WorkspaceStore, type LocalDelta, type StoreOptions, type LocalToken } from "../src/core/storage/workspace-store.ts";

export const planToken = (plan: PlanRecord) => ({ planId: plan.id, revision: plan.revision });
export const workToken = (work: WorkRecord) => ({ workId: work.id, revision: work.revision });
export function fixture(t: TestContext, options: StoreOptions = {}) {
	const root = mkdtempSync(join(tmpdir(), "pair-workspace-")), store = new WorkspaceStore(root, options);
	t.after(async () => { try { await store.release(); } finally { rmSync(root, { recursive: true, force: true }); } });
	return { root, store };
}
/** Load the shape of a previously saved standalone Work into a test database.
 * Current Work creation deliberately has no outline-authoring operation. */
export function seedOutline(store: WorkspaceStore, id: string, outline: NonNullable<WorkRecord["outline"]>): WorkRecord {
	const before = store.inspect()!, state = structuredClone(before), work = state.works[id];
	if (work.planId || work.outline) throw new Error("Expected a fresh standalone fixture Work.");
	work.outline = outline; work.revision++; state.revision++;
	const db = new DatabaseSync(store.stateFile);
	try {
		db.exec("PRAGMA foreign_keys=ON; BEGIN IMMEDIATE");
		if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='projects'").get()) {
			const project = listGlobalProjects(db).find(p => p.root === store.root);
			if (!project) throw new Error("Missing fixture project.");
			publishGlobalWorkspace(db, project.id, project, before, state);
		} else publishSqliteWorkspace(db, before, state);
		db.exec("COMMIT"); return work;
	} finally { db.close(); }
}
export function task(id = "1"): Task {
	const value: Task = { id, name: "Keep approval", text: "First paragraph.\n\nSecond paragraph.", questions: [{ id: "Q1", q: "Which source?", options: ["saved"], answer: "saved" }], research: "Use saved source.", brief: "Done when: stored. Start from: here. Checks: reload.", fresh: [1] };
	return { ...value, approved: taskHash(value) };
}
export async function linked(store: WorkspaceStore) {
	store.acquire();
	const plan = (await store.createPlan({ title: "Canonical", goal: "One task collection", tasks: [task()] })).value;
	const first = (await store.createWork({ title: "First", plan: planToken(plan) })).value;
	const currentPlan = store.inspect()!.plans[plan.id];
	const second = (await store.createWork({ title: "Second", plan: planToken(currentPlan) })).value;
	return { plan: store.inspect()!.plans[plan.id], first, second };
}
export function scope(store: WorkspaceStore, workId: string): LocalToken {
	const state = store.inspect()!, work = state.works[workId], context = work.contexts[work.selectedContextId], path = contextPath(context);
	return { workId, authorityEpoch: work.authorityEpoch, contextId: context.id,
		...(context.binding.kind === "plan-task" ? { plan: planToken(state.plans[context.binding.planId]) } : {}),
		...(path ? { path: { id: path.id, revision: path.revision } } : {}),
	};
}
export function richEvidence(work: WorkRecord): LocalDelta {
	const workId = work.id, contextId = work.selectedContextId, pathId = randomUUID(), cardId = randomUUID(), questionId = randomUUID(), codeId = randomUUID();
	const owner = { workId, contextId }, questionScope = { ...owner, pathId, step: "predict", check: questionId }, codeScope = { ...owner, pathId, step: "apply", check: codeId };
	const reasoning: ScopedHistory = { ...owner, id: randomUUID(), time: 1, channel: "learn", who: "You", kind: "message", text: "A revision guards the value read before the wait." };
	const basis = localEvidence({ ...owner, historyId: reasoning.id, kind: "reasoning", outcome: "demonstrated" });
	const check = { id: questionId, text: "Which write is stale?", options: [{ id: "old", text: "The captured revision", feedback: "It changed while waiting." }, { id: "new", text: "The current revision", feedback: "It is not the captured operation." }], correct: "old", attempt: { choice: "new", correct: false }, continued: true as const };
	const source = "const revision = 1;", hash = sha256(source);
	const note: ScopedCard = { ...owner, id: cardId, pathId, step: "apply", kind: "guidance", path: "src/example.ts", start_line: 1, end_line: 1, text: "Compare the captured revision.", code: { path: "src/example.ts", start_line: 1, end_line: 1, text: source }, baselines: { "src/example.ts": hash } };
	const attempt = { id: codeId, guidance: fingerprint(note), snapshot: { "src/example.ts": { text: source, digest: hash } }, state: "passed" as const, result: { passed: true, feedback: "The captured revision is checked." } };
	const path: ScopedJourney = { ...owner, id: pathId, approach: "checked", revision: 1, basis: "A genuine initial explanation.", evidence: [basis.id], position: 2,
		steps: [{ id: "predict", title: "Predict", expectation: "answer", cards: [{ id: "predict-note", title: "Stale writes", body: "Consider a stale write." }], check }, { id: "apply", title: "Apply", expectation: "code", cards: [{ id: "apply-note", title: "Revisions", body: "Compare the saved revision." }], code: { card: cardId, attempts: [attempt], continued: true } }] };
	const questionHistory: ScopedHistory[] = [
		{ ...questionScope, id: `${questionId}:question`, time: 2, channel: "learn", kind: "question", who: "Model", text: `${check.text}\n${check.options.map((option) => `- ${option.text}`).join("\n")}` },
		{ ...questionScope, id: `${questionId}:answer`, time: 3, channel: "learn", kind: "answer", who: "You", text: `${check.text}\n→ ${check.options[1].text}` },
		{ ...questionScope, id: `${questionId}:feedback`, time: 4, channel: "learn", kind: "message", who: "Model", text: feedbackFor(check) },
		{ ...questionScope, id: `${questionId}:continue`, time: 5, channel: "learn", kind: "message", who: "You", action: true, text: "Continue after question feedback" },
	];
	const codeHistory: ScopedHistory[] = [
		{ ...owner, pathId, step: "apply", id: randomUUID(), time: 6, channel: "learn", kind: "card", who: "Model", workCard: cardId, text: note.text },
		{ ...codeScope, id: `${codeId}:checking`, time: 7, channel: "learn", kind: "message", who: "You", workCard: cardId, action: true, text: "Check my saved code changes" },
		{ ...codeScope, id: `${codeId}:result`, time: 8, channel: "learn", kind: "message", who: "Model", workCard: cardId, text: codeFeedback(attempt) },
		{ ...codeScope, id: `${codeId}:next`, time: 9, channel: "learn", kind: "message", who: "You", workCard: cardId, action: true, text: "Next after the code check" },
	];
	return { history: [reasoning, ...questionHistory, ...codeHistory], path, cards: [{ value: note, expected: null }], evidence: [basis,
		localEvidence({ ...questionScope, historyId: `${questionId}:answer`, kind: "question", outcome: "difficulty", authorship: "user" }),
		localEvidence({ ...codeScope, historyId: `${codeId}:result`, kind: "code", outcome: "demonstrated", authorship: "model" }),
	], tracked: { "src/example.ts": { mtimeMs: 10, size: source.length } }, sessionProvenance: [{ sessionId: "opaque-native-session", entryId: "opaque-entry", contextId }] };
}
