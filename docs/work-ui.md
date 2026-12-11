# Plans and Work

A **Plan** describes agreed tasks. A **Work** is where you carry them out, with
its own conversations, settings, learning and progress. Several Works can use
the same Plan without sharing task completion.

You can also create Work **without a Plan** for a single goal, a question or a
small change.

## Start a Work

1. Open Pair in your project with `pi --pair` or your editor's launcher.
2. On **Home**, choose **new Work** (`Shift+W`). Give it a name and choose
   **Without a plan**, or select an open Plan with every task accepted. An
   eligible highlighted Plan is preselected; a draft or finished one is not.
3. In **Work profile**, choose a **Code writer**: **Human** if you want to write
   the code with guidance, or **Model** if you want Pair to implement changes
   for you to review. **Help level** applies only to Human and is kept if you
   switch back. **Model pauses** sets when Pair hands its work back. A small
   change means one coherent piece you can review, not one file or tool call.
   Turn **Learning** on for **Explain with examples** or **Practice with feedback**.
   Choose **Tests** in the section list to change when tests are written or run.
   These are draft choices until you start the Work.
4. For standalone Work, enter a Goal if you have one. On **Start**, review the
   code writer, Learning, test and pause settings and what Pair will do first.
   Choose **Start work** to save. **Esc** goes back one step without losing your
   draft; on the first step it cancels. **Cancel** discards the draft from any step.

Start work saves the Work. With Learning on, it starts a walkthrough or practice
on the first eligible Plan task or your standalone Goal. With Learning off, it
starts the first eligible task or sends your Goal. With
Learning off and no Goal or Plan, it opens the prompt without sending anything.
An explicit first send uses the current Pi conversation if it is empty and unowned,
with no separate draft or previous conversation to resume. Otherwise Pair asks
which session to use. Cancelling sends nothing: a saved Work stays on Home, and
cancelling a new Plan’s session choice returns to its unsaved draft.

You can draft before configuring a model. If Pair holds a send, choose **Configure
in Pi**, use `/login` or `/model`, then return with `/pair:start`. **Retry send**
checks the configuration and destination again. Changing models alone never sends.

**Settings** (`s` or `/pair:settings`) changes the viewed Work's profile. Test
preferences are independent of the driver. **Tests first (TDD)** means running
tests after each change. Permissions are separate from these preferences.

## Make a Plan first

Fresh interactive Pi advertises `/pair:start`; Pair stays opt-in.
On a truly empty Home, **Plan to decide; Work to start** explains the routes.
The borderless animation uses the approved **Mixed** symbol study.
Its welcome canvas reclaims the list's right padding and scrollbar gutter, without
changing the image's proportions or the populated Home list. Directly below
it, **What would you like to work on?**, the route explanation and the Plan/Work
buttons are centered together, without duplicate header or footer actions.
**new Plan** is focused: Enter or ⇧P opens the existing Plan form for your goal;
⇧W opens **new Work** to start directly.
Nothing is sent until **Create plan** or the Work's final start action. Pi chat
(`i` on Home) stays separate and does not create a Plan. There is no task-finder step.

There is no pause control. Decoration stops advancing behind dialogs, help,
the Pi composer, hidden Pair or other pages, using the existing UI clock.
While a Pair dialog is open, the artwork uses the theme's dim text colour.
Closing the dialog restores the colours without replaying the opening.
A one-shot 0.45-second opening reveals the thin ring and full disc, followed by
a quiet beat before small infalling particles appear. The UI clock targets 40
frames per second during the opening and 20 afterward, advancing scene time from
actual elapsed time. Animation-only ticks queue paint without running the full
interaction refresh. Resizing and returning from Help do not replay the opening.
Braille, ASCII and dot glyphs use foreground colors only. Dark themes use deep
teal shadows, bright teal midtones and white-hot highlights. Light themes keep
the original warm palette. Switching appearance updates the colors without
restarting the scene. There are no background fills, edge fades or terminal-color
queries. The terminal's existing background, palette and opacity stay unchanged.
Animation progress is ephemeral; it creates no model requests or saved workspace
changes.
Small panes omit the picture before hiding the actions; geometry is cached and
bounded to 160 columns × 32 rows. A populated Home opens on the library. Press
or click **\* Welcome** beside Help to pull the visible Filter/View, list rows,
selected-item details and **new Plan / new Work** buttons into the opening ring.
The Welcome shortcut fades in place without changing its label. The project
chooser and Help stay put. Press `*` again or choose **Browse plans & works**
to return immediately to the same filter, selection and scroll position. While
typing in Filter, `*` is ordinary text.
The original `examples/gargantua.mjs` study shares the packaged renderer, so Home
does not depend on the examples directory or fetch any assets.

1. On Home, choose **new Plan** (`Shift+P`) and describe your goal.
2. Read the proposed tasks. Answer their saved questions and choose **Submit answers**
   once it turns green. Saving an answer does not submit it.
3. Review each task's description, research and implementation brief. Discuss
   changes in the Plan conversation, then **Accept** each ready task.
4. Once the Plan's tasks are accepted, use **⇧W new Work** (`Shift+W`) to use it.
   `s` still opens Settings.

A model may need more than one turn. If a choice produces no saved task, **Turn
idea into task** (`t`) explicitly continues from the saved conversation and choice.
Stopped partial outlines keep **Try again** (`t`). Neither action invents a choice,
accepts a task, marks a partial outline ready, or starts implementation. Existing
drafts and task IDs are preserved.

At 80 columns, Plan chat folds before task names. **[** still folds or opens Tasks
manually; **]** reads folded Plan chat. Resizing and browsing do not change a Plan.

Accepting a Plan task agrees to its definition; it does not implement or complete
it. Plan edits affect every linked Work, while each Work keeps its own progress.
Use **New task** for additions and **Change order** to rearrange tasks. New or
changed definitions need review and acceptance; browsing them starts no work.

## Navigate and send prompts

Pair opens in navigation mode. Press **i** to type, then **Esc** or **Shift+Esc**
to browse again without losing your draft. **Ctrl+C** stops the running request
and returns to the prompt; it does not exit Pair. Esc while navigating goes back.

| Control | Use |
| --- | --- |
| `h` / `p` / `w` | Home / Plan / Work. |
| Alt+P / `π` | Native Pi chat. |
| `r` | Open the destination named in a new-reply notice. |
| `[` / `]` | Fold or reopen the left and right panels. |
| `}` | Expand or restore an open right-side chat without folding the list. Click `← }` or `→ }` in the chat heading to do the same. |
| Arrows / Tab | Move between lists, content and controls. |
| Page Up / Page Down | Scroll the focused content. |
| `+` / Alt+H | Help for the current page or dialog. |

Home lists Plans, their Works and Works without a Plan. **Tab** moves between
populated groups and controls; **Shift+Tab** moves backwards. Use search and View
to find older or finished items. Opening rows, switching tabs and selecting tasks
only browses: it does not start a request or cancel one already running.
Use **Begin task** or send a prompt when you want to work.

Before sending, check the prompt's **Send to** or **Queue to** line. It names the
conversation receiving your message: Plan, task, Lesson or card. A queued message
and its reply stay with that destination even if you browse elsewhere.

## Review changes and cards

Build tasks show their conversation beside the **Interval** panel. **Model · this
interval** identifies its recorded model changes, not all changes on disk. Each
interval collects the files and cards from a piece of work; **< / >** visits earlier ones.
On narrow screens, use **]** to access the folded panel.

- **Changed files:** Enter or click a file to open its recorded diff in your
  editor, or Pair's viewer when an editor is unavailable. The diff compares
  before/after versions recorded in that interval, not an earlier interval or
  today's checkout. Line totals use those exact versions, independently of a large
  full-replacement preview. If the bounded comparison cannot count reliably, it
  says the counts are unavailable. A viewed tick is only a reading mark; it does
  not approve another edit or complete the task.
- **Cards:** open a title or **See cards** to read it. **Code** explains source,
  **Change** explains what the model changed, and **User writes** guides your own
  changes. A card can highlight source in the editor and has its own conversation.
- **Checks:** read the model's report for commands actually run, their results
  and anything not checked. A proposed commit message does not create a commit.

Changes can appear while the model is still working. Recorded comparisons remain
readable after a restart, but they are not a complete Git diff: shell changes,
external files or older missing snapshots may not be covered. An empty interval
says **No model file changes recorded**, not that your checkout is clean.

Choose **Review working tree** (`g`) on the Work page to capture a separate,
read-only comparison of **current saved files vs HEAD**. It labels tracked changes
and untracked files separately and can include pre-existing changes; it does not
attribute them to you or this Work. It never sends files to the model, supplies an
Exercise or creates a model interval. Close and reopen to refresh.

This view is project-scoped and excludes Git-ignored and common private paths
(such as `.env`, private keys and Pair metadata) before reading contents. Binary,
non-regular, invalid UTF-8 and oversized files have no text preview. The viewer is
bounded to 200 paths, 256 KiB per side, 8 MiB total and a five-second capture;
omitted paths and incomplete
captures are labelled. With no HEAD it names an empty baseline; outside Git it
explains that the comparison is unavailable, without walking the folder. No files
are staged and neither the checkout nor the index is changed. Use Git for a full
review beyond these local preview limits. Neither review view feeds Learning.

## Finish and return later

A model report says the work is ready for review or explains an obstacle. It does
not accept a task for you. For research or a read-only review, the complete
findings appear as the reply, without a separate **Handed back** message. If
nothing was found, the answer says what was reviewed. Only completed file
changes get a handback with checks and a suggested commit; read-only replies
do not create a code-review interval.

- Choose **Complete task** when you accept that task's work in this Work.
- Choose **Finish Work** when you are done with the Work. It may offer separate
  choices to finish its Plan or other Works. Enter selects a choice and focuses the green
  **finish** button. Press Enter again to confirm, or Esc to leave everything else unchanged.
  Nothing is deleted. Finishing the current Work or Plan clears its **[Current]** badge
  and releases it from this Pi session without closing the conversation.
- Finishing a Plan does not finish its Works, and completing one Work does not
  complete another's tasks. Reopen finished Work before further implementation.

Learning progress is separate: **Next lesson** does not complete a Work task.
**Manage Work → Leave** returns Home while keeping your Work saved.

## Interruptions and problems

Use **View**, **!** or **Details** on an error notice to read the failure during
Activity. Handled tool warnings disappear when Activity finishes. If an error
stops the request, its details stay viewable until dismissed or you start another
request there. Technical errors are not added to Pair chat; Pi keeps the original
details in its session. **Close** leaves a current warning; **Dismiss** clears it,
not the underlying problem. Unfinished Plan drafting keeps its separate recovery
notice. A fresh prompt or an offered retry action starts a new request. Browsing
or restarting Pair does not retry work automatically.

To return to ordinary Pi, enter **`/pair:stop`**. Saved Plans and Works remain.
**`/pair:start`** enables Pair again; hiding Pair alone does not stop it.

[Learning](work-learning.md) · [Permissions](permissions.md) · [Saved data](workspace-storage.md)
