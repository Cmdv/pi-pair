# Work UI and explicit action policy

Work and Plans are independent records. Learning is an optional panel of each
Work, under either driver. This guide describes the implemented UI; see
[acceptance](acceptance.md) for automated evidence and separately pending live
walkthroughs, not a promise of native editor acceptance.

## Collections, details and ownership

Home offers **Plans** and **Work**. Work collections group Open and Finished;
Plans retain Open and Closed. Plans show canonical task/accepted totals once and
the number of linked Works, including finished siblings. Each Work collection row
uses one line for its title, learning badge and **Plan: <title>** or **No plan**.
Work lifecycle is open or finished. Saved paused Works load as open without
restoring an executing request. Long titles and secondary details truncate before **Current** does.
Search follows current titles and relationships, not technical identity prefixes.
Rows retain UUID-based focus. On Home each
group's rows sit two columns in from its heading, a blank line parts the groups,
and dates end where the heading's rule ends.

**All / Open / Finished** filters reuse Options' labelled, underlined setting
rows, with counts. The secondary **Learning: Any / On / Off** filter uses the saved Learning switch and combines with lifecycle and
text search. Up/Down moves between filter rows and results; Left/Right moves
between choices, even when wrapped; Enter applies. The selected choice has a blue
check/underline and keyboard focus an amber underline. Moving focus alone changes
nothing. Filters have no numbered shortcuts. Explain and Checked share the **Learning** badge; Off with
a path shows **Learning paused** and is included under Off. Ordinary Off Work is
unbadged. Rows omit driver/profile details; those remain in Work Options.
**Current** uses bold accent colour, distinct from keyboard focus. Clicking
or pressing Enter on the main row opens details without starting execution.

Opening another Plan or Work never starts a model turn, switches project or
adopts a session owner. Saved Work uses the normal task, conversation, learning
and card views, including for another project. A first prompt or model action
uses the current conversation silently unless another Plan or Work owns it. Only
that conflict opens the shared **Which Pi session?** dialog; it names both items,
explains the effect and hides unavailable Resume. Continuing the current item never
asks, but a later conflicting start asks again. Beginning to type or choosing an action
that changes Work in another project instead offers a stop and restart there; the prompt
or action is not carried across. Cancellation sends nothing and preserves the
existing draft and prompt focus. Back retains the collection query and stable row focus.
Refresh/deletion cannot turn an Enter intended for a removed row into activation
of a replacement.

Project selectors and switching actions appear only on Home and the Plans and
Work collections, never on detail pages. Return to the collection to choose or
switch projects. Work details show the title once in the breadcrumb, followed by
**Model is driving · project: <name>** (or **You are driving**, from the saved
profile). This context is static, uses the displayed Work's actual project rather
than the collection filter, and wraps at narrow widths. Distinct task and card
headings remain. The overview shows the saved Work goal (or linked Plan goal)
as wrapped text in its own **Goal** section, not as a truncated Tasks subtitle.
An empty outline does not show a Tasks heading. Browsing does not change the selected Work or mark cards read.
Available non-model actions in the current project apply to the displayed Work
without changing the session owner. Opening a foreign project's source file offers
to switch projects first.

Linked Work has a task overview and task conversations. Opening a task is also
passive; a first prompt/Begin is separate. **Learning** shares the Work, profile
and scoped history; Back returns to the task overview. There is no
standalone Learn creation/list door. Learning context selection starts no turn.

## Setup and current-Work Options

Title, intent and optional Plan lead to one editable Work profile and up to three
learning goals. Bounded local suggestions are editable drafts, not assessment or
a hidden model request. **Continue to start** leads to **Create Work** (after
memory consent when needed), not another destination chooser. With Learning On,
creation starts read-only learning setup through the shared conflict-only chooser,
with or without a Plan; setup acceptance and task starts stay explicit.
Learning Off opens for browsing and waits for a prompt/action, preserving another
current item's ownership. Opening/restoring existing Work stays
passive. Choice dialogs show their
title only in the frame. A newly linked Plan must be open, nonempty and fully
accepted. Plan tasks are drafting, ready or accepted; their progress counts valid
acceptances, never Work completion.

Options shows the current Work's saved profile directly, for inspection or
mid-Work changes. There is no future-profile-defaults editor; new Work setup
always asks for its profile and ignores legacy saved defaults. Without current
Work, only permissions and memory are editable. Driving, Learning On/Off, the
two approaches, help, model pauses and testing preferences remain independent.
Hidden choices survive switching. TDD effectively runs tests after each change
without overwriting the prior run preference. Work profile changes invalidate affected old requests,
including across awaited dialogs/editor checks. A one-text-row yellow gutter marks
the focused Options setting; buttons use only a yellow focus border, without an
extra gutter. Up/Down skips adjacent buttons and moves to the next row or section;
Left/Right moves the yellow border between buttons, keeping the others normal.
Enter/Space selects. Tab/Shift+Tab still visits individual controls.

### Shared modal frame and navigation

All Pair dialogs use the same bounded frame and content viewport, including
Options, setup, lists, questions, reference readers, reviews, text entry and
permission overlays. A page modal fits between Pair's header and footer. Its
outer borders/title and pinned footer stay stationary; only the body scrolls.
Resize clamps the viewport, and PgUp/PgDn or the wheel reads long content without
moving focus or snapping back. Input keeps the caret visible when editing.
Native fallback dialogs use the same frame within the available terminal area.

Modal controls share row navigation: Up/Down moves between logical rows,
Left/Right chooses within a row, including wrapped choices. A setting has one
yellow label marker; bordered actions have only the focused yellow outline,
with normal sibling borders. Tab visits individual controls. Text fields keep
editing keys; readers and review panes keep their content-specific navigation.
Question tabs use [ ] in the page modal (Tab/Left/Right in the native tab fallback).
Navigation and scrolling alone never apply a choice or send a request.

### Text entry

Work setup, New Plan, typed answers, memory edits and permission text use the
same labelled, prompt-style bordered fields inside their dialogs. Text wraps and
the field grows; long entries scroll with the caret instead of becoming a
single-line input. Shift+Enter inserts a newline, Enter submits or advances, and
Esc cancels. In forms, Tab/Shift+Tab moves between controls; arrows edit text
while a field is selected and navigate controls otherwise. List filters remain
inline search controls.

Dialog text never borrows or clears Pi's unsent chat draft, and submitting it is
not a chat message or slash command. Cancellation, stopping Pair and session
changes discard pending dialog results. Non-terminal frontends retain their own
input UI.

## Conversation, cards and native selection

Work keeps user/model messages, the cards each request left, and an expandable row for each successful project Edit or Write. Reopening the same Work/task in another Pi session shows the comparison recorded at the time, not a diff against today's checkout. A change too large for a text patch still shows its filename. Outside-project changes and failed calls aren't saved in task chat; older calls without saved rows remain in their original Pi session.
Reads, shell/helper outputs and private thinking are not copied into this
semantic history. Activity is transient presentation, never saved or restored as
running work. Only execution-started tools count as running. Native Pi retains
its own prompt loader and retry indicators.

The shared region appears below the main content in Plan overview, Plan task
(above its pinned Next/Approve actions), Work in either driving mode, and Learning,
including open cards. It is outside collapsible conversation/Cards panes. While
working it is **Activity**, showing only the chronological feed and any failure
warning. Task chat has no idle **Next** region: its actions live on the page bar
and short system guidance sits in the conversation, never in a user bubble.
Learning and code-card steps still keep their separate actionable guidance.
Their learning-path disclosure has no hidden hit targets while running; in a
short terminal that guidance can collapse to one row.

App-written guidance is the default and follows the controls actually available.
Completed/blocked `pair_report` handbacks and unsuccessful `pair_lesson` code
assessments may add an optional `nextSteps` list: up to three nonblank suggestions,
300 characters each, only when outcome-specific guidance is useful. They are plain
text, not buttons, permissions or automatically executed commands; alternatives
use if/or rather than pretending every option is required. They use the existing
handback/assessment turn, never an extra request just to add guidance. Failed-code
suggestions appear only after the result settles and source/guidance are revalidated.

Suggestions belong to the saved Work/context/task and relevant card. Sending the
next prompt hides them immediately, including pending/queued requests, and a later
reply without suggestions cannot revive them. New user actions also supersede them.
The original handback/result stays intact; restoring an unsuperseded saved report
can display its suggestions. Older reports still get app-written handback guidance;
a subsequent ordinary reply or stop does not revive old handback guidance.

A failed tool leaves a pinned warning in its destination's Activity area:
**d Details**, the public operation label, and **failed**. Click the warning
or press **d** while it is visible to read the full returned error in a local
**Tool error** modal instead of switching to π. This does not intercept **e**
for Edit learning or change typing in the native composer. Long errors scroll with arrows, PgUp/PgDn,
Home/End or the mouse wheel, with the title and Close action pinned. The reader
uses Pi's native tool-title and tool-output colours on its tool-error background,
following the current theme. Output stays literal rather than being reflowed as
Markdown, preserving stack traces, line breaks and indentation; terminal controls
are stripped. Wrapped, coloured rows are cached until the output, width or theme changes.

The newest unacknowledged warning stays outside the scrolling feed. Finishing a
turn, opening π or browsing a sibling does not dismiss it. **Dismiss** clears that
warning only; **Close** leaves it available. The native transcript retains the
output; Pair doesn't copy it into saved Work history or use it to replay a call.

A Plan task has three fixed Activity rows: **d Details**, the operation's state,
and one detail line. After a failure, Details lists the steps and **What the model
was told**. In that reader, **Close** dismisses the warning and Esc keeps it.
**t Try again** on the strip or **Try again** in the reader starts a fresh
continuation for the displayed task from its saved draft. Nothing retries on browse.

Next's actions live in the full-width footer, in reading order: current-step
advance/check actions, task/Work completion, mode and card tools, task/Plan
navigation, Manage, then Back. Contextually relevant but unavailable actions stay
grey, including their shortcut letter, and have no mouse target or active
shortcut. Previous/Next card remain visible and grey at collection boundaries.
The footer wraps as needed; neither it nor Next scrolls with the content.

The live feed opens/closes with the prompt's 100 ms row animation; hosts without
Next guidance or a warning disappear when idle, with no empty dotted rules. A
warning borrows a row from the live feed and remains visible after the feed ends. The region shares up to
six body rows with pinned guidance, with at most two rows per message and the oldest rows fading
out as new public events arrive. Working, generic Thinking, concise public replies
and concrete tool labels join one chronological feed, rather than replacing a
single status row. Tool names and available arguments use Pi-style wording, such as
`read src/app/session.ts:1-24`, `bash npm test`, and
`grep /MANAGE|TALK/ in src/view/shell/view.ts limit 10`, not “preparing a tool”.
Generated arguments and execution update the same entry. Streamed text updates its
entry instead of appending every token. Bursts enter the bounded display queue one
at a time (140 ms apart); execution, permission checks and result delivery are never
delayed. Stopping discards any unshown display backlog. Wrapped continuation rows
are indented by two extra columns and share the message's colour and fading, rather
than dimming independently. Read labels shorten paths inside the project and
include requested line ranges; outside-project absolute paths stay absolute.
The session-local trail is bounded to 24 public events, not tool output or private
reasoning. It neither adds conversation entries nor changes request/permission
authority. Activity and Next are separate from the conversation and resize its
viewport as they grow or close. At the tail, the last chat row follows that height
change; after an explicit wheel/page scroll, the message and row being read stay
anchored instead. Returned space can reveal later rows without moving that anchor.
Footer controls keep
hit targets aligned with their displayed rows after wrapping. Plan task's separate
Next/Approve dock is unchanged.

File-change rows expand in place with Enter/Tab or a click; source paths remain
recognisable terminal links. Expanded writes and edit replacements use Pi's
filename-based syntax colours, with red `−` and green `+` edit markers. Unknown
file types stay plain, and copying omits the colour codes. Native Pi selection keeps to the part of the
screen it starts in: each lane (a conversation, a Learning card, its card list,
a Plan's content) and, while one is open, only the dialog's text. A drag,
double click (word) or triple click (line) copies that part's text without
painted rails, box frames, fold controls or the parts beside it. Edge dragging
scrolls that part, not the fixed footer or prompt. Narrow Plan/task pages stack
controls and conversation without copying controls as dialogue.

The main Work conversation uses measured message heights and a bounded paint
cache, assembling viewport rows plus warming nearby messages rather than
flattening the whole conversation on every scroll. Repeated reads of the same
Work/context also share one projection during each synchronous drawing pass;
the next pass reads fresh saved state. Fast wheel bursts accumulate their deltas
without depending on how often a frame is painted. It preserves message focus,
reading position and follow-end. Initial layout and width changes still measure
content; native selection builds its complete clean copy source on demand and
reuses it across drag frames. This does not unload saved history or change the
Plan, Learning or card-conversation layouts.

While typing, unchanged underlay frames are reused. Saved workspace content,
geometry/theme and visible navigation invalidate presentation; that cache grants
no request, source or permission authority.

On the supported fullscreen Pi layout, the native transcript stops rendering
while Pair covers it. Its messages and session updates remain live; the prompt,
loader and status still render normally. π, Pair Off and native dialogs restore
current native content. This saves hidden rendering, not transcript memory or
Pair's own conversation/storage work. Unknown native layouts retain normal
rendering; this adapter must be checked against supported Pi releases.

### Work cards

What Pair leaves on the code in Work is a card, named as in Learning: **Code**
(an explanation, done once read), **You write** (guidance, done when you mark it
or its check passes) and **Change** (what the model changed, done once read). A
Work task page keeps its conversation on the left and a panel behind a red `]`
on the right. With **Model drives**, **Changes** occupies the upper section and
compact **Cards** groups stay below, with their own scrolling space. Empty Cards
shrinks to its heading. Live Activity and idle Next guidance share the main-lane
region, with no duplicate in the conversation. The Cards divider and
Activity rules have independent heights; both use the same muted horizontal dash pattern. Terminal
font/cell proportions still determine their physical match to the vertical dashes.

With **You drive**, the full Cards panel retains one item per request, newest
first, a blank line between items, then **Earlier cards** for cards from before
requests were grouped. Each item is built like a message: a header saying what is left
(`● 2 to do`, or `✓ All done`) with the request's time, then a tinted body with
the prompt (two lines at most) and one pip per card (`■` done, `□` to do) with
`1 of 3 done`. The header is yellow while any card is still to do and green once
all are done, and the item keeps that colour folded to the rail at the right
edge. The panel is open beside the conversation where both fit and in its place
on narrow pages; `]` opens or folds it until you leave Pair or `/reload`. In the
conversation each request shows its cards once, as one grey box whose marks say
which are done (green `✓`) or still to do (yellow `•`); a click or Enter opens them.

`→` moves from the conversation into the panel and `←` back; Enter opens an
item. Its cards then read like a Learning step: the card list (`[` folds it),
the open card (its saved code under it, PgUp/PgDn scroll it, the editor
highlights its lines) and the card's own conversation (`]`). ↑↓ in the list and
`<` `>` move between cards, opening a card marks it read, Enter edits its file
and Esc goes back to the task's conversation. A prompt typed while a card is
open asks about that card and its reply stays with it; it never changes code.
You write cards have **Check my changes** and **Mark done** (or Reopen).

Cards are Work-owned. Cards, immutable snapshots,
revisions, reports and semantic dialogue remain readable without the old native
Pi file. Available native tool activity restores only its display Work/context
provenance. Restore stays stopped: no live Run, queue, source read proof, execution
grant or provisional assessment resumes. Explicit activation and a fresh request
are required. Opening source/highlights is not a check or permission decision.

### Review changes

As each guarded model edit finishes saving, **Changes** updates its file list while
the model continues working. These in-progress snapshots are available without
waiting for a handback, moving focus, opening an editor preview or sending a request.
The same group becomes the handback when the request finishes; review receipts are
still saved at settlement, not after every edit. From the conversation, Right enters the Changes/Cards panel and Left
returns to the conversation. Returning to the panel remembers its selected control;
otherwise it starts at the first file. Model-driven Work has no duplicate **Review
changes** / **View changes** button or shortcut in Now.
Only one handback is shown at a time, initially the latest. Its description starts
as one bold title line, without a Handback label or aggregate file-count row. Click
or Enter on the title expands/collapses the rest of the description as plain text;
only the first line is bold. Tab toggles it from anywhere in Changes, including a
file row, filter or local diff reader, and brings the title into view without
changing the selected file or open diff. The title remains above the local reader.
This never hides the file list. Individual files retain their review status. `<` / `>` and the visible Older / Newer controls switch
handbacks without wrapping. Switching replaces the file list and keeps each
handback's marks. Reopening Changes restores its selected handback. These actions
never start a model request. On a narrow
terminal the panel takes the conversation's place and Cards follows Changes.
The user-driven layout retains the bordered review navigator and its
Older / Handbacks / Newer controls.
A completed or blocked report closes a batch; pauses without a report keep
collecting changes for the next handback. User-driven Work retains **View changes**
before handback and **Review changes** afterwards because it uses the modal navigator.

An amber left bar and warm row fill mark keyboard focus. Compact file rows pair
an unambiguous filename with **Reviewed**, **Needs review** or **Unavailable** on
the right. Up/Down visits handbacks, file rows and individual Cards in reading
order; PgUp/PgDn scrolls the focused area. The selected row's full path, reason
and warnings sit directly below it, so details remain reachable in long lists,
without a separate details-focus mode. `/` filters paths/reasons and `u` shows only files with unreviewed comparisons.

Selecting a file does not open its diff. **Enter opens the selected recorded
comparison**, keeping focus in Pair so Enter and `m` remain available. If another
comparison is open, one Enter retires it and opens the selected one. Enter on the
already open comparison does nothing; Escape closes it. Without a working editor
it uses Pair's scrollable viewer; `v` always uses this local viewer.
`[` cycles comparisons for the same file; `]` folds the panel, including from
inside Changes. Moving the selection alone does not replace or close the open
comparison, and no separate “Open: …” banner is shown. Live updates preserve the
selected path, filters and reader position. An open diff stays on its frozen
snapshot if the model edits that file again; reopening the file shows its latest
recorded comparison. Marks apply only to the exact snapshot you reviewed, so a
later edit needs review again. If you are reading an older handback, a new group
does not replace it. `m` reviews the open
comparison and closes it, even if a different file is highlighted. With no
diff open, `m` marks the selected comparison directly. Switching handbacks closes the old preview. Escape
otherwise clears an active filter, collapses an expanded description, or leaves
the panel for the conversation; it never collapses the file list. Closing/hiding review
retires only its owned editor preview, including late replies. The user-driven modal
retains selection previews, `[` / `]` comparison switching and Enter-to-focus,
but also uses `m` to mark the selected comparison. The header reserves `r` for a waiting reply or question.

The local viewer caches diff text and wrapped, coloured rows for the open snapshot,
width and theme. Large comparisons use a clearly labelled, exact full-file replacement
rather than an expensive minimal-diff search; neither side is truncated. Sidebar
paints reuse frozen review data and share one fresh workspace read per synchronous
UI pass. Opening a review and making a fresh request still validate current evidence independently;
these presentation caches never grant permission or reuse mutation authority.

Cards includes a compact explanation: notes and guidance on your code. Its divider
and Now use short horizontal dashes, paired with shorter vertical segments to
account for tall terminal cells; exact proportions remain font-dependent.

Changes can show diffs only for project files. If a request also edited a file
outside the project (even through a symlink), the review says that some changes
aren’t shown. Project diffs remain available. The saved review records the
omission, not the external path or its contents.

Both review routes use the same **Reviewed** label:

- An explicit displayed-diff approval carries forward after the guarded write
  succeeds with the exact approved result. Every effective write contributing to
  a merged comparison must be covered. A rule, ordinary permission approval or
  YOLO alone is not a review; failed/stale writes earn no credit.
- `m` marks an available recorded comparison **Reviewed** without requiring an
  editor preview. In the sidebar it reviews and closes the open comparison, or
  marks the selected list item when no diff is open. The user-driven modal retains
  its review toggle on the selected comparison. Space is left to Emacs's leader.
  `n` selects the next unreviewed comparison. These manual marks survive reopening within the same session and
  belong to exact snapshots, not just a path. They cannot erase an apply-time review.

New comparisons without matching evidence remain unreviewed. Opening a file never
marks it reviewed. Neither route accepts a task, applies changes, commits code or
grants permission to another write.

Follow-ups use Pi's native prompt. There are no generic **Continue**, **More** or
overview **Continue task** buttons; **Start task** stays explicit. Review snapshots
remain available, but neither review marks nor a blocker acknowledgement gate a
follow-up. You can ask about progress in the conversation.

A blocked report adds a short inline chat warning. A native follow-up clears the
active warning without rewriting the report or claiming the obstacle was resolved.
A later blocked report warns again. There is no **Mark blocker resolved** action.

Coverage is the **recorded Work/context evidence**, not all Git changes. At request
settlement, Pair saves exact before/after snapshots alongside the Work in the private
workspace file. Handbacks and unfinished batches remain reviewable after reload or
reopening the Work in another session. Continuous model versions within one handback
may combine; versions separated by your own edits or a handback boundary stay separate.
Changed-since warnings compare the current file without replacing the recorded text.
If the current file is missing, Pair says so and opens the recorded comparison
locally; it never invents a file or rebuilds an older diff from today's checkout.
Restoring snapshots preserves matching apply-time review evidence, but restores no
request, source-read proof, write grant or session-local manual review marks.

Older handbacks whose snapshots were already lost cannot be reconstructed safely.
Reported files with missing snapshots stay listed with a reason and cannot be marked
reviewed; an empty old report without saved coverage is unknown, not proof that nothing
changed. The inventory may exceed 64 comparisons or 900 KiB in aggregate: only the
selected comparison is sent, retaining the bridge's per-payload and 256 KiB-per-side
limits. Saved snapshot text has an 8 MiB budget per handback; omitted content retains
its file row and an explicit reason. Deleting the owning Work deletes its snapshots.
Folder grouping, pinned comparisons and cross-session manual review marks are not implemented.

## Independent endpoints and footer controls

The task chat shows one ordered handback: the model's finished/blocked assessment,
a short Review summary, a one-line pointer to Changes, reported checks (including
failures or checks not run and their reasons), then the suggested commit subject
on a single final line. The complete commit message and file metadata stay saved;
file lists and recorded comparisons belong to Changes, not a duplicate chat list.
The assessment says **I’ve finished the work on this task. It’s ready for your
review.** or **I couldn’t finish this task.** Neither completes a task, Work or Plan.

The report still records implementation **complete** (`implemented`) or
**incomplete** (`blocked`). A new completed report requires a ready-to-use commit
message; incomplete reports cannot supply one. Neither makes a Git commit,
accepts a task, finishes learning or closes a Plan. A saved implemented report
for the same Work/task keeps explicit user acceptance available after idle
followups.

| State | Available implementation actions, subject to current eligibility |
| --- | --- |
| Not started | Start task and passive task/Plan navigation; short chat guidance invites a first prompt without a redundant button. |
| Active/queued/settling | Inspect available changes and navigate; no completion/revocation halfway through an executing effect. |
| Model-driving checkpoint, abort or blocker | Write a follow-up and inspect changes. An idle turn is not a handback. |
| You-driving work started and idle | Check my changes when guidance is present, native follow-up, available review, explicit finish. |
| Implemented handback | Inspect Changes in the sidebar (Review changes in user-driven Work), write a follow-up, or choose explicit **Complete task** (`c`) or **Finish Work** (`f`) for taskless Work. Complete asks only if steps are unread; Finish asks only if tasks remain open. |
| Task accepted | Review available changes, explicit Reopen task; after the last task, **Finish Work** (`f`) is available on the page bar. Learning remains separate. |
| Work finished | Explicit Reopen Work before implementation. Learning may continue when enabled. |

**Complete task** and **Reopen task** change only the current Work's completion.
They neither revise the Plan nor cancel another Work's requests. Reopen task works
while the Plan is finished. A revised Plan definition does not undo a Work's
completion; incomplete tasks need Accept again for the changed definition. Plan
progress is independent: `3/5 accepted`, or `all 5 accepted`.

**Manage Work → Leave** takes you Home and keeps the Work saved and open (or
finished if already finished). Manage has no Pause, Resume or Detach action.
Plan definition approval, Work-local task completion, Work lifecycle, personal
path position and finishing a Plan are distinct. After every outlined or linked
task is complete, **Finish Work** appears on the overview and task-chat page bar;
it is never automatic or hidden only in Manage. Taskless Work uses Finish Work
as its only acceptance. Finish asks only if tasks remain open.

**Finish Work** saves that Work as finished first. The optional **Finish anything
else?** dialog then offers separate multi-select choices for the Plan and other
unfinished Works, named without technical ids or status jargon, with a final
Finish/Cancel row. Selected Works with open tasks get one additional confirmation
naming those tasks. Unselected Works stay unchanged and no task becomes complete.
Cancel or a stale/failed later choice keeps the original Work finished. Reopening
a Work retains all its completed tasks. Finishing a Plan directly leaves its
Works able to carry on when eligible; no old request or write grant is revived.
Plan deletion names all attached blocking Works.

## Learning and explicit advancement

**Guided walkthrough** uses small explanation cards, code examples and source
highlights without knowledge probes, quizzes or required exercises. **Guided
practice** uses the same cards plus actual reasoning, questions, exercises and
feedback. Both work under either driver; teaching never implements source. Pure
conceptual steps need no editor, code card or test. The Approach help sentence
follows keyboard focus without changing the selection; leaving the row restores
the selected option's description. Work mode points to Learn mode for cards.

A path saves its origin approach. Assessed steps require actual user reasoning;
a reading-only walkthrough may have no evidence ids. Discussion, help and model
output never advance it or establish mastery. Off preserves the path and results
without teaching/assessment actions; changing settings does not rewrite an
unfinished checked step as unchecked reading.

- Walkthrough reading waits for taught content and explicit **Next**.
  Reading never counts as understanding evidence.
- **Answer question** opens a modal with stable, once-shuffled opaque choices,
  with no recommendation or visible key. **Submit answer** records one attempt
  and finishes the step; the result and feedback stay on the question card while
  Pair requests the next step's cards. Escape discards an unsubmitted choice.
  Incorrect feedback asks for diagnosis/repair, not a retry or mastery claim.
- Code practice links a real guidance card and source baseline. **Check my
  changes** captures saved source/editor state. A model result is provisional
  until settlement; a pass waits for explicit **Next**, which checks source,
  guidance, scope and editor again. Failure, cancellation, dismissal or changed
  evidence never unlocks it. Original card code remains immutable.
- Code authorship stays unknown. Model delivery is not a learner achievement.

Existing journey, question and source-settlement engines are retained inside
Work. See [Work learning](work-learning.md).

## Plan details and additions

Task text, saved questions, **Research** and **Implementation brief** stay
separate. Tab/click expands each section independently; Enter on a section does
not approve, expand or implement. Only the brief shows queued/building status
during approval; research remains readable. Missing brief means pending
approval, not missing research. Task Waves stop at saved drafts. Approving
another task while one is being approved queues it; it starts once the first is
saved, and is refused only if its own text changed while it waited.

On the Plan page each task card shows its whole name (up to two lines) and one
status line that counts its questions, in amber with no glyph: `2 questions to answer · 1 answered`,
`1 answered`, or `no questions`. The task text itself is on the task's page. On
a task page the list of tasks shows `N to answer` in place of "ready to
discuss". An open conversation sits behind a dashed divider (`╎`), like the card and
task lists and a folded conversation's rail. The task's text is the widest
column; the conversation takes about two fifths of what the list leaves. Each
paragraph of the text is its own stop: the one under the cursor has the same
thick amber bar as a selected message, a cell clear of the text (amber marks
the keyboard cursor everywhere: bars, outlines and list marks). A first draft
reads as plain text, however many saves Pair takes to write it. When a later
request (a prompt, or your answers) changes the text, only the paragraphs that
are new since you last saw it get a light green band, edged like a message; the
next change moves the band to whatever it adds, and approving the task clears it. A list's open task or card keeps a grey bar while you are in
another panel; the bar turns amber when the cursor is on it.

A Plan or task conversation starts folded, whether or not anything has been said;
it opens only when you open it (`]`, a click on its rail, or sending a prompt).
Open and empty, it says what it is for ("Talk about task 2 here. Pair can reword
the task, ask you questions or look through the code to answer. It won't change
your files."), and the message cursor's bar rests beside that when you move into
it. Its `]` sits in the last column, open or folded.

Under a task's text sits one fixed place that says what comes next, in the same
spot whether the conversation is open or folded: **For you** with the number of
questions waiting (dots fill in as you answer), the first question, and one
**Answer questions** button (`?`), with the Research and Implementation brief
links beside or under it. Answer walks every open question in turn ("Question 2
of 3"): picking an answer saves it at once and moves on, `→` skips, `esc` stops
and keeps what you answered (the button then reads **Answer 1 question**).
Nothing goes to Pair until the last question is answered; then one message,
"Answered N questions" with each question and answer, appears in the task's
conversation and asks Pair to fold them into the text (changed paragraphs get
the light green band). With nothing left to answer, the same place offers **Approve**
once the text reads right. A question Pair asks live in the task's conversation
counts there too, and the button opens it.

A live model question can open automatically when it is the first public content
in the current turn, without replacing another dialog or stealing the editor's
draft. If the model explained something first, the explanation stays readable and
the question appears once in amber in the conversation, with **Press ? to answer**.
Use `?` from navigation or an empty composer, or open the question by clicking it.
A draft's question-mark punctuation stays native editor input. The answer dialog
hides only its pending conversation copy and has one title; the saved question and
answer remain in history. The Activity feed closes while an answer is pending.
Earlier turns' explanations do not suppress a later question-first dialog.

A used open Plan can revise its existing task definitions for every linked Work.
The Plan names the affected Works; a different task needs a disclosed impact and
an explicit decision before it changes. Recorded answers, task IDs, completed
tasks and Work-local history stay intact. **Reorder tasks** changes only the saved
sequence, preserving acceptance and started contexts; a model may reorder a used
Plan only in an explicit Plan-level reorder request, not a task discussion. Every
linked Work follows the new sequence immediately. An eligible later task can be
started deliberately after an out-of-order warning, without completing earlier
tasks. Only changed accepted definitions need
**Accept** again; running or queued requests bound to the old Plan revision stop.
Linked Work rows and **Create new work** reuse the normal setup with an independent
profile, whether first or additional. That action is not implementation and consumes no Plan.

On unused or used Plans, **Add task** saves unaccepted drafts at the end, or
**Place new task…** chooses an existing task to insert them before, through the guarded
`pair_add_tasks` operation; explicit Work-conversation addition requests use the
same coordinator. Clarify questions and prepare text/brief on the Plan, then
**Accept** each ready task. Before saving into a linked or closed Plan, a
Cancel-first decision lists all affected Works (including finished siblings)
and says when only the closed Plan reopens. No links on an open Plan need no
shared-impact decision. Neither saving nor accepting starts Work.

The frozen payload and placement, exact link set, Plan revision, original and target owner,
source/editor/input receipt and cancellation are rechecked after waits and at
publication. Existing tasks/goal and every Work remain unchanged. Nothing starts,
selects added tasks, expands an old grant or retries a refused/committed batch.
Unused Plans retain normal drafting/approval. See [Shared additions](shared-append.md).

## Reviewed memory and deletion

**Options → Learning memory → Manage memory** is enabled by default, preserving
an explicit Off preference. New learning Work asks before enabling it if it is
off; keeping it off still allows local learning. Either-driver teaching can propose actual local
reasoning, a submitted question or eligible settled learner-code evidence. Reject
is first; edits return to full review; explicit Save alone writes globally.
Model/unknown code, provisional checks and sibling evidence cannot qualify.
Assistance defaults unknown, not independent.

Recall is one exact grounded concept/context per request, at most six dated,
untrusted observations, preferring the current project's matching evidence.
Reviewed observations include a project name and live in the shared global SQLite
database. Recall cannot substitute for current reasoning, code checks
or permission. Forget and consent/content changes invalidate stale recall
and proposals; reviewed Save cannot refresh an old request. See
[Learning memory](learning-memory.md).

Deleting a Plan is refused while any Work is linked, including finished Work;
the refusal names those Works. They must be deleted separately first. Work deletion
removes all its Pair-owned task progress, conversations, paths, cards, evidence and
review snapshots, never its Plan, other Works, source, native sessions or global
memory. Forget is separate. Recheck idleness/current relationships after confirmation.
