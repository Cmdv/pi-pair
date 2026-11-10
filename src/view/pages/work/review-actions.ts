/** Work handback/review lifetime. Live getters keep post-await and modal guards tied to the current view. */
import { historyFor } from "../../../core/work/history.ts";
import { reviewGroups, reviewInventory } from "../../../app/reviews.ts";
import { painting } from "../../../app/workspace/queries.ts";
import { reviewNavigator, type Review } from "../../components/review/navigator.ts";
import { workPanel } from "../../components/task-layout.ts";
import { safeText } from "../../theme/paint.ts";
import { workDetail } from "../../shell/state.ts";
import type { PageActionHost } from "../../shell/action-host.ts";

export function createReviewActions(host: PageActionHost) {
	const { shell, c, askModal, close, toPrompt, redraw } = host;
	function reviews() {
		const task = shell.selectedTask(host.ctx.cwd);
		return reviewGroups(shell.reviewBatches(host.ctx.cwd), historyFor(shell.work(host.ctx.cwd), "work", task?.id));
	}
	function closeChanges() { const open = host.state.changes; host.state.changes = undefined; open?.model.close(); }
	function review(id?: string, passive = false) {
		const task = shell.selectedTask(host.ctx.cwd), groups = reviews();
		const group = id ? groups.find((item) => item.id === id) : groups.findLast((item) => item.report) ?? groups.at(-1);
		if (!group) return askModal({ kind: "choice", title: "Review changes", text: "No recorded changes are available for this Work context.", options: [["Back", () => {}]] });
		const { files, notice, approved } = reviewInventory(host.ctx.cwd, group);
		const inline = host.state.place === "work" && workDetail(c()) && shell.settings(host.ctx.cwd).driver === "model";
		const stamp = `${group.batch?.request}:${group.batch?.reportId}`;
		closeChanges();
		const state = host.state, generation = shell.generation, subject = shell.subject, connection = shell.editor.connection, context = host.ctx, key = shell.taskKey(task?.id);
		const current = () => host.state === state && shell.on && shell.active && shell.generation === generation && shell.subject === subject && shell.taskKey(shell.selectedTask(host.ctx.cwd)?.id) === key;
		const handbacks = () => {
			if (!current()) return;
			askModal({ kind: "choice", title: "Handbacks", text: "Newest first. Each review contains only that handback's recorded changes. Marks stay with their exact comparisons for this session.",
				options: [...groups.toReversed().map((item): [string, () => void] => [
					`${item.label} · ${safeText(item.report?.summary ?? "Not yet handed back").slice(0, 70)}`,
					() => { if (current()) review(item.id); },
				]), ["Back", () => { if (current()) review(group.id); }]] });
		};
		const index = groups.indexOf(group), adjacent = (offset: number) => () => { if (current()) review(groups[index + offset].id); };
		const modal: Review = reviewNavigator({ files, request: group.batch?.request ?? 1, task: task ? `${task.id}: ${task.name}` : null,
			partial: group.batch?.partial ?? false, connection, manual: inline, redraw: () => {
				if (inline && host.state.changes?.model === modal) {
					if (modal.reader) host.state.sel.work = "change:reader";
					else if (host.state.sel.work === "change:reader") host.state.sel.work = `change:file:${modal.selected}`;
				}
				redraw();
			}, marks: group.batch?.reviewed, approved, scope: group.label, notice,
			...(groups.length > 1 ? { handbacks, handback: { index, total: groups.length,
				...(index > 0 ? { older: adjacent(-1) } : {}), ...(index < groups.length - 1 ? { newer: adjacent(1) } : {}),
			} } : {}),
			current: () => painting(() => current() && shell.editor.connection === connection && (inline
				? host.state.changes?.model === modal && host.state.place === "work" && workDetail(c()) && !host.state.workCards && workPanel(c())
					&& shell.settings(host.ctx.cwd).driver === "model" && stamp === `${group.batch?.request}:${group.batch?.reportId}`
				: host.state.modal === modal)),
			warn: (message) => { if (host.ctx === context && shell.active && shell.generation === generation) context.ui.notify(safeText(message), "warning"); },
		});
		if (inline) {
			host.state.changes = { group: group.id, model: modal, passive }; host.state.changesSelected = group.id;
			if (!passive) {
				close(false); host.state.workCards = undefined; host.state.workPanel = true;
				host.state.inPanel = true; host.state.chatFocus = undefined; host.state.sel.work = files.length ? "change:file:0" : `change:group:${group.id}`;
				delete host.state.scroll["work:changes"]; host.state.reveal = true; toPrompt(false);
			}
		} else askModal(modal);
		if (!passive && !inline) modal.preview();
	}
	return { reviews, review, closeChanges };
}
