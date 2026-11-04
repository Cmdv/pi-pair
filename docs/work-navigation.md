# Work and Plan navigation (Task 6)

Plans and Work are independent collections over the v1 workspace. This builds on
[storage](workspace-storage.md), [runtime ownership](work-runtime.md),
[Work setup](work-setup.md) and [integrated learning](work-learning.md).
There is no old-record loader, combined-kind label or compatibility route.

## Collections and relationships

Home offers **Plans** and **Work**, not mutually exclusive Work/Learn creation
choices. Plans remain in Plans, with canonical task/accepted totals and a count
of every linked Work, including finished and closed items. Tasks are counted
once, not once per Work. Within a Plan, linked Work rows lead to those records;
**Start another work item** reuses setup without consuming or renaming the Plan.
The ordinary one-Work flow uses **Start work**.

Every Work appears in Work under its own title. Rows show its status, driver and
ordinary relationship text: **Plan: Shimmer plugin** or **No plan**. Renaming a
Plan updates relationship text and search without renaming Work or changing IDs.
Closed rows remain inline, searchable and independently openable.

Learning presentation comes from the saved profile, not a former record kind or
an inference from evidence:

- Explain and checked learning both show **Learning** when enabled.
- Off with a saved structured path shows **Learning paused**.
- Ordinary Off work is unbadged.
- Work status **paused** remains distinct from **Learning paused**.

**All work**, **Learning on** and **Learning off** use the current enabled setting;
paused learning belongs under Off. They support mouse selection and keys 0/1/2.
Profile expansion shows the actual approach, help level and effective test policy.
Enter/click on the main row browses it; Tab or the separate Profile control expands
its details without opening a neighbouring record or beginning execution.

## Browsing is not session selection

View state stores stable routes:

- `Plan(planId, taskId?)`
- `Work(workId, contextId, panel)` where the panel is conversation, learning or
  the linked-task overview.

These routes are presentation state, separate from `Shell.subject`, the Work's
selected context and captured request bindings. Row actions resolve fresh UUIDs;
they do not resolve titles, list indexes, shared task numbers or generated Markdown.

Browsing a sibling Work renders its saved context/dialogue and learning state
read-only. Selecting a preview context changes only the visible route. It does
not change the sibling's selected task, provenance, evidence or native session.
The fixed **Open work session** / **Open plan session** action deliberately opens
an owner using the existing session-binding policy. Another owner requires a
fresh session and opening is refused while requests/checks are busy. Saved native
session identifiers are not restored as execution authority.

Owned Work retains the existing conversation and journey engines. Learning is an
internal Work panel, with Conversation/Learning controls; there is no global Learn
collection or creation door. Task selection, task detail, learning history, profile
expansion and record creation remain non-starting actions. Explicit Start/Continue,
answer submission and source checks keep their existing guards.

A queued or held reply keeps its captured owner/context regardless of the visible
route. Viewing B cannot redirect A's result or mark A's reply as seen. Plan/task
preview status is also scoped; a canonical task number shared by two Work items
is not a session identity. Preview rendering does not borrow A's live conversation.

## Focus and compact layouts

Collections retain separate queries, selection and scroll state. Back from a detail
returns to its UUID in the retained search. If refresh removes the focused row,
focus can fall back, but the Enter/Tab that observed the replacement does not also
activate it. Deleted routes never silently fall back to the current session owner.

Rows and relationship text wrap. Collection arrow navigation follows document order,
including offscreen rows before the fixed action footer. Wheel scrolling moves the
viewport and clamps at its ends rather than moving focus or wrapping the collection.
Plan/task views stack at narrow widths. Their native copy maps include dialogue only,
not controls; stacking does not turn the whole page into a chat keyboard target.

A task page has four zones: step bar, notes, conversation and footer. On wide
pages Tab/Shift+Tab moves between zones and each zone remembers its selection.
Pages open on their topmost box (the first task card, step, card or note; the
main button only when there is none), and keyboard focus is an amber outline on
every box. Back lands on the box you came from. One click selects a note (the
editor highlights it) and a second click opens it.
Shortcut letters are part of their label and shown in red (Notes and All
notes on a Work-mode task page, Choose task); a Learning card's footer starts
with `<` Previous card and `>` Next card (a step's with `<` Previous step and
`>` Next step), and those pages offer only Back besides; narrow pages stack the zones and keep the step bar above the footer.

## Automated validation and limits

Relevant tests passed across targeted local runs:

- `test/library-navigation.test.ts`: 11 fresh workspace cases, including two similarly
  named linked Work items, a standalone item, contrasting profiles, independent
  history/provenance, Plan/Work renames, counts, filters, detach/close/delete refresh,
  held delivery/cancellation, inactive restore and explicit linked creation.
- `test/work-navigation.test.ts`: 8 cases; `test/routing.test.ts`: 4 cases;
  `test/cursor-focus.test.ts`: 2 cases.
- `test/conversation-selection.test.ts`: 8 native selection/copy cases;
  `test/memory-ui.test.ts`: 8 control and layout cases.
- `test/view.test.ts`: 20 cases, including inline closed rows, document-order focus,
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
