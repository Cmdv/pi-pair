/** Practical help for the decision on screen. Articles never receive a decision callback. */
import { approachLabel } from "../../core/learning/approach.ts";
import { effectiveRun, type Profile } from "../../core/work/profile.ts";
import type { HelpContext, HelpProvider, HelpSection } from "./content.ts";
import { learningMemoryDescription } from "../pages/settings/memory.ts";

const list = (...items: string[]) => items.map(item => `- ${item}`).join("\n");
const runLabel = (run: Profile["run"]) => ({ asked: "Only when asked", handback: "Before task hand-back", each: "After each change" })[run];
const styleLabel = (style: Profile["create"]) => ({ asked: "Only when asked", with: "With changes", tdd: "Tests first (TDD)" })[style];
const scopeLabel = (scope: "global" | "project" | "session") => ({ global: "Everywhere", project: "This project", session: "Until Pi closes" })[scope];
const commit = (c: HelpContext) => c.setup?.editing ? "`Save Work settings` applies this draft to the Work." : "`Start work` creates the Work with this draft.";
function profile(c: HelpContext): string[] {
	const p = c.profile;
	if (!p) return ["**No current Work.** There is no Work profile to show here. Choose a Work, or choose a profile when you start a new Work. Settings for another Work are not substituted."];
	return [`**${c.dialog?.profileSource === "draft" ? "Draft choices" : "Saved settings"}: Code writer: ${p.driver === "user" ? "Human" : "Model"} · Learning ${p.learning.enabled ? "on" : "off"}.** ${c.setup ? commit(c) : c.dialog?.foreignProfile ? "These belong to the Work in this project preview. Switch to its project to change them." : "Choosing a value saves it to this Work straight away. Moving through a menu does not."}`,
		list("**Code writer** chooses who writes code. `Human`: the user writes and saves the code; Pair provides guidance. `Model`: Pair implements your requests; you review the result.",
			`**Learning: ${p.learning.enabled ? "On" : "Off"}.** On adds lessons without changing who writes code. Off works without a lesson path.`,
			`**${p.learning.enabled ? "Approach" : "Saved approach"}: ${approachLabel(p.learning.approach)}.** Explanations have no required exercises. Practice uses questions or saved code changes for checks and feedback. A changed preference does not remove a saved lesson's checks.`),
		list(...(p.driver === "user" ? [`**Help level: ${{ hints: "Hints", examples: "Examples", solution: "Solution" }[p.help]}.** Hints point you in the right direction; Examples show a small example; Solution shows and explains code you can write. Switching to Model keeps this preference without using it.`] : []),
			`**Model pauses: ${p.pauses === "small" ? "After a small change" : "After the task"}.** Choose a small, reviewable piece or a whole task before Pair hands back its work.`)];
}
function tests(c: HelpContext): string[] {
	const p = c.profile;
	if (!p) return ["Test settings belong to a Work. Choose a Work before changing them."];
	return ["**Tests** check whether code behaves as expected. These settings apply when your work involves code or tests.",
		`**${c.setup ? "Draft" : "Saved"} Test style: ${styleLabel(p.create)}. Run tests: ${runLabel(effectiveRun(p))}.** ${c.setup ? commit(c) : c.dialog?.foreignProfile ? "Switch to this Work's project to change its settings." : "Choosing a value saves it to this Work."}`,
		list("`Only when asked` writes tests when you request them. `With changes` writes relevant tests alongside the code.",
			"`Tests first (TDD)` writes tests before the implementation and runs them after each change. TDD means test-driven development.",
			"`Run tests` chooses between only on request, before handing a task back, or after each change."),
		p.create === "tdd" ? `**Tests first fixes the effective run setting to After each change.** Your saved run preference is **${runLabel(p.run)}**. It is kept and used again if you leave Tests first.`
			: `Your saved run preference is **${runLabel(p.run)}**. Tests first temporarily overrides it; it does not erase it.`];
}
function memory(): string[] { return [...learningMemoryDescription]; }
function permissions(c: HelpContext): string[] {
	const f = c.dialog?.permissions, p = f?.options;
	return ["**Permissions** decide whether a tool or file operation may go ahead, must ask you, or is denied. A **tool** is an action such as reading a file or running a command. Read the operation, inputs and proposed changes before allowing it.",
		...(f ? [`**Save to: ${scopeLabel(f.scope)}.** ${f.scope === "global" ? "Changes apply across projects." : f.scope === "project" ? "Changes apply in this trusted project." : "Temporary changes disappear when you switch or close Pi."} ${f.trusted ? "This project is trusted for permission configuration." : "This project is not trusted, so This project is not offered as a save location."}`,
			`**Current choices:** Asks appear **${p!.askPlacement === "overlay" ? "Over the page" : "In the prompt's place"}**; Ask before edits **${{ always: "Always", rules: "Use my rules", never: "Never" }[p!.askEdits]}**; Ask before other tools **${p!.askTools === "rules" ? "Use my rules" : "Never"}**; Show diffs **${p!.showDiffs ? "Before allowing" : "Not needed"}**.`,
			...(f.issues ? ["**Configuration needs attention.** Safe fallback choices are in effect. Use `Show files` to read the reported problems."] : [])] : []),
		list("**Always** asks before edits. **Use my rules** follows your saved allow, ask and deny rules. **Never** suppresses those asks; it does not override an explicit denial.",
			"`Show diffs` asks to show the proposed edit before allowing it, when an edit asks. It has no effect while edits never ask.",
			"`Tool rules` reviews saved rules. `Add rule` asks for a tool, pattern and allow/ask/deny action. `Show files` explains where configuration is saved."),
		"**Not a sandbox.** Permissions and editor safeguards do not make every operation safe. Shell commands and external tools can have effects beyond the file named in a request."];
}

export const dialogHelp: HelpProvider = c => {
	const { topic } = c;
	const section = (id: string, title: string, paragraphs: string[]): HelpSection => ({ id, title, topic, paragraphs });
	if (topic === "dialog:settings" || topic === "page:settings") {
		switch (c.dialog?.settingsSection ?? 1) {
			case 2: return [section("settings-tests", "Tests", tests(c))];
			case 3: return [section("settings-permissions", "Permissions", permissions(c)), permissionPrompt()];
			case 4: return [section("learning-memory", "Learning memory", memory())];
			default: return [section("settings-profile", "Work profile", [...profile(c), ...(c.profile ? ["`Edit goals` opens a draft for this Work's name, goal and learning goals. Save it with `Save Work settings`, or cancel the draft."] : [])])];
		}
	}
	if (topic === "dialog:work-setup" && c.setup) {
		const draft = "**Draft only.** Going back keeps your choices and typed text. `Cancel` leaves without creating a Work or saving these changes. Help does not move you to another step.";
		const p = c.profile;
		switch (c.setup.step) {
			case "details": return [section("setup-details", c.setup.editing ? "Work name and goal" : "New work", ["A **Work** keeps a goal, its conversation and its progress together.",
				c.setup.editing ? "Edit `Work name` and `Goal`. The linked Plan, if any, stays the same. `Continue to profile` reviews the remaining settings."
					: "Name your Work, then choose `Without a plan` to describe a goal, or `With a plan` to follow an agreed task list. Each Work keeps its own progress on that Plan.",
				...(!c.setup.editing ? [c.setup.plansAvailable === false ? "**No eligible Plan yet.** With a plan is unavailable until a Plan has every task accepted. You can still start without one." : "Choose a Plan in the dropdown, then `Continue to profile`. A Plan is offered only after all its tasks are accepted."] : []), draft])];
			case "profile": if (c.dialog?.settingsSection === 2) return [section("settings-tests", "Tests", [...tests(c), draft])];
				return [section("setup-profile", "Work profile", [...profile(c), c.setup.editing ? "Review the name, goal and learning goals, then choose `Save Work settings`. Removing a goal here only changes this draft."
				: c.setup.mode === "plan" ? "`Continue to start` reviews the draft before creation. Learning uses memory automatically; new notes still need your review." : "`Continue to goal` lets you describe what you want to work on.", draft])];
			case "goal": return [section("setup-goal", "Goal", ["Describe what you want to work on or learn in `Goal`. You do not need a task list. Pair uses this as the starting point for the Work.", "`Shift+Enter` adds a line. `Continue to start` reviews the draft before creation.", draft])];
			case "start": return [section("setup-start", "Start work", ["Review the name, goal or Plan and the choices you made. Nothing is created until you choose `Start work`.",
				...(p ? [`**Draft:** Code writer: ${p.driver === "user" ? "Human" : "Model"} · Learning ${p.learning.enabled ? "on" : "off"} · ${styleLabel(p.create)} · run ${runLabel(effectiveRun(p))}.`] : []),
				...(p?.learning.enabled ? ["**Learning memory:** used automatically; each new note still needs your review before saving."] : []),
				c.setup.hasPlan || c.setup.hasGoal || p?.learning.enabled ? "`Start work` saves the Work, then asks which Pi conversation to use before sending its first request. If you cancel that later conversation choice, the Work remains saved on Home."
					: "`Start work` saves the Work and focuses the prompt. With an empty Goal and Learning off, it does not send a request; you can describe what you want next.", draft])];
		}
	}
	if (["dialog:rules", "dialog:permission-rule", "dialog:permission-save", "dialog:permission-files"].includes(topic)) {
		const local = topic === "dialog:permission-save" ? ["Choose `allow` to let matching operations proceed, `ask` to request your decision, or `deny` to block them. Choosing an action saves the rule in the displayed scope.", "A pattern uses `*` as a wildcard: it matches any text there. Check how broad it is before saving. Unspecified operations may then ask."]
			: topic === "dialog:permission-rule" ? ["Review this rule's tool, pattern, action and save location. `Remove rule` deletes that saved rule; it does not approve a waiting request. `Cancel` returns without removing it."]
			: topic === "dialog:permission-files" ? ["These are the configuration locations and any reported problems. Everywhere is loaded first, then a trusted project's settings, then temporary choices. Close this reader to return; it does not edit a file."]
			: ["Filter the rules and select one to inspect its pattern and action. A rule describes which operations may go ahead, ask you, or be denied. Selecting a row does not grant a waiting tool request."];
		return [section("permission-rules", "Permission rules", local), section("settings-permissions", "Permissions", permissions(c)), permissionPrompt()];
	}
	if (topic === "dialog:learning-memory" || topic.startsWith("dialog:memory-")) return [section("learning-memory", "Learning memory", memory())];
	if (topic === "dialog:pi-session") return [section("pi-session", "Choose a Pi conversation", ["A **Pi session** is a conversation. Choose where the next request should go.", list("`Keep current session` keeps this conversation and leaves the previously open item saved.", "`Start new session` keeps the new conversation separate.", "`Resume previous session`, when offered, returns to this item's saved conversation."), "`Cancel` does not send the request. A Work already saved by Start work remains on Home. Help does not select a session or send anything."])];
	if (topic === "dialog:review") return [section("review-files", "Review changes", ["These are recorded file changes, not new permission requests. **Reading a result does not accept it or complete a task.**",
		!c.dialog?.review ? "Read this message about the recorded changes, then close it to return. Help does not open a comparison or apply a change."
			: c.dialog.review.files === 0 ? "There are no recorded file changes in this review." : "Select a file to read its overview. `Enter` opens its comparison in the connected editor, or in Pair if that preview is unavailable. The comparison shows recorded before/after text, not necessarily today's file.",
		...(c.dialog?.review ? [c.dialog.review.reader ? "You are reading the comparison in Pair. `Esc` returns to the file list; closing the review returns to the Work." : "Filter by file name to find a change. Viewing a file is not applying it again.",
			c.dialog.review.overview ? "A tick means this exact overview or comparison was viewed. It is not approval of the edit or acceptance of the task." : "Review marks are reading aids, not task completion. Use the Work's separate completion action when you accept the result."] : [])])];
	if (topic === "dialog:grade") return [section("assessment", "Answer a learning question", ["Read the question and choose one answer. In this dialog, choosing highlights an answer; only `Submit answer` sends it.", "**One attempt.** Check your selection before Submit answer. Afterwards, read the feedback. Right or wrong, answering does not advance the lesson or complete the task.", "Press Esc to leave this dialog without submitting. Help cannot choose an answer for you."])];
	if (topic === "dialog:ask") return [section("questions", "Choose your answers", ["Pair needs your choices before continuing. Open each question and select an option. A star marks a recommendation, not a required answer.", "`Other…`, when offered, lets you type your own answer. Enter keeps it in this prompt; Esc keeps the earlier answer. `Submit answers` sends the choices after every question has an answer. `Cancel` leaves without submitting these local answers."])];
	if (topic === "dialog:list") return [section("selection", "Choose an item", ["Filter by name to narrow the list, then select the item you want. The dialog's title tells you what the list is for.", "Choosing an item can open it. To leave this list instead, use Close or Esc. Opening Help does not select or open an item."])];
	if ((topic === "general" && c.dialog) || topic === "dialog:action-panel") return [section("choice", c.dialog?.selection === "reading" ? "Read this prompt" : "This choice", ["Read the message and the labelled actions before choosing. A choice may save changes or start a request; Help does neither.", c.dialog?.selection === "multiple" ? "Marked boxes show the choices in this prompt. Review them before using its confirmation action." : "Use the prompt's Cancel, Back or Close action when offered if you do not want to continue.", "Choose Close to return from Help to this same prompt without choosing an action."])];
	return [];

	function permissionPrompt() {
		return section("permission-prompts", "When a tool asks", ["An external permission prompt belongs to Pi's permission flow. It may cover Pair and cannot host this Help footer. Return to `Settings` → `Permissions` for this guide; Help does not change how that prompt works.", list("`Yes` allows the displayed operation once. `No` refuses it; `No, and say why` lets you explain.", "For tool requests, a temporary choice can allow matching operations for this task or until Pi closes. `Always` offers a saved rule pattern; check it before confirming.", "A proposed file edit offers an exact Yes or No, not a blanket Always grant. If a preview fails or the file changes, do not assume an earlier decision still applies."), "Permission shortcuts have a short arm delay to avoid accidental approval. Read the prompt's own labels and use its decision controls, not F1."]);
	}
};
