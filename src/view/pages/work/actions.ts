/** Explicit Work page actions. Presentation checks precede the runtime's fresh publication guards. */
import { readFileSync } from "node:fs";
import { busyMessage } from "../../../core/messages.ts";
import { isAbsolute, relative, sep } from "node:path";
import { open as openInEditor } from "../../../integrations/editor/adapter.ts";
import { journeyFor } from "../../../core/learning/lesson.ts";
import { workable } from "../../../core/plans/plan.ts";
import { setDone } from "../../../core/work/cards.ts";
import * as store from "../../../app/workspace/queries.ts";
import type { Place } from "../../../app/requests/routing.ts";
import { foreignWork, ownsView, subjectOf } from "../../shell/state.ts";
import { presentWork } from "../../shell/presentation.ts";
import type { PageActionHost } from "../../shell/action-host.ts";
import { beginLearning } from "../learning/page.ts";
import { nextUp, openTaskWarning, routeState, taskStates, workBusy } from "./page.ts";
import type { createReviewActions } from "./review-actions.ts";

export const learningSetupPrompt = "Work out my learning route from the saved Work goal and any earlier answers. Ask questions where needed to clarify the outcome, scope and relevant reasoning. Reuse Plan or existing local tasks. Without either, propose learning directly on the goal unless I asked for an outline. Then use the shared Learn/Build learning setup review; do not start implementation.";

type WorkNavigation = Pick<ReturnType<typeof createReviewActions>, "review"> & {
	pick(item: store.Entry): void;
	setupWork(entry?: store.Entry, linkedPlan?: store.Entry): void;
	deleteItem(item: store.Entry): void;
	leaveWork(id: string): Promise<void>;
	offerClosePlan(chosen?: string): void;
	offerFinishClosures(workId: string): void;
	back(): boolean;
	workOverview(): void;
	openWorkTask(id: string): Promise<void>;
	visit(place: Place): void;
};
export function createWorkActions(host: PageActionHost, navigation: WorkNavigation) {
	const { shell, c, go, toPrompt, dispatch, askModal, redraw } = host;
	const { pick, setupWork, deleteItem, leaveWork, offerClosePlan, offerFinishClosures, back, workOverview, openWorkTask, visit, review } = navigation;
	// A confirmation covers only the Work, task source and session shown when it opened.
	function captureChoice(id: string) {
		const { cwd } = host.ctx, generation = shell.generation, owner = shell.subject, record = store.workRecord(cwd, id);
		const plan = record.planId ? store.planRecord(cwd, record.planId) : undefined;
		const guard = () => {
			if (host.ctx.cwd !== cwd || shell.generation !== generation || shell.subject !== owner || foreignWork(c()) || subjectOf(c())?.id !== id
				|| store.workRecord(cwd, id).revision !== record.revision || plan && store.planRecord(cwd, plan.id).revision !== plan.revision) throw new Error("The Work or its tasks changed. Review a fresh choice.");
			if (workBusy(c())) throw new Error(busyMessage());
		};
		return { cwd, record, plan, guard };
	}
	async function showPlanFile(planId: string) {
		const { cwd } = host.ctx, plan = store.planRecord(cwd, planId), file = store.planMarkdown(cwd, planId), path = relative(cwd, file);
		if (path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path) && shell.editor.capabilities.has("open")) {
			const connected = await shell.editor.require("open");
			return openInEditor(connected.send, path, connected.signal);
		}
		let markdown: string;
		try { markdown = readFileSync(file, "utf8"); }
		catch (error) { throw new Error(`This Plan's generated Markdown file is unavailable: ${(error as Error).message}`); }
		return askModal({ kind: "choice", title: `Plan file · ${plan.title}`, text: `${file}\n\n${markdown}`, reading: true, options: [["Close", () => {}]] });
	}
	async function work(action: string, adjustment?: string) {
		const visible = subjectOf(c());
		if (!visible) throw new Error("This item is no longer here.");
		if (action === "View task plan") {
			if (!visible.planId) throw new Error("This Work has no live Plan link.");
			const view = ownsView(c()) ? c() : presentWork(c()), task = view.shell.selectedTask(host.ctx.cwd);
			const plan = store.entryOf(host.ctx.cwd, visible.planId); if (!plan) throw new Error("This Plan is no longer here.");
			pick(plan); host.state.task = task?.id; go("task"); return;
		}
		if (visible.kind === "plan") {
			const plan = store.planRecord(host.ctx.cwd, visible.id);
			if (action === "New work") {
				if (plan.closed) throw new Error("Reopen this Plan before creating linked Work.");
				if (!workable(store.loadPlan(host.ctx.cwd, plan.id))) throw new Error("Accept every task in this Plan before creating linked Work.");
				return setupWork(undefined, visible);
			}
			if (action === "Delete plan") return deleteItem(visible);
			if (action === "Leave") { shell.requireIdle(host.ctx); return leaveWork(plan.id); }
			if (action === "Show plan file") return showPlanFile(plan.id);
			throw new Error(`The ${action} action is unavailable for this Plan. Reopen its overview.`);
		}
		if (foreignWork(c())) throw new Error("Switch to this Work's project first.");
		if (action === "Delete work") return deleteItem(visible);
		const owned = ownsView(c());
		if (!owned && !["Write first prompt", "Back", "Accept setup", "Skip setup", "Leave", "Reopen work", "Finish Work", "Complete task", "Reopen task"].includes(action)) throw new Error("Start this Work before sending a request.");
		const view = owned ? c() : presentWork(c());
		const entry = view.shell.entry(host.ctx.cwd);
		const task = entry?.kind === "work" ? view.shell.selectedTask(host.ctx.cwd) : undefined;
		if (action === "Write first prompt") { go("work"); toPrompt(true); return; }
		if (action === "Back") return back();
		if (!entry) throw new Error("Choose a plan or start a work first.");
		if (["Leave", "Reopen work", "Finish Work", "Complete task", "Reopen task"].includes(action) && workBusy(c())) throw new Error(busyMessage());
		if (action === "Leave") return leaveWork(entry.id);
		if (["Set up learning", "Ask again", "Try again", "Edit learning"].includes(action)) {
			if (action === "Edit learning" && !adjustment?.trim()) throw new Error("Say what you want to change before sending the request.");
			host.state.routeFocus = undefined;
			const text = action === "Edit learning"
				? `Adjust my learning setup. Here is what I want to change:\n\n${adjustment!.trim()}\n\nKeep existing task definitions, progress, paths and evidence. Clarify where needed, then propose revised learning goals and Learn/Build choices for review. Do not start implementation or teaching; nothing changes until I accept the setup.`
				: action === "Try again" ? `Continue my learning setup from the saved goal and setup chat, keeping my earlier answers. ${learningSetupPrompt}` : learningSetupPrompt;
			const failure = action === "Try again" ? routeState(view)?.failure : undefined;
			const sent = shell.dispatch(host.ctx, text, { key: "route", place: "work", label: "Learning setup" }, "guide", { subject: entry.id, route: true }, action === "Set up learning" ? "Working out your learning setup…" : action, action === "Set up learning");
			if (sent && failure) shell.conversation.inspectFailure(failure.id, failure.scope, host.ctx.cwd)?.dismiss();
			return;
		}
		if (action === "Accept setup" || action === "Skip setup") {
			const record = store.workRecord(host.ctx.cwd, entry!.id);
			await shell.runtime(host.ctx.cwd).settleRoute({ workId: record.id, revision: record.revision }, action === "Skip setup" ? { status: "skipped" } : { status: "accepted", focus: host.state.routeFocus ?? {} });
			host.state.routeFocus = undefined;
			if (action === "Accept setup" && !record.planId && !record.route?.tasks.length && !record.outline?.length) go("learn");
			shell.changed(); return;
		}
		if (action === "Start task" || action === "Start learning") {
			// From the overview this is the Next card's task; on a task's page it is that task (it may have been skipped ahead to).
			const onTask = host.state.place === "learn" || host.state.place === "work" && !!host.state.workTask, next = onTask ? undefined : nextUp(view);
			if (!onTask && !next) throw new Error("Every task is done; reopen one to keep going.");
			if (!entry.open && action !== "Start learning") throw new Error("This Work is finished. Reopen it from Manage Work first.");
			if (next) await openWorkTask(next.task.id);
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
		if (action === "New work") { const plan = store.planRecord(host.ctx.cwd, entry.id); return setupWork(undefined, store.entryOf(host.ctx.cwd, plan.id)); }
		if (action === "Close plan") return offerClosePlan();
		if (action === "Reopen plan") { const plan = store.planRecord(host.ctx.cwd, entry.id); await shell.runtime(host.ctx.cwd).closePlan({ planId: plan.id, revision: plan.revision }, false); return; }
		if (action === "Finish Work") {
			const { cwd, record, plan, guard } = captureChoice(entry.id);
			const finish = async () => {
				await shell.runtime(cwd).controlWork({ workId: record.id, revision: record.revision }, { status: "finished" }, guard);
				if (plan) offerFinishClosures(record.id);
			};
			const warning = openTaskWarning(record, plan);
			if (!warning) return finish();
			return askModal({ kind: "choice", title: `Finish ${record.title}?`, text: `${warning} Finish anyway?`, options: [["Finish", finish], ["Cancel", () => {}]] });
		}
		if (action === "Reopen work") {
			const record = store.workRecord(host.ctx.cwd, entry.id);
			await shell.runtime(host.ctx.cwd).controlWork({ workId: record.id, revision: record.revision }, { status: "open" }); return;
		}
		if (action === "Complete task" || action === "Reopen task") {
			if (!task) return;
			const { cwd, record, guard } = captureChoice(entry.id), done = action === "Complete task";
			const save = async () => {
				await shell.runtime(cwd).acceptWorkTask({ workId: record.id, revision: record.revision }, task.id, done, guard);
				workOverview();
			};
			const path = journeyFor(view.shell.work(cwd), task.id), unread = path ? path.steps.length - path.position : 0;
			if (!done || unread <= 0) return save();
			return askModal({ kind: "choice", title: `Complete ${task.name}?`, text: `${unread} ${unread === 1 ? "step" : "steps"} unread. Complete the task anyway?`, options: [["Complete", save], ["Cancel", () => {}]] });
		}
		if (action === "Review changes" || action === "View changes") return review();
		if (action === "Check my changes") return shell.checkCards(host.ctx);
		throw new Error(`The ${action} action is unavailable for this Work. Use the prompt for a follow-up.`);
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
	return { work, workCard, showPlanFile };
}
