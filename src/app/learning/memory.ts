/** Human review is the only bridge from detailed local evidence to compact global observations. */
import { realpathSync } from "node:fs";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { currentStep, expectRevision } from "../../core/learning/lesson.ts";
import { proposeObservation, type MemoryProposal } from "../../core/memory/evidence.ts";
import { LearningMemory, validateObservationDraft } from "../../core/memory/memory.ts";
import { MEMORY_RECALL_GUIDANCE, recallObservations, type MemoryQuery } from "../../core/memory/recall.ts";
import * as store from "../workspace.ts";
import type { Permissions } from "../../permissions/index.ts";
import type { Run } from "../requests/run.ts";
import type { Shell } from "../session.ts";

/** One bounded read, captured by this request; never writes local history, lesson state or global observations. */
export async function recallLearningMemory(shell: Shell, permissions: Permissions, ctx: ExtensionContext, run: Run, id: string, query: MemoryQuery, signal?: AbortSignal): Promise<string> {
	const expected = run.memory, subject = run.scope.workId, token = run.lesson && { ...run.lesson }, session = ctx.sessionManager.getSessionId();
	if (!expected?.enabled || !subject || !token || run.purpose !== "guide" || run.codeCheck || !run.memoryTopic) throw new Error("Recall requires memory enabled before this Work learning request began.");
	const guard = () => {
		signal?.throwIfAborted(); run.controller.signal.throwIfAborted();
		if (permissions.requireRun(ctx.cwd, id, "pair_lesson") !== run || !shell.on || !shell.canTeach(ctx.cwd, run) || ctx.sessionManager.getSessionId() !== session || run.lesson?.revision !== token.revision) throw new Error("The memory query's lesson request ended or changed.");
		if (currentStep(expectRevision(shell.work(ctx.cwd, subject), run.scope.task, token.revision))?.id !== token.step) throw new Error("The current lesson step changed; no memory was recalled.");
		return true;
	};
	guard();
	if (store.entryOf(ctx.cwd, subject)?.onPlan) await shell.requireSavedPlan(subject);
	guard();
	const memory = new LearningMemory(), snapshot = memory.readEnabled(expected, guard);
	if (run.memoryRecall && JSON.stringify(run.memoryRecall.query) !== JSON.stringify(query)) throw new Error("Only one concept/context query is allowed per captured learning request; do not enumerate memory topics.");
	const recalled = run.memoryRecall ?? recallObservations(snapshot.observations, query, run.memoryTopic!, run.memoryProject, snapshot.projectLinks);
	memory.readEnabled(snapshot, guard);
	run.memoryRecallSnapshot = snapshot; run.memoryRecall = recalled;
	return JSON.stringify({ guidance: MEMORY_RECALL_GUIDANCE, recall: recalled });
}

export async function reviewLearningMemory(shell: Shell, permissions: Permissions, ctx: ExtensionContext, run: Run, id: string, proposal: MemoryProposal, signal?: AbortSignal): Promise<string> {
	const expected = run.memory, subject = run.scope.workId, token = run.lesson && { ...run.lesson }, session = ctx.sessionManager.getSessionId();
	if (!expected?.enabled || !subject || !token || run.purpose !== "guide" || !ctx.hasUI) throw new Error("Reviewed memory needs an enabled, interactive Work learning request. Enable it in Options before starting a new request.");
	const cancelled = AbortSignal.any([run.controller.signal, ...(signal ? [signal] : [])]);
	const identity = JSON.stringify([realpathSync(ctx.cwd), subject, run.scope.contextId]);
	const original = proposeObservation(shell.work(ctx.cwd, subject), run.scope.task, identity, proposal);
	if (!run.memoryProject) throw new Error("This request has no captured memory project; start a new learning request.");
	let draft = { ...structuredClone(original.draft), project: { ...run.memoryProject } };
	const guard = () => {
		cancelled.throwIfAborted();
		if (permissions.requireRun(ctx.cwd, id, "pair_lesson") !== run || !shell.on || !shell.canTeach(ctx.cwd, run) || ctx.sessionManager.getSessionId() !== session || run.lesson?.revision !== token.revision) throw new Error("The memory proposal's lesson request ended or changed; nothing was saved.");
		const work = shell.work(ctx.cwd, subject);
		if (currentStep(expectRevision(work, run.scope.task, token.revision))?.id !== token.step || proposeObservation(work, run.scope.task, identity, proposal).evidence.fingerprint !== original.evidence.fingerprint) throw new Error("The Work learning evidence changed; review a fresh proposal.");
		new LearningMemory().readEnabled(expected);
		return true;
	};
	guard();
	if (run.memoryReviewed.has(proposal.evidence)) throw new Error("This evidence was already offered in this request. Do not reopen a rejected or skipped proposal.");
	run.memoryReviewed.add(proposal.evidence);
	const fields = ["concept", "context", "summary"] as const;
	for (;;) {
		guard(); validateObservationDraft(draft);
		const choices = ["Reject observation", "Save observation", ...fields.map((field) => `Edit ${field}`), "Change assistance", ...(original.evidence.kind === "reasoning" ? ["Change interpretation"] : [])];
		const answer = (await shell.ask(ctx, [{ label: "Memory", closed: true,
			question: `Review learning memory\nProject: ${draft.project.name}\nConcept: ${draft.concept}\nContext: ${draft.context}\n${draft.summary}\n${draft.kind} · ${draft.outcome} · assistance ${draft.assistance}\nObserved ${draft.observedAt}\n\nCheck accuracy, help received and privacy. The project name is saved with this observation. No code, transcripts, project paths or secrets belong in global memory. Validation cannot detect every sensitive detail. This is evidence, not a permanent ability label.\n\nLocal evidence (not saved globally):\n${original.evidence.text.slice(0, 2000)}${original.evidence.text.length > 2000 ? "\n[Excerpt; full evidence remains in this lesson.]" : ""}`,
			options: choices }], cancelled, "Review learning memory"))[0];
		guard();
		if (!answer || answer.answer === choices[0]) return "The observation was rejected or skipped; nothing was saved. Do not propose it again unless the user explicitly asks.";
		if (answer.answer === "Save observation") {
			guard();
			if (store.entryOf(ctx.cwd, subject)?.onPlan) await shell.requireSavedPlan(subject);
			guard();
			await new LearningMemory().approve(expected, draft, guard);
			return "The user reviewed and saved this compact learning observation. It grants no mastery, progress or tool authority. Start a new learning request to query the updated memory; the original consent and recall snapshots are not refreshed by saving.";
		}
		if (answer.answer === "Change assistance") {
			const response = (await shell.ask(ctx, [{ label: "Help", closed: true, question: "How much assistance did this demonstration need? Independent means you reasoned or applied it without the solution being supplied.", options: ["Keep current assistance", "unknown", "assisted", "independent"] }], cancelled, "Review assistance"))[0];
			guard(); if (response && ["unknown", "assisted", "independent"].includes(response.answer)) draft.assistance = response.answer as typeof draft.assistance;
		} else if (answer.answer === "Change interpretation") {
			const response = (await shell.ask(ctx, [{ label: "Evidence", closed: true, question: "A self-report is not a demonstration. A correct statement can still conceal confusion. Preserve what this reasoning actually shows.", options: ["Keep current interpretation", "Self-report only", "Reasoning demonstrated", "Reasoning difficulty"] }], cancelled, "Review interpretation"))[0];
			guard();
			if (response?.answer === "Self-report only") { draft.kind = "self-report"; draft.outcome = "reported"; }
			else if (response?.answer === "Reasoning demonstrated" || response?.answer === "Reasoning difficulty") { draft.kind = "reasoning"; draft.outcome = response.answer === "Reasoning demonstrated" ? "demonstrated" : "difficulty"; }
		} else {
			const field = fields.find((field) => answer.answer === `Edit ${field}`);
			if (!field) throw new Error("Choose an explicit memory review action.");
			const value = await permissions.readInput(ctx, `Memory ${field} · conceptual text only; Escape keeps the previous text`, cancelled);
			guard(); if (value?.trim()) draft = { ...draft, [field]: value.trim() };
		}
	}
}
