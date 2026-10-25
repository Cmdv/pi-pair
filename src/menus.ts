/** Pair's menus: the same navigation tree, with Plan and Work as its two purposes.
 *   Home → Work → With a plan → a plan's Work page → a task
 *   Home → Plan → Existing plans → a plan's Plan page → a task
 * Options opens from the composer or over any page (Back returns there): the pairing style, the current plan's page, Home, notes.
 * Back walks up that tree, also when the menus come back after a model request ends: a request remembers the page it was started from.
 * Each choice is local code or one Shell.dispatch; none asks the model to operate Pair. What is offered, in what order, is core/menu.ts. */
import type { ExtensionCommandContext, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Diff } from "../protocol/diff.ts";
import { closeDiff, diff as showDiff, open as openInEditor } from "./adapter.ts";
import type { Question } from "./ask.ts";
import { handBack, notices, taskActions, viewerActions, type Action } from "./core/menu.ts";
import { addTasks, answerQuestions, approveTask, completeTask, reopenTask, setArchived, setTaskOrder, startable, type TaskView } from "./core/plan.ts";
import { deletePlan } from "./core/plan-store.ts";
import { openGuidance, promptLabel } from "./core/notes.ts";
import { controlsFor, type Settings } from "./core/settings.ts";
import { styleChosen } from "./core/work.ts";
import { reopened, type End } from "./core/status.ts";
import { reviewDiff } from "./diff.ts";
import type { Connected } from "./editor.ts";
import { reviewChanges } from "./effects.ts";
import { INDENT, menu, OFF, TOGGLE, type MenuAction, type MenuResult, type MenuRow } from "./menu.ts";
import type { Place, Purpose, Run, Scope } from "./run.ts";
import type { Shell, View } from "./shell.ts";
import { findTask, optionsOf, parsePlan, SECTIONS, slug, summaryOf, type Item, type Task } from "./tasks.ts";

const LABEL: Record<Action, string> = {
	start: "Start task", continue: "Continue task", prompt: "Additional prompt", check: "Check progress", view: "View changes", review: "Review changes",
	complete: "Mark task complete", reopen: "Reopen task", plan: "Edit task plan",
	discuss: "Discuss task", answer: "Answer open questions", decisions: "Review decisions", prepare: "Generate task brief", approve: "Settle task brief",
	close: "Close",
};
const VIEW: Record<View, string> = { plan: "Plan", work: "Work" };
const SEPARATOR = "────────";
/** A saved line as a menu row's text: a line that is only bold stays `**Heading**`, for the clients to colour; other Markdown bold is dropped. */
const plainRow = (line: string) => {
	const heading = /^\s*\*\*([^*]+?):?\*\*:?\s*$/.exec(line);
	return heading ? `**${heading[1]}**` : line.trimEnd().replace(/\*\*(.+?)\*\*/g, "$1");
};
const OPENING = "What should this plan solve?";
/** The pairing style as the user reads it: each control and its choices, in the order Tab cycles through them. */
const STYLE: { [K in keyof Settings]: { label: string; values: Record<Settings[K], string> } } = {
	driver: { label: "Who writes", values: { model: "Model", user: "User" } },
	learning: { label: "Learning explanations", values: { off: "Off", on: "On" } },
	help: { label: "Help level", values: { hints: "Hints", examples: "Examples", solution: "Solution" } },
	pauses: { label: "Model pauses",
		values: { small: "After each small change", task: "After finishing the task" } },
	create: { label: "Create tests", values: { asked: "Only when asked", with: "With changes", tdd: "Before implementation (TDD)" } },
	run: { label: "Run tests",
		values: { asked: "Only when asked", handback: "Before task hand-back", each: "After each change" } },
};
const TDD_RUN = "Before implementation (TDD) runs tests after each change; choose another Create tests option to change Run tests.";
const valueOf = (settings: Settings, key: keyof Settings) =>
	key === "run" && settings.create === "tdd" ? `${STYLE.run.values.each} (set by TDD)` : (STYLE[key].values as Record<string, string>)[settings[key]];
type Ctx = ExtensionContext & Partial<Pick<ExtensionCommandContext, "waitForIdle">>;
/** Where a menu opens: a view's plan list, or further down to a plan and one of its tasks. */
type Destination = { view: View; planName?: string; task?: string };
const answerOf = (item: Item) => item.fields.Answer ?? item.fields["Out of scope"];
const date = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { day: "2-digit", month: "2-digit", year: "2-digit" });

export type Menus = ReturnType<typeof menus>;

export function menus(shell: Shell, sync: (ctx: ExtensionContext) => void) {
	let open = 0;
	/** Where to go once the menus on the stack have closed: a choice that moves to another place rather than opening a child page. */
	const then: { next?: () => Promise<MenuResult> } = {};
	const go = (next: () => Promise<MenuResult>): MenuAction => { then.next = next; return "closed"; };
	/** The page on screen, for the status strip: it leaves out what the page's breadcrumb says. */
	let strip: Ctx | undefined;
	function shown(ctx: Ctx | undefined, breadcrumb: string | undefined) {
		strip = breadcrumb === undefined ? undefined : ctx;
		if (shell.breadcrumb === breadcrumb) return;
		shell.breadcrumb = breadcrumb;
		try { if (ctx) shell.show(ctx); } catch { /* The session was replaced meanwhile. */ }
	}
	async function top(first: () => Promise<MenuResult>): Promise<MenuResult | undefined> {
		if (open) return undefined; // One menu at a time; the open one keeps its place.
		let next: (() => Promise<MenuResult>) | undefined = first, result: MenuResult | undefined;
		try { while (next) { then.next = undefined; result = await next(); next = then.next; } }
		finally { shown(strip, undefined); } // The strip says everything again once no page does.
		return result;
	}

	/** One page. An action's error is shown on the page it came from, which stays open. Options can open over it (unless OPTIONS is false),
	 * and Back from Options comes back to it. */
	async function page(ctx: Ctx, crumbs: string[], rows: () => MenuRow[], detail?: () => string | undefined, options = true): Promise<MenuResult> {
		const generation = shell.generation;
		let problem = "";
		const guard = <T>(fn: () => T, fallback: T): T => {
			try { return fn(); } catch (error) { problem = (error as Error).message; return fallback; }
		};
		open++;
		try {
			return await menu(ctx, crumbs, () => { shown(ctx, crumbs.join(" › ")); return guard(rows, []).map((row) => ({ ...row, action: row.action && (async () => {
				problem = "";
				try { return await row.action!(); }
				catch (error) { problem = (error as Error).message; ctx.ui.notify(problem, "error"); }
			}) })); }, () => shell.generation === generation, () => {
				const body = guard(() => detail?.(), undefined);
				return [problem, body].filter(Boolean).join("\n\n");
			}, options ? () => optionsPage(ctx) : undefined, shell.pages);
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

	const noteRows = (ctx: Ctx, task?: string): MenuRow[] => {
		let notes;
		try { notes = Object.values(shell.work(ctx.cwd).notes).filter((note) => !task || note.task === task); }
		catch { return []; } // The page says why the work file cannot be read; its other rows stay usable.
		const check = openGuidance(notes); // The guidance being followed now: the latest request's.
		return notes.length ? [
			{ label: "Show notes", action: () => shell.showNotes(ctx) },
			...(check.length ? [{ label: `Check my changes · "${promptLabel(check[0].prompt ?? "Earlier notes", 40)}"`, action: async (): Promise<MenuAction> => {
				await shell.checkNotes(ctx, check.map((note) => note.id)); return "done";
			} }] : []),
		] : [];
	};

	// --- Home, Plan and Work ---
	const home = (ctx: Ctx, to?: Destination): Promise<MenuResult> => via(to && (() => to.view === "work" ? workSection(ctx, to) : planSection(ctx, to)),
		() => page(ctx, ["Pair"], () => [
			{ label: "Plan", action: () => planSection(ctx) },
			{ label: "Work", action: () => workSection(ctx) },
			...(shell.on && !shell.planName && shell.ledger.has(shell.taskKey()) ? [{ label: LABEL.view, action: () => viewer(ctx, "view") }] : []),
			...(shell.on && !shell.planName ? noteRows(ctx) : []),
			...(shell.on ? [{ label: "Exit Pair", action: () => exit(ctx) }] : []),
		]));
	const workSection = (ctx: Ctx, to?: Destination) => via(to && (() => withPlan(ctx, to)), () => page(ctx, ["Pair", "Work"], () => [
		{ label: "With a plan", action: () => withPlan(ctx) },
		{ label: "Without a plan", action: async (): Promise<MenuAction> => {
			shell.leave(ctx);
			const style = await chosenStyle(ctx);
			if (style !== true) return style;
			ctx.ui.notify("Work without a plan: type what to work on.", "info");
			return "closed";
		} },
	]));
	const planSection = (ctx: Ctx, to?: Destination) => via(to && (() => existingPlans(ctx, to)), () => page(ctx, ["Pair", "Plan"], () => [
		{ label: "New plan", action: () => newPlan(ctx) },
		{ label: "Existing plans", action: () => existingPlans(ctx) },
		{ label: "Archived plans", action: () => archivedPlans(ctx) },
	]));
	const planRow = (plan: ReturnType<Shell["plans"]>[number]) => `${date(plan.changed)} ${plan.name}${plan.problem ? " · cannot be read" : ""}`;
	/** A list of plans: when it is empty, say why once and go back. */
	function planList(ctx: Ctx, crumbs: string[], which: (plan: ReturnType<Shell["plans"]>[number]) => boolean, empty: string, choose: (name: string) => Promise<MenuResult>) {
		let told = false;
		return page(ctx, crumbs, () => {
			const plans = shell.plans(ctx.cwd).filter(which);
			if (!plans.length && !told) { told = true; ctx.ui.notify(empty, "info"); }
			return plans.map((plan) => ({ label: planRow(plan), action: () => choose(plan.name) }));
		});
	}
	const withPlan = (ctx: Ctx, to?: Destination) => via(to?.planName ? () => planPage(ctx, "work", to.task) : undefined,
		() => planList(ctx, ["Pair", "Work", "With a plan"], (plan) => !plan.archived && plan.workable,
			"No plan has a settled task yet: settle a task brief under Plan › Existing plans.", (name) => enter(ctx, name, "work")));
	const existingPlans = (ctx: Ctx, to?: Destination) => via(to?.planName ? () => planPage(ctx, "plan", to.task) : undefined,
		() => planList(ctx, ["Pair", "Plan", "Existing plans"], (plan) => !plan.archived, "No open plans: use New plan.", (name) => enter(ctx, name, "plan")));
	const archivedPlans = (ctx: Ctx) => planList(ctx, ["Pair", "Plan", "Archived plans"], (plan) => plan.archived, "No archived plans.",
		(name) => page(ctx, ["Pair", "Plan", "Archived plans", name], () => [
			{ label: "Restore", action: async (): Promise<MenuAction> => { await shell.changePlan(ctx, (plan) => setArchived(plan, false), name); return "parent"; } },
			{ label: "Delete plan", action: () => remove(ctx, name) },
			{ label: "Show plan file", action: () => showPlan(ctx, name) },
		]));
	async function newPlan(ctx: Ctx): Promise<MenuAction> {
		const name = (await ctx.ui.input("Pair › Plan › New plan", "Name"))?.trim();
		if (!name) return;
		if (shell.plans(ctx.cwd).some((plan) => plan.name === slug(name))) throw new Error(`A plan named ${slug(name)} already exists; open it under Existing plans.`);
		shell.open(ctx, name, "plan");
		await showPlan(ctx, shell.planName!);
		return go(() => home(ctx, { view: "plan", planName: shell.planName }));
	}
	/** NAME becomes the current plan, shown in VIEW; Back returns to the list it was chosen from. */
	function enter(ctx: Ctx, name: string, view: View) {
		shell.open(ctx, name, view);
		return planPage(ctx, view);
	}

	// --- a plan: Plan and Work ---
	const crumbsFor = (view: View) => ["Pair", `${VIEW[view]} — ${shell.planName}`];
	/** The other view, with its own parents behind it. Switching views never starts model work. */
	const switchView = (ctx: Ctx, view: View, task?: string) => go(() => home(ctx, { view, planName: shell.planName, task }));
	function planPage(ctx: Ctx, view: View, task?: string): Promise<MenuResult> {
		if (!shell.planName) return Promise.resolve("back");
		const name = shell.planName, crumbs = crumbsFor(view);
		if (shell.view !== view) { shell.view = view; shell.persist(); shell.show(ctx); } // Typed prompts follow the view the user is in.
		return via(task ? () => taskPage(ctx, view, task) : undefined, () => page(ctx, crumbs, () => {
			const rows: MenuRow[] = [];
			let plan;
			try { plan = shell.load(ctx.cwd).view; } catch { /* The page says why; deleting stays possible. */ }
			if (plan) {
				if (view === "plan" && plan.tasks.length) rows.push(settled(plan.tasks) ? { label: "Work on this plan", action: () => switchView(ctx, "work") }
					: { label: `${OFF}Work on this plan`, action: () => { throw new Error("Settle every task before working on the plan."); } }, { label: SEPARATOR });
				if (view === "plan" && !plan.tasks.length) rows.push({ label: "Set the goal", action: () => discuss(ctx, undefined, OPENING) });
				rows.push(...plan.tasks.map((item) => ({ label: `${item.id}. ${item.name} · ${status(ctx, view, item)}`, action: () => taskPage(ctx, view, item.id) })));
				rows.push({ label: SEPARATOR });
				if (view === "plan") {
					rows.push({ label: "Add task", action: () => newTask(ctx) });
					if (plan.tasks.length) rows.push({ label: "Discuss plan", action: () => discuss(ctx) });
					if (plan.tasks.length > 1) rows.push({ label: "Change task order", action: () => reorder(ctx) });
				} else rows.push(...noteRows(ctx), { label: "Edit plan", action: () => switchView(ctx, "plan") });
			}
			if (view === "plan") rows.push({ label: "Plan options", action: () => planOptions(ctx, name) });
			return rows;
		}, () => {
			const { view: plan } = shell.load(ctx.cwd);
			const next = view === "plan" ? (!plan.tasks.length ? "Set the goal to draft tasks, or add a task." : !settled(plan.tasks) && "Settle every task to start work.")
				: plan.tasks.some((item) => item.approved && !item.completed) ? "Choose a task to start or continue."
				: plan.tasks.length && plan.tasks.every((item) => item.completed) ? "All tasks are complete." : "Settle a task brief in Plan before starting work.";
			return [plan.goal ? `Goal: ${plan.goal.split("\n")[0].slice(0, 200)}` : "",
				...plan.problems.map((problem) => `${problem.line ? `Line ${problem.line}: ` : ""}${problem.message}`), next].filter(Boolean).join("\n");
		}));
	}
	/** Every task is settled (or already complete): the plan can be worked on. */
	const settled = (tasks: TaskView[]) => tasks.length > 0 && tasks.every((item) => item.approved || item.completed);
	/** A task's standing, as its row and its own page both say it. */
	function status(ctx: Ctx, view: View, task: TaskView) {
		if (view === "plan") return [task.openQuestions && `${task.openQuestions} open question${task.openQuestions === 1 ? "" : "s"}`, // What waits on the user, first.
			task.completed ? "Complete" : task.approved ? "✓" : task.ready ? "Brief ready" : task.outlined ? "Draft" : "Empty",
			task.changedSinceApproval && "changed since settled", task.goalChanged && "goal changed"].filter(Boolean).join(" · ");
		return shell.label(ctx.cwd, task) ?? (task.approved ? "Not started" : "Brief not settled");
	}
	function taskPage(ctx: Ctx, view: View, id: string) {
		const opened = new Set<string>(); // The parts opened on this page: the page itself shows the Summary only.
		const find = () => {
			const { plan, view: planView } = shell.load(ctx.cwd);
			const task = planView.tasks.find((item) => item.id === id);
			if (!task) throw new Error(`The plan has no task ${id}.`);
			return { task, detail: findTask(parsePlan(plan.content), id)! };
		};
		/** Every saved part after the Summary that has content (Questions only if there are questions), as the lines shown under its row. The task section is the brief. */
		const parts = (detail: Task) => SECTIONS.filter((name) => name !== "Summary" && detail.sections[name]?.text && (name !== "Questions" || detail.questions.length)).map((name) => ({
			name, label: name === "Task" ? "Brief" : name,
			lines: (name === "Questions" ? detail.questions.flatMap((item) => [`${item.id}: ${item.text}`, ...(item.checked ? [`  Answer: ${answerOf(item)}`] : [])]).join("\n")
				: detail.sections[name]!.text).split("\n").map(plainRow)
				.filter((line, i, all) => line || (i && all[i - 1])), // Plain rows: no other Markdown, and no run of blank lines.
		}));
		return page(ctx, [...crumbsFor(view), `Task ${id}`], () => {
			const { task, detail } = find();
			const list = parts(detail);
			// An open part's lines sit under its row, indented. The parts come first: reading before deciding, and above any action such as Settle.
			const folds: MenuRow[] = task.hasBrief && list.length ? [...list.flatMap((part): MenuRow[] => [{ label: `${opened.has(part.name) ? "▾" : "▸"} ${part.label}${TOGGLE}`,
				action: () => { if (!opened.delete(part.name)) opened.add(part.name); } }, ...(opened.has(part.name) ? part.lines.map((line) => ({ label: INDENT + line })) : [])]),
				{ label: SEPARATOR }] : [];
			return [...folds, ...taskActions(view, task, { progress: shell.work(ctx.cwd).progress[id] ?? {}, changes: shell.ledger.has(shell.taskKey(id)) }).map((action) => row(ctx, action, task)),
				...(view === "work" ? noteRows(ctx, id) : [])];
		}, () => {
			const { task, detail } = find();
			// Recorded changes last only for the session they were made in.
			const earlier = view === "work" && !task.completed && shell.work(ctx.cwd).progress[id]?.outcome === "ready" && !shell.ledger.has(shell.taskKey(id))
				? "It was handed back in an earlier session, so its changes cannot be reviewed here: Check progress inspects the current code." : "";
			return [[`${bold(ctx, task.name)} · ${status(ctx, view, task)}`, ...notices(task), earlier].filter(Boolean).join("\n"), summaryOf(detail)].filter(Boolean).join("\n\n");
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
			throw new Error(`Task ${task.id} cannot be worked on: its brief is not settled, or it is complete.`);
		}
	}
	/** Work on TASK (or, without a plan, on what was asked): the model writes or guides, by who writes. Its hand-back follows. */
	function work(ctx: Ctx, task: TaskView | undefined, text: string) {
		workable(ctx, task);
		return request(ctx, { task: task?.id, view: "work" }, text);
	}
	const input = async (ctx: Ctx, title: string, placeholder: string) => (await ctx.ui.input(title, placeholder))?.trim() || undefined;
	/** Discuss one task or the whole plan, returning to where the discussion started. */
	async function discuss(ctx: Ctx, task?: TaskView, question?: string): Promise<MenuAction> {
		idle(ctx);
		const planName = shell.planName!;
		const text = await input(ctx, `Pair › Plan — ${planName}${task ? ` › Task ${task.id}` : ""} › ${task ? "Discuss task" : question ? "Set the goal" : "Discuss plan"}`,
			question ?? (task ? "What would you like to discuss or change?" : "What should change in the goal or task breakdown?"));
		return text === undefined ? undefined : request(ctx, { task: task?.id ?? null, view: "plan", purpose: "plan",
			scope: { planName, ...(task ? { task: task.id } : {}), step: "discuss" }, returnTo: { view: "plan", planName, ...(task ? { task: task.id } : {}) } }, text);
	}

	async function perform(ctx: Ctx, action: Action, task?: TaskView): Promise<MenuAction> {
		const id = task?.id ?? "", planName = shell.planName!;
		switch (action) {
			case "start": case "continue": {
				workable(ctx, task);
				const style = await chosenStyle(ctx);
				if (style !== true) return style;
				return work(ctx, task, task ? `${action === "start" ? "Start" : "Continue"} task ${id}: ${task.name}.` : "Continue.");
			}
			case "prompt": {
				workable(ctx, task);
				const style = await chosenStyle(ctx);
				if (style !== true) return style;
				const text = await input(ctx, `Pair › ${task ? `Task ${id}: ${task.name}` : "Without a plan"} › Additional prompt`, "What should the model do next?");
				return text ? work(ctx, task, text) : undefined;
			}
			case "check": return request(ctx, { task: id, view: "work", purpose: "progress", scope: { planName, task: id }, returnTo: { view: "work", planName, task: id } },
				`Check progress on task ${id}: ${task!.name}.`);
			case "view": case "review": return viewer(ctx, action, task);
			case "complete":
				await shell.changePlan(ctx, (plan) => completeTask(plan, id));
				shell.show(ctx);
				return go(() => home(ctx, { view: "work", planName }));
			case "reopen":
				await shell.changePlan(ctx, (plan) => reopenTask(plan, id));
				shell.progress(ctx.cwd, id, () => reopened());
				shell.show(ctx);
				return;
			case "plan": return switchView(ctx, "plan", id);
			case "discuss": return discuss(ctx, task);
			case "answer": case "decisions": return decide(ctx, id, action === "answer");
			case "prepare": return prepare(ctx, task!, `Generate the brief for task ${id}: ${task!.name}.`);
			case "approve":
				await shell.changePlan(ctx, (plan) => approveTask(plan, id));
				shell.show(ctx);
				return "parent"; // Back to the plan's list, where the task now reads settled.
			case "close": return "parent";
		}
	}

	/** The model brings TASK's brief in line with its answers (writing it if missing), then the page opens again. */
	const prepare = (ctx: Ctx, task: TaskView, text: string) => request(ctx, { task: task.id, view: "plan", purpose: "plan", scope: { planName: shell.planName!, task: task.id, step: "prepare" },
		returnTo: { view: "plan", planName: shell.planName!, task: task.id } }, text);
	/** Answer open questions, or Review decisions: the question UI with each current answer first. Code saves what changed. The brief is drafted before
	 * its questions are answered, so once none is open the model brings it in line with what changed. */
	async function decide(ctx: Ctx, id: string, unanswered: boolean): Promise<MenuAction> {
		const items = findTask(parsePlan(shell.load(ctx.cwd).plan.content), id)!.questions.filter((item) => item.checked !== unanswered);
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
		if (!Object.keys(changed).length) return;
		await shell.changePlan(ctx, (plan) => answerQuestions(plan, id, changed));
		const task = shell.load(ctx.cwd).view.tasks.find((item) => item.id === id)!;
		if (task.openQuestions) return;
		if (!ctx.isIdle()) { ctx.ui.notify("Answers saved. Pi is busy, so the brief was not updated: discuss the task to update it.", "warning"); return; }
		return prepare(ctx, task, `Update the brief for task ${id}: ${task.name} to match its answers.`);
	}

	/** Add a task by name, without the model; an empty plan asks for its goal first. Opens the new task. */
	async function newTask(ctx: Ctx): Promise<MenuAction> {
		const before = shell.load(ctx.cwd).view;
		const goal = before.goal.trim() ? undefined : await input(ctx, `Pair › Plan — ${shell.planName} › Add task`, OPENING);
		if (!before.goal.trim() && !goal) return;
		const name = await input(ctx, `Pair › Plan — ${shell.planName} › Add task`, "Task name");
		if (!name) return;
		await shell.changePlan(ctx, (plan) => addTasks(plan, { ...(goal ? { goal } : {}), names: [name] }));
		const added = shell.load(ctx.cwd).view.tasks.find((item) => !before.tasks.some((old) => old.id === item.id));
		return added ? taskPage(ctx, "plan", added.id) : undefined;
	}
	/** Choose the order task by task; saving reorders the plan and changes no approval. */
	function reorder(ctx: Ctx) {
		const chosen: string[] = [];
		return page(ctx, [...crumbsFor("plan"), "Change task order"], () => {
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

	/** The recorded changes for TASK (or the work without a plan), read-only in the editor beside this menu, with why each file changed and what can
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
			return await page(ctx, ["Pair", task ? `Task ${task.id}` : "Without a plan", LABEL[kind]], () => viewerActions(kind, { task: !!task }).map((action) => row(ctx, action, task)),
				() => [problem, ...list].filter(Boolean).join("\n"));
		} finally {
			if (shown) void closeDiff(shown.send, review!.id, shown.signal).catch(() => { /* The editor closed it already, or is gone. */ });
		}
	}

	// --- Options and the pairing style ---
	/** Options: where the user is, with what the current state offers, then Home, the pairing style and Exit. From the composer, Back returns to the
	 * draft; over a page, to that page. The breadcrumb says the rest, so there is no text. */
	const optionsPage = (ctx: Ctx) => page(ctx, ["Pair", "Options"], () => {
		const place = shell.planName ? [{ label: `${VIEW[shell.view]} — ${shell.planName}`, action: () => go(() => here(ctx)) }] : [];
		const now = [...place, ...noteRows(ctx)];
		return [...now, ...(now.length ? [{ label: SEPARATOR }] : []),
			{ label: "Home", action: () => go(() => home(ctx)) },
			{ label: "Pairing style", action: () => stylePage(ctx, ["Pair", "Options", "Pairing style"]) },
			{ label: "Exit Pair", action: () => exit(ctx) },
		];
	}, undefined, false);
	/** A row for each control that applies now. Tab moves it to its next choice, saved at once, and starts nothing; the page stays.
	 * ACCEPT (before the first work request) keeps the style shown. */
	const stylePage = (ctx: Ctx, crumbs: string[], accept?: () => MenuAction) => page(ctx, crumbs, () => {
		const settings = shell.settings(ctx.cwd);
		return [
			...(accept ? [{ label: "Use this style", action: accept }, { label: SEPARATOR }] : []),
			...controlsFor(settings).flatMap((key) => [...(key === "create" ? [{ label: SEPARATOR }] : []), styleRow(ctx, key, settings)]),
		];
	}, undefined, false);
	/** Tab cycles a row (marked TOGGLE); Run tests is fixed while TDD is chosen, so it is said, not offered. */
	function styleRow(ctx: Ctx, key: keyof Settings, settings: Settings): MenuRow {
		if (key === "run" && settings.create === "tdd") return { label: `${STYLE.run.label}: ${valueOf(settings, key)}`, action: () => ctx.ui.notify(TDD_RUN, "info") };
		return { label: `${STYLE[key].label}: ${valueOf(settings, key)}${TOGGLE}`, action: () => {
			const values = Object.keys(STYLE[key].values), current = shell.settings(ctx.cwd)[key];
			saveStyle(ctx, { [key]: values[(values.indexOf(current) + 1) % values.length] } as Partial<Settings>);
		} };
	}
	/** Saving is the user's choice of style, so the first work request will not ask again. */
	function saveStyle(ctx: Ctx, change: Partial<Settings> = {}) {
		const work = shell.work(ctx.cwd);
		shell.saveWork(ctx.cwd, { ...work, settings: { ...work.settings, ...change }, styleChosen: true });
		sync(ctx); // Who writes decides the model's tools.
		shell.show(ctx);
	}
	/** Before the first work request for a plan (or, without one, in this session): the style, kept or changed. True to go on; otherwise where
	 * the menus go instead (Back returns to the page asked from; Esc closes them). */
	async function chosenStyle(ctx: Ctx): Promise<MenuAction | true> {
		if (styleChosen(shell.work(ctx.cwd))) return true;
		let accepted = false;
		const result = await stylePage(ctx, ["Pair", shell.planName ? `Work — ${shell.planName}` : "Without a plan", "Pairing style"],
			() => { saveStyle(ctx); accepted = true; return "parent"; });
		return accepted || (result === "closed" ? "closed" : undefined);
	}

	/** Open the plan's Markdown view in the editor, or say where it is. */
	async function showPlan(ctx: Ctx, name: string): Promise<MenuAction> {
		const path = `.pi/pi-pair/specs/${name}.md`;
		const connected = await shell.editor.connection;
		if (!connected?.capabilities.has("open")) { ctx.ui.notify(`Plan file: ${path}`, "info"); return; }
		try { await openInEditor(connected.send, path, connected.signal); }
		catch (error) { ctx.ui.notify(`Could not open the plan: ${(error as Error).message}`, "warning"); }
	}
	const planOptions = (ctx: Ctx, name: string) => page(ctx, [...crumbsFor("plan"), "Plan options"], () => [
		{ label: "Archive plan", action: () => archive(ctx, name) },
		{ label: "Delete plan", action: () => remove(ctx, name) },
		{ label: "Show plan file", action: () => showPlan(ctx, name) },
	]);
	async function archive(ctx: Ctx, name: string): Promise<MenuAction> {
		if (name === shell.planName) shell.canSwitch(ctx, undefined);
		await shell.changePlan(ctx, (plan) => setArchived(plan, true), name);
		if (name === shell.planName) shell.leave(ctx);
		return go(() => home(ctx, { view: "plan" }));
	}
	const remove = (ctx: Ctx, name: string) => page(ctx, ["Pair", "Plan", name, "Delete plan"], () => [{ label: "Delete plan", action: (): MenuAction => {
		if (name === shell.planName) shell.canSwitch(ctx, undefined);
		if (name === shell.planName) shell.leave(ctx);
		deletePlan(shell.file(ctx.cwd, name));
		return go(() => home(ctx, { view: "plan" }));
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

	/** The current plan's view, with its parents behind it; Home without a plan. */
	const here = (ctx: Ctx) => shell.on && shell.planName ? home(ctx, { view: shell.view, planName: shell.planName }) : home(ctx);
	return {
		exit,
		home: (ctx: Ctx) => top(() => home(ctx)),
		here: (ctx: Ctx) => top(() => here(ctx)),
		options: (ctx: Ctx) => top(() => shell.on ? optionsPage(ctx) : home(ctx)),
		/** A typed work request before any style was chosen: true once accepted, false when the user backs out, undefined while a menu is open. */
		async typedStyle(ctx: Ctx) {
			let accepted = false;
			const result = await top(async () => { accepted = await chosenStyle(ctx) === true; return "closed"; });
			return result && accepted;
		},
		/** A request started from a page (or one that changed the plan) has ended normally: that page again, with its parents behind it. */
		returnTo(ctx: Ctx, place: Place) {
			if (place.planName !== shell.planName || !shell.on) return undefined;
			return top(() => home(ctx, place));
		},
		/** After a work run: finished (an explicit report) or an interim checkpoint. Nothing opens for other endings or while a menu is open. */
		handBack(ctx: Ctx, run: Run, end: End) {
			let task: TaskView | undefined;
			try { task = run.scope.task && run.scope.planName === shell.planName ? shell.load(ctx.cwd).view.tasks.find((item) => item.id === run.scope.task) : undefined; }
			catch { /* An unreadable plan offers no completion; the notice already said what happened. */ }
			const actions = handBack(end, { task: !!task });
			if (!actions.length) return;
			const summary = end === "ready" ? [run.report!.summary, run.report!.checks && `Checks: ${run.report!.checks}`].filter(Boolean).join("\n") : "Paused after a change.";
			return top(async () => {
				const result = await page(ctx, ["Pair", task ? `Task ${task.id}: ${task.name}` : "Without a plan"], () => actions.map((action) => row(ctx, action, task)), () => summary);
				return result === "back" ? here(ctx) : result;
			});
		},
	};
}
