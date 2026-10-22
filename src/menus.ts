/** Pair's menus, laid out as the journey has always been:
 *   Home → Pair → With a spec → a spec's Task progress → a task      (doing the work)
 *   Home → Specs → Edit spec → a spec's Spec planning → a task      (shaping the plan)
 * Back walks up that tree, also when the menus come back after a model request ends: a request remembers the page it was started from.
 * Each choice is local code or one Shell.dispatch; none asks the model to operate Pair. What is offered, in what order, is core/menu.ts. */
import type { ExtensionCommandContext, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Diff } from "../protocol/diff.ts";
import { closeDiff, diff as showDiff, open as openInEditor } from "./adapter.ts";
import type { Question } from "./ask.ts";
import { handBack, notices, taskActions, viewerActions, type Action } from "./core/menu.ts";
import { addTasks, answerQuestions, approveTask, completeTask, reopenTask, setArchived, setTaskOrder, startable, type TaskView } from "./core/plan.ts";
import { deletePlan } from "./core/plan-store.ts";
import { reopened, type End } from "./core/status.ts";
import { reviewDiff } from "./diff.ts";
import type { Connected } from "./editor.ts";
import { reviewChanges } from "./effects.ts";
import { menu, type MenuAction, type MenuResult, type MenuRow } from "./menu.ts";
import type { Place, Purpose, Run, Scope } from "./run.ts";
import type { Shell, View } from "./shell.ts";
import { findTask, optionsOf, parseSpec, slug, summaryOf, type Item } from "./tasks.ts";

const LABEL: Record<Action, string> = {
	start: "Start task", continue: "Continue task", prompt: "Additional prompt…", check: "Check progress", view: "View changes", review: "Review changes",
	complete: "Mark task complete", reopen: "Reopen task", planning: "Open in Spec planning",
	discuss: "Discuss task…", answer: "Answer open questions", decisions: "Review decisions", prepare: "Prepare task brief", approve: "Approve task brief",
	close: "Close",
};
const VIEW: Record<View, string> = { planning: "Spec planning", progress: "Task progress" };
const SEPARATOR = "────────";
const OPENING = "What should this spec solve?";
type Ctx = ExtensionContext & Partial<Pick<ExtensionCommandContext, "waitForIdle">>;
/** Where a menu opens: a view's spec list, or further down to a spec and one of its tasks. */
type Destination = { view: View; spec?: string; task?: string };
const answerOf = (item: Item) => item.fields.Answer ?? item.fields["Out of scope"];
const date = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { day: "2-digit", month: "2-digit", year: "2-digit" });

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
	/** A page opened on the way to a destination: the child first, and this page when Back leaves the child. */
	async function via(child: (() => Promise<MenuResult>) | undefined, self: () => Promise<MenuResult>): Promise<MenuResult> {
		if (child) {
			const result = await child();
			if (result !== "back") return result;
		}
		return self();
	}
	const bold = (ctx: Ctx, text: string) => ctx.mode === "rpc" ? `**${text}**` : text; // Emacs renders a page's text as Markdown.

	// --- Home, Pair and Specs ---
	const home = (ctx: Ctx, to?: Destination): Promise<MenuResult> => via(to && (() => to.view === "progress" ? pairSection(ctx, to) : specSection(ctx, to)),
		() => page(ctx, ["Pair"], () => [
			{ label: "Pair", action: () => pairSection(ctx) },
			{ label: "Specs", action: () => specSection(ctx) },
			...(shell.on && !shell.spec && shell.ledger.has(shell.taskKey()) ? [{ label: LABEL.view, action: () => viewer(ctx, "view") }] : []),
			...(shell.on ? [{ label: "Exit Pair", action: () => exit(ctx) }] : []),
		]));
	const pairSection = (ctx: Ctx, to?: Destination) => via(to && (() => withSpec(ctx, to)), () => page(ctx, ["Pair", "Pair"], () => [
		{ label: "With a spec", action: () => withSpec(ctx) },
		{ label: "Without a spec", action: (): MenuAction => {
			shell.leave(ctx);
			ctx.ui.notify("Pair is on without a spec: type what to work on.", "info");
			return "closed";
		} },
	]));
	const specSection = (ctx: Ctx, to?: Destination) => via(to && (() => editList(ctx, to)), () => page(ctx, ["Pair", "Specs"], () => [
		{ label: "New spec…", action: () => newSpec(ctx) },
		{ label: "Edit spec", action: () => editList(ctx) },
		{ label: "Archived specs", action: () => archivedList(ctx) },
	]));
	const specRow = (spec: ReturnType<Shell["specs"]>[number]) => `${date(spec.changed)} ${spec.name}${spec.problem ? " · cannot be read" : ""}`;
	/** A list of specs: when it is empty, say why once and go back. */
	function specList(ctx: Ctx, crumbs: string[], which: (spec: ReturnType<Shell["specs"]>[number]) => boolean, empty: string, choose: (name: string) => Promise<MenuResult>) {
		let told = false;
		return page(ctx, crumbs, () => {
			const specs = shell.specs(ctx.cwd).filter(which);
			if (!specs.length && !told) { told = true; ctx.ui.notify(empty, "info"); }
			return specs.map((spec) => ({ label: specRow(spec), action: () => choose(spec.name) }));
		});
	}
	const withSpec = (ctx: Ctx, to?: Destination) => via(to?.spec ? () => specPage(ctx, "progress", to.task) : undefined,
		() => specList(ctx, ["Pair", "Pair", "With a spec"], (spec) => !spec.archived && spec.progress,
			"No spec has an approved task yet: approve a task brief under Specs › Edit spec.", (name) => enter(ctx, name, "progress")));
	const editList = (ctx: Ctx, to?: Destination) => via(to?.spec ? () => specPage(ctx, "planning", to.task) : undefined,
		() => specList(ctx, ["Pair", "Specs", "Edit spec"], (spec) => !spec.archived, "No open specs: use New spec.", (name) => enter(ctx, name, "planning")));
	const archivedList = (ctx: Ctx) => specList(ctx, ["Pair", "Specs", "Archived specs"], (spec) => spec.archived, "No archived specs.",
		(name) => page(ctx, ["Pair", "Specs", "Archived specs", name], () => [
			{ label: "Restore", action: async (): Promise<MenuAction> => { await shell.changePlan(ctx, (plan) => setArchived(plan, false), name); return "parent"; } },
			{ label: "Delete spec…", action: () => remove(ctx, name, "planning") },
			{ label: "Show spec file", action: () => showSpec(ctx, name) },
		]));
	async function newSpec(ctx: Ctx): Promise<MenuAction> {
		const name = (await ctx.ui.input("Pair › Specs › New spec", "Name"))?.trim();
		if (!name) return;
		if (shell.specs(ctx.cwd).some((spec) => spec.name === slug(name))) throw new Error(`A spec named ${slug(name)} already exists; open it under Edit spec.`);
		shell.open(ctx, name, "planning");
		await showSpec(ctx, shell.spec!);
		return go(() => home(ctx, { view: "planning", spec: shell.spec }));
	}
	/** NAME becomes the current spec, shown in VIEW; Back returns to the list it was chosen from. */
	function enter(ctx: Ctx, name: string, view: View) {
		shell.open(ctx, name, view);
		return specPage(ctx, view);
	}

	// --- a spec: Spec planning and Task progress ---
	const crumbsFor = (view: View) => view === "planning" ? ["Pair", "Specs", `${VIEW.planning} — ${shell.spec}`] : ["Pair", "Pair", `${VIEW.progress} — ${shell.spec}`];
	/** The other view of this spec, as if chosen from its own list, so Back goes up that view's tree. */
	const switchView = (ctx: Ctx, view: View, task?: string) => go(() => home(ctx, { view, spec: shell.spec, task }));
	function specPage(ctx: Ctx, view: View, task?: string): Promise<MenuResult> {
		if (!shell.spec) return Promise.resolve("back");
		const name = shell.spec, crumbs = crumbsFor(view);
		if (shell.view !== view) { shell.view = view; shell.persist(); shell.show(ctx); } // Typed prompts follow the view the user is in.
		return via(task ? () => taskPage(ctx, view, task) : undefined, () => page(ctx, crumbs, () => {
			const rows: MenuRow[] = [];
			let plan;
			try { plan = shell.load(ctx.cwd).view; } catch { /* The page says why; deleting stays possible. */ }
			if (plan) {
				if (view === "planning" && !plan.tasks.length) rows.push({ label: "Set the goal…", action: () => discuss(ctx, undefined, OPENING) });
				rows.push(...plan.tasks.map((item) => ({ label: `${item.id}. ${item.name} · ${status(ctx, view, item)}`, action: () => taskPage(ctx, view, item.id) })));
				rows.push({ label: SEPARATOR });
				if (view === "planning") {
					rows.push({ label: "New task…", action: () => newTask(ctx) });
					if (plan.tasks.length) rows.push({ label: "Make changes…", action: () => discuss(ctx) });
					if (plan.tasks.length > 1) rows.push({ label: "Change task order…", action: () => reorder(ctx) });
					if (plan.tasks.some((item) => item.approved || item.completed)) rows.push({ label: `${VIEW.progress} — ${name}`, action: () => switchView(ctx, "progress") });
				} else rows.push({ label: `${VIEW.planning} — ${name}`, action: () => switchView(ctx, "planning") });
			}
			rows.push({ label: "Archive spec", action: () => archive(ctx, name, view) }, { label: "Delete spec…", action: () => remove(ctx, name, view) },
				{ label: "Show spec file", action: () => showSpec(ctx, name) });
			return rows;
		}, () => {
			const { view: plan } = shell.load(ctx.cwd);
			const empty = view === "planning" ? !plan.tasks.length && "No tasks yet: Set the goal… drafts them, or add one with New task…."
				: !plan.tasks.some((item) => item.approved) && "No task has an approved brief yet: approve one in Spec planning.";
			return [plan.goal ? `Goal: ${plan.goal.split("\n")[0].slice(0, 200)}` : "",
				...plan.problems.map((problem) => `${problem.line ? `Line ${problem.line}: ` : ""}${problem.message}`), empty].filter(Boolean).join("\n");
		}));
	}
	/** A task's standing, as its row and its own page both say it. */
	function status(ctx: Ctx, view: View, task: TaskView) {
		if (view === "planning") return [task.completed ? "done" : task.approved ? "approved" : task.ready ? "ready for review" : task.outlined ? "draft" : "empty",
			task.openQuestions && `${task.openQuestions} open question${task.openQuestions === 1 ? "" : "s"}`,
			task.changedSinceApproval && "changed since approval", task.goalChanged && "goal changed"].filter(Boolean).join(" · ");
		return shell.label(ctx.cwd, task) ?? (task.approved ? "approved" : "brief not approved");
	}
	function taskPage(ctx: Ctx, view: View, id: string) {
		const find = () => {
			const { plan, view: planView } = shell.load(ctx.cwd);
			const task = planView.tasks.find((item) => item.id === id);
			if (!task) throw new Error(`The plan has no task ${id}.`);
			const detail = findTask(parseSpec(plan.content), id)!;
			return { task, detail, text: plan.content.split("\n").slice(detail.start, detail.end).join("\n").trim() };
		};
		return page(ctx, [...crumbsFor(view), `Task ${id}`], () => {
			const { task } = find();
			return taskActions(view, task, { progress: shell.work(ctx.cwd).progress[id] ?? {}, changes: shell.ledger.has(shell.taskKey(id)) }).map((action) => row(ctx, action, task));
		}, () => {
			const { task, detail, text } = find();
			const questions = view === "planning" ? detail.questions.map((item) => `- ${item.id}: ${item.text}${item.checked ? ` — ${answerOf(item)}` : ""}`).join("\n") : "";
			// Emacs folds what follows --- behind [more]: the whole task as saved.
			return [[`${bold(ctx, task.name)} · ${status(ctx, view, task)}`, ...notices(task)].join("\n"), summaryOf(detail), questions].filter(Boolean).join("\n\n")
				+ (ctx.mode === "rpc" ? `\n---\n${text}` : "");
		});
	}

	// --- actions ---
	const row = (ctx: Ctx, action: Action, task?: TaskView): MenuRow => ({ label: LABEL[action], action: () => perform(ctx, action, task) });
	const idle = (ctx: Ctx) => { if (!ctx.isIdle()) throw new Error("Pi is still working. Wait for it to finish, or stop it first."); };
	/** Start a model request. TASK (null for none) becomes the selection and VIEW the view, so typed follow-ups go to the same place.
	 * RETURNTO is the page that opens again when the request ends normally. */
	function request(ctx: Ctx, { task, view, purpose, scope, returnTo }: { task?: string | null; view: View; purpose?: Purpose; scope?: Scope; returnTo?: Place }, text: string): MenuAction {
		idle(ctx);
		if (task !== undefined) shell.selection = task ?? undefined;
		shell.view = view;
		shell.persist();
		const run = shell.dispatch(ctx, text, purpose, scope);
		run.returnTo = returnTo;
		return "done";
	}
	/** TASK (if any) can be worked on now; checked before asking for text, so a refusal never costs what the user typed. */
	function workable(ctx: Ctx, task: TaskView | undefined) {
		idle(ctx);
		if (task && !shell.load(ctx.cwd).view.tasks.some((item) => item.id === task.id && startable(item))) {
			throw new Error(`Task ${task.id} cannot be worked on: its brief is not approved, or it is complete.`);
		}
	}
	/** Work on TASK (or, without a spec, on what was asked): the model writes or guides, by who writes. Its hand-back follows. */
	function work(ctx: Ctx, task: TaskView | undefined, text: string) {
		workable(ctx, task);
		return request(ctx, { task: task?.id, view: "progress" }, text);
	}
	const input = async (ctx: Ctx, title: string, placeholder: string) => (await ctx.ui.input(title, placeholder))?.trim() || undefined;
	/** A planning discussion: of one task, or of the whole plan (from an empty spec, its goal and outline). Back to where it started. */
	async function discuss(ctx: Ctx, task?: TaskView, question?: string): Promise<MenuAction> {
		idle(ctx);
		const spec = shell.spec!;
		const text = await input(ctx, `Pair › ${VIEW.planning} — ${spec}${task ? ` › Task ${task.id}` : ""} › ${task ? "Discuss task" : question ? "Set the goal" : "Make changes"}`,
			question ?? (task ? "What would you like to discuss or change?" : "What should change in the plan?"));
		return text === undefined ? undefined : request(ctx, { task: task?.id ?? null, view: "planning", purpose: "plan",
			scope: { spec, ...(task ? { task: task.id } : {}), plan: "discuss" }, returnTo: { view: "planning", spec, ...(task ? { task: task.id } : {}) } }, text);
	}

	async function perform(ctx: Ctx, action: Action, task?: TaskView): Promise<MenuAction> {
		const id = task?.id ?? "", spec = shell.spec!;
		switch (action) {
			case "start": case "continue":
				return work(ctx, task, task ? `${action === "start" ? "Start" : "Continue"} task ${id}: ${task.name}.` : "Continue.");
			case "prompt": {
				workable(ctx, task);
				const text = await input(ctx, `Pair › ${task ? `Task ${id}: ${task.name}` : "Without a spec"} › Additional prompt`, "What should the model do next?");
				return text ? work(ctx, task, text) : undefined;
			}
			case "check": return request(ctx, { task: id, view: "progress", purpose: "progress", scope: { spec, task: id }, returnTo: { view: "progress", spec, task: id } },
				`Check progress on task ${id}: ${task!.name}.`);
			case "view": case "review": return viewer(ctx, action, task);
			case "complete":
				await shell.changePlan(ctx, (plan) => completeTask(plan, id));
				shell.show(ctx);
				return go(() => home(ctx, { view: "progress", spec }));
			case "reopen":
				await shell.changePlan(ctx, (plan) => reopenTask(plan, id));
				shell.progress(ctx.cwd, id, () => reopened());
				shell.show(ctx);
				return;
			case "planning": return switchView(ctx, "planning", id);
			case "discuss": return discuss(ctx, task);
			case "answer": case "decisions": return decide(ctx, id, action === "answer");
			case "prepare": return request(ctx, { task: id, view: "planning", purpose: "plan", scope: { spec, task: id, plan: "prepare" }, returnTo: { view: "planning", spec, task: id } },
				`Prepare the brief for task ${id}: ${task!.name}.`);
			case "approve":
				await shell.changePlan(ctx, (plan) => approveTask(plan, id));
				shell.show(ctx);
				return "parent"; // Back to the spec's list, where the task now reads approved.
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

	/** Add a task by name, without the model; an empty spec asks for its goal first. Opens the new task. */
	async function newTask(ctx: Ctx): Promise<MenuAction> {
		const before = shell.load(ctx.cwd).view;
		const goal = before.goal.trim() ? undefined : await input(ctx, `Pair › ${VIEW.planning} — ${shell.spec} › New task`, OPENING);
		if (!before.goal.trim() && !goal) return;
		const name = await input(ctx, `Pair › ${VIEW.planning} — ${shell.spec} › New task`, "Task name");
		if (!name) return;
		await shell.changePlan(ctx, (plan) => addTasks(plan, { ...(goal ? { goal } : {}), names: [name] }));
		const added = shell.load(ctx.cwd).view.tasks.find((item) => !before.tasks.some((old) => old.id === item.id));
		return added ? taskPage(ctx, "planning", added.id) : undefined;
	}
	/** Choose the order task by task; saving reorders the plan and changes no approval. */
	function reorder(ctx: Ctx) {
		const chosen: string[] = [];
		return page(ctx, [...crumbsFor("planning"), "Change task order"], () => {
			const tasks = shell.load(ctx.cwd).view.tasks, remaining = tasks.filter((item) => !chosen.includes(item.id));
			if (remaining.length) return remaining.map((item) => ({ label: `${item.id}. ${item.name}`, action: () => { chosen.push(item.id); } }));
			return [
				{ label: "Save order", action: async (): Promise<MenuAction> => { await shell.changePlan(ctx, (plan) => setTaskOrder(plan, chosen)); return "parent"; } },
				{ label: "Start again", action: () => { chosen.length = 0; } },
			];
		}, () => {
			const tasks = shell.load(ctx.cwd).view.tasks;
			const order = chosen.map((id, i) => `${i + 1}. ${tasks.find((item) => item.id === id)?.name ?? id}`).join("\n");
			return chosen.length < tasks.length ? `Choose task ${chosen.length + 1} of ${tasks.length}.${order ? `\n\n${order}` : ""}` : order;
		});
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

	/** Open the spec's Markdown view in the editor, or say where it is. */
	async function showSpec(ctx: Ctx, name: string): Promise<MenuAction> {
		const path = `.pi/pi-pair/specs/${name}.md`;
		const connected = await shell.editor.connection;
		if (!connected?.capabilities.has("open")) { ctx.ui.notify(`Spec file: ${path}`, "info"); return; }
		try { await openInEditor(connected.send, path, connected.signal); }
		catch (error) { ctx.ui.notify(`Could not open the spec: ${(error as Error).message}`, "warning"); }
	}
	async function archive(ctx: Ctx, name: string, view: View): Promise<MenuAction> {
		if (name === shell.spec) shell.canSwitch(ctx, undefined);
		await shell.changePlan(ctx, (plan) => setArchived(plan, true), name);
		if (name === shell.spec) shell.leave(ctx);
		return go(() => home(ctx, { view }));
	}
	const remove = (ctx: Ctx, name: string, view: View) => page(ctx, ["Pair", "Specs", name, "Delete spec"], () => [{ label: "Delete spec", action: (): MenuAction => {
		if (name === shell.spec) shell.canSwitch(ctx, undefined);
		deletePlan(shell.file(ctx.cwd, name));
		if (name === shell.spec) shell.leave(ctx);
		return go(() => home(ctx, { view }));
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

	/** The page for the current spec in the current view, with its parents behind it; Home without a spec. */
	const here = (ctx: Ctx) => shell.on && shell.spec ? home(ctx, { view: shell.view, spec: shell.spec }) : home(ctx);
	return {
		exit,
		home: (ctx: Ctx) => top(() => home(ctx)),
		options: (ctx: Ctx) => top(() => here(ctx)),
		/** A request started from a page (or one that changed the plan) has ended normally: that page again, with its parents behind it. */
		returnTo(ctx: Ctx, place: Place) {
			if (place.spec !== shell.spec || !shell.on) return undefined;
			return top(() => home(ctx, place));
		},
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
				return result === "back" ? here(ctx) : result;
			});
		},
	};
}
