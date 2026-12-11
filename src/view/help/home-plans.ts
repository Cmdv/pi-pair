/** Page-local help: describe visible meaning and consequences, not a tour of other workflows. */
import type { HelpContext, HelpProvider, HelpSection } from "./content.ts";
import { safeText } from "../theme/paint.ts";
import { NEW_WORK_HINT } from "../components/sheet.ts";

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const list = (...items: string[]) => items.map(item => `- ${item}`).join("\n");
// A typed Filter is example text, not Markdown supplied by the reader.
const literal = (text: string) => safeText(text).replace(/[\\`*_[\]{}()<>#!|~]/g, "\\$&");
function preview(context: HelpContext): string[] {
	if (!context.preview || context.foreignProject) return [];
	return ["**Preview** means you are reading a saved Plan while Pi has another item open. Reading does not start a request. Choosing a saved answer still updates this Plan."];
}
function planState({ plan }: HelpContext): string {
	if (!plan) return "No Plan is selected. Choose a Plan on Home, or use `new Plan` there to describe a goal.";
	if (plan.closed) return "This Plan is **Finished**. `Manage Plan` → `Reopen Plan` makes it editable again. Messages currently go to Pi, not Plan drafting.";
	if (plan.drafting) return "The first task list is not ready. Read drafts as they arrive; `Accept` stays unavailable until drafting finishes. If the request stops, use `Turn idea into task` when no task was saved, or `Try again` to continue saved drafts and recorded answers. A choice alone is not a finished outline.";
	if (!plan.taskCount) return "This Plan has no tasks yet. Use its prompt to discuss the goal and ask Pair for a task list. Check `Send to Plan` before sending.";
	return plan.ready
		? "Every task in this Plan is **Accepted**. Accepted means the task definitions are agreed, not that the work is done."
		: `**${plan.acceptedCount} of ${count(plan.taskCount, "task")} accepted.** The task list shows what each remaining task needs before Accept is available.`;
}
function taskState({ plan }: HelpContext): string {
	const task = plan?.task;
	if (!task) return "Choose a task in the list to read its details.";
	if (plan.closed) return "This Plan is **Finished**. The task is available to read, not edit. `Manage Plan` → `Reopen Plan` makes it editable again.";
	if (plan.drafting) return "The first task list is not ready. Wait while Pair is drafting; if it stops, use `Try again` to continue saved drafts before accepting this task.";
	if (task.accepted) return "**Accepted** means you agreed to this task's details, answers, Brief and Research. It does not mean the task is done in a Work.";
	if (!task.drafted) return "**Not drafted** means the task still needs its details and Brief. Discuss what it should do in the task's prompt.";
	if (task.unanswered) return `**${count(task.unanswered, "question")} still to answer.** Read Questions, choose an answer for each, then use Submit answers.`;
	if (task.unsent) return `**${count(task.unsent, "answer")} not submitted yet.** Use Submit answers to send your saved choices to Pair.`;
	if (!task.brief) return "This task still needs a **Brief**: the instructions for carrying it out. Ask Pair to finish it before accepting.";
	return "**Ready to accept** means the details and Brief are written and all answers are submitted. `Accept` agrees to this version; it does not start work.";
}
function questions(context: HelpContext): HelpSection {
	const { plan } = context, task = plan?.task, readOnly = context.foreignProject || plan?.closed || plan?.drafting;
	const status = context.foreignProject ? "These saved answers are **read-only** in this project preview."
		: plan?.closed ? "This Plan is Finished. Its saved Questions are **read-only** until you reopen it."
		: plan?.drafting ? "The first task list is still being drafted. Saved Questions are **read-only** for now."
		: !task ? "These are the task's saved choices."
		: task.unanswered ? `${count(task.unanswered, "question")} still to answer. Saved choices stay visible while you finish the rest.`
		: task.unsent ? `${count(task.unsent, "answer")} not submitted yet. The choices are saved, but Pair has not received the changes.`
		: "All answers are submitted. Changing an answer makes Submit answers available again.";
	return { id: "plan-questions", topic: "dialog:plan-questions", title: "Task questions", paragraphs: [
		"**Questions** are choices about this task. A star marks Pair's recommendation, not an answer selected for you.", `**Now:** ${status}`,
		...(!readOnly ? [list(
			"`Other…` lets you write your own answer. Enter saves it; Esc keeps the earlier answer.",
			"Choosing an answer **saves** it immediately, but does not send a message.",
			"`Submit answers` **sends** new or changed answers once all questions are answered and Pi is idle.",
		), "**Submitting is not accepting.** A changed answer can require a fresh Accept."] : []),
	] };
}
function homeView(context: HelpContext): HelpSection {
	const home = context.home, views = home?.views;
	const summary = !views || views.length === 5 ? "Everything" : views.length ? views.join(" · ") : "Nothing";
	return { id: "home-view", topic: "dialog:home-view", title: "Filter and View", paragraphs: [
		`**Filter** [${literal(home?.filter || "name, goal or task")}]   **View** [${summary} ▾]`,
		list("**Filter** searches names, goals and task names.", "**View** hides or shows groups without changing the items."),
		...(context.topic === "dialog:home-view" ? [list(
			"**Plans** includes their linked Works.", "**Without a plan** shows separate Works.",
			"**Learning** and **Build** choose Works with Learning on or off.", "**Finished** includes finished items.",
		)] : []),
		...(home && !home.shown && home.total ? [!views?.length ? "**View is hiding every group.** Turn a choice on to show rows again." : "**No items match the current choices.** Clear Filter or change View to show more."] : []),
	] };
}

export const homePlanHelp: HelpProvider = context => {
	switch (context.topic) {
		case "page:home": {
			const home = context.home;
			const notes = [
				...(home?.current ? ["**[Current]** marks the item Pi is using, not the row you are pointing at."] : []),
				...(home?.linked ? ["**Indented Works** belong to the Plan above them. On a Plan, press **→** to select a child Work, **↑/↓** to choose a sibling, then **Enter** to open it. Each Work keeps its own progress."] : []),
				...(home?.plans && home.works ? ["A **Plan's count** shows accepted task definitions. A **Work's count** shows tasks done in that Work."]
					: home?.plans ? ["A **Plan's count** shows accepted task definitions, not completed work."] : home?.works ? ["A **Work's count** shows tasks done in that Work."] : []),
				...(home?.otherProjects ? ["Items from another project open as **previews**. Browsing them does not switch the project Pi is working in."] : []),
				...(home?.chooseProject ? ["`Choose project` changes which project's items are listed here."] : []),
			];
			return [{ id: "home", topic: "page:home", title: "Home", paragraphs: [
				"Find your Plans and Work here. Opening a row lets you **browse** it; it does not start or switch Pi's work.",
				"**Tab** and **Shift+Tab** move between the populated groups and controls. Use **↑/↓** to browse rows within the list.",
				...(home?.total ? ["Press `*` or click `* Welcome` beside Help to see the animation. Press `*` again or choose **Browse plans & works** to return to your place. In Filter, `*` is text."] : []),
				...(notes.length ? ["**In this list**", list(...notes)] : []),
				...(home && !home.total ? ["**Plan to decide; Work to start.** Below the borderless symbol animation, the centered `new Plan` (⇧P) and `new Work` (⇧W) buttons are the only creation controls. `new Plan` is focused. Describe your goal there, or use `new Work` (⇧W) to start directly. Nothing is sent until you submit a form. Decoration stops behind dialogs, help and Pi chat, without a pause control. Dark themes use teal shadows and white highlights; light themes keep the warm palette. Your terminal background stays unchanged; no color detection or background painting is needed. Pi chat stays separate."] : []),
			] }, { id: "home-plan", topic: "page:home", title: "Plan", paragraphs: [
				"A **Plan** breaks a goal into tasks. It describes **what to do** before you begin the work.",
				list("`new Plan` → describe your goal and review the suggested tasks.", "Accepting a task agrees to its definition. It does **not** mean the work is done."),
			] }, { id: "home-work", topic: "page:home", title: "Work", paragraphs: [
				"A **Work** is where you **carry out a goal** with Pi. It keeps your conversation and progress together.",
				list("`new Work` → set up work with or without a Plan.", "Works using the same Plan keep **separate progress**. A paused Learning Work can show its current lesson. Opening it lets you read without reconnecting a model conversation."),
			] }, homeView(context)];
		}
		case "dialog:home-view": return [homeView(context)];
		case "dialog:projects": return [{ id: "projects", topic: "dialog:projects", title: context.projectsTab === "manage" ? "Manage projects" : "Choose project", paragraphs: context.projectsTab === "manage" ? [list(
			"`Edit location` changes where Pair looks for a saved project. It does not move source files.",
			"`Delete saved project` removes that project's saved Plans and Work. It does not delete source files or Pi conversations. The confirmation explains what will be removed.",
		)] : [
			"A **project** is the folder your Plans and Work belong to.",
			list("Choose a project or `All projects` to change the list on Home, not Pi's working folder.", "**Current project** names Pi's working folder. Items from other folders open as previews: saved information you can read without changing it."),
		] }];
		case "page:plan": case "page:task": {
			if (context.foreignProject) return [{ id: context.topic === "page:task" ? "plan-task" : "plan", topic: context.topic, title: "Plan preview", paragraphs: [
				"This is a **preview from another project**. You can read saved tasks and conversations here, but cannot edit or accept tasks.",
				context.plan?.task ? "This page shows the task's saved text and replies, not an editable review. Reading it does not start work."
					: "Choose a task to read it. Open Pair in that project's folder to make changes. Browsing this preview does not switch projects or start work.",
				"**Driving and Learning belong to each Work, not the Plan.** Works using this Plan can have different settings.",
			] }];
			const task = context.plan?.task;
			if (!task && context.topic === "page:task") return [{ id: "plan-task", topic: "page:task", title: "Task details", paragraphs: [taskState(context)] }];
			return [
				{ id: "plan", topic: "page:plan", title: "This Plan", paragraphs: [planState(context), ...preview(context),
					...(context.plan ? ["**Driving and Learning belong to each Work, not the Plan.** Works using this Plan can have different settings."] : []),
					...(context.plan && !context.plan.closed ? ["The `Send to` or `Queue to` line names your message's destination. Opening Help does not change it."] : []),
					...(context.plan?.ready && !context.plan.closed ? [`\`${NEW_WORK_HINT}\` starts a Work from this accepted Plan. \`s\` still opens Settings.`] : []),
					"`[` folds or opens Tasks. At narrow widths, Plan chat folds before task names; `]` reads the folded chat.",
					...(context.plan ? ["`}` — Expand or restore chat when it's open beside the Plan. You can also click the arrow at the chat's left edge. `]` still folds the chat."] : []),
				] },
				...(task ? [{ id: "plan-task", topic: "page:task" as const, title: "Task details", paragraphs: [taskState(context),
					...(!task.accepted && !context.plan!.closed && !context.plan!.drafting ? ["A **draft** is a task not yet accepted. Changes to its details or answers can require you to accept it again."] : []),
				] }, ...(task.questions ? [questions(context)] : []), { id: "plan-brief", topic: "dialog:plan-brief" as const, title: "Brief and Research", paragraphs: [list(
					"**Brief** holds the instructions for carrying out this task.", "**Research** holds saved findings.",
				), "`Show brief` opens them without accepting the task or starting work."] }] : []),
				...(context.plan?.linkedWorks ? [{ id: "linked-works", topic: "dialog:manage-plan" as const, title: "Linked Works", paragraphs: [
					`**Works doing this task** lists ${count(context.plan.linkedWorks, "Work")} using this Plan. Their states describe each Work's own progress, not the Plan's Accept flag.`,
					list("Task changes affect the **shared Plan** seen by these Works.", "Each Work keeps its own progress. Opening a Work here only browses it."),
				] }] : []),
			];
		}
		case "dialog:plan-questions": return [questions(context)];
		case "dialog:plan-brief": return [{ id: "plan-brief", topic: "dialog:plan-brief", title: context.briefTab === 1 ? "Research" : "Brief", paragraphs: [
			context.briefTab === 1 ? "**Research** holds useful notes saved while looking into this task. These are findings, not work already completed."
				: "The **Brief** describes how to carry out this task: what counts as done, where to start and which checks matter.",
			"`Brief` · `Research` switches between the saved text. `Close` returns to the task.",
			"Reading either tab **does not** accept the task or start work.",
		] }];
		case "dialog:new-plan": return [{ id: "new-plan", topic: "dialog:new-plan", title: "New plan", paragraphs: [
			"**Fields**\n\n`Name` → `What do you want to work on?` → `Create plan`",
			"Use a short **Name**. In the goal, describe the result you want and any limits that matter. If you want help choosing between ideas, say so here; the model can ask before drafting tasks.",
			"The model may need more than one turn. If it stops before saving a task, `Turn idea into task` continues from recorded choices; it does not choose or accept for you.",
			list("`Create plan` asks Pair for a task list.", "If `Which Pi session?` appears, the Plan is saved only after you choose how to continue.", "`Cancel` leaves without creating it."),
		] }];
		case "dialog:new-task": return [{ id: "new-task", topic: "dialog:new-task", title: "New task", paragraphs: [
			"**Fields**\n\n`Name` → `Description` → `Add draft`",
			"Keep **Name** short; put the detail in **Description**.",
			list("`Add draft` sends your request to Pair. It creates a **draft for review**, not an accepted task.", "`Cancel` sends nothing."),
			...(context.plan?.linkedWorks ? ["This Plan is **shared with linked Works**. The new draft appears in that same Plan; it does not complete work in any of them."] : []),
		] }];
		case "dialog:task-position": return [{ id: "task-position", topic: "dialog:task-position", title: "Place new task", paragraphs: [
			"Choose the task the new draft should come before. This only **picks a position**; it does not change the Plan yet.",
			"The next form asks for a name and description. Only `Add draft` sends the request; existing tasks keep their order.",
		] }];
		case "dialog:manage-plan": return [{ id: "linked-works", topic: "dialog:manage-plan", title: "Manage Plan", paragraphs: [
			...(context.plan?.linkedWorks ? [`This Plan is linked to **${count(context.plan.linkedWorks, "Work")}**. Task changes affect their shared Plan, but each Work keeps its own progress. Delete Plan is unavailable while Works remain linked.`] : ["`Delete Plan` asks for confirmation before removing this Plan and its Pair conversation."]),
			context.plan?.closed ? "`Reopen Plan` makes this Plan editable again. It does not reopen or restart its Works."
				: list("`Leave Plan` returns Home without finishing it.", "`Finish Plan` changes the Plan's status, not its Works' completion."),
			"`Plan file` reads a generated copy of this Plan. It does not edit it.",
		] }];
		case "dialog:plan-order": return [{ id: "plan-order", topic: "dialog:plan-order", title: "Task order", paragraphs: [
			"`Move up` · `Move down` → `Save order`",
			list("Only `Save order` applies the changes.", "`Cancel` leaves the list as it was."),
			"Saving updates the **shared Plan** in every linked Work. Task numbers, acceptance and each Work's progress stay the same. Any ongoing Plan request using the old order stops.",
		] }];
		case "page:talk": return [{ id: "pi-chat", topic: "page:talk", title: "Pi chat", paragraphs: [
			"The **π tab** opens your conversation with Pi. Messages here go to Pi; Plan and Work conversations stay with their own pages.",
			list("`Home` finds another item.", "`Plan` and `Work` return to the last item chosen in each tab; a dim tab has no item to show yet."),
			"Choosing a tab **only changes what you see**.",
		] }];
		default: return [];
	}
};
