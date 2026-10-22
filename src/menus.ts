/** Pair's menus: Home (Pair / Specs), a spec's Spec planning and Task progress views with their task menus, and the menus after work
 * is handed back. Each choice is local code or one Shell.dispatch; none asks the model to operate Pair. What is offered is core/menu.ts. */
import type { ExtensionCommandContext, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Question } from "./ask.ts";
import { handBack, notices, taskActions, viewerActions, type Action } from "./core/menu.ts";
import { answerQuestions, approveTask, completeTask, reopenTask, setArchived, startable, type TaskView } from "./core/plan.ts";
import { deletePlan } from "./core/plan-store.ts";
import { reopened, type End } from "./core/status.ts";
import type { Diff } from "../protocol/diff.ts";
import { closeDiff, diff as showDiff } from "./adapter.ts";
import { reviewDiff } from "./diff.ts";
import type { Connected } from "./editor.ts";
import { reviewChanges } from "./effects.ts";
import { menu, type MenuAction, type MenuResult, type MenuRow } from "./menu.ts";
import type { Purpose, Run, Scope } from "./run.ts";
import type { Shell, View } from "./shell.ts";
import { findTask, optionsOf, parseSpec, slug, summaryOf, type Item } from "./tasks.ts";

const LABEL: Record<Action, string> = {
	start: "Start task", continue: "Continue task", prompt: "Additional prompt…", check: "Check progress", view: "View changes", review: "Review changes",
	complete: "Mark task complete", reopen: "Reopen task", planning: "Open in Spec planning",
	discuss: "Discuss task…", answer: "Answer open questions", decisions: "Review decisions", prepare: "Prepare task brief", approve: "Approve task brief",
	close: "Close",
};
const VIEW: Record<View, string> = { planning: "Spec planning", progress: "Task progress" };
const SEPARATOR = "────";
type Ctx = ExtensionContext & Partial<Pick<ExtensionCommandContext, "waitForIdle">>;
const answerOf = (item: Item) => item.fields.Answer ?? item.fields["Out of scope"];

export type Menus = ReturnType<typeof menus>;

export function menus(shell: Shell, sync: (ctx: ExtensionContext) => void) {
	let open = 0;
	/** Where to go once the menus on the stack have closed: a choice that moves to another place rather than opening a child page. */
	const then: { next?: () => Promise<MenuResult> } = {};
	const go = (next: () => Promise<MenuResult>): MenuAction => { then.next = next; return "closed"; };
	async function top(first: () => Promise<MenuResult>): Promise<MenuResult | undefined> {
		if (open) return undefined; // One menu at a time; the open one keeps its place.
		let next: (() => Promise<MenuResult>) | undefined = first, result: MenuResult | undefined;
		while (next) { then.next = undefined; result = await next(); next = then.next; }
		return result;
	}

	/** One page. An action's error is shown on the page it came from, which stays open. */
	async function page(ctx: Ctx, crumbs: string[], rows: () => MenuRow[], detail?: () => string | undefined): Promise<MenuResult> {
		const generation = shell.generation;
		let problem = "";
		const guard = <T>(fn: () => T, fallback: T): T => {
			try { return fn(); } catch (error) { problem = (error as Error).message; return fallback; }
		};
		open++;
		try {
			return await menu(ctx, crumbs, () => guard(rows, []).map((row) => ({ ...row, action: row.action && (async () => {
				problem = "";
				try { return await row.action!(); }
				catch (error) { problem = (error as Error).message; ctx.ui.notify(problem, "error"); }
			}) })), () => shell.generation === generation, () => {
				const body = guard(() => detail?.(), undefined);
				return [problem, body].filter(Boolean).join("\n\n");
			}, undefined, shell.pages);
		} finally { open--; }
	}

	// --- Home: Pair / Specs ---
	const home = (ctx: Ctx) => page(ctx, ["Pair"], () => [
		{ label: "Pair", action: () => pairList(ctx) },
		{ label: "Specs", action: () => specList(ctx) },
		...(shell.on && !shell.spec && shell.ledger.has(shell.taskKey()) ? [{ label: LABEL.view, action: () => viewer(ctx, "view") }] : []),
		...(shell.on ? [{ label: "Exit Pair", action: () => exit(ctx) }] : []),
	]);
	const pairList = (ctx: Ctx) => page(ctx, ["Pair", "Pair"], () => [
		{ label: "Without a spec", action: (): MenuAction => {
			shell.leave(ctx);
			ctx.ui.notify("Pair is on without a spec: type what to work on.", "info");
			return "closed";
		} },
		...shell.specs(ctx.cwd).filter((spec) => !spec.archived).map((spec) => ({ label: spec.name, action: () => enter(ctx, spec.name) })),
	]);
	const specList = (ctx: Ctx) => page(ctx, ["Pair", "Specs"], () => {
		const specs = shell.specs(ctx.cwd);
		return [
			{ label: "New spec…", action: () => newSpec(ctx) },
			...specs.filter((spec) => !spec.archived).map((spec) => ({ label: spec.name, action: () => enter(ctx, spec.name, "planning") })),
			...(specs.some((spec) => spec.archived) ? [{ label: "Archived specs", action: () => archivedList(ctx) }] : []),
		];
	});
	const archivedList = (ctx: Ctx) => page(ctx, ["Pair", "Specs", "Archived specs"], () => shell.specs(ctx.cwd).filter((spec) => spec.archived)
		.map(({ name }) => ({ label: name, action: () => page(ctx, ["Pair", "Specs", "Archived specs", name], () => [
			{ label: "Restore", action: async (): Promise<MenuAction> => { await shell.changePlan(ctx, (plan) => setArchived(plan, false), name); return "parent"; } },
			{ label: "Delete spec…", action: () => remove(ctx, name) },
		]) })));
	async function newSpec(ctx: Ctx): Promise<MenuAction> {
		const name = (await ctx.ui.input("Pair › Specs › New spec", "Name"))?.trim();
		if (!name) return;
		if (shell.specs(ctx.cwd).some((spec) => spec.name === slug(name))) throw new Error(`A spec named ${slug(name)} already exists; open it from the list.`);
		return enter(ctx, name, "planning");
	}
	/** NAME becomes the current spec, shown in VIEW; Back returns to the list it was chosen from. */
	function enter(ctx: Ctx, name: string, view?: View) {
		shell.open(ctx, name, view);
		return specPage(ctx);
	}

	// --- a spec: Spec planning and Task progress ---
	/** The current spec in the current view. Opened directly (Options, a command, hand-back), Back goes Home. */
	const place = (ctx: Ctx, task?: string): Promise<MenuResult> => !shell.spec ? home(ctx) : specPage(ctx, task).then((result) => result === "back" ? home(ctx) : result);
	const switchView = (ctx: Ctx, view: View, task?: string): MenuAction => {
		shell.view = view;
		shell.persist();
		shell.show(ctx);
		return go(() => place(ctx, task));
	};
	async function specPage(ctx: Ctx, task?: string): Promise<MenuResult> {
		const view = shell.view, name = shell.spec!, other: View = view === "planning" ? "progress" : "planning";
		const crumbs = ["Pair", `${VIEW[view]} — ${name}`];
		if (task) {
			const result = await taskPage(ctx, crumbs, task);
			if (result !== "back") return result;
		}
		return page(ctx, crumbs, () => {
			const rows: MenuRow[] = [];
			const tail = [{ label: SEPARATOR }, { label: `${VIEW[other]} — ${name}`, action: () => switchView(ctx, other) },
				{ label: "Archive spec", action: () => archive(ctx, name) }, { label: "Delete spec…", action: () => remove(ctx, name) }, { label: "Exit Pair", action: () => exit(ctx) }];
			let plan;
			try { plan = shell.load(ctx.cwd).view; } catch { return tail; } // The page says why; deleting or leaving stays possible.
			rows.push(...plan.tasks.map((item) => ({ label: `${item.id}. ${item.name} · ${status(ctx, view, item)}`, action: () => taskPage(ctx, crumbs, item.id) })));
			if (view === "planning") {
				rows.push({ label: "Discuss the plan…", action: () => discuss(ctx) });
				if (plan.tasks.length > 1) rows.push({ label: "Suggest order", action: () => request(ctx, { task: null, view, purpose: "plan", scope: { spec: name, plan: "order" } }, "Suggest the implementation order.") });
			}
			return [...rows, ...tail];
		}, () => {
			const { view: plan } = shell.load(ctx.cwd);
			const empty = view === "planning" ? "No tasks yet: Discuss the plan… to set the goal and draft them." : "No task has an approved brief yet: approve one in Spec planning.";
			return [plan.goal ? `Goal: ${plan.goal.split("\n")[0].slice(0, 200)}` : "",
				...plan.problems.map((problem) => `${problem.line ? `Line ${problem.line}: ` : ""}${problem.message}`),
				view === "planning" ? !plan.tasks.length && empty : !plan.tasks.some((item) => item.approved) && empty].filter(Boolean).join("\n");
		});
	}
	function status(ctx: Ctx, view: View, task: TaskView) {
		if (view === "planning") return [task.stage, task.openQuestions && `${task.openQuestions} open question${task.openQuestions === 1 ? "" : "s"}`,
			task.changedSinceApproval && "changed since approval", task.goalChanged && "goal changed"].filter(Boolean).join(" · ");
		return shell.label(ctx.cwd, task) ?? (task.approved ? "approved" : "brief not approved");
	}
	function taskPage(ctx: Ctx, crumbs: string[], id: string) {
		const view = shell.view;
		const find = () => {
			const { plan, view: planView } = shell.load(ctx.cwd);
			const task = planView.tasks.find((item) => item.id === id);
			if (!task) throw new Error(`The plan has no task ${id}.`);
			return { task, detail: findTask(parseSpec(plan.content), id)! };
		};
		return page(ctx, [...crumbs, `Task ${id}`], () => {
			const { task } = find();
			return taskActions(view, task, { progress: shell.work(ctx.cwd).progress[id] ?? {}, changes: shell.ledger.has(shell.taskKey(id)) }).map((action) => row(ctx, action, task));
		}, () => {
			const { task, detail } = find();
			const questions = view === "planning" ? detail.questions.map((item) => `${item.id}: ${item.text}${item.checked ? ` — ${answerOf(item)}` : ""}`) : [];
			return [`${task.name} · ${status(ctx, view, task)}`, ...notices(task), summaryOf(detail), ...questions].filter(Boolean).join("\n");
		});
	}

	// --- actions ---
	const row = (ctx: Ctx, action: Action, task?: TaskView): MenuRow => ({ label: LABEL[action], action: () => perform(ctx, action, task) });
	const idle = (ctx: Ctx) => { if (!ctx.isIdle()) throw new Error("Pi is still working. Wait for it to finish, or stop it first."); };
	/** Start a model request. TASK (null for none) becomes the selection and VIEW the view, so typed follow-ups go to the same place. */
	function request(ctx: Ctx, { task, view, purpose, scope }: { task?: string | null; view: View; purpose?: Purpose; scope?: Scope }, text: string): MenuAction {
		idle(ctx);
		if (task !== undefined) shell.selection = task ?? undefined;
		shell.view = view;
		shell.persist();
		shell.dispatch(ctx, text, purpose, scope);
		return "done";
	}
	/** TASK (if any) can be worked on now; checked before asking for text, so a refusal never costs what the user typed. */
	function workable(ctx: Ctx, task: TaskView | undefined) {
		idle(ctx);
		if (task && !shell.load(ctx.cwd).view.tasks.some((item) => item.id === task.id && startable(item))) {
			throw new Error(`Task ${task.id} cannot be worked on: its brief is not approved, or it is complete.`);
		}
	}
	/** Work on TASK (or, without a spec, on what was asked): the model writes or guides, by who writes. */
	function work(ctx: Ctx, task: TaskView | undefined, text: string) {
		workable(ctx, task);
		return request(ctx, { task: task?.id, view: "progress" }, text);
	}
	const input = async (ctx: Ctx, title: string, placeholder: string) => (await ctx.ui.input(title, placeholder))?.trim() || undefined;
	async function discuss(ctx: Ctx, task?: TaskView): Promise<MenuAction> {
		idle(ctx);
		const text = await input(ctx, `Pair › Spec planning — ${shell.spec}${task ? ` › Task ${task.id}` : ""} › Discuss`, task ? "What would you like to discuss or change?" : "What should change in the plan?");
		return text === undefined ? undefined : request(ctx, { task: task?.id ?? null, view: "planning", purpose: "plan", scope: { spec: shell.spec, ...(task ? { task: task.id } : {}), plan: "discuss" } }, text);
	}

	async function perform(ctx: Ctx, action: Action, task?: TaskView): Promise<MenuAction> {
		const id = task?.id ?? "", spec = shell.spec;
		switch (action) {
			case "start": case "continue":
				return work(ctx, task, task ? `${action === "start" ? "Start" : "Continue"} task ${id}: ${task.name}.` : "Continue.");
			case "prompt": {
				workable(ctx, task);
				const text = await input(ctx, `Pair › ${task ? `Task ${id}: ${task.name}` : "Without a spec"} › Additional prompt`, "What should the model do next?");
				return text ? work(ctx, task, text) : undefined;
			}
			case "check": return request(ctx, { task: id, view: "progress", purpose: "progress", scope: { spec, task: id } }, `Check progress on task ${id}: ${task!.name}.`);
			case "view": case "review": return viewer(ctx, action, task);
			case "complete":
				await shell.changePlan(ctx, (plan) => completeTask(plan, id));
				shell.show(ctx);
				return go(() => place(ctx));
			case "reopen":
				await shell.changePlan(ctx, (plan) => reopenTask(plan, id));
				shell.progress(ctx.cwd, id, () => reopened());
				shell.show(ctx);
				return;
			case "planning": return switchView(ctx, "planning", id);
			case "discuss": return discuss(ctx, task);
			case "answer": case "decisions": return decide(ctx, id, action === "answer");
			case "prepare": return request(ctx, { task: id, view: "planning", purpose: "plan", scope: { spec, task: id, plan: "prepare" } }, `Prepare the brief for task ${id}: ${task!.name}.`);
			case "approve":
				await shell.changePlan(ctx, (plan) => approveTask(plan, id));
				shell.show(ctx);
				return;
			case "close": return "parent";
		}
	}

	/** Answer open questions, or Review decisions: the question UI with each current answer first. Code saves what changed; no model call. */
	async function decide(ctx: Ctx, id: string, unanswered: boolean): Promise<MenuAction> {
		const items = findTask(parseSpec(shell.load(ctx.cwd).plan.content), id)!.questions.filter((item) => item.checked !== unanswered);
		const changed: Record<string, string> = {};
		for (let first = 0; first < items.length; first += 5) { // The question UI takes five at a time.
			const batch = items.slice(first, first + 5);
			const questions: Question[] = batch.map((item) => {
				const now = item.checked ? answerOf(item) : undefined;
				return { label: item.id, question: item.text, options: [...(now ? [`${now} (current)`] : []), ...optionsOf(item).filter((option) => option !== now)].slice(0, 5) };
			});
			const generation = shell.generation;
			const answers = await shell.ask(ctx, questions, new AbortController().signal, `Pair › Task ${id} › ${LABEL[unanswered ? "answer" : "decisions"]}`,
				() => shell.generation === generation);
			if (answers.every((answer) => !answer)) break;
			answers.forEach((answer, i) => {
				const text = answer?.answer.replace(/ \(current\)$/, "");
				if (text && text !== answerOf(batch[i])) changed[batch[i].id] = text;
			});
		}
		if (Object.keys(changed).length) await shell.changePlan(ctx, (plan) => answerQuestions(plan, id, changed));
	}

	/** The recorded changes for TASK (or the work without a spec), read-only in the editor beside this menu, with why each file changed and what can
	 * follow. The menu lists the files too, so without an editor viewer (or when it fails) nothing is lost. Leaving the menu closes the editor's view. */
	async function viewer(ctx: Ctx, kind: "view" | "review", task?: TaskView): Promise<MenuResult> {
		const kept = shell.ledger.get(shell.taskKey(task?.id));
		if (!kept) throw new Error("No changes are recorded for this in this session.");
		let review: Diff | undefined, problem = "";
		const files = reviewChanges(kept.slices);
		try { review = reviewDiff(ctx.cwd, kept.slices.at(-1)!.request, task ? `${task.id}: ${task.name}` : null, kind === "view", files, kept.why); }
		catch (error) { problem = (error as Error).message; }
		const connected = review && await shell.editor.connection;
		let shown: Connected | undefined;
		if (review && connected?.capabilities.has("diff")) {
			try { await showDiff(connected.send, review, connected.signal); shown = connected; }
			catch (error) { problem = `The editor could not show the changes: ${(error as Error).message}`; }
		}
		const list = review ? review.files.map((file) => `${file.path}${file.why ? ` — ${file.why}` : ""}${file.changedSince ? " (changed since)" : ""}${file.unavailable ? ` (not shown: ${file.unavailable})` : ""}`)
			: files.map((file) => file.path);
		try {
			return await page(ctx, ["Pair", task ? `Task ${task.id}` : "Without a spec", LABEL[kind]], () => viewerActions(kind, { task: !!task }).map((action) => row(ctx, action, task)),
				() => [problem, ...list].filter(Boolean).join("\n"));
		} finally {
			if (shown) void closeDiff(shown.send, review!.id, shown.signal).catch(() => { /* The editor closed it already, or is gone. */ });
		}
	}

	async function archive(ctx: Ctx, name: string): Promise<MenuAction> {
		if (name === shell.spec) shell.canSwitch(ctx, undefined);
		await shell.changePlan(ctx, (plan) => setArchived(plan, true), name);
		if (name === shell.spec) shell.leave(ctx);
		return go(() => home(ctx));
	}
	const remove = (ctx: Ctx, name: string) => page(ctx, ["Pair", name, "Delete spec"], () => [{ label: "Delete spec", action: (): MenuAction => {
		if (name === shell.spec) shell.canSwitch(ctx, undefined);
		deletePlan(shell.file(ctx.cwd, name));
		if (name === shell.spec) shell.leave(ctx);
		return go(() => home(ctx));
	} }], () => `Delete ${name}? This removes its plan and Pair's progress and notes for it; project files and chat history stay.`);

	async function exit(ctx: Ctx): Promise<MenuAction> {
		shell.on = false;
		shell.closeMenus();
		if (!ctx.isIdle()) { ctx.abort(); await ctx.waitForIdle?.(); }
		shell.runs.clear();
		shell.persist();
		sync(ctx);
		shell.show(ctx);
		ctx.ui.notify("Pair is off.", "info");
		return "closed";
	}

	return {
		exit,
		home: (ctx: Ctx) => top(() => home(ctx)),
		/** The current spec's view, or Home without one. */
		options: (ctx: Ctx) => top(() => shell.on ? place(ctx) : home(ctx)),
		/** After a work run: finished (an explicit report) or an interim checkpoint. Nothing opens for other endings or while a menu is open. */
		handBack(ctx: Ctx, run: Run, end: End) {
			let task: TaskView | undefined;
			try { task = run.scope.task && run.scope.spec === shell.spec ? shell.load(ctx.cwd).view.tasks.find((item) => item.id === run.scope.task) : undefined; }
			catch { /* An unreadable plan offers no completion; the notice already said what happened. */ }
			const actions = handBack(end, { task: !!task });
			if (!actions.length) return;
			const summary = end === "ready" ? [run.report!.summary, run.report!.checks && `Checks: ${run.report!.checks}`].filter(Boolean).join("\n") : "Paused after a change.";
			return top(async () => {
				const result = await page(ctx, ["Pair", task ? `Task ${task.id}: ${task.name}` : "Without a spec"], () => actions.map((action) => row(ctx, action, task)), () => summary);
				return result === "back" ? place(ctx) : result;
			});
		},
	};
}
