# Work and Plan navigation (Task 6)

Plans and Work are independent collections over the v1 workspace. This builds on
[storage](workspace-storage.md), [runtime ownership](work-runtime.md),
[Work setup](work-setup.md) and [integrated learning](work-learning.md).
There is no old-record loader, combined-kind label or compatibility route.

## Collections and relationships

Home offers **Plans** and **Work**, not mutually exclusive Work/Learn creation
choices. Plans remain in Plans, with canonical task/accepted totals and a count
of every linked Work, including finished items. Tasks are counted
once, not once per Work. Within a Plan, linked Work rows lead to those records;
**Create new work** opens setup for the first or another independent linked Work
without consuming or renaming the open, fully accepted Plan. Setup is not task implementation.

Every Work appears in Work under its own title. Compact single-line rows align
title, status, Learning, relationship (**Plan: Shimmer plugin** or **No plan**) and
updated date into columns where space allows. Plan rows align titles and saved
summaries. Rows inherit the page background with a quiet tint on every second
row, restarting in each Open/Finished/Closed section. Keyboard focus uses a
stronger fill and amber left marker, independently of **Current**.

Kind and project labels are omitted when the collection heading and project
selector already establish them. All-project lists retain project names without
a separate browsing-status badge. Narrow layouts drop secondary columns before
identity badges; long titles/details truncate while **Current** stays
visible. Renaming a Plan updates relationship text and search without renaming
Work or changing IDs. Finished Work rows remain inline, searchable and
independently openable; Plans retain their separate Closed state.

Learning presentation comes from the saved profile, not a former record kind or
an inference from evidence:

- Explain and checked learning both show **Learning** when enabled.
- Off with a saved structured path shows **Learning paused**.
- Ordinary Off work is unbadged.
- Work status is **open** or **finished**. Saved paused Works load as open without replaying requests.

The boxed **Status** dropdown offers **All / Open / Finished** for Work and
**All / Open / Closed** for Plans. Work also has **Learning: Any / On / Off**.
Enter, Space or a click opens a compact menu below the field (above it near the
terminal's lower edge), not a separate centred dialog. The current value has a
blue check; the highlighted option has a stronger fill and amber left marker.
Up/Down and Home/End only move the highlight; Enter, Space or a click applies.
Escape or an outside click cancels, without opening a row underneath. Tab and
Shift+Tab cancel and move to the next/previous field. Menus remain anchored when
fields wrap or the terminal resizes. There are no numbered filter shortcuts.

Learning Off with a saved path belongs under Off. Both filters
combine with text search. Collection rows omit profile settings; those remain in
Work Options. **Current** is bold and accent-coloured, independently of row
focus. Enter/click on the main row opens it without beginning execution.

## Manage Work and edit learning

**Manage Work** and **Manage Plan** use the same row. **Leave** is first and focused
only for the item this Pi session owns. Otherwise focus starts on **Finish** (or
**Reopen** for a finished item). **Delete…** follows and **Cancel** is last.
Use ←/→ to move between actions, Enter to choose, or Esc to cancel.

- **Leave** returns Home and keeps the Work saved and open (or finished if already
  finished), without changing its tasks, Plan, history or progress. Pi keeps the conversation and draft. Browsing that Work later does
  not make it the current Work again.
- **Finish…** names any open tasks before offering **Finish / Cancel**. With no
  open tasks, **Finish** acts immediately. It does not complete tasks. Closing
  the Plan or finishing a sibling is a separate choice.
- **Delete…** always asks **Delete / Cancel**. Deleting a Work leaves its Plan,
  siblings, source files, Pi conversations and global memory intact.

Busy state disables lifecycle changes. When Learning is on and the Work is open,
**Edit learning** (`e`) opens a local text prompt, not an immediate model call. Cancel/blank input
sends nothing. Submission is revalidated against the Work and uses the normal
shared conflict-only chooser when another item owns the current conversation. It proposes learning goals
and task Learn/Build choices for review, not Plan task definitions or implementation.
The visible term is **learning setup**; the Work's items remain **Tasks**.

## Browse first, ask only at a conflicting start

View state stores stable routes:

- `Plan(planId, taskId?)`
- `Work(workId, contextId, panel)` where the panel is conversation, learning or
  the task overview, whether its tasks come from a Plan or a Work-local outline.

These routes are presentation state, separate from `Shell.subject`, the Work's
selected context and captured request bindings. Row actions resolve fresh UUIDs;
they do not resolve titles, list indexes, shared task numbers or generated Markdown.

Opening a Plan or Work is passive, including in an empty session and while a
request is running. It changes only the visible route: the Pair overlay stays
mounted, Pi's session and unsent draft stay intact, and no owner is adopted.
Another Work shows its own saved tasks, conversation, learning and cards using the
normal Work layout. Task and card browsing does not select a working task, mark a
card read or change the saved Work. Plan previews show saved questions and
choices; **Answer question** (or `?`) activates the displayed Plan before opening
the answer dialog, asking only if another item owns Pi's current conversation.
Closed and in-use Plans retain their editing restrictions.

A free current conversation is used silently. Continuing its current Plan or Work
also never asks. Only a conflicting start asks **Which Pi session?**, naming the
open item, the destination and what happens to the open item. A later conflicting
restart asks again; browsing, Options and ordinary continuation never do.
Plan outlining, Plan interaction, Work learning setup and task starts share this
one dialog:

- **Keep current session** retains the native Pi conversation, drains and releases
  the previous item's authority, then adopts the selected item in place.
- **Start new session** creates a fresh Pi session for the selected item.
- **Resume previous session** restores the last-used native Pi session for that
  Work or Plan, then explicitly binds the selected item. It is hidden unless a
  matching session file is available. The file ID and project are checked again at
  confirmation; deleted, replaced or incompatible files are never recreated.
  New and Previous replace the runtime through Pi's native session API.
- **Cancel** (or Escape) sends nothing and restores held message text and prompt
  focus when the editor is still empty. No session or owner changes.

The last-used session is saved per project and Work/Plan when an owned request
is delivered. This local pointer restores no requests, reads or permission grants.
Older native sessions can be discovered from explicit ownership records when no
pointer exists; a display label alone is not ownership. Browsing and discovery
remain read-only, including after restarting Pi with no active Work.

A held message resumes once with its captured item/task, card and images after
the choice. Beginning to type or choosing an action that changes Work in another
project instead asks to switch location and warns that Pair will stop and restart there.
The prompt or action is not carried across the restart: type it or repeat it
after switching. A cancelled or failed switch leaves the current session and
existing draft intact.

Browsing itself changes no saved Work. Available non-model actions in the current
project apply to the selected Work without switching the session owner, subject
to the usual safeguards. Opening a foreign project's file also offers a project
switch rather than using the current project's editor connection. New Work puts
a **Create Work** action at the end of setup, not a destination chooser. With
Learning Off it opens for browsing, preserving any other owner until actual work
starts. With Learning On, read-only learning setup starts through the same
conflict-only chooser. Cancelling the draft creates nothing. New Plans are saved
only after a conflicting choice is confirmed; with no owner they save and outline
immediately. An already-owned item needs no new choice. Activation is refused while requests, queued work or checks are busy;
browsing remains available. Confirmations recheck the session and selected Work
context instead of silently following a changed task.

The model gets the item's saved conversation when it is asked about it (see
"What the model is told" in `docs/work-runtime.md`). Saved native session
identifiers are provenance, never restored execution authority.

Owned Work retains the existing conversation and journey engines. Task selection,
task detail, learning history, profile expansion and record creation remain
non-starting actions. Explicit Start task, native-prompt follow-ups, answer submission
and source checks keep their existing guards. There are no generic Continue, More
or overview Continue task controls.

A queued or held reply keeps its captured owner/context regardless of the visible
route. A task number is scoped to its Plan or Work-local outline, never a session
identity. Standalone learning uses the same Tasks → task → steps/cards navigation;
only linked Work offers View plan. New standalone Work starts with route/goal
clarification rather than requiring a separate Learn-mode entry.

An orange Plan/Work tab means an unread conversation reply, not an unanswered
question or unread lesson card. Typed prompts, button actions and queued requests
use the same captured Plan/Work, context and card identity. Tool-only teaching
that saves cards or a question does not create a chat notification; a saved
handback still does. Showing the actual thread clears its notification, including
both Work/Learning channels when they share that thread. An overview, folded
conversation, different task or different card does not acknowledge it.

## Focus and compact layouts

Collections retain separate queries, selection and scroll state. Back from a detail
returns to its UUID in the retained search. If refresh removes the focused row,
focus can fall back, but the Enter/Tab that observed the replacement does not also
activate it. Deleted routes never silently fall back to the current session owner.

Rows and relationship text wrap. Up/Down follow reading order within each control
panel: top-to-bottom, left-to-right within a row; Up reverses Down. This includes
page card grids and side-by-side page action buttons. Scrolling
and narrow layouts do not reorder controls: offscreen content comes before its
pinned actions. At the end, traversal wraps within the panel. Left/Right retain
spatial movement; text inputs and reading/conversation areas keep their editing
and scrolling keys.

Modals, including Options and Work setup, use shared row navigation instead:
a one-text-row yellow gutter marks the
focused setting. Buttons use only a yellow border on the focused button, not a
separate gutter. Up/Down skips to the previous/next logical row or section, not
an adjacent button, remembering the last focused choice. Left/Right moves within
that row, even when choices wrap: only the focused button has a yellow border;
its siblings keep their normal borders. Enter/Space applies the choice. Tab/Shift+Tab still visits every control,
and 1–4 jumps to an Options section. Input fields retain their editing keys.
Modal frames fit the Pair content area: borders, title and pinned footer stay
fixed while PgUp/PgDn or the wheel scrolls only the body. Readers and review
panes retain their specialized navigation inside the same bounded viewport.
Navigation alone never changes a setting.

Pair ignores key-release events before matching navigation or prompt-focus keys.
A terminal reporting both press and release therefore moves once per tap; releasing
Escape after closing the prompt cannot also go Back. Held-key repeat events still
work normally, and native dialogs retain their input ownership.

The separate footer shortcut strip is not a control row: arrows and Tab never
land on it; its actions answer a click or their red key (esc for Back). Wheel scrolling moves the
viewport and clamps at its ends rather than moving focus or wrapping the collection.
Plan/task views stack at narrow widths. Their native copy maps include dialogue only,
not controls; stacking does not turn the whole page into a chat keyboard target.

On wide task pages Tab/Shift+Tab moves between cards and conversation, remembering
each selection. Actions use footer clicks or their displayed shortcuts, not the
arrow cursor. Shared project and step headings sit above the panel dividers.
Both dividers start on the card-list/conversation fold-control row and continue
to the bottom of the content. The middle region becomes **Next** once the model
pauses, offering actions rather than repeating status; it stays **Activity** while
requests are running or queued. The card list and conversation continue beside it.
Next's actions share the
full-width footer with mode/navigation controls, including when the card list is
folded. Unavailable actions remain grey and cannot be clicked or invoked by key.
On Work, a saved path gives Next a disclosure for its steps. Click it or press
Tab while that row has focus to expand/collapse; other Tab presses still change
panels. Current/visited steps open read-only navigation, future steps remain grey,
and longer lists page inside Next. Learning uses its Steps page and card list
instead, without a second path hidden under Next. Tab and Shift+Tab move between
the card list and middle panel even with the conversation folded. This navigation
never starts a request or advances the saved path.
Pages open on their topmost box (the first task card, step or card; the
main button only when there is none), and keyboard focus is an amber outline on
every box except the footer's. Back lands on the box you came from. Selecting a card highlights its lines in
the editor.
Shortcut letters are part of their label and shown in red (Choose task). Pi's own chat is the red **π**
tab: ⌥P types π on a Mac, and Alt+P opens it everywhere (also ⌥P where the
terminal sends Option as Alt); Keys shows the one for this machine; a Learning step's footer has
current-step actions first, followed by `<` Previous card, `>` Next card,
Edit file when applicable, and Back to steps. Previous/Next card stay grey at the boundaries.
Its red `[` and `]` fold the card list and the card's conversation; narrow pages
stack the zones, keep Now in Activity and wrap footer actions below it.
Learning's Steps page keeps its path visible beside the conversation, even at
narrow widths. The same red `]` folds the conversation there, on a Plan and a
Plan task (all three start folded) to a rail of message blocks at the right edge (an amber ● marks a
reply since you last looked); `]` or a click on the rail opens it again, in
the same place. On a Work task page `]` folds the Cards panel the same way, and a
request's cards open with `[` and `]` as a Learning step's do (see work-ui.md).
Learning's choice, Work's and the Plans' are separate and hold until
you leave Pair or `/reload`; sending a prompt opens the conversation. A Plan
task lists the Plan's tasks on its left (status, number, name): a click or the
arrows open another task, and `[` folds the list to a rail of numbers (it
folds on its own where the task's text would get too narrow).

On pages with side-by-side panels (task list, task text or card, conversation)
`←`/`→` move to the next panel that way, from any row, and `↑`/`↓` stay inside
one. Entering a list lands on the open task or card, and entering any other
panel returns to where you last were in it. At the last panel the arrow stays
put; it never wraps round. The arrows never open a folded conversation: once
you open it, `→` moves into it and `←` back out, leaving it open.

## Automated validation and limits

Relevant tests passed across targeted local runs:

- `test/library-navigation.test.ts`: 11 fresh workspace cases, including two similarly
  named linked Work items, a standalone item, contrasting profiles, independent
  history/provenance, Plan/Work renames, counts, filters, finish/delete refresh,
  held delivery/cancellation, inactive restore and explicit linked creation.
- `test/work-navigation.test.ts`: 8 cases; `test/routing.test.ts`: 4 cases;
  `test/cursor-focus.test.ts`: 2 cases.
- `test/conversation-selection.test.ts`: 8 native selection/copy cases (each lane and
  an open dialog is its own selectable part);
  `test/memory-ui.test.ts`: 8 control and layout cases.
- `test/view.test.ts`: 20 cases, including inline finished Work rows, document-order focus,
  wheel bounds, retained search and explicit session opening.
- The 111 learning core/mixed-flow/lifecycle cases were covered successfully across
  the integration run and the affected source-check rerun. One fixture initially
  assumed that the Work tab left the remembered Learning panel; it now explicitly
  enters Conversation before requesting implementation. The source-check suite
  then passed 21/21 without relaxing teaching permissions.

The navigation matrix covers widths **38, 42, 64, 80 and 130**, heights **12, 16, 24
and 30**, long Unicode titles, bounded visible widths, reachable relationship/status
text, scrolled actions and width-aware mouse activation. Tests use the real Pi
harness with deterministic model/editor fixtures, not a second navigation runtime.
`npm run check` and whitespace checks passed.

These results are not a manual live-terminal/editor acceptance run or a minimum
Node 22.19 validation; local checks used Node 26.5.1. The full historical suite was
not rerun for this task. Task 5's [broader failure classification](work-learning.md)
is historical, not a new passing result. The pre-existing reference-based underlay
cache miss is unchanged. Subsequent [Task 7 shared append](shared-append.md) has its
own focused results; complete-journey acceptance remains Task 8. No new frontend,
dependency or migration was added.
