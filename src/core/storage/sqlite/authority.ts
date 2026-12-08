/** Fresh, transaction-bound request authority for SQLite. */
import type { DatabaseSync } from "node:sqlite";
import { valid } from "../check.ts";
import { checkCard } from "../../work/cards.ts";
import { checkBinding, learningSnapshot, type AuthorityState, type Operation, type RequestBinding } from "../../work/lifecycle.ts";
import { taskHash } from "../../plans/plan.ts";
import { profileSchema } from "../../work/profile.ts";
import { checkWorkspace, checkContextLearningFormat, contextPath, contextSchema, fingerprint, InvalidWorkspace, loadPlanRecord, loadWorkRecord, parseUniqueJson, planRecordSchema, scopedCardSchema, uuidSchema, type WorkRecord } from "../model.ts";
import { sqliteWorkMetadataSchema } from "./snapshot.ts";
import { scopeFor, workspaceRoot, type Scope } from "./scope.ts";
import { checkSqlitePath } from "./path.ts";
import { assertSqliteRecordIds } from "./identities.ts";

function json(value: unknown): unknown {
	if (typeof value !== "string") throw new InvalidWorkspace("invalid SQLite authority payload.");
	return parseUniqueJson(value);
}

/** Capture the same authority fields as Runtime, from one fresh transaction snapshot. */
export function captureSqliteBinding(db: DatabaseSync, session: Pick<RequestBinding, "canonicalRoot" | "sessionId" | "generation" | "requestId">, input: { owner: RequestBinding["owner"]; contextId?: string; operation: Operation; taskId?: string; cardIds?: string[] }, scope: Scope = scopeFor()): RequestBinding {
	if (!db.isTransaction) throw new Error("SQLite request capture requires a transaction.");
	const root = workspaceRoot(db, scope);
	if (!root || !valid(uuidSchema, root.id)) throw new Error("Create a Plan or Work before delivering a request.");
	const binding: RequestBinding = { ...session, workspaceId: root.id, owner: structuredClone(input.owner), operation: input.operation };
	const readPlan = (id: string) => {
		const row = db.prepare(`SELECT id, revision, data_json FROM plans WHERE ${scope.clause}id = ?`).get(...scope.bind(id));
		if (!row) throw new Error("The owning Plan no longer exists.");
		const plan = loadPlanRecord(json(row.data_json));
		if (!valid(planRecordSchema, plan) || plan.id !== row.id || plan.revision !== row.revision) throw new InvalidWorkspace("invalid SQLite Plan authority row.");
		return plan;
	};
	if (input.owner.kind === "plan") {
		const plan = readPlan(input.owner.planId), task = input.taskId && plan.tasks.find((item) => item.id === input.taskId);
		if (input.taskId && !task) throw new Error("The captured task no longer exists.");
		binding.planSnapshot = { planId: plan.id, revision: plan.revision, ...(task ? { taskId: task.id, taskHash: taskHash(task) } : {}) };
	} else {
		const row = db.prepare(`SELECT data_json FROM works WHERE ${scope.clause}id = ?`).get(...scope.bind(input.owner.workId));
		if (!row) throw new Error("The owning Work no longer exists.");
		const work = loadWorkRecord(json(row.data_json));
		if (!valid(sqliteWorkMetadataSchema, work) || work.id !== input.owner.workId) throw new InvalidWorkspace("invalid SQLite Work authority row.");
		const contextId = input.contextId ?? work.selectedContextId;
		const contextRow = db.prepare(`SELECT data_json FROM contexts WHERE ${scope.clause}work_id = ? AND id = ?`).get(...scope.bind(work.id, contextId));
		if (!contextRow) throw new Error("The captured context is not owned by this Work.");
		const context = json(contextRow.data_json); checkContextLearningFormat(context, work.id);
		if (!valid(contextSchema, context) || context.id !== contextId) throw new InvalidWorkspace("invalid SQLite context authority row.");
		binding.contextId = context.id; binding.workEpoch = work.authorityEpoch;
		const taskId = context.binding.kind === "plan-task" ? context.binding.taskId : undefined;
		if (work.planId && (taskId || input.operation === "implement" || input.operation === "implement-step" || input.operation === "implement-task" || input.operation === "guide" || input.operation === "append")) {
			const plan = readPlan(work.planId), task = taskId && plan.tasks.find((item) => item.id === taskId);
			binding.planSnapshot = { planId: plan.id, revision: plan.revision, ...(task ? { taskId: task.id, taskHash: taskHash(task) } : {}) };
		}
		if (context.binding.kind === "work-task") {
			const id = context.binding.taskId, task = work.outline?.find((task) => task.id === id);
			if (!task) throw new Error("The captured Work-local task no longer exists.");
			binding.taskSnapshot = { taskId: task.id, taskHash: fingerprint(task) };
		}
		binding.pathSnapshot = learningSnapshot(context);
		if (input.cardIds?.length) {
			binding.cards = {};
			for (const id of input.cardIds) {
				const cardRow = db.prepare(`SELECT context_id, data_json FROM cards WHERE ${scope.clause}work_id = ? AND id = ?`).get(...scope.bind(work.id, id));
				const card = cardRow && json(cardRow.data_json);
				if (!valid(scopedCardSchema, card) || card.id !== id || card.workId !== work.id || card.contextId !== context.id || cardRow?.context_id !== context.id) throw new Error("The card is not owned by this request's Work/context.");
				binding.cards[id] = fingerprint(card);
			}
		}
	}
	checkSqliteBinding(db, binding, scope);
	return binding;
}

/**
 * Check one captured request using rows read in the caller's transaction. This
 * validates a selected learning path with its saved evidence and check history.
 * A valid database must be maintained by guarded domain writes; this does not
 * perform a full-database corruption scan. Session, lease, cancellation and
 * source-effect ownership remain the caller's responsibility.
 */
export function checkSqliteBinding(db: DatabaseSync, binding: RequestBinding, scope: Scope = scopeFor()): void {
	if (!db.isTransaction) throw new Error("SQLite request authority requires a transaction.");
	const root = workspaceRoot(db, scope);
	if (!root) { checkBinding(undefined, binding); return; }
	const profile = json(root.defaults_json);
	if (!valid(uuidSchema, root.id) || typeof root.revision !== "number" || !Number.isSafeInteger(root.revision) || root.revision < 0 || typeof root.defaults_revision !== "number" || !Number.isSafeInteger(root.defaults_revision) || root.defaults_revision < 0 || !valid(profileSchema, profile)) throw new InvalidWorkspace("invalid SQLite workspace authority root.");
	const state: AuthorityState = { id: root.id, plans: {}, works: {} };
	const identities = new Set<string>([root.id]), planIds = new Set<string>();
	if (binding.planSnapshot) planIds.add(binding.planSnapshot.planId);
	if (binding.owner.kind === "plan") planIds.add(binding.owner.planId);
	if (binding.owner.kind === "work") {
		const row = db.prepare(`SELECT * FROM works WHERE ${scope.clause}id = ?`).get(...scope.bind(binding.owner.workId));
		if (row) {
			const work = loadWorkRecord(json(row.data_json));
			if (!valid(sqliteWorkMetadataSchema, work) || work.id !== row.id || work.revision !== row.revision || work.authorityEpoch !== row.authority_epoch || (work.planId ?? null) !== row.plan_id || work.selectedContextId !== row.selected_context_id || work.id === root.id || !work.title.trim() || work.intent !== undefined && !work.intent.trim() || !Number.isFinite(Date.parse(work.created)) || new Date(work.created).toISOString() !== work.created) throw new InvalidWorkspace("invalid SQLite Work authority row.");
			if (work.planId) planIds.add(work.planId);
			identities.add(work.id);
			const contexts: AuthorityState["works"][string]["contexts"] = {}, cards: AuthorityState["works"][string]["cards"] = {};
			if (binding.contextId) {
				const contextRow = db.prepare(`SELECT id, data_json FROM contexts WHERE ${scope.clause}work_id = ? AND id = ?`).get(...scope.bind(work.id, binding.contextId));
				if (contextRow) {
					const context = json(contextRow.data_json); checkContextLearningFormat(context, work.id);
					if (!valid(contextSchema, context) || context.id !== contextRow.id || context.id === work.id || context.id === root.id || context.binding.kind === "plan-task" && context.binding.planId !== work.planId) throw new InvalidWorkspace("invalid SQLite context authority row.");
					identities.add(context.id);
					for (const id of checkSqlitePath(db, work, context, scope)) identities.add(id);
					contexts[context.id] = context;
				}
			}
			for (const id of Object.keys(binding.cards ?? {})) {
				const cardRow = db.prepare(`SELECT id, context_id, data_json FROM cards WHERE ${scope.clause}work_id = ? AND id = ?`).get(...scope.bind(work.id, id));
				if (!cardRow) continue;
				const card = json(cardRow.data_json);
				if (!valid(scopedCardSchema, card) || card.id !== cardRow.id || card.workId !== work.id || card.contextId !== cardRow.context_id || card.contextId !== binding.contextId || card.pathId && contextPath(contexts[card.contextId])?.id !== card.pathId || card.step && (!card.pathId || !(contexts[card.contextId]?.lessonPath?.lessons.some((lesson) => (!card.lesson || lesson.id === card.lesson) && lesson.steps.some((step) => step.id === card.step)) || contexts[card.contextId]?.path?.steps.some((step) => step.id === card.step)))) throw new InvalidWorkspace("invalid SQLite card authority row.");
				try { checkCard(card); } catch (error) { throw new InvalidWorkspace((error as Error).message); }
				identities.add(card.id); cards[card.id] = card;
			}
			state.works[work.id] = { ...work, contexts, cards };
		}
	}
	for (const id of planIds) {
		const row = db.prepare(`SELECT id, revision, data_json FROM plans WHERE ${scope.clause}id = ?`).get(...scope.bind(id));
		if (!row) continue;
		const plan = loadPlanRecord(json(row.data_json));
		if (!valid(planRecordSchema, plan) || plan.id !== row.id || plan.revision !== row.revision || state.works[plan.id]) throw new InvalidWorkspace("invalid SQLite Plan authority row.");
		identities.add(plan.id); state.plans[plan.id] = plan;
	}
	// Reuse the complete Plan semantic checks without loading any Work history or reviews.
	checkWorkspace({ version: 1, id: root.id, revision: root.revision, defaults: { revision: root.defaults_revision, profile }, plans: state.plans, works: {} });
	for (const work of Object.values(state.works)) {
		if (work.planId && !state.plans[work.planId]?.usedAt) throw new InvalidWorkspace("missing linked Plan or used latch.");
		for (const context of Object.values(work.contexts)) {
			if (state.plans[context.id]) throw new InvalidWorkspace("duplicate authority identity.");
			if (context.binding.kind === "plan-task" && !state.plans[context.binding.planId]?.tasks.some((task) => context.binding.kind === "plan-task" && task.id === context.binding.taskId)) throw new InvalidWorkspace("missing live Plan/task reference.");
		}
		for (const card of Object.values(work.cards)) if (card.id === root.id || card.id === work.id || state.plans[card.id] || work.contexts[card.id]) throw new InvalidWorkspace("duplicate authority identity.");
	}
	assertSqliteRecordIds(db, identities, 1, scope);
	checkBinding(state, binding);
}

/** Identity, title and status of the Works linked to one Plan, read in the caller's transaction. */
export function linkedWorkSummaries(db: DatabaseSync, planId: string, scope: Scope = scopeFor()): Pick<WorkRecord, "id" | "title" | "status">[] {
	if (!db.isTransaction) throw new Error("SQLite linked-Work checks require a transaction.");
	return db.prepare(`SELECT id, revision, data_json FROM works WHERE ${scope.clause}plan_id = ?`).all(...scope.bind(planId)).map((row) => {
		const work = loadWorkRecord(json(row.data_json));
		if (!valid(sqliteWorkMetadataSchema, work) || work.id !== row.id || work.revision !== row.revision || work.planId !== planId) throw new InvalidWorkspace("invalid SQLite Work authority row.");
		return { id: work.id, title: work.title, status: work.status };
	});
}
