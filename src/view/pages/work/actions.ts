/** Explicit Work page actions. Presentation checks precede the runtime's fresh publication guards. */
import { readFileSync } from "node:fs";
import { isAbsolute, relative, sep } from "node:path";
import { open as openInEditor } from "../../../integrations/editor/adapter.ts";
import { workable } from "../../../core/plans/plan.ts";
import { appendHistory, blockResolutionId, blockState } from "../../../core/work/history.ts";
import { setDone } from "../../../core/work/cards.ts";
import * as store from "../../../app/workspace/queries.ts";
import type { Home, Place } from "../../../app/requests/routing.ts";
import { foreignWork, ownsView, subjectOf } from "../../shell/state.ts";
import { presentWork } from "../../shell/presentation.ts";
import type { PageActionHost } from "../../shell/action-host.ts";
import { beginLearning } from "../learning/page.ts";
import { nextUp, taskStates, workBusy } from "./page.ts";
import type { createReviewActions } from "./review-actions.ts";

type WorkNavigation = Pick<ReturnType<typeof createReviewActions>, "review"> & {
	pick(item: store.Entry): void;
	setupWork(entry?: store.Entry, linkedPlan?: store.Entry): void;
	deleteItem(item: store.Entry): void;
	stopWork(id: string): Promise<void>;
	offerClosePlan(chosen?: string): void;
	back(): boolean;
	workOverview(back?: boolean): void;
	openWorkTask(id: string): Promise<void>;
	visit(place: Place): void;
};
export function createWorkActions(host: PageActionHost, navigation: WorkNavigation) {
	const { shell, c, go, toPrompt, dispatch, askModal, redraw } = host;
	const { pick, setupWork, deleteItem, stopWork, offerClosePlan, back, workOverview, openWorkTask, visit, review } = navigation;
	async function work(action: string, adjustment?: string) {
		const visible = subjectOf(c());
		if (!visible) throw new Error("This item is no longer here.");
		if (["View plan", "View task plan"].includes(action)) {
			if (!visible.planId) throw new Error("This Work has no live Plan link.");
			const view = ownsView(c()) ? c() : presentWork(c()), task = view.shell.selectedTask(host.ctx.cwd);
			const plan = store.entryOf(host.ctx.cwd, visible.planId); if (!plan) throw new Error("This Plan is no longer here.");
			pick(plan); if (action === "View task plan") { host.state.task = task?.id; go("task"); } return;
		}
		if (visible.kind === "plan") {
			const plan = store.planRecord(host.ctx.cwd, visible.id);
			if (action === "Create new work") {
				if (plan.closed) throw new Error("Reopen this Plan before creating linked Work.");
				if (!workable(store.loadPlan(host.ctx.cwd, plan.id))) throw new Error("Accept every task in this Plan before creating linked Work.");
				return setupWork(undefined, visible);
			}
			if (action === "Delete plan") {
				if (Object.values(store.snapshot(host.ctx.cwd)?.works ?? {}).some((work) => work.planId === plan.id)) throw new Error("This Plan cannot be deleted while Work remains linked. Detach every linked Work first.");
				return deleteItem(visible);
			}
			if (action === "Close plan") { if (plan.closed) throw new Error("This Plan is already closed."); return offerClosePlan(plan.id); }
			if (action === "Reopen plan") { if (!plan.closed) throw new Error("This Plan is already open."); return shell.runtime(host.ctx.cwd).closePlan({ planId: plan.id, revision: plan.revision }, false); }
			if (action === "Show plan file") {
				const file = store.planMarkdown(host.ctx.cwd, plan.id), path = relative(host.ctx.cwd, file);
				if (path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path) && shell.editor.capabilities.has("open")) {
					const connected = await shell.editor.require("open");
					return openInEditor(connected.send, path, connected.signal);
				}
				let markdown: string;
				try { markdown = readFileSync(file, "utf8"); }
				catch (error) { throw new Error(`This Plan's generated Markdown file is unavailable: ${(error as Error).message}`); }
				return askModal({ kind: "choice", title: `Plan file · ${plan.title}`, text: `${file}\n\n${markdown}`, reading: true, options: [["Close", () => {}]] });
			}
			throw new Error(`The ${action} action is unavailable for this Plan. Reopen its overview.`);
		}
		if (foreignWork(c())) throw new Error("Switch to this Work's project first.");
		if (action === "Delete work") return deleteItem(visible);
		const owned = ownsView(c());
		if (!owned && !["Write first prompt", "More", "Back", "Choose task", "Continue task", "Accept setup", "Skip setup", "Stop work", "Reopen work", "Finish work", "Pause work", "Resume work", "Detach plan", "Mark task complete", "Reopen task", "Mark blocker resolved"].includes(action)) throw new Error("Choose the Work's session before sending a request.");
		const view = owned ? c() : presentWork(c());
		const entry = view.shell.entry(host.ctx.cwd);
		const task = entry?.kind === "work" ? view.shell.selectedTask(host.ctx.cwd) : undefined;
		if (action === "Write first prompt") { go("work"); toPrompt(true); return; }
		if (action === "More") { host.state.inPanel = false; toPrompt(true); return; }
		if (action === "Back") return back();
		if (!entry) throw new Error("Choose a plan or start a work first.");
		if (["Stop work", "Reopen work", "Finish work", "Pause work", "Resume work", "Detach plan", "Mark task complete", "Reopen task", "Mark blocker resolved"].includes(action) && workBusy(c())) throw new Error("Finish or stop the model before changing the work's state.");
		if (action === "Stop work") return stopWork(entry.id);
		if (action === "Mark blocker resolved") {
			const cwd = host.ctx.cwd, generation = shell.generation, owner = shell.subject, work = view.shell.work(cwd), block = blockState(work, task?.id);
			if (!block || block.resolved || !work.origin) throw new Error("There is no unresolved blocker to mark resolved.");
			const contextId = work.origin.contextId;
			const guard = () => {
				const current = blockState(shell.work(cwd, entry.id, contextId), task?.id);
				if (shell.generation !== generation || shell.subject !== owner || subjectOf(c())?.id !== entry.id || workBusy(c()) || current?.report.id !== block.report.id || current.resolved) throw new Error("The Work changed; choose the blocker again.");
			};
			const next = appendHistory(work, { id: blockResolutionId(block.report.id), time: Date.now(), channel: "work", ...(task ? { task: task.id } : {}), kind: "message", who: "You", action: true, text: "Marked the blocker resolved." });
			await shell.saveWork(cwd, next, entry.id, undefined, false, guard);
			return;
		}
		if (action === "Choose task") return workOverview();
		if (["Set up learning", "Ask again", "Adjust learning"].includes(action)) {
			if (action === "Adjust learning" && !adjustment?.trim()) throw new Error("Say what you want to adjust before sending the request.");
			host.state.routeFocus = undefined;
			const text = action === "Adjust learning"
				? `Adjust my learning setup. Here is what I want to change:\n\n${adjustment!.trim()}\n\nKeep existing task definitions, progress, paths and evidence. Clarify where needed, then propose revised learning goals and Learn/Build choices for review. Do not start implementation or teaching; nothing changes until I accept the setup.`
				: "Work out my learning route from the saved Work goal and any earlier answers. Ask questions where needed to clarify the outcome, scope and relevant reasoning. Reuse Plan tasks, or without a Plan propose a small Work-local outline. Then use the shared Learn/Build learning setup review; do not start implementation.";
			return shell.dispatch(host.ctx, text, { key: "route", place: "work", label: "Learning setup" }, "guide", { subject: entry.id, route: true }, action);
		}
		if (action === "Accept setup" || action === "Skip setup") {
			const record = store.workRecord(host.ctx.cwd, entry!.id);
			await shell.runtime(host.ctx.cwd).settleRoute({ workId: record.id, revision: record.revision }, action === "Skip setup" ? { status: "skipped" } : { status: "accepted", focus: host.state.routeFocus ?? {} });
			host.state.routeFocus = undefined; shell.changed(); return;
		}
		if (action === "Start task" || action === "Start learning" || action === "Continue task") {
			// From the overview this is the Next card's task; on a task's page it is that task (it may have been skipped ahead to).
			const onTask = host.state.place === "learn" || host.state.place === "work" && !!host.state.workTask, next = onTask ? undefined : nextUp(view);
			if (!onTask && !next) throw new Error("Every task is done; reopen one to keep going.");
			if (!entry.open && action !== "Start learning") throw new Error("This Work is finished. Reopen it from Manage Work first.");
			if (next) await openWorkTask(next.task.id);
			if (action === "Continue task") return;
			const chosen = shell.selectedTask(host.ctx.cwd);
			const start = () => {
				if (action === "Start learning") { visit("learn"); beginLearning(c(), action); redraw(); return; }
				go("work");
				return dispatch(chosen ? `Start task ${chosen.id}: ${chosen.name}.` : "Start the work.", { key: "work", label: `Work · ${store.displayTitle(entry)}`, place: "work" }, undefined, { subject: entry.id, task: chosen?.id });
			};
			if (onTask && chosen && entry.planId) {
				const sequence = taskStates(view), at = sequence.findIndex((item) => item.task.id === chosen.id);
				const earlier = sequence.slice(0, at).filter((item) => item.state !== "done").map((item) => `${item.task.id} · ${item.task.name}`);
				if (earlier.length) {
					const revision = store.planRecord(host.ctx.cwd, entry.planId).revision, generation = shell.generation, owner = shell.subject;
					return askModal({ kind: "choice", title: `Start task ${chosen.id} out of order?`, text: `Earlier unfinished tasks in the saved Plan order: ${earlier.join(", ")}. You may start this eligible task now; none of those tasks will be marked done or skipped.`, options: [["Back", () => {}], ["Start out of order", () => {
						if (generation !== shell.generation || owner !== shell.subject || shell.selectedTask(host.ctx.cwd)?.id !== chosen.id || store.planRecord(host.ctx.cwd, entry.planId!).revision !== revision || !entry.open) throw new Error("The Work or Plan changed while choosing a task. Make a fresh choice.");
						return start();
					}]] });
				}
			}
			return start();
		}
		if (action === "Show plan file") {
			const connected = await shell.editor.require("open"); return openInEditor(connected.send, relative(host.ctx.cwd, store.planMarkdown(host.ctx.cwd, entry.id)), connected.signal);
		}
		if (action === "Delete plan") { const plan = store.planRecord(host.ctx.cwd, entry.id); return deleteItem(store.entryOf(host.ctx.cwd, plan.id)!); }
		if (action === "Start work") { const plan = store.planRecord(host.ctx.cwd, entry.id); return setupWork(undefined, store.entryOf(host.ctx.cwd, plan.id)); }
		if (action === "Close plan") return offerClosePlan();
		if (action === "Reopen plan") { const plan = store.planRecord(host.ctx.cwd, entry.id); await shell.runtime(host.ctx.cwd).closePlan({ planId: plan.id, revision: plan.revision }, false); return; }
		if (["Reopen work", "Finish work", "Pause work", "Resume work"].includes(action)) {
			const record = store.workRecord(host.ctx.cwd, entry.id), status = action === "Finish work" ? "finished" : action === "Pause work" ? "paused" : "open";
			await shell.runtime(host.ctx.cwd).controlWork({ workId: record.id, revision: record.revision }, { status });
			if (status === "finished" && entry.planId) offerClosePlan(entry.planId); return;
		}
		if (action === "Detach plan") {
			const record = store.workRecord(host.ctx.cwd, entry.id), plan = store.planRecord(host.ctx.cwd, entry.id), generation = shell.generation, owner = shell.subject;
			return askModal({ kind: "choice", title: "Detach Plan?", text: "Only this Work is detached. Historical task titles, progress, paths, cards and evidence remain owned here; implementation participation is cleared. The Plan and siblings are unchanged.", options: [["Cancel", () => {}], ["Detach this Work", async () => {
				if (generation !== shell.generation || shell.subject !== owner || subjectOf(c())?.id !== record.id || foreignWork(c())) throw new Error("The selected Work or session changed; ask again.");
				await shell.runtime(host.ctx.cwd).detach({ workId: record.id, revision: record.revision }, { planId: plan.id, revision: plan.revision });
				if (owner === record.id) { shell.selection = undefined; shell.persist(); }
				else { const current = store.entryOf(host.ctx.cwd, record.id); if (current) pick(current); }
			}]] });
		}
		if (action === "View plan") { host.state.listing.plan = false; return go("plan"); }
		if (action === "View task plan") { host.state.listing.plan = false; host.state.task = task?.id; return go("task"); }
		if (action === "Mark task complete" || action === "Reopen task") {
			if (!task) return;
			if (entry.onPlan) { const plan = store.planRecord(host.ctx.cwd, entry.id); await shell.runtime(host.ctx.cwd).acceptTask({ planId: plan.id, revision: plan.revision }, task.id, action === "Mark task complete"); }
			else { const record = store.workRecord(host.ctx.cwd, entry.id); await shell.runtime(host.ctx.cwd).acceptWorkTask({ workId: record.id, revision: record.revision }, task.id, action === "Mark task complete"); }
			workOverview(); return;
		}
		if (action === "Review changes" || action === "View changes") return review();
		if (action === "Check my changes") return shell.checkCards(host.ctx);
		const target: Home = { key: "work", label: `Work · ${store.displayTitle(entry)}`, place: "work" };
		if (!entry.open) throw new Error(entry.kind === "work" ? "This Work is finished. Reopen it before starting work." : "This Plan is closed. Reopen it before starting work.");
		if (entry.onPlan && entry.kind === "plan" && !workable(shell.load(host.ctx.cwd))) throw new Error("Approve every task before creating linked Work.");
		if (entry.kind === "plan") return setupWork(undefined, entry);
		if (task?.done) throw new Error("Reopen the task before continuing it.");
		// Review marks are optional reading progress, not authority or a prerequisite for continuing.
		if (action === "Continue" && workBusy(c())) throw new Error("Finish or stop the model before continuing.");
		go("work");
		dispatch(`${action === "Start" || action === "Start work" ? "Start" : "Continue"}${task ? ` task ${task.id}: ${task.name}` : " the work"}.`, target, undefined, { subject: entry.id, task: task?.id });
	}
	/** A Work card's actions: open its file, mark it done or reopen it, or check the code it asks you to write. */
	async function workCard(action: string, id?: string) {
		id ??= host.state.workCards?.card;
		if (!id) throw new Error("Choose a card first.");
		if (foreignWork(c())) throw new Error("Switch to this Work's project first.");
		const owned = ownsView(c()), view = owned ? c() : presentWork(c()), entry = view.shell.entry(host.ctx.cwd), work = view.shell.work(host.ctx.cwd), selected = work.cards[id];
		if (!selected || entry?.kind !== "work" || !work.origin) throw new Error("The card is no longer here.");
		if (action === "Edit file") return shell.editAt({ path: selected.path, start_line: selected.start_line, end_line: selected.end_line });
		if (action === "Done" || action === "Reopen") {
			if (owned) return shell.markDone(host.ctx, id, action === "Done", new AbortController().signal);
			const cwd = host.ctx.cwd, generation = shell.generation, owner = shell.subject, contextId = work.origin.contextId, revision = work.origin.record.revision;
			const binding = shell.runtime(cwd).capture({ owner: { kind: "work", workId: entry.id }, contextId, operation: "feedback", cardIds: [id] });
			const guard = () => { if (shell.generation !== generation || shell.subject !== owner || subjectOf(c())?.id !== entry.id || foreignWork(c()) || store.workRecord(cwd, entry.id).revision !== revision) throw new Error("The Work changed; choose the card again."); };
			guard();
			return shell.saveWork(cwd, { ...work, cards: setDone(work.cards, id, action === "Done") }, entry.id, binding, false, guard);
		}
		if (action === "Check my changes" && owned) return shell.checkCards(host.ctx, [id]);
		throw new Error(`Unknown card action: ${action}`);
	}
	return { work, workCard };
}
