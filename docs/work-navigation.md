# Work and Plan navigation

Plans define tasks; each Work owns its profile, conversation, learning and delivery
completion. See [storage](workspace-storage.md), [runtime ownership](work-runtime.md),
[Work setup](work-setup.md) and [Work UI](work-ui.md).

## Home and remembered tabs

Home lists Plans with their Works nested, Works without a plan, and Finished.
Each Work keeps its own name and done-task count; each Plan counts accepted tasks.
View independently includes Plans, standalone Works, Learning, Build and Finished.
A Plan sorts by its own latest change or its visible Works; hidden Works never move it.
The editable filter searches names, goals and task names, retaining a dim Plan when
only its Work matches. Reaching it by arrows or Tab puts the cursor in it, as `f`
does; Esc clears it, and Esc in an empty filter returns to the list. Right enters a Plan's Works and Left returns; Up/Down move
between Plans and Works, and within a Plan's Works Up above the first returns to
the Plan while Down below the last moves on to the next item. Rows show dates and
**[Current]** independently of keyboard focus.
Filter and View share one row below the trail; each section shows a count and a
rule, and empty ones are left out. Every heading stays in view: when the list is
too long each section gets a share of the height (in proportion to its length, at
least three rows) and scrolls on its own, with ↑ more and ↓ more. Works hang off
├/└ lines; progress is an 8-cell bar with n/m below 100%, words otherwise. Plans
say what is left to accept or how their Works stand. The Work Pi has loaded shows
its live state; other open Works show ● Paused. A dim hint at the trail row's
right always names Home's keys, and the focused row's details sit above the page
bar with a blank row either side. With one project there is no Project line.
Enter browses, m opens Manage, and `Shift+W` opens New work with the selected Plan. Renaming
never changes an identity; refresh cannot activate a replacement for a deleted row.
Home's bar has New plan (`Shift+P`) and New work (`Shift+W`). `/pair:stop` leaves Pair, with
confirmation only while Pi is working; `/pair:start` returns.

Tabs read **Home · Plan · Work · π**, without item names. Below the two Pair bands a
trail names only the levels that apply (**Home**; **Plan → Task**; **Work → Task →
Step** or **Cards**), then a spacing row and the chosen item's name with dim
metadata. Short terminals drop the spacing row first. Plan and Work have a red first letter
only when they have a destination; otherwise they are dim and explain why nothing
opened. Opening another Plan does not replace the chosen Work.

- `p` returns to the chosen Plan, or the chosen Work's Plan if none was chosen.
- `w` returns to the chosen Work. With none chosen, it uses the chosen Plan's
  Works: one opens directly, several open a dropdown under Work, and none produces
  a short note explaining that **New work** creates one. Open Works come first,
  newest first, then finished Works. Each choice shows name, mode, status and time.
- Each tab retains its item, selected task/step/card, panel folds, focus and reading
  position. Opening another item changes that tab, not the other one.
- Starting Pi with a known current Work opens that Work; otherwise Pair opens Home.
- `f` and `/` filter only Home. `l` is not a global Learning shortcut.

Enter on a Home row, or on a Plan task's **Works doing this task** row, browses the
item. Browsing never adopts an execution owner, selects a runtime task, cancels a
request or starts the model. It remains available while a request runs. Pi retains
its native conversation and unsent draft.

## Three-panel pages

A Work has tasks on the left, the selected task in the centre, and a task-dependent
side panel on the right. A goal-only Build Work has no task list, rail, `[` control
or focus stop: its conversation is the centre and Back returns Home. Otherwise:

- A build task (like a goal-only Build Work) has its conversation in the centre and
  the **Interval** on the right for either driver: **Changed files** in the upper
  half and **Cards** in the lower half, each scrolling independently. The latest
  interval opens first, with `<` `>` for older ones. Successful edits
  appear live. A card opens the Cards reader, which has no task list; one Back,
  even from the card's chat, returns to the row that opened it. **See cards** (`o`)
  also opens the selected interval's cards with the panel folded. Activity stays
  under the chat only while its request is running.
- A learning task has its Steps in the centre and its task chat on the right.
- Inside a step, cards are on the left, the open card is in the centre and the
  **step's shared chat** is on the right. Changing cards does not create a different
  thread or reset that step's chat position.
- Learning setup is the first, unnumbered **Learning setup** row. It is not counted
  as a task and has no right panel. Its actions are on the page bar. Its own
  read-only chat stays available after acceptance; prompts there discuss setup,
  not the currently active task, and cannot write source.

Task selection is passive, including later unfinished tasks. A short warning names
any earlier unfinished tasks rather than blocking browsing. Explicit starts retain
approval and execution guards. Reading a card in Pi's unchanged current context
may save its read marker; it does not complete a task or start implementation.

A Plan has tasks on the left, the selected task in the centre, and Plan chat on the
right. The centre orders task text, questions, the brief block, then **Works doing
this task**. Each Work row shows that Work's own task status; model progress is not
user delivery acceptance. Activity stays at the centre's bottom. Plan-level initial
outlining remains visible while browsing arriving tasks.

The brief block summarizes the saved brief and research, with **View brief** (`v`)
and **Accept** (`a`) together, not on the page bar. Unavailable Accept stays visible
with its reason and is skipped by focus; `a` explains that reason without sending
anything or changing the Plan. Accepted tasks show **✓ Accepted**. View brief opens
a read-only Markdown reader with **Brief / Research** tabs (`←→`), arrow/page
scrolling, more cues and a percentage. Close, Enter or Esc returns to the task.
The reader reflects saved updates while the model writes and keeps a still-writing
note visible. Opening it never adopts a session or starts a model request. Saved
answers expand in place with `?` (or Enter on the Questions header), without
folding either side panel. Unanswered or unsubmitted questions stay open; once all
answers are submitted, the section folds. Submitted ticks are green; pending ticks
are amber, with **Submit answers** below the pane and a closing rule before the brief.
New task paragraphs use a thin green gutter rather than a filled block. The task
list and fixed title share the same drafting, interrupted, question and review states.

Saved question picks are separate from **Submit answers**: they persist with the
Plan, including their unsubmitted state, across Pi restarts. Cancelled session
choices and queued submissions keep that state until the continuation is delivered.
Answers remain editable after Accept. An edit removes that task's acceptance; it
must be submitted and explicitly accepted again. Other tasks and each Work's
completion stay independent. Previously saved answers without submission metadata
are treated as already submitted.

`[` folds the 20-column task/step list to a four-column rail. It starts folded
below 96 columns. In the Plan or Work task list, ↑↓ shows the highlighted task
without Enter or a model request. `]` folds the side panel to its reopen key. The side panel is about 28% of the width (26–38 columns) and folds when the
centre would be under 34 columns. The focused panel's heading has a heavy rule; the
selected task row stays filled across the list, including its status, wherever the
keyboard is.
Very narrow pages expose Tasks/Cards and chat through bounded readers/choices;
they never replace the centre with an unlabelled control. Below 38 columns or 12
rows, the existing small-terminal fallback applies.

There is no overview or idle Next block. Actions live on the wrapping page bar;
short guidance belongs in the chat. The bar holds only the page's own actions;
Plan (`p`) and Settings (`s`) live in the header; Esc goes back. **Begin task**
(`b`) explicitly starts an eligible task; `b` is not a Back alias. The title
line and the task list show the Work's progress. `/pair:start --tasks` opens the separate **Task-list changes**
discussion page with chat and the native prompt. Opening it sends nothing; its
requests discuss progress rather than authorize source implementation. Existing
explicit Plan addition and definition-edit guards still apply.

Failed Plan outlines, task drafts and learning setup offer **Try again** (`t`).
It sends a fresh continuation from the saved goal, drafts and answers/chat; it
never replays a failed tool call or retries on browsing. The notice says what is
kept. In Activity's red warning row, click **View** or press its red shortcut
letter (`v`, or `e` when `v` is in use) to read the model-facing error. `!` still
works in navigation and is shown if both letters are in use.
After a Plan request ends, use **Details** (`d`) instead. Setup
continuations stay read-only. A Plan task's latest failure is saved beside the Plan,
so it is still there after a restart. Prompts from a Plan task's page read **Send to
Task N · name**; elsewhere on a Plan they read **Send to Plan · name**.

The **π** tab is **Pi chat**, using Pi's original transcript and prompt. Pair
request briefs collapse to one dim line and Pair tool traffic is hidden by default;
**Show details** (`d`) restores those details. Ordinary Pi messages and tools stay
visible. Esc returns to Pair; Ctrl+Alt+/ opens Pi's native chat and shows the way back.

## Focus, Back and the native prompt

The line above the native prompt names the destination, such as **Send to Test
subtract** or **Send to step 3**. Typed, held and queued prompts retain their captured
item/context/card even if you browse elsewhere.

Up/Down stay within a task/card list in reading order. Left/Right and Tab move
between visible panels; folded panels open only through their labelled control.
Each panel retains its own selection and scroll. Wheel scrolling targets the panel
under the pointer and clamps rather than wrapping. Conversation selection copies
only that conversation, not adjacent controls, private output or source.

Esc backs out one level: dialog, side panel/bar focus, step, task list, then
Home on the originating row. Esc on Home does nothing. This navigation never
interrupts a model. Esc in Pi's focused native prompt retains Pi's own behavior.
Key-release events do not repeat navigation.

Shared dialogs keep title/footer fixed and scroll only their body. Up/Down moves
between logical rows; Left/Right moves within one row; Tab visits individual
controls. Text inputs retain editing keys. Navigation alone never changes a setting.

## Explicit activation and lifecycle

The first prompt to a Work/Plan in a fresh, unowned Pi session opens **Which Pi
session?**, as does a prompt to a different item. Continuing the same active item
does not ask again. This gate covers typed prompts and prompt-sending buttons,
before request admission, adoption or renaming. Browsing, Settings, saving answers
and accepting a Plan task do not choose or switch the native session; submitting
answers does, because it sends a prompt. Creating an empty Build Work is also passive.
Current adopts in place; New starts a fresh conversation; Previous is offered only
for a validated matching saved conversation, including after a fresh restart.
Cancel sends nothing, changes no owner and restores held text only if it would not
overwrite a newer draft. Held text, images and button intent replay once into their
captured destination after confirmation. Request admission rejects any unconfirmed
destination; linked-Work additions to its Plan retain the Work's conversation.

Foreign-project browsing is read-only. Typing or an explicit action offers a project
switch and warns that Pair stops and restarts there. The prompt/action is not replayed
after switching. Failed/cancelled switches preserve the current conversation and draft.
Saved native identifiers are provenance, never restored execution or permission grants.

Manage Work/Plan retain guarded **Leave**, **Finish/Reopen**, **Delete** and **Cancel**.
Leave keeps the saved item and Pi's draft. Finish never completes tasks implicitly;
finishing a Plan or sibling is separate. Delete confirms and preserves unrelated
Works, source, native conversations and global memory. Busy lifecycle changes are
refused. Completed Work tasks remain local to that Work.

Unread conversation cues acknowledge the actual visible thread, not an unrelated
task, folded chat or overview. A step's cards share one thread and unread identity.
Runtime card identity remains exact for teaching, assessment and source checks.

## Validation

Layout coverage uses widths **38, 64, 80, 95, 96 and 130**, short and normal heights,
with the real Pi harness and deterministic model/editor fixtures. Navigation checks
cover Work-tab choices, retained tabs, passive browsing during held requests, native
queued input, Back, learning threads, source guards and independent Work completion.
Manual sign-off uses the isolated real-Pi driver at **120×40** and **80×30**. VS Code
integrated-terminal captures below 80 columns remain a separate user-provided check.
