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
**Start another work item** reuses setup without consuming or renaming the Plan.
The ordinary one-Work flow uses **Start work**.

Every Work appears in Work under its own title. Each collection row uses one line
for its title, learning badge and ordinary relationship text: **Plan: Shimmer
plugin** or **No plan**. Open/Finished appears only in section headings; paused
Work keeps a **Paused** label. Long titles/details truncate while **This session**
stays visible. Renaming a
Plan updates relationship text and search without renaming Work or changing IDs.
Finished Work rows remain inline, searchable and independently openable;
Plans retain their separate Closed state.

Learning presentation comes from the saved profile, not a former record kind or
an inference from evidence:

- Explain and checked learning both show **Learning** when enabled.
- Off with a saved structured path shows **Learning paused**.
- Ordinary Off work is unbadged.
- Work status **paused** remains distinct from **Learning paused**.

**All / Open / Finished** controls show counts using the same underlined setting
rows as Options. Up/Down moves between filter rows and results; Left/Right moves
between choices, including wrapped choices; Enter applies and clicks select
directly. Focus movement alone does not apply a filter. The applied choice has a
blue check/underline; keyboard focus has an amber underline. There are no numbered
filter shortcuts. Paused Work belongs under Open. The secondary **Learning: Any /
On / Off** filter uses the current enabled setting; paused learning belongs under
Off. Both filters combine with text search. Collection rows omit profile
settings; those remain in Work Options. **This session** is bold and accent-coloured,
independently of row focus. Enter/click on the main row opens it without beginning
execution.

## One Pi session per Plan or Work

View state stores stable routes:

- `Plan(planId, taskId?)`
- `Work(workId, contextId, panel)` where the panel is conversation, learning or
  the linked-task overview.

These routes are presentation state, separate from `Shell.subject`, the Work's
selected context and captured request bindings. Row actions resolve fresh UUIDs;
they do not resolve titles, list indexes, shared task numbers or generated Markdown.

Opening never starts a model turn. Creating a Plan is the one start: the New plan
form asks for a name and what you want to work on, so the Plan opens on its page
and Pair outlines its tasks from that straight away (in a new Pi session when this
one owns another item; refused while requests or checks are busy). Otherwise:

- In a session that owns nothing yet (a fresh Pi session, or after the owner was
  deleted), picking a Plan or Work opens it there: there is no owner to replace.
- In a session that owns something, picking a different Plan or Work opens it in
  a new Pi session (a Plan on its page, a Work on its tasks). The previous item is
  not closed; it is simply not in this session. The open Work's own Plan is the
  exception: viewing it stays in the session.
- Opening is refused while requests or checks are busy.

There is no read-only preview of another Work. The new session starts empty and
the model gets the item's saved conversation the first time it is asked about it
(see "What the model is told" in `docs/work-runtime.md`). Saved native session
identifiers are not restored as execution authority.

Owned Work retains the existing conversation and journey engines. Task selection,
task detail, learning history, profile expansion and record creation remain
non-starting actions. Explicit Start/Continue, answer submission and source
checks keep their existing guards.

A queued or held reply keeps its captured owner/context regardless of the visible
route. A canonical task number shared by two Work items is not a session identity.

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

A task page has three zones: step bar, cards and conversation. On wide
pages Tab/Shift+Tab moves between zones and each zone remembers its selection.
Pages open on their topmost box (the first task card, step or card; the
main button only when there is none), and keyboard focus is an amber outline on
every box except the footer's. Back lands on the box you came from. Selecting a card highlights its lines in
the editor.
Shortcut letters are part of their label and shown in red (Choose task). Pi's own chat is the red **π**
tab: ⌥P types π on a Mac, and Alt+P opens it everywhere (also ⌥P where the
terminal sends Option as Alt); Keys shows the one for this machine; a Learning step's footer has
`<` Previous card and `>` Next card and only Back besides, and its red `[` and
`]` fold the card list and the card's conversation; narrow pages stack the zones and keep the step bar above the footer.
The same red `]` folds the conversation on Learning's Steps page, a Plan and a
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
  history/provenance, Plan/Work renames, counts, filters, detach/finish/delete refresh,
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
