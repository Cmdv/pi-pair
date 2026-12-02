/** Saved Work presentation, isolated from the session's execution owner. */
import * as store from "../../app/workspace/queries.ts";
import { savedWorkChat } from "../../app/work-chat.ts";
import type { Said } from "../../app/conversation.ts";
import type { Shell } from "../../app/session.ts";
import type { Range } from "../../integrations/editor/protocol.ts";
import { foreignWork, subjectOf, viewSnapshot, type Ctx } from "./state.ts";
import { contextTask, projectWork } from "../../core/work/presentation.ts";
import type { LocalContext, WorkRecord } from "../../core/storage/model.ts";
import { taskLabel } from "../../app/requests/task-status.ts";
import { eligibility } from "../../core/work/lifecycle.ts";

/** A rendering facade is never an execution owner. */
export const PRESENTATION_OWNER = Symbol("presentation owner");
const PRESENTATION_RECORD = Symbol("presentation record");
type PresentedShell = Shell & { [PRESENTATION_OWNER]?: Shell; [PRESENTATION_RECORD]?: { work: import("../../core/storage/model.ts").WorkRecord; plan?: import("../../core/storage/model.ts").PlanRecord } };
export const actualShell = (shell: Shell): Shell => (shell as PresentedShell)[PRESENTATION_OWNER] ?? shell;
export const isPresentation = (shell: Shell): boolean => !!(shell as PresentedShell)[PRESENTATION_OWNER];
export const presentedRecord = (shell: Shell, cwd: string, id: string) => (shell as PresentedShell)[PRESENTATION_RECORD]?.work ?? store.workRecord(cwd, id);
export const presentedPlan = (shell: Shell, cwd: string, id: string) => (shell as PresentedShell)[PRESENTATION_RECORD]?.plan ?? (isPresentation(shell) ? undefined : store.planRecord(cwd, id));

/** A task may be browsed before it has any saved context. Never substitute the active task. */
export function viewedContext(record: WorkRecord, contextId: string, task?: string) {
	const at = record.contexts[contextId];
	return !task || at && contextTask(at) === task ? at : Object.values(record.contexts).find(context => contextTask(context) === task);
}

/** Expose saved data, plus live display data only for Pi's unchanged current context.
 * Local saved-byte observation is read-only even on a passive view; it never selects a context or exposes execution methods. */
export function presentWork(c: Ctx): Ctx {
	const route = c.s.routes?.work, cwd = c.ctx.cwd;
	if (!route) throw new Error("Choose a Work first.");
	const entry = subjectOf(c), state = viewSnapshot(c);
	if (!entry || entry.kind !== "work" || !state?.works[entry.id]) throw new Error("This Work is no longer here.");
	const saved = state.works[entry.id], savedPlan = saved.planId ? state.plans[saved.planId] : undefined;
	const otherProject = foreignWork(c) ? c.s.previewProject!.projectId : undefined;
	const selected = c.s.browseTask?.workId === entry.id ? c.s.browseTask.id : undefined;
	const plan = store.presentationTasks(state, entry.id);
	if (selected && !plan.tasks.some((item) => item.id === selected)) throw new Error("This task is no longer here.");
	let context = viewedContext(saved, route.contextId, selected);
	if (!context && !selected) throw new Error("This task is no longer here.");
	if (!context) context = { id: `preview:${selected}`, binding: saved.planId ? { kind: "plan-task", planId: saved.planId, taskId: selected! } : { kind: "work-task", taskId: selected! }, participates: false, progress: "idle", targets: [] } satisfies LocalContext;
	const record = { ...saved, selectedContextId: context.id, contexts: saved.contexts[context.id] ? saved.contexts : { ...saved.contexts, [context.id]: context } };
	const work = projectWork(record, context.id, savedPlan);
	const task = plan.tasks.find((item) => item.id === work.selection), owner = actualShell(c.shell);
	const current = !otherProject && owner.subject === entry.id && saved.selectedContextId === route.contextId
		&& context.id === route.contextId && work.selection === owner.selection;
	const page = (_cwd: string, key: string): Said[] => key === "work" || key === "learn" || key === "route"
		? current ? owner.page(cwd, key) : savedWorkChat(work, key) : [];
	const values: Record<PropertyKey, unknown> = {
		[PRESENTATION_OWNER]: actualShell(c.shell), [PRESENTATION_RECORD]: { work: record, plan: savedPlan }, subject: entry.id, selection: work.selection,
		entry: () => entry, work: () => work, load: () => plan, settings: () => work.settings, selectedTask: () => task,
		page, readCards: () => foreignWork(c) ? store.projectReadCards(cwd, c.s.previewProject!.projectId, entry.id) : owner.readCardsOf(cwd, entry.id),
		// Displaying a card's detail is the narrow acknowledgement this view may make: a read mark on this Work's own card, nothing else.
		markRead: (_cwd: string, ids: string[]) => { if (!otherProject) owner.markDisplayed(cwd, entry.id, ids); }, reviewBatches: () => actualShell(c.shell).reviewBatches(cwd, entry.id, context.id, otherProject),
		label: (_cwd: string, row = task, next = false) => taskLabel(record, row, otherProject ? undefined : actualShell(c.shell).runs, next), lessonOpen: () => !eligibility(record, context, savedPlan, "teach"),
		editedSince: (_cwd: string, against: Record<string, string | null>, key?: string) => !otherProject ? owner.editedSince(cwd, against, key) : undefined,
		savedChangeStatus: (_cwd: string, key: string, against: Record<string, string | null | undefined>) => !otherProject ? owner.savedChangeStatus(cwd, key, against) : { changed: [], pending: false, error: "Open this Work in its own project to compare saved files." },
		unwatch: () => owner.unwatch(),
		editAt: async (range: Range) => {
			if (otherProject) {
				if (!c.switchForeignWork) throw new Error("Switch to this project before opening its files in the editor.");
				c.switchForeignWork(entry.id, otherProject); return;
			}
			await actualShell(c.shell).editAt(range);
		},
		runs: current ? { serving: owner.runs.serving, pending: owner.runs.pending } : { serving: undefined, pending: [] },
		queue: current ? { length: owner.queue.length, items: owner.queue.items, for: owner.queue.for.bind(owner.queue) } : { length: 0, items: [], for: () => [] },
	};
	const shell = new Proxy(c.shell, {
		get(_target, property) {
			if (property in values) return values[property];
			throw new Error(`Unavailable in a saved Work view: ${String(property)}`);
		},
		set() { throw new Error("A saved Work view cannot change the current item."); },
	}) as Shell;
	return { ...c, shell };
}
