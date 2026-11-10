/** The only live append coordinator, shared by Plan actions, explicit Work chat and pair_add_tasks. */
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { checkAppend, freezeAppend } from "../../core/plans/append.ts";
import type { Run } from "../requests/run.ts";
import type { Shell } from "../session.ts";

export async function appendBatch(ctx: ExtensionContext, shell: Shell, run: Run, input: unknown, signal?: AbortSignal, toolGuard = () => {}) {
	if (!run.append || run.append.phase !== "ready" || run.binding?.operation !== "append" || run.scope.step !== "append" || !run.binding.planSnapshot) throw new Error("No unused explicit append operation belongs to this request. Make a fresh explicit addition request.");
	run.append.phase = "using";
	try {
		const runtime = shell.runtime(ctx.cwd), binding = run.binding, target = binding.planSnapshot!, connection = shell.editor.connection;
		const requestSignal = signal ? AbortSignal.any([run.controller.signal, signal]) : run.controller.signal;
		let connected: Awaited<typeof connection>;
		const live = () => {
			signal?.throwIfAborted(); run.controller.signal.throwIfAborted(); toolGuard();
			if (!run.open || run.append?.phase !== "using" || run.append.originSubject !== shell.subject || run.generation !== shell.generation || connection !== shell.editor.connection || connected?.signal.aborted) throw new Error("The originating append operation or editor changed. Make a fresh explicit addition request.");
			if (run.append.origin) runtime.validate(run.append.origin, run.controller);
			runtime.validate(binding, run.controller);
		};
		live();
		const batch = freezeAppend(runtime.inspect()!, target.planId, target.revision, input);
		const check = () => { live(); checkAppend(runtime.inspect()!, batch); };
		const state = runtime.inspect()!, plan = state.plans[batch.planId];
		const disclosure = `${batch.tasks.length} new approved task${batch.tasks.length === 1 ? "" : "s"} in Plan “${plan.title}”. ${batch.reopen ? "This reopens only the closed Plan. " : ""}No Work starts, switches task, reopens, or gains implementation scope; finished Work stays finished.`;
		if (batch.linked.length > 1) {
			const affected = batch.linked.map((id) => `“${state.works[id].title}” (${state.works[id].status})`).join(", ");
			const answers = await shell.ask(ctx, [{ label: "Shared Plan", question: `${disclosure}\nThe additions are visible to all ${batch.linked.length} linked Work items, including finished ones: ${affected}.\nAdditions: ${batch.tasks.map((task) => task.name).join("; ")}.\nConfirm shared visibility, not a second task approval.`, options: ["Cancel additions", "Append these tasks"], closed: true }], requestSignal, "Shared Plan additions", run.home);
			check();
			if (!answers[0] || answers[0].typed || answers[0].answer !== "Append these tasks") throw new Error("Append cancelled or denied. Nothing was saved; make a new explicit addition request to try again.");
		} else ctx.ui.notify(`${disclosure} Visible to ${batch.linked.length} linked Work item${batch.linked.length === 1 ? "" : "s"}.`, "info");
		check();
		connected = await connection; check();
		await shell.requireSavedPlan(batch.planId); check();
		// No queue is held during either UI or editor waits. The same checks run again at admission and rename.
		const receipt = await runtime.guard(check, (store) => store.appendPlan(batch));
		// Never acknowledge a new Plan revision into this or any older implementation grant.
		try { runtime.cancel(undefined, batch.planId); } catch (error) { receipt.warnings.push(`Append committed; request revocation failed: ${(error as Error).message}`); }
		try { shell.changed(); } catch (error) { receipt.warnings.push(`Append committed; presentation refresh failed: ${(error as Error).message}`); }
		return receipt;
	} finally { run.append.phase = "ended"; run.close(); }
}
