/** Work articles describe the item on screen. Only related sections appear in the rail. */
import { effectiveRun, type Profile } from "../../core/work/profile.ts";
import type { HelpProvider, HelpSection } from "./content.ts";

const list = (...lines: string[]) => lines.map(line => `- ${line}`).join("\n");
const chatWidth = "`}` — Expand or restore chat when it's open beside the page. You can also click the arrow at the chat's left edge. `]` still folds the chat.";
const mode = (p: Readonly<Profile>) => `**${p.driver === "user" ? "You drive" : "Model drives"} · Learning ${p.learning.enabled ? "on" : "off"}**`;
function role(p: Readonly<Profile>) {
	const help = { hints: "Pair points out where to look and what the code needs to do.", examples: "Pair explains with a small example.", solution: "Pair shows and explains code you can write." };
	return [p.driver === "user" ? "**You drive:** the user writes and saves the code. Pair provides guidance." : "**Model drives:** Pair makes the changes you request. You review the result.",
		p.driver === "user" ? `**Help level:** ${help[p.help]}` : `**Model pauses:** ${p.pauses === "small" ? "Pair stops after one small change so you can review it." : "Pair works through this task before stopping for review."}`,
		list(`**Test style:** ${p.create === "asked" ? "write tests only when asked." : p.create === "with" ? "write tests alongside code changes." : "write tests before the code (TDD)."}`,
			`**Run tests:** ${p.create === "tdd" ? "after each change while Tests first is selected. Your other run preference is kept." : effectiveRun(p) === "each" ? "after each change." : p.run === "handback" ? "before handing the result back to you." : "only when asked."}`),
		p.learning.enabled ? "**Learning on** adds lessons without changing who writes the code." : "**Learning off** means work without starting a lesson path. Saved lessons and their checks remain."];
}
function approach(p: Readonly<Profile>) {
	return [p.learning.approach === "checked" ? "**Practice with feedback** starts with what you think, then uses questions or saved code changes for practice and feedback."
		: "**Explain with examples** uses **Read** explanations and **Code** examples. Read does not need a file location. A new walkthrough does not require a quiz or a coding exercise.",
		...(p.learning.approach === "checked" ? [p.driver === "user" ? "**You drive:** coding practice usually uses **Exercise** Steps where you write and save code. **Questions** can check ideas that code alone cannot show."
			: "**Model drives:** practice normally uses **Questions** about code Pair wrote. An **Exercise** is for when you explicitly choose to write code yourself; it does not change this Work's driver."] : []),
		"Changing this preference does not remove checks from a saved lesson."];
}
const memory = ["**Learning memory** is used automatically during learning. Relevant notes help connect ideas across projects and guide examples and practice.",
	"You review each proposed note before it is saved and can edit or decline it. `Settings` → `Learning memory` explains how it helps; browsing and searching saved notes are not available there yet."];

export const workLearnHelp: HelpProvider = c => {
	const { topic, profile, work } = c;
	const section = (id: string, title: string, paragraphs: string[]): HelpSection => ({ id, title, topic, paragraphs });
	const learningMemory = () => section("learning-memory", "Learning memory", memory);
	if (!["page:work", "page:tasks", "page:learn", "dialog:work-activity", "dialog:work-error", "dialog:work-tasks", "dialog:lessons", "dialog:work-result", "dialog:work-cards", "dialog:lesson-chat"].includes(topic)) return [];
	if (!work || !profile) return [section("work", "Work", ["No Work is selected here. Choose a Work on `Home`, or choose `New work` to start with a goal."])];
	if (work.stale) return [section("work", "Work", ["This task is no longer available here. Go back to the task list or choose the Work again on `Home`."])];
	const organisation = work.linked ? "**With a Plan:** tasks are shared, but this Work keeps its own Driving, Learning and progress. The Plan does not choose those settings."
		: work.tasks ? "**Without a Plan:** this task list belongs to this Work, along with its Driving, Learning and progress."
		: "**Without a Plan:** you are working directly on a goal. Driving and Learning still belong to this Work.";
	const build = profile.learning.enabled && work.focus === "build" ? "**Learning is off for this task.** Use its normal chat or turn learning back on to resume the saved lesson." : undefined;
	const yourRole = () => section("work-role", "Your role", [...role(profile), organisation, ...(build ? [build] : [])]);
	const where = c.foreignProject ? "**Project preview:** you are reading saved work from another project. Browsing keeps Pi here. Switch projects before sending a request there."
		: c.preview ? "**Preview:** you are reading a saved Work. Browsing does not switch the Work Pi is using." : undefined;
	const state = [mode(profile), organisation, ...(where ? [where] : []), ...(work.finished ? ["This Work is **Finished**. You can still read it. Use `Manage Work` to reopen it before making changes."] : [])];
	const chat = section("work-chat", work.taskId ? "Task conversation" : "Work chat", [work.taskId ? "Use the prompt to talk about this task. Check the `Send to` line before sending. The conversation stays with the task."
		: "**Work chat** is where you make progress on a goal. Write what you want to do in the prompt. You do not need a Plan or a task list to start.", ...state,
		...(work.taskId && work.focus === "build" ? ["Turning learning back on restores the task’s lessons without sending a request or changing who writes the code."] : [])]);
	const tasks = section("work-tasks", "Work and tasks", [work.linked ? "A **Work** keeps your progress on a goal. This one follows a **Plan**, a shared list of tasks. Other Works using the Plan keep their own progress." : "A **Work** keeps your progress on a goal. This task list belongs only to this Work.",
		"Choose a task to read its details and conversation. **Looking is not starting.**",
		...(work.done ? ["This task is **Done**. `Reopen task` reopens it if you need more changes."] : work.acceptedTask === false ? ["Choose `Consult task Plan` to review the task. Accept its details in the Plan before starting it here."] : ["`Begin task` (`b`) asks Pair to begin with the task's instructions. `Mark task completed` marks it done only when you choose it."]), ...state]);
	const activity = section("work-activity", "Activity and errors", ["**Activity** shows what Pair is doing for this request. You can keep reading while it works.",
		"Open `Details` when shown to see the steps so far. On a red warning row, click `View` or press `v` in navigation to see what failed. `!` also works.",
		"`Close` keeps the warning while Activity is running. Handled errors disappear when it finishes; an error that stops the request stays viewable. Technical errors stay out of Pair chat; Pi keeps them in its session. `Dismiss` clears the warning; it does not retry the step or undo saved changes."]);
	const result = section("work-result", "Review the result", ["**Handed back** means Pair has file changes for you to review. Read the summary and which tests or other checks ran. Research and read-only reviews show their findings as the reply, without a separate handback. **Blocked** means Pair needs something before it can continue; read the reason and follow up in the prompt.",
		"Open **Interval** beside the conversation to look through the recorded files and cards for that piece of work.",
		work.taskId || work.tasks ? "A report never completes a task for you. Ask for changes, or choose `Mark task completed` when you accept the result. `Finish Work` is a separate action." : "Ask for changes in Work chat, or use `Finish Work` when the goal is met. A report does not finish the Work."]);
	const files = section("work-files", "Changed files", ["**Model · this interval** groups only the files and cards recorded for that piece of work. Use its arrows to look at an earlier or later result.",
		"In **Changed files**, open a file to compare its recorded bytes before and after the change for that interval, not an earlier baseline or today's file. Counts are independent of a full-replacement preview; a bounded comparison that cannot count reliably says so. No model file changes recorded does not mean the working tree is clean.",
		"On the Work page, **Review working tree** (`g`) captures current saved files vs HEAD on demand, including pre-existing changes. Tracked changes and untracked files are labelled separately. Ignored/private paths are omitted and preview limits are shown. This read-only view does not stage files, send them to the model, create an interval or supply a Learning exercise. Reopen it to refresh.",
		"Viewing a change does not apply it or accept the result. In terminal-only sessions, review inline in Pair; PgUp/PgDn scroll the diff."]);
	const cards = section("work-cards", "Work cards", ["A **card** holds an explanation or guidance. It does not always need highlighted code: Learning can also use plain reading, examples and practice.",
		"**Here in Work → Interval → Cards**, cards are notes attached to code. **Code** explains it, **Change** describes an edit, and **User writes** gives you guidance.",
		...state,
		profile.driver === "user" ? "**You drive:** expect guidance for code you write and save, often a **User writes** card." : "**Model drives:** expect **Change** notes and **Code** explanations for the changes Pair makes.",
		!profile.learning.enabled ? "**Learning off:** these are Work notes, not a lesson path. Saved lessons and their checks are not removed."
			: build ?? (profile.learning.approach === "explain" ? "**Learning on · Explain with examples:** lessons use **Read** explanations, which need no file, and **Code** examples. A new walkthrough has no required quiz or exercise."
				: profile.driver === "user" ? "**Learning on · Practice with feedback:** lessons can include **Read** and **Code** explanations, **Questions**, and **Exercise** Steps where you write code."
				: "**Learning on · Practice with feedback:** lessons normally use **Questions** about code Pair wrote. An **Exercise** is for when you explicitly choose to write code yourself."),
		"Open a card under **Interval** → **Cards**, or choose `See cards` when available. Use its chat for questions about it.", chatWidth,
		"**Saved cards keep their meaning when settings change.** If a **User writes** card offers a check, write and save your changes first, then use `Check my changes` when offered."]);
	const lessons = section("learn-lessons", "Lessons", ["A **Lesson** teaches part of your goal. Its **Steps** are short explanations, examples or things to try. A **check** asks you to answer a question or show a change you saved.",
		"Learning is not limited to highlighted code: **Read** can be plain text, **Code** shows a file example, **Question** asks for an answer, and **Exercise** asks you to write code.",
		work.savedPath ? "Click a saved Lesson, or highlight it and press `Enter`, to open it. On the Task page, `Open current exercise` or `Continue current lesson` returns to the pending work. Reading does not send a prompt, grade a Step or advance the path."
			: !profile.learning.enabled ? "Turn Learning on in `Settings` → `Work profile` before starting lessons."
			: build ?? "`Start learning` asks Pair to prepare a path. Just selecting a task does not start a lesson.",
		...(profile.learning.enabled && work.taskId ? ["`Manage task` contains `Model implements task` and `Mark task completed` / `Reopen task`. The model action implements the approved task requirements, including work not yet taught; it does not complete learning checks or accept the task. Review the scope and confirm before it starts. After the final lesson, `Review deliverable` opens the requirements for comparison. Use Task chat to discuss the result. Accepting the task, finishing the Work and finishing its Plan are separate choices."] : []), ...state]);
	if (topic === "dialog:work-error" || topic === "dialog:work-activity") return [activity];
	if (topic === "dialog:work-result") return [result, files, cards];
	if (topic === "dialog:work-cards") return [cards];
	if (topic === "dialog:lesson-chat") return [section("learn-chat", "Learning chat", ["This is the saved conversation for the lesson or Step you opened. Close it and use the prompt to follow up. Check the `Send to` line before sending."]), lessons];
	if (topic === "dialog:work-tasks") return [tasks];
	if (topic === "dialog:lessons") return [lessons];
	if (topic === "page:tasks") return [section("work-discussion", "Task-list changes", ["Use this conversation to discuss the **list of tasks**, not to carry out one task. Opening it sends nothing.", work.linked ? "Ask explicitly to add a new Plan task. To revise an existing one, discuss it in the Plan. Each Work keeps its own progress." : "Describe the task you want to add to this Work. To do the work itself, open the task's own conversation.", ...state]), yourRole()];
	if (topic === "page:learn") {
		const lesson = work.lesson, how = section("learn-approach", "Learning style", profile.learning.enabled ? approach(profile) : ["**Learning is off** for this Work. Changing a preference does not erase saved lessons or their checks. Turn Learning on before asking for teaching or using lesson checks."]);
		if (!lesson) return [{ ...lessons, paragraphs: [...lessons.paragraphs,
			...(work.taskId && work.savedPath ? ["The task brief and **Lessons** scroll separately. Press `Tab` or `Shift+Tab` to move focus between them, or scroll the section under the pointer."] : []), chatWidth] }, how, yourRole(), ...(profile.learning.enabled ? [learningMemory()] : [])];
		const checks = lesson.remaining ? `**${lesson.remaining} ${lesson.remaining === 1 ? "check" : "checks"} left.**` : "**No checks left in this lesson.**";
		const text = { read: "**Read** explains one idea. Read it at your own pace; opening it does not pass a check.", code: "**Code** explains an idea using real lines in a file. Open the location to see them in a connected editor. This is an example, not a request to edit.",
			try: lesson.implemented ? "The model **implemented** this Exercise. No practice pass was recorded; it no longer blocks Next lesson." : lesson.approved ? "You **approved** this Exercise without passing a check. It no longer blocks Next lesson." : lesson.example === "shown" ? "This is a **worked example**, not a submitted check. It does not block Next lesson. In the current lesson, `Let me try this step` brings back the exercise." : lesson.example === "pending" ? "Pair hasn't saved this example yet. It won't count as shown until it's ready. You can return to the exercise with `Let me try this step`." : lesson.done ? "This **Exercise** has passed. You can reread its guidance and feedback; you don't need to submit your code again." : lesson.native ? "**Exercise** asks you to make a change to its one pinned file. Save a real target change, then choose `Check my changes`. Use `Attach output` to include selected results as learner-reported—not run by Pair. Chat and other file saves are not included. After a failed check, new attached output can retry the same saved revision without another edit." : "**Exercise** asks you to make a change. Follow the guidance in the file, save your code, then use `Check my changes`. If the check does not pass, read the feedback, revise and save before trying again.",
			question: lesson.done ? "You already answered this **Question**. Read the feedback here. There is no second submission, and a wrong answer does not add a review lesson." : "**Question** gives you one attempt. Selecting an answer with Enter, Space or a click submits it. Read the feedback. Right or wrong, the question is finished; the lesson does not advance or add a review automatically." };
		return [section("learn-step", "Lesson and Steps", [lesson.kind ? text[lesson.kind] : "This lesson has no Steps to read yet.",
			...(lesson.native && lesson.current && lesson.kind === "try" && !lesson.example && !lesson.done && profile.learning.enabled && !work.finished ? ["Choose `Model implements step` beneath the text and confirm its scope to have Pair change the actual files for only this Exercise. Your Work's driver stays the same. A successful implementation ends this Exercise without a practice pass or advancing the lesson."] : []),
			...(lesson.native && lesson.current && lesson.kind === "try" && !lesson.done && lesson.example !== "shown" && profile.learning.enabled && !work.finished ? ["If the requested change is no longer needed, choose `Approve step` and confirm. This is not a passed check."] : []),
			...(lesson.kind === "try" && !lesson.example && !lesson.approved && !lesson.implemented && profile.driver === "model" ? ["This saved **Exercise** is an exercise for you to write code. It does not switch this Work away from **Model drives**."] : []),
			work.finished ? "This Work is **Finished**. You can reread the lesson. Reopen the Work before continuing it." : !lesson.current ? "This is a **read-only** lesson. Its saved answers and checks are here to reread, not submit again."
				: !profile.learning.enabled ? `${checks} Read the saved lesson here. Turn Learning on in \`Settings\` → \`Work profile\` before asking for teaching or using lesson checks.`
				: !lesson.taught || lesson.needsCheck ? "Use `Start lesson` to ask Pair to prepare the missing teaching or check. This does not move to another lesson."
				: `${checks} ${lesson.remaining ? lesson.native ? "Answer each remaining Question. For each remaining Exercise, pass its check, ask Pair to implement it, view a worked example, or approve it if the change is no longer needed. " : "Answer each remaining Question and pass each remaining Exercise. " : ""}${lesson.finalTaskLesson ? "Choose `Return to task review` when ready. This ends the lesson path and opens the task brief and Task chat without sending a model request or accepting the deliverable." : "Choose `Next lesson` when you're ready. It opens the next lesson if one remains; it does not complete the task."}`,
			"`Manage lesson` → `Model implements steps` hands over only pending coding Exercises in the current Lesson. Questions stay yours; a successful handoff records implementation, not a practice pass. Cancel or Esc returns to the menu without starting a request.",
			"**Lesson chat** is about the whole lesson. **Step chat** is for questions about the selected Step.", chatWidth]), lessons, how, yourRole()];
	}
	const main = work.pane === "files" ? files : work.pane === "cards" ? cards : work.pane === "activity" ? activity : work.pane === "tasks" ? tasks : !work.done && work.progress === "handed-back" ? result : chat;
	return [main, ...[chat, ...(work.tasks ? [tasks] : []), result, files, cards, activity, yourRole()].filter(article => article !== main)];
};
