/** Work handback/review lifetime. Live getters keep post-await and modal guards tied to the current view. */
import { historyFor } from "../../../core/work/history.ts";
import { userMessage } from "../../../core/messages.ts";
import { changeGroups, intervalOverview, type ReviewGroup } from "../../../app/reviews.ts";
import { workingTreeReview } from "../../../app/working-tree.ts";
import { painting } from "../../../app/workspace/queries.ts";
import { reviewNavigator, type Review } from "../../components/review/navigator.ts";
import { workPanel } from "../../components/task-layout.ts";
import { intervalPages } from "./cards.ts";
import { safeText } from "../../theme/paint.ts";
import { foreignWork, ownsView, subjectOf, workDetail } from "../../shell/state.ts";
import { presentWork } from "../../shell/presentation.ts";
import { scrollKey } from "../../shell/navigation.ts";
import type { PageActionHost } from "../../shell/action-host.ts";

export function createReviewActions(host: PageActionHost) {
	const { shell, c, askModal, close, toPrompt, redraw } = host;
	function display() { const view = c(); return subjectOf(view)?.kind === "work" && !ownsView(view) ? presentWork(view) : view; }
	const destination = () => { const view = c(); return JSON.stringify([host.ctx.cwd, subjectOf(view)?.id, view.s.routes?.work?.contextId, view.s.browseTask?.id, view.s.previewProject?.projectId]); };
	const root = () => { const view = c(); return foreignWork(view) ? subjectOf(view)?.project?.root ?? host.ctx.cwd : host.ctx.cwd; };
	function reviews() {
		const view = display();
		if (subjectOf(view)?.kind !== "work") return [];
		const task = view.shell.selectedTask(host.ctx.cwd);
		return changeGroups(view.shell.reviewBatches(host.ctx.cwd), historyFor(view.shell.work(host.ctx.cwd), "work", task?.id));
	}
	function closeChanges() { const open = host.state.changes; host.state.changes = undefined; open?.model.close(); }
	function resetIntervalScroll() {
		const view = c();
		for (const area of ["changes", "interval-cards"]) delete view.s.scroll[scrollKey(view, area)];
	}
	function navigation(id: string, groups: ReviewGroup[], current: () => boolean) {
		const index = groups.findIndex((group) => group.id === id);
		return { handbacks: groups.length > 1 ? () => {
			if (!current()) return;
			askModal({ kind: "choice", helpTopic: "dialog:work-result", title: "Handbacks", text: "Newest first. Each model interval lists only its recorded changes. Open a file to compare the before/after bytes recorded in that interval.",
				options: [...reviews().toReversed().map((item): [string, () => void, "verbatim"] => [
					`${item.label} · ${safeText(item.report?.summary ?? "Not yet handed back").slice(0, 70)}`,
					() => { if (current()) review(item.id); }, "verbatim",
				]), ["Back", () => { if (current()) review(id); }]] });
		} : undefined, handback: groups.length > 1 ? { index, total: groups.length,
			...(index > 0 ? { older: () => { if (current()) review(groups[index - 1].id); } } : {}),
			...(index < groups.length - 1 ? { newer: () => { if (current()) review(groups[index + 1].id); } } : {}),
		} : undefined };
	}
	function refreshChanges(groups = reviews()) {
		const open = host.state.changes, group = groups.find((item) => item.id === open?.group);
		// A preview left from another task's interval (after browsing) closes; the page re-creates its own.
		if (open && !group) return closeChanges();
		if (!open || !group) return;
		if (!open.model.valid()) return closeChanges();
		Object.assign(open.model, navigation(group.id, groups, open.model.valid));
		if (open.revision === group.batch?.revision) return;
		const { files, notice, missing } = intervalOverview(root(), groups, group);
		open.model.update({ files, notice, missing, request: group.batch?.request ?? 1, partial: group.batch?.partial ?? false, scope: group.label });
		open.revision = group.batch?.revision;
		if (host.state.sel.work?.startsWith("change:file:")) host.state.sel.work = `change:file:${open.model.selected}`;
	}
	function review(id?: string, passive = false) {
		const view = display(), task = view.shell.selectedTask(host.ctx.cwd), groups = reviews();
		const group = id ? groups.find((item) => item.id === id) : groups.at(-1);
		if (!group) return askModal({ kind: "choice", helpTopic: "dialog:review", title: "Review changes", text: "No recorded changes are available for this task yet.", options: [["Back", () => {}]] });
		const { files, notice, missing } = intervalOverview(root(), groups, group);
		// Both drivers review in the Interval panel when it is showing; otherwise (a compact page) in the review dialog.
		const inline = host.state.place === "work" && workDetail(c()) && !host.state.workCards && workPanel(c());
		closeChanges();
		const state = host.state, generation = shell.generation, subject = shell.subject, editorConnection = shell.editor.connection, context = host.ctx, key = destination();
		// Foreign saved snapshots can be read locally, never opened against this project's editor.
		const connection = foreignWork(view) ? Promise.resolve(undefined) : editorConnection;
		const current = () => host.state === state && host.ctx === context && shell.on && shell.active && shell.generation === generation && shell.subject === subject && destination() === key;
		const modal: Review = reviewNavigator({ files, request: group.batch?.request ?? 1, task: task ? `${task.id}: ${task.name}` : null,
			partial: group.batch?.partial ?? false, connection, editorExpected: shell.editor.expected, manual: true, redraw: () => {
				if (inline && host.state.changes?.model === modal) {
					if (modal.reader) host.state.sel.work = "change:reader";
					else if (host.state.sel.work === "change:reader") host.state.sel.work = `change:file:${modal.selected}`;
				}
				redraw();
			}, viewed: group.batch ? group.batch.viewed ??= new Set() : new Set(), missing, scope: group.label, notice,
			...navigation(group.id, groups, current),
			current: () => painting(() => current() && shell.editor.connection === editorConnection && (inline
				? host.state.changes?.model === modal && host.state.place === "work" && workDetail(c()) && !host.state.workCards && workPanel(c())
				: host.state.modal === modal)),
			warn: (message) => { if (host.ctx === context && shell.active && shell.generation === generation) context.ui.notify(safeText(userMessage(message)), "warning"); },
		});
		if (inline) {
			host.state.changes = { group: group.id, model: modal, passive, revision: group.batch?.revision }; host.state.changesSelected = group.id;
			// Back from a card returns to its file row: keep that file selected in a re-created preview.
			const row = host.state.sel.work?.startsWith("change:file:") ? Number(host.state.sel.work.slice(12)) : -1;
			if (passive && row > 0 && row < files.length) modal.select(row);
			if (!passive) {
				const first = intervalPages(view).find((page) => page.id === group.id)?.cards?.[0];
				close(false); host.state.workCards = undefined; host.state.workPanel = true;
				host.state.inPanel = true; host.state.chatFocus = undefined; host.state.sel.work = files.length ? "change:file:0" : first ? `cgroup:${group.id}:${first.id}` : "change:pager";
				resetIntervalScroll(); host.state.reveal = true; toPrompt(false);
			}
		} else askModal(modal);
	}
	async function workingTree() {
		const view = c();
		if (view.s.place !== "work" || subjectOf(view)?.kind !== "work" || foreignWork(view)) throw new Error("Open this Work's project to review its working tree.");
		const state = host.state, context = host.ctx, generation = shell.generation, key = destination();
		const current = () => host.state === state && host.ctx === context && shell.on && shell.active && shell.generation === generation && destination() === key;
		const loading = { kind: "choice" as const, title: "Review working tree", text: "Capturing current saved files against HEAD… No files are sent to the model.", options: [["Cancel", () => {}] as [string, () => void]] };
		askModal(loading);
		const inventory = await workingTreeReview(context.cwd);
		if (!current() || host.state.modal !== loading) return;
		const modal: Review = reviewNavigator({ ...inventory, title: "Review working tree", compactTitle: inventory.compactComparison, request: 1, task: null, partial: false, manual: true, viewed: new Set(),
			connection: Promise.resolve(undefined), current: () => current() && host.state.modal === modal, redraw,
			warn: (message) => { if (current()) context.ui.notify(safeText(userMessage(message)), "warning"); } });
		askModal(modal);
	}
	return { reviews, review, workingTree, refreshChanges, closeChanges, resetIntervalScroll };
}
