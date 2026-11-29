/** Bounded Work/Plan index for presentation only. It does not establish execution authority. */
import type { DatabaseSync } from "node:sqlite";
import { valid } from "../check.ts";
import { approved } from "../../plans/plan.ts";
import { InvalidWorkspace, loadPlanRecord, loadWorkRecord, parseUniqueJson, planRecordSchema, uuidSchema } from "../model.ts";
import type { Entry } from "../catalog.ts";
import { sqliteWorkMetadataSchema } from "./snapshot.ts";

export type CatalogPage = { items: Entry[]; next?: string };
function payload(text: unknown): unknown {
	if (typeof text !== "string") throw new InvalidWorkspace("invalid SQLite catalog payload.");
	return parseUniqueJson(text);
}
/** The selected context's lesson steps, for Home's details line only. A missing or odd path just shows none. */
function stepsOf(total: unknown, position: unknown): Pick<Entry, "steps"> {
	if (typeof total !== "number" || !Number.isSafeInteger(total) || total < 1 || typeof position !== "number" || !Number.isSafeInteger(position) || position < 0) return {};
	return { steps: { done: Math.min(position, total), total } };
}

/** Pages are ordered by identity, not title. Use a reader snapshot to keep multiple pages consistent. */
export function catalogPage(db: DatabaseSync, kind: "plan" | "work", options: { after?: string; limit: number; projectId?: string }): CatalogPage {
	if ((kind !== "plan" && kind !== "work") || !Number.isSafeInteger(options.limit) || options.limit < 1 || options.limit > 200 || (options.after !== undefined && !valid(uuidSchema, options.after))) throw new RangeError("Invalid workspace catalog page cursor or limit (1–200).");
	const project = options.projectId;
	const root = project === undefined ? db.prepare("SELECT id, revision FROM workspace WHERE singleton = 1").get() : db.prepare("SELECT id, revision FROM workspace WHERE project_id = ?").get(project);
	if (!root) {
		const occupied = project === undefined ? db.prepare("SELECT 1 FROM plans UNION ALL SELECT 1 FROM works LIMIT 1").get() : db.prepare("SELECT 1 FROM plans WHERE project_id = ? UNION ALL SELECT 1 FROM works WHERE project_id = ? LIMIT 1").get(project, project);
		if (occupied) throw new InvalidWorkspace("SQLite records exist without a workspace.");
		return { items: [] };
	}
	if (!valid(uuidSchema, root.id) || typeof root.revision !== "number" || !Number.isSafeInteger(root.revision) || root.revision < 0) throw new InvalidWorkspace("invalid SQLite workspace identity/revision.");
	const scoped = project !== undefined;
	const query = kind === "plan" ? `SELECT p.id, p.revision, p.data_json,
		(SELECT json_extract(t.data_json, '$.time') FROM plan_talk t WHERE t.plan_id = p.id ${scoped ? "AND t.project_id = p.project_id" : ""} ORDER BY t.ordinal DESC LIMIT 1) AS message_time,
		(SELECT count(*) FROM works w WHERE w.plan_id = p.id ${scoped ? "AND w.project_id = p.project_id" : ""}) AS linked_count
		FROM plans p WHERE ${scoped ? "p.project_id = ? AND " : ""}p.id > ? ORDER BY p.id LIMIT ?` : `SELECT w.id, w.revision, w.authority_epoch, w.plan_id, w.selected_context_id, w.data_json,
		p.revision AS plan_revision, p.data_json AS plan_json,
		(SELECT json_extract(h.data_json, '$.time') FROM history h WHERE h.work_id = w.id ${scoped ? "AND h.project_id = w.project_id" : ""} ORDER BY h.ordinal DESC LIMIT 1) AS message_time,
		EXISTS (SELECT 1 FROM contexts c WHERE c.work_id = w.id ${scoped ? "AND c.project_id = w.project_id" : ""} AND (json_type(c.data_json, '$.path') IS NOT NULL OR json_type(c.data_json, '$.lessonPath') IS NOT NULL)) AS has_path,
		(SELECT COALESCE(json_array_length(c.data_json, '$.lessonPath.lessons'), json_array_length(c.data_json, '$.path.steps')) FROM contexts c WHERE c.work_id = w.id ${scoped ? "AND c.project_id = w.project_id" : ""} AND c.id = w.selected_context_id) AS step_total,
		(SELECT COALESCE(json_extract(c.data_json, '$.lessonPath.position'), json_extract(c.data_json, '$.path.position')) FROM contexts c WHERE c.work_id = w.id ${scoped ? "AND c.project_id = w.project_id" : ""} AND c.id = w.selected_context_id) AS step_position
		FROM works w LEFT JOIN plans p ON p.id = w.plan_id ${scoped ? "AND p.project_id = w.project_id" : ""} WHERE ${scoped ? "w.project_id = ? AND " : ""}w.id > ? ORDER BY w.id LIMIT ?`;
	const statement = db.prepare(query);
	const rows = scoped ? statement.all(project, options.after ?? "", options.limit + 1) : statement.all(options.after ?? "", options.limit + 1);
	const items = rows.slice(0, options.limit).map((row): Entry => {
		const changed = (record: { created: string; changed?: string }) => new Date(Math.max(Date.parse(record.changed ?? record.created), typeof row.message_time === "number" ? row.message_time : 0)).toISOString();
		if (kind === "plan") {
			const plan = loadPlanRecord(payload(row.data_json));
			if (!valid(planRecordSchema, plan) || plan.id !== row.id || plan.revision !== row.revision || typeof row.linked_count !== "number" || !Number.isSafeInteger(row.linked_count) || row.linked_count < 0) throw new InvalidWorkspace("SQLite Plan catalog row does not match its index.");
			const acceptedTotal = plan.tasks.filter(approved).length, linkedCount = row.linked_count;
			return { id: plan.id, kind: "plan", title: plan.title, goal: plan.goal, taskNames: plan.tasks.map((task) => task.name), created: plan.created, changed: changed(plan), open: !plan.closed, onPlan: true, planId: plan.id, used: !!plan.usedAt, sessions: [], taskTotal: plan.tasks.length, acceptedTotal, linkedCount, note: `${acceptedTotal}/${plan.tasks.length} accepted · ${linkedCount} linked work` };
		}
		const work = loadWorkRecord(payload(row.data_json));
		if (!valid(sqliteWorkMetadataSchema, work) || work.id !== row.id || work.revision !== row.revision || work.authorityEpoch !== row.authority_epoch || (work.planId ?? null) !== row.plan_id || work.selectedContextId !== row.selected_context_id || (row.has_path !== 0 && row.has_path !== 1)) throw new InvalidWorkspace("SQLite Work catalog row does not match its index.");
		let planTitle: string | undefined, goal = [work.intent ?? "", ...work.learningGoals.map((goal) => goal.text)].filter(Boolean).join(" "), tasks = work.outline ?? [];
		if (work.planId) {
			const plan = loadPlanRecord(payload(row.plan_json));
			if (!valid(planRecordSchema, plan) || plan.id !== work.planId || plan.revision !== row.plan_revision || !plan.usedAt) throw new InvalidWorkspace("SQLite Work catalog link is invalid.");
			planTitle = plan.title; tasks = plan.tasks; goal ||= plan.goal;
		}
		return { id: work.id, kind: "work", title: work.title, goal, taskNames: tasks.map((task) => task.name), taskTotal: tasks.length, doneTotal: tasks.filter((task) => work.completedTasks?.includes(task.id)).length, created: work.created, changed: changed(work), open: work.status !== "finished", status: work.status, onPlan: !!work.planId, ...(work.planId ? { planId: work.planId, planTitle } : {}), sessions: [...new Set(work.sessionProvenance.map((entry) => entry.sessionId))], profile: structuredClone(work.profile), learning: work.profile.learning.enabled, hasPath: row.has_path === 1, ...stepsOf(row.step_total, row.step_position), note: `${work.status} · ${work.planId ? `Plan: ${planTitle}` : "No plan"}` };
	});
	return { items, ...(rows.length > options.limit ? { next: items[items.length - 1].id } : {}) };
}
